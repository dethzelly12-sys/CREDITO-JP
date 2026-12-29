// Única vía de escritura del sistema. El navegador no puede escribir en Firestore:
// cada operación pasa por aquí, donde se validan el rol, el permiso y los datos,
// y se registra la auditoría en la misma transacción.
import {
  PERMISSIONS, ROLE_DEFAULTS, ROLE_ALLOWED, DEFAULT_SETTINGS, FREQUENCIES,
  ROLES, accrue, buildSchedule, isQuincenaDay, can, capitalDue, moraDue, isDate, todayIn, addDays, money,
} from '../shared/domain.js';

export class AppError extends Error {
  constructor(message, status = 400, code = 'invalid') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (m, s, c) => { throw new AppError(m, s, c); };
const need = (cond, m, s, c) => { if (!cond) fail(m, s, c); };
const text = (v, label, max = 200) => {
  const s = String(v ?? '').trim();
  need(s, `Falta: ${label}.`);
  need(s.length <= max, `${label}: demasiado largo.`);
  return s;
};
const cents = (v, label, min = 0) => {
  need(Number.isSafeInteger(v) && v >= min && v <= 1e11, `${label}: monto no válido.`);
  return v;
};
const id = () => globalThis.crypto.randomUUID().replace(/-/g, '');
const docId = (v) => {
  need(typeof v === 'string' && /^[A-Za-z0-9_-]{6,128}$/.test(v), 'Identificador no válido.');
  return v;
};

export function createService({ db, auth, now = () => new Date() }) {
  const ref = (c, i) => db.collection(c).doc(i);
  const read = async (tx, c, i, label) => {
    const snap = await tx.get(ref(c, docId(i)));
    need(snap.exists, `${label} no existe.`, 404);
    return snap.data();
  };
  const settingsIn = async (tx) => {
    const s = await tx.get(ref('settings', 'main'));
    return { ...DEFAULT_SETTINGS, ...(s.exists ? s.data() : {}) };
  };

  function audit(tx, actor, type, description, extra = {}) {
    const at = now();
    tx.create(ref('audit', id()), {
      userId: actor.uid, userName: actor.name, type, description,
      at: at.toISOString(),
      date: todayIn(actor.tz, at),
      time: new Intl.DateTimeFormat('es-PA', { timeZone: actor.tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(at),
      clientId: null, clientName: null, financingId: null, item: null, amountCents: null,
      ...extra,
    });
  }

  function writeEvents(tx, f, finId, events, actor) {
    for (const e of events) {
      tx.set(ref('events', `${finId}_${e.n}_${e.seq}_${e.type}`), {
        ...e, financingId: finId, clientId: f.clientId, clientName: f.clientName, item: f.item,
        assignedTo: f.assignedTo, userId: actor.uid, userName: actor.name, at: now().toISOString(),
      });
      audit(tx, actor, e.type,
        `${e.type === 'mora_generada' ? 'Mora generada' : 'Mora anulada'}: ${money(e.cents)}, cuota ${e.n} de ${f.item} (${f.clientName})`,
        { clientId: f.clientId, clientName: f.clientName, financingId: finId, item: f.item, amountCents: e.cents });
    }
  }

  // Un cobrador solo puede tocar clientes que tiene asignados.
  const scope = (actor, record) =>
    need(actor.role !== 'cobrador' || record.assignedTo === actor.uid, 'Este cliente no está asignado a su usuario.', 403, 'forbidden');

  async function checkCollector(tx, uid) {
    if (!uid) return '';
    const u = await read(tx, 'users', uid, 'El cobrador');
    need(u.role === 'cobrador' && u.active, 'Solo se pueden asignar cobradores activos.');
    return uid;
  }

  const phoneKey = (p) => String(p).replace(/\D/g, '');
  const clientData = (d) => {
    const phone = text(d.phone, 'Teléfono', 30);
    need(phoneKey(phone).length >= 7, 'El teléfono debe tener al menos 7 dígitos.');
    return { name: text(d.name, 'Nombre completo', 120), phone, address: text(d.address, 'Dirección', 300) };
  };

  const superOnly = (actor) => need(actor.role === 'superadmin', 'Solo el superadministrador puede hacer esto.', 403, 'forbidden');
  const allow = (actor, perm) => need(can(actor, perm), 'No tiene permiso para esta operación.', 403, 'forbidden');

  const cleanPerms = (role, perms) =>
    (perms ?? ROLE_DEFAULTS[role]).filter((p) => PERMISSIONS[p] && ROLE_ALLOWED[role].includes(p));
  const checkRole = (role) => { need(['superadmin', 'admin', 'cobrador'].includes(role), 'Rol no permitido.', 403, 'forbidden'); return role; };
  const checkPassword = (p) => { need(typeof p === 'string' && p.length >= 8, 'La contraseña debe tener al menos 8 caracteres.'); return p; };
  const checkUsername = (u) => {
    const s = String(u || '').trim().toLowerCase();
    need(/^[a-z0-9._-]{3,30}$/.test(s), 'Usuario: 3 a 30 letras, números, punto o guion.');
    return s;
  };

  // Todo cambio sobre un propietario exige haber escrito la contraseña hace poco.
  const requireRecent = (actor) => need(now() / 1000 - (actor.authTime || 0) <= 300,
    'Confirme su contraseña para continuar.', 401, 'reauth');

  // Se vuelve a leer a quien actúa DENTRO de la transacción: si otro superadministrador
  // acaba de desactivarlo, la operación se rechaza y nunca quedan cero propietarios.
  async function assertOwner(tx, actor) {
    const a = await read(tx, 'users', actor.uid, 'El usuario');
    need(a.role === 'superadmin' && a.active && !a.revoked && !a.mustChangePassword,
      'Ya no tiene control total del sistema.', 403, 'forbidden');
    return a;
  }

  async function targetUser(tx, actor, uid) {
    await assertOwner(tx, actor);
    const u = await read(tx, 'users', uid, 'El usuario');
    need(!u.revoked, 'Este acceso fue revocado de forma definitiva.');
    if (u.role === 'superadmin') requireRecent(actor);
    return u;
  }
  const notSelf = (actor, uid, what) => need(uid !== actor.uid,
    `No puede ${what} su propia cuenta. Debe hacerlo otro superadministrador, o use «Transferir propiedad».`, 403, 'forbidden');
  const about = (uid, name) => ({ targetUserId: uid, targetName: name });
  const directory = (tx, uid, u) => tx.set(ref('directory', uid), { name: u.name, role: u.role, active: u.active });

  // Copia el cobrador asignado al expediente, por lotes. Se puede repetir: si se
  // interrumpe, volver a guardar el cliente la completa. Los movimientos
  // históricos conservan el nombre que tenía el cliente en ese momento.
  async function syncClient(clientId) {
    const c = (await ref('clients', clientId).get()).data();
    const pending = [];
    for (const col of ['financings', 'payments', 'events']) {
      const snap = await db.collection(col).where('clientId', '==', clientId).get();
      for (const doc of snap.docs) {
        const patch = {};
        if (doc.data().assignedTo !== c.assignedTo) patch.assignedTo = c.assignedTo;
        if (col === 'financings' && doc.data().clientName !== c.name) patch.clientName = c.name;
        if (Object.keys(patch).length) pending.push([doc.ref, patch]);
      }
    }
    for (let i = 0; i < pending.length; i += 400) {
      const batch = db.batch();
      pending.slice(i, i + 400).forEach(([r, patch]) => batch.update(r, patch));
      await batch.commit();
    }
  }

  const actions = {
    // ───────── Sesión ─────────
    async session(actor) {
      await db.runTransaction(async (tx) => {
        const u = await read(tx, 'users', actor.uid, 'El usuario');
        const last = u.lastAccessAt ? Date.parse(u.lastAccessAt) : 0;
        tx.update(ref('users', actor.uid), { lastAccessAt: now().toISOString() });
        if (now() - last > 30 * 60000) audit(tx, actor, 'inicio_sesion', `${actor.name} inició sesión`);
      });
      return {};
    },

    async changeOwnPassword(actor, d) {
      need(now() / 1000 - (actor.authTime || 0) < 600, 'Cierre sesión y vuelva a entrar antes de cambiar la contraseña.', 401);
      await auth.updateUser(actor.uid, { password: checkPassword(d.password) });
      await db.runTransaction(async (tx) => {
        tx.update(ref('users', actor.uid), { mustChangePassword: false });
        audit(tx, actor, 'cambio_contraseña', `${actor.name} cambió su contraseña`);
      });
      return {};
    },

    // ───────── Administradores ─────────
    async createUser(actor, d) {
      superOnly(actor);
      const role = checkRole(d.role);
      const name = text(d.name, 'Nombre', 80);
      const email = text(d.email, 'Correo', 120).toLowerCase();
      const username = checkUsername(d.username);
      const password = checkPassword(d.password);
      if (role === 'superadmin') requireRecent(actor);
      need(!(await ref('usernames', username).get()).exists, 'Ese nombre de usuario ya existe.');
      let created;
      try {
        created = await auth.createUser({ email, password, displayName: name });
      } catch (e) {
        fail(e.code === 'auth/email-already-exists' ? 'Ese correo ya está registrado.' : 'No se pudo crear la cuenta: revise el correo.');
      }
      try {
        await db.runTransaction(async (tx) => {
          await assertOwner(tx, actor);
          need(!(await tx.get(ref('usernames', username))).exists, 'Ese nombre de usuario ya existe.');
          const u = {
            name, email, username, role, permissions: cleanPerms(role, d.permissions), active: true,
            revoked: false, mustChangePassword: true, createdAt: now().toISOString(), createdBy: actor.uid, lastAccessAt: null,
          };
          tx.create(ref('usernames', username), { uid: created.uid, email });
          tx.create(ref('users', created.uid), u);
          directory(tx, created.uid, u);
          audit(tx, actor, role === 'superadmin' ? 'propietario_agregado' : 'usuario_creado',
            `${actor.name} creó el acceso de ${name} (${ROLES[role]})`, about(created.uid, name));
        });
      } catch (e) {
        await auth.deleteUser(created.uid); // no dejar cuentas huérfanas
        throw e;
      }
      return { uid: created.uid };
    },

    async updateUser(actor, d) {
      superOnly(actor);
      const name = text(d.name, 'Nombre', 80);
      const email = text(d.email, 'Correo', 120).toLowerCase();
      const role = checkRole(d.role);
      const username = checkUsername(d.username);
      if (role !== 'superadmin') notSelf(actor, d.uid, 'quitar el control total a');
      if (role === 'superadmin') requireRecent(actor);
      const before = await db.runTransaction((tx) => targetUser(tx, actor, d.uid));
      if (username !== before.username) need(!(await ref('usernames', username).get()).exists, 'Ese nombre de usuario ya existe.');
      if (email !== before.email) {
        try { await auth.updateUser(d.uid, { email }); }
        catch { fail('No se pudo actualizar el correo (puede estar en uso).'); }
      }
      try {
        await db.runTransaction(async (tx) => {
          const u = await targetUser(tx, actor, d.uid);
          if (username !== u.username) {
            need(!(await tx.get(ref('usernames', username))).exists, 'Ese nombre de usuario ya existe.');
          }
          const next = { ...u, name, email, username, role, permissions: cleanPerms(role, d.permissions) };
          if (username !== u.username) tx.delete(ref('usernames', u.username));
          tx.set(ref('usernames', username), { uid: d.uid, email });
          tx.set(ref('users', d.uid), next);
          directory(tx, d.uid, next);
          const type = u.role !== role && role === 'superadmin' ? 'propietario_agregado'
            : u.role !== role && u.role === 'superadmin' ? 'propietario_retirado' : 'usuario_editado';
          const roleChange = u.role !== role ? `: ${ROLES[u.role]} → ${ROLES[role]}` : '';
          audit(tx, actor, type, `${actor.name} modificó el acceso o permisos de ${name}${roleChange}`, about(d.uid, name));
        });
      } catch (e) {
        if (email !== before.email) await auth.updateUser(d.uid, { email: before.email });
        throw e;
      }
      await auth.updateUser(d.uid, { displayName: name });
      return {};
    },

    async setUserActive(actor, d) {
      superOnly(actor);
      const active = d.active === true;
      if (!active) notSelf(actor, d.uid, 'desactivar');
      await db.runTransaction(async (tx) => {
        const u = await targetUser(tx, actor, d.uid);
        const next = { ...u, active };
        tx.set(ref('users', d.uid), next);
        directory(tx, d.uid, next);
        audit(tx, actor, active ? 'usuario_reactivado' : 'usuario_desactivado', `${actor.name} ${active ? 'reactivó' : 'desactivó'} a ${u.name} (${ROLES[u.role]})`, about(d.uid, u.name));
      });
      await auth.updateUser(d.uid, { disabled: !active });
      if (!active) await auth.revokeRefreshTokens(d.uid);
      return {};
    },

    async resetPassword(actor, d) {
      superOnly(actor);
      need(d.uid !== actor.uid, 'Cambie su propia contraseña en Configuración.');
      const password = checkPassword(d.password);
      await db.runTransaction(async (tx) => {
        const u = await targetUser(tx, actor, d.uid);
        tx.update(ref('users', d.uid), { mustChangePassword: true });
        audit(tx, actor, 'acceso_restablecido', `${actor.name} restableció el acceso de ${u.name}`, about(d.uid, u.name));
      });
      await auth.updateUser(d.uid, { password });
      await auth.revokeRefreshTokens(d.uid);
      return {};
    },

    async revokeUser(actor, d) {
      superOnly(actor);
      notSelf(actor, d.uid, 'revocar');
      await db.runTransaction(async (tx) => {
        const u = await targetUser(tx, actor, d.uid);
        const next = { ...u, active: false, revoked: true };
        tx.set(ref('users', d.uid), next);
        tx.delete(ref('usernames', u.username));
        directory(tx, d.uid, next);
        audit(tx, actor, 'acceso_revocado', `${actor.name} revocó definitivamente el acceso de ${u.name} (${ROLES[u.role]})`, about(d.uid, u.name));
      });
      await auth.deleteUser(d.uid); // el historial se conserva en Firestore
      return {};
    },

    async transferOwnership(actor, d) {
      superOnly(actor);
      requireRecent(actor);
      need(d.confirmation === 'TRANSFERIR', 'Escriba TRANSFERIR para confirmar.');
      need(d.uid !== actor.uid, 'Elija a otra persona.');
      need(d.after === 'admin' || d.after === 'inactive', 'Indique cómo quedará su cuenta.');
      const keep = d.after === 'admin';
      await db.runTransaction(async (tx) => {
        const me = await assertOwner(tx, actor);
        const u = await read(tx, 'users', d.uid, 'El usuario');
        need(u.active && !u.revoked && u.role !== 'cobrador', 'Elija un administrador activo.');
        need(!u.mustChangePassword, `${u.name} debe iniciar sesión y crear su contraseña antes de recibir el control.`);
        const all = Object.keys(PERMISSIONS);
        const heir = { ...u, role: 'superadmin', permissions: all };
        const mine = { ...me, role: 'admin', permissions: all, active: keep };
        tx.set(ref('users', d.uid), heir);
        tx.set(ref('users', actor.uid), mine);
        directory(tx, d.uid, heir);
        directory(tx, actor.uid, mine);
        audit(tx, actor, 'propiedad_transferida',
          `${actor.name} transfirió el control total a ${u.name} y quedó ${keep ? 'como administrador' : 'sin acceso'}`, about(d.uid, u.name));
      });
      if (!keep) {
        await auth.updateUser(actor.uid, { disabled: true });
        await auth.revokeRefreshTokens(actor.uid);
      }
      return {};
    },

    // ───────── Clientes ─────────
    async createClient(actor, d) {
      allow(actor, 'clientes_crear');
      const data = clientData(d);
      const clientId = docId(d.requestId);
      return db.runTransaction(async (tx) => {
        if ((await tx.get(ref('clients', clientId))).exists) return { clientId };
        const key = phoneKey(data.phone);
        const dup = await tx.get(ref('phones', key));
        need(!dup.exists || d.allowDuplicatePhone === true,
          dup.exists ? `Ese teléfono ya pertenece a ${dup.data().name}. Revise su expediente antes de crear otro.` : '', 409, 'duplicate_phone');
        const assignedTo = await checkCollector(tx, d.assignedTo);
        tx.create(ref('clients', clientId), {
          ...data, assignedTo, active: true, registeredAt: todayIn(actor.tz, now()), createdBy: actor.uid, createdByName: actor.name,
        });
        tx.set(ref('phones', key), { clientId, name: data.name });
        audit(tx, actor, 'cliente_creado', `${actor.name} creó el cliente ${data.name}`, { clientId, clientName: data.name });
        return { clientId };
      });
    },

    async updateClient(actor, d) {
      allow(actor, 'clientes_editar');
      const data = clientData(d);
      const clientId = docId(d.clientId);
      await db.runTransaction(async (tx) => {
        const c = await read(tx, 'clients', clientId, 'El cliente');
        const assignedTo = d.assignedTo === c.assignedTo ? c.assignedTo : await checkCollector(tx, d.assignedTo);
        const key = phoneKey(data.phone);
        const oldKey = phoneKey(c.phone);
        let oldEntry = null;
        if (key !== oldKey) {
          const dup = await tx.get(ref('phones', key));
          need(!dup.exists || dup.data().clientId === clientId || d.allowDuplicatePhone === true,
            dup.exists ? `Ese teléfono ya pertenece a ${dup.data().name}.` : '', 409, 'duplicate_phone');
          oldEntry = await tx.get(ref('phones', oldKey));
        }
        tx.update(ref('clients', clientId), { ...data, assignedTo });
        if (key !== oldKey) {
          tx.set(ref('phones', key), { clientId, name: data.name });
          if (oldEntry.exists && oldEntry.data().clientId === clientId) tx.delete(ref('phones', oldKey));
        }
        const changes = ['name', 'phone', 'address'].filter((k) => c[k] !== data[k]).map((k) => `${k}: ${c[k]} → ${data[k]}`);
        if (assignedTo !== c.assignedTo) changes.push('cobrador asignado');
        audit(tx, actor, 'cliente_editado', `${actor.name} modificó los datos de ${data.name}${changes.length ? ` (${changes.join('; ')})` : ''}`,
          { clientId, clientName: data.name });
      });
      await syncClient(clientId);
      return {};
    },

    async setClientActive(actor, d) {
      allow(actor, 'clientes_editar');
      const active = d.active === true;
      await db.runTransaction(async (tx) => {
        const c = await read(tx, 'clients', d.clientId, 'El cliente');
        tx.update(ref('clients', d.clientId), { active });
        audit(tx, actor, active ? 'cliente_reactivado' : 'cliente_desactivado',
          `${actor.name} ${active ? 'reactivó' : 'desactivó'} al cliente ${c.name}`, { clientId: d.clientId, clientName: c.name });
      });
      return {};
    },

    // ───────── Financiamientos ─────────
    async createFinancing(actor, d) {
      allow(actor, 'financiamientos_crear');
      const finId = docId(d.requestId);
      const item = text(d.item, 'Artículo', 150);
      need(isDate(d.deliveryDate), 'Fecha de entrega no válida.');
      need(isDate(d.firstDueDate) && d.firstDueDate >= d.deliveryDate, 'La primera cuota no puede vencer antes de la entrega.');
      need(FREQUENCIES[d.frequency], 'Frecuencia no válida.');
      need(d.frequency !== 'quincenal' || isQuincenaDay(d.firstDueDate),
        'En quincenas 15 y 30, la primera cuota debe vencer un día 15 o 30 (o fin de febrero).');
      const totalCents = cents(d.totalCents, 'Precio total', 1);
      const downPaymentCents = cents(d.downPaymentCents, 'Abono inicial');
      need(downPaymentCents < totalCents, 'El abono inicial debe ser menor que el precio total.');
      const financedCents = totalCents - downPaymentCents;
      const installmentCents = cents(d.installmentCents, 'Monto de la cuota', 1);
      need(installmentCents <= financedCents, 'La cuota no puede superar el saldo financiado.');
      need(Math.ceil(financedCents / installmentCents) <= 260, 'Demasiadas cuotas: aumente el monto de la cuota.');
      // "Mora desde" sirve para cargar créditos antiguos sin recargos retroactivos.
      if (downPaymentCents > 0) {
        allow(actor, 'pagos_registrar');
        need(d.deliveryDate <= todayIn(actor.tz, now()), 'No puede registrar un abono inicial con fecha futura.');
      }
      if (d.moraFrom) { superOnly(actor); need(isDate(d.moraFrom), 'Fecha "mora desde" no válida.'); }

      return db.runTransaction(async (tx) => {
        if ((await tx.get(ref('financings', finId))).exists) return { financingId: finId };
        const c = await read(tx, 'clients', d.clientId, 'El cliente');
        need(c.active, 'El cliente está desactivado.');
        const s = await settingsIn(tx);
        need(!downPaymentCents || actor.role === 'superadmin' || d.deliveryDate >= addDays(todayIn(actor.tz, now()), -s.backdateDays),
          `Solo el superadministrador puede registrar un abono inicial con más de ${s.backdateDays} días de atraso.`, 403, 'forbidden');
        const installments = buildSchedule({ financedCents, installmentCents, firstDueDate: d.firstDueDate, frequency: d.frequency });
        const base = {
          clientId: d.clientId, clientName: c.name, assignedTo: c.assignedTo, item,
          deliveryDate: d.deliveryDate, totalCents, downPaymentCents, financedCents, installmentCents,
          frequency: d.frequency, installments, finalDueDate: installments.at(-1).dueDate,
          moraRateBp: s.moraRateBp, graceDays: s.graceDays, moraFrom: d.moraFrom || null, status: 'activo',
          createdBy: actor.uid, createdByName: actor.name, createdAt: now().toISOString(), version: 1,
        };
        const { financing, events } = accrue(base, todayIn(actor.tz, now()));
        tx.create(ref('financings', finId), financing);
        writeEvents(tx, financing, finId, events, actor);
        if (downPaymentCents > 0) {
          tx.create(ref('payments', `${finId}_inicial`), {
            type: 'inicial', status: 'aplicado', date: d.deliveryDate, clientId: d.clientId, clientName: c.name,
            financingId: finId, item, assignedTo: c.assignedTo, amountCents: downPaymentCents, interestCents: 0,
            capitalCents: downPaymentCents, balanceAfterCents: financedCents, note: 'Abono inicial', lines: [],
            userId: actor.uid, userName: actor.name, createdAt: now().toISOString(),
          });
        }
        audit(tx, actor, 'financiamiento_creado', `${actor.name} registró un financiamiento de ${item} a ${c.name}`,
          { clientId: d.clientId, clientName: c.name, financingId: finId, item, amountCents: totalCents });
        return { financingId: finId };
      });
    },

    async voidFinancing(actor, d) {
      superOnly(actor);
      const reason = text(d.reason, 'Motivo', 200);
      await db.runTransaction(async (tx) => {
        const f = await read(tx, 'financings', d.financingId, 'El financiamiento');
        need(f.status !== 'anulado', 'Ya estaba anulado.');
        need(f.installments.every((q) => q.apps.length === 0), 'Tiene abonos aplicados: anule primero esos pagos.');
        const initial = await tx.get(ref('payments', `${d.financingId}_inicial`));
        tx.update(ref('financings', d.financingId), { status: 'anulado', voidReason: reason, voidedBy: actor.name, version: f.version + 1 });
        if (initial.exists) tx.update(ref('payments', `${d.financingId}_inicial`), { status: 'anulado', voidReason: reason, voidedBy: actor.name, voidedAt: now().toISOString() });
        audit(tx, actor, 'financiamiento_anulado', `${actor.name} anuló el financiamiento ${f.item} de ${f.clientName}: ${reason}`,
          { clientId: f.clientId, clientName: f.clientName, financingId: d.financingId, item: f.item, amountCents: f.totalCents });
      });
      return {};
    },

    // ───────── Pagos ─────────
    async registerPayment(actor, d) {
      allow(actor, 'pagos_registrar');
      const paymentId = docId(d.requestId); // la misma solicitud nunca se aplica dos veces
      const interestCents = cents(d.interestCents, 'Interés pagado');
      const capitalCents = cents(d.capitalCents, 'Capital abonado');
      const amountCents = cents(d.amountCents, 'Monto recibido', 1);
      need(interestCents + capitalCents === amountCents, 'Interés más capital debe ser igual al monto recibido.');
      need(isDate(d.date), 'Fecha de pago no válida.');
      const note = String(d.note || '').trim().slice(0, 300);
      const reference = String(d.reference || '').trim().toUpperCase().slice(0, 60);

      return db.runTransaction(async (tx) => {
        const existing = await tx.get(ref('payments', paymentId));
        if (existing.exists) {
          need(existing.data().userId === actor.uid && existing.data().amountCents === amountCents, 'Solicitud repetida.', 409);
          return { paymentId, repeated: true };
        }
        const f = await read(tx, 'financings', d.financingId, 'El financiamiento');
        scope(actor, f);
        need(f.status !== 'anulado', 'El financiamiento está anulado.');
        const s = await settingsIn(tx);
        const today = todayIn(actor.tz, now());
        need(d.date <= today, 'La fecha del pago no puede ser futura.');
        need(d.date >= f.deliveryDate, 'La fecha del pago es anterior a la entrega.');
        need(actor.role === 'superadmin' || d.date >= addDays(today, -s.backdateDays),
          `Solo el superadministrador puede registrar pagos con más de ${s.backdateDays} días de atraso.`, 403, 'forbidden');
        need(d.expectedVersion === f.version,
          'Otra persona registró un movimiento en este crédito. Revise el saldo actualizado y vuelva a guardar.', 409, 'stale');

        const same = await tx.get(db.collection('payments').where('financingId', '==', d.financingId));
        const twin = same.docs.map((x) => x.data()).find((p) => p.type === 'abono' && p.status === 'aplicado' && p.date === d.date && p.amountCents === amountCents);
        need(!twin || d.confirmDuplicate === true,
          twin ? `${twin.userName} ya registró ${money(amountCents)} con esa fecha en este crédito. Confirme solo si es otro pago.` : '', 409, 'possible_duplicate');

        if (reference) {
          const used = await tx.get(db.collection('payments').where('reference', '==', reference));
          // Un cobrador no debe ver datos de clientes que no tiene asignados.
          const other = used.docs.map((x) => x.data()).find((p) => p.status === 'aplicado');
          need(!other || d.confirmDuplicate === true,
            other ? `La referencia ${reference} ya está en un pago de ${money(other.amountCents)}${actor.role === 'cobrador' ? '' : ` de ${other.clientName}`}. Confirme solo si la misma transferencia cubre ambos.` : '',
            409, 'possible_duplicate');
        }

        // 1) capital a las cuotas más antiguas
        const next = structuredClone(f);
        const lines = new Map();
        const line = (q) => {
          if (!lines.has(q.n)) {
            const a = { paymentId, date: d.date, capitalCents: 0, interestCents: 0 };
            q.apps.push(a);
            lines.set(q.n, a);
          }
          return lines.get(q.n);
        };
        let left = capitalCents;
        for (const q of next.installments) {
          const part = Math.min(left, capitalDue(q));
          if (part > 0) { line(q).capitalCents += part; left -= part; }
        }
        need(left === 0, `El capital supera el saldo pendiente (${money(f.capitalPendingCents)}).`);
        // 2) mora según la fecha del pago, 3) interés a la mora más antigua
        const step = accrue(next, today);
        left = interestCents;
        for (const q of step.financing.installments) {
          const part = Math.min(left, moraDue(q));
          if (part <= 0) continue;
          let a = q.apps.find((x) => x.paymentId === paymentId);
          if (!a) { a = { paymentId, date: d.date, capitalCents: 0, interestCents: 0 }; q.apps.push(a); }
          a.interestCents += part;
          left -= part;
        }
        need(left === 0, 'El interés indicado supera la mora pendiente de este crédito.');
        const done = accrue(step.financing, today);
        const events = [...step.events, ...done.events];
        const result = { ...done.financing, version: f.version + 1 };
        const balanceAfterCents = result.capitalPendingCents;
        const applied = result.installments.flatMap((q) => q.apps.filter((a) => a.paymentId === paymentId)
          .map((a) => ({ n: q.n, capitalCents: a.capitalCents, interestCents: a.interestCents })));

        tx.set(ref('financings', d.financingId), result);
        tx.create(ref('payments', paymentId), {
          type: 'abono', status: 'aplicado', date: d.date, clientId: f.clientId, clientName: f.clientName,
          financingId: d.financingId, item: f.item, assignedTo: f.assignedTo, amountCents, interestCents, capitalCents, seq: result.version,
          balanceAfterCents, interestPendingAfterCents: result.moraPendingCents, reference, note, lines: applied,
          userId: actor.uid, userName: actor.name, createdAt: now().toISOString(),
        });
        writeEvents(tx, result, d.financingId, events, actor);
        audit(tx, actor, 'pago_registrado', `${actor.name} registró un abono de ${money(amountCents)} de ${f.clientName} (${f.item})${reference ? ` · Ref. ${reference}` : ''}`,
          { clientId: f.clientId, clientName: f.clientName, financingId: d.financingId, item: f.item, amountCents });
        return { paymentId };
      });
    },

    async voidPayment(actor, d) {
      superOnly(actor);
      const reason = text(d.reason, 'Motivo', 200);
      await db.runTransaction(async (tx) => {
        const p = await read(tx, 'payments', d.paymentId, 'El pago');
        need(p.type === 'abono', 'El abono inicial se anula junto con el financiamiento.');
        need(p.status === 'aplicado', 'El pago ya estaba anulado.');
        const f = await read(tx, 'financings', p.financingId, 'El financiamiento');
        const siblings = await tx.get(db.collection('payments').where('financingId', '==', p.financingId));
        need(!siblings.docs.some((x) => x.data().type === 'abono' && x.data().status === 'aplicado' && x.data().seq > p.seq),
          'Hay abonos registrados después de este en el mismo crédito. Anule primero el más reciente y vuelva a registrar los correctos.');
        const next = structuredClone(f);
        next.installments.forEach((q) => { q.apps = q.apps.filter((a) => a.paymentId !== d.paymentId); });
        const { financing, events } = accrue(next, todayIn(actor.tz, now()));
        tx.set(ref('financings', p.financingId), { ...financing, version: f.version + 1 });
        // Los montos originales no se tocan: solo se marca la anulación.
        tx.update(ref('payments', d.paymentId), { status: 'anulado', voidReason: reason, voidedBy: actor.name, voidedAt: now().toISOString() });
        writeEvents(tx, financing, p.financingId, events, actor);
        audit(tx, actor, 'pago_anulado', `${actor.name} anuló un abono de ${money(p.amountCents)} de ${p.clientName}: ${reason}`,
          { clientId: p.clientId, clientName: p.clientName, financingId: p.financingId, item: p.item, amountCents: p.amountCents });
      });
      return {};
    },

    // ───────── Cobranza y configuración ─────────
    async logMessage(actor, d) {
      allow(actor, 'mensajes');
      await db.runTransaction(async (tx) => {
        const f = await read(tx, 'financings', d.financingId, 'El financiamiento');
        scope(actor, f);
        audit(tx, actor, 'mensaje_generado', `${actor.name} generó un mensaje de cobranza para ${f.clientName}`,
          { clientId: f.clientId, clientName: f.clientName, financingId: d.financingId, item: f.item });
      });
      return {};
    },

    async saveSettings(actor, d) {
      superOnly(actor);
      const int = (v, label, max) => { need(Number.isInteger(v) && v >= 0 && v <= max, `${label}: valor no válido.`); return v; };
      try { new Intl.DateTimeFormat('es', { timeZone: d.timezone }).format(); } catch { fail('Zona horaria no válida.'); }
      const data = {
        businessName: text(d.businessName, 'Nombre del negocio', 80),
        timezone: text(d.timezone, 'Zona horaria', 60),
        countryCode: String(d.countryCode || '').replace(/\D/g, '').slice(0, 4),
        moraRateBp: int(d.moraRateBp, 'Interés por mora', 10000),
        graceDays: int(d.graceDays, 'Días de gracia', 60),
        backdateDays: int(d.backdateDays, 'Días hacia atrás', 365),
        templates: Object.fromEntries(Object.keys(DEFAULT_SETTINGS.templates).map((k) => [k, text(d.templates?.[k], `Plantilla ${k}`, 600)])),
      };
      await db.runTransaction(async (tx) => {
        const old = await settingsIn(tx);
        tx.set(ref('settings', 'main'), data);
        audit(tx, actor, 'configuracion', `${actor.name} modificó la configuración (mora ${old.moraRateBp / 100}% → ${data.moraRateBp / 100}%)`);
      });
      return {};
    },
  };

  async function actorFor(uid, authTime) {
    const snap = await ref('users', uid).get();
    need(snap.exists, 'Cuenta sin acceso al sistema.', 403, 'forbidden');
    const u = snap.data();
    need(u.active && !u.revoked, 'Su cuenta está desactivada.', 403, 'inactive');
    const s = await ref('settings', 'main').get();
    return { ...u, uid, authTime, tz: (s.exists && s.data().timezone) || DEFAULT_SETTINGS.timezone };
  }

  return {
    async run(uid, action, data, authTime) {
      need(Object.hasOwn(actions, action), 'Operación desconocida.', 404);
      const actor = await actorFor(uid, authTime);
      need(!actor.mustChangePassword || action === 'changeOwnPassword' || action === 'session',
        'Debe cambiar su contraseña temporal antes de continuar.', 403, 'must_change_password');
      return actions[action](actor, data || {});
    },

    /** Crea al propietario. Solo funciona mientras no exista ninguno. */
    async bootstrap(d) {
      const email = text(d.email, 'Correo', 120).toLowerCase();
      const name = text(d.name, 'Nombre', 80);
      const username = checkUsername(d.username);
      const password = checkPassword(d.password);
      need(!(await ref('meta', 'owner').get()).exists, 'El sistema ya tiene propietario.', 403, 'forbidden');
      // Nunca se toma una cuenta existente: así no se altera a otros usuarios.
      let created;
      try { created = await auth.createUser({ email, password, displayName: name }); }
      catch { fail('No se pudo crear la cuenta: el correo ya existe o no es válido.'); }
      try {
        await db.runTransaction(async (tx) => {
          need(!(await tx.get(ref('meta', 'owner'))).exists, 'El sistema ya tiene propietario.', 403, 'forbidden');
          need(!(await tx.get(ref('usernames', username))).exists, 'Ese nombre de usuario ya existe.');
          const u = {
            name, email, username, role: 'superadmin', permissions: Object.keys(PERMISSIONS), active: true, revoked: false,
            mustChangePassword: false, createdAt: now().toISOString(), createdBy: null, lastAccessAt: null,
          };
          tx.create(ref('meta', 'owner'), { uid: created.uid });
          tx.create(ref('users', created.uid), u);
          tx.create(ref('usernames', username), { uid: created.uid, email });
          directory(tx, created.uid, u);
          audit(tx, { uid: created.uid, name, tz: DEFAULT_SETTINGS.timezone }, 'propietario_creado', `${name} configuró el sistema`);
        });
      } catch (e) {
        await auth.deleteUser(created.uid);
        throw e;
      }
      return {};
    },

    async emailFor(username) {
      const snap = await ref('usernames', checkUsername(username)).get();
      return snap.exists ? snap.data().email : null;
    },

    /** Tarea diaria: genera la mora pendiente. Se puede repetir sin duplicar. */
    async accrueAll() {
      const s = await ref('settings', 'main').get();
      const tz = (s.exists && s.data().timezone) || DEFAULT_SETTINGS.timezone;
      const actor = { uid: 'sistema', name: 'Sistema', tz };
      const list = await db.collection('financings').where('status', '==', 'activo').get();
      let generated = 0;
      for (const doc of list.docs) {
        // Solo abre transacción en los créditos que realmente tienen mora por generar.
        if (!accrue(doc.data(), todayIn(tz, now())).events.length) continue;
        try {
          await db.runTransaction(async (tx) => {
            const f = await read(tx, 'financings', doc.id, 'El financiamiento');
            const { financing, events } = accrue(f, todayIn(tz, now()));
            if (!events.length) return;
            tx.set(ref('financings', doc.id), { ...financing, version: f.version + 1 });
            writeEvents(tx, financing, doc.id, events, actor);
            generated += events.length;
          });
        } catch (e) {
          console.error('Mora no generada en', doc.id, e);
        }
      }
      return { generated };
    },
  };
}
