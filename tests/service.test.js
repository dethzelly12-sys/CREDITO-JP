import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../server/service.js';
import { memoryFirebase } from './fakes.js';
import { view, dueDates, whatsapp, DEFAULT_SETTINGS } from '../shared/domain.js';

let seq = 0;
const rid = () => 'req_' + String(++seq).padStart(6, '0');

async function setup(today = '2026-01-01') {
  const fb = memoryFirebase();
  const clock = { now: new Date(today + 'T15:00:00Z') };
  const svc = createService({ ...fb, now: () => clock.now });
  await svc.bootstrap({ name: 'Dueña', email: 'due@x.com', username: 'duena', password: 'clave-segura-1' });
  const owner = [...fb.auth.users.keys()][0];
  const run = (uid, a, d) => svc.run(uid, a, d, clock.now / 1000);
  const mkUser = async (name, role, extra = {}) => {
    const { uid } = await run(owner, 'createUser', { name, role, email: name + '@x.com', username: name, password: 'temporal-123', ...extra });
    await run(uid, 'changeOwnPassword', { password: 'definitiva-123' });
    return uid;
  };
  const admin = await mkUser('juan', 'admin');
  const admin2 = await mkUser('maria', 'admin');
  const collector = await mkUser('pedro', 'cobrador');
  const get = (p) => structuredClone(fb.data.get(p)?.value);
  const all = (c) => [...fb.data].filter(([k]) => k.startsWith(c + '/')).map(([, v]) => v.value);
  const go = (d) => { clock.now = new Date(d + 'T15:00:00Z'); };
  const client = async (extra = {}) => (await run(admin, 'createClient', { requestId: rid(), name: 'Ana Pérez', phone: '6000-' + String(1000 + seq), address: 'San Miguelito', ...extra })).clientId;
  const loan = async (clientId, extra = {}) => (await run(admin, 'createFinancing', {
    requestId: rid(), clientId, item: 'Televisor', deliveryDate: '2026-01-01', firstDueDate: '2026-01-15', frequency: 'quincenal',
    totalCents: 50000, downPaymentCents: 10000, installmentCents: 10000, ...extra,
  })).financingId;
  const pay = (uid, fid, capitalCents, interestCents = 0, extra = {}) => run(uid, 'registerPayment', {
    requestId: rid(), financingId: fid, capitalCents, interestCents, amountCents: capitalCents + interestCents,
    date: clock.now.toISOString().slice(0, 10), expectedVersion: get('financings/' + fid).version, ...extra,
  });
  return { fb, svc, run, owner, admin, admin2, collector, get, all, go, client, loan, pay };
}

test('solo existe un propietario', async () => {
  const t = await setup();
  await assert.rejects(t.svc.bootstrap({ name: 'X', email: 'x@x.com', username: 'otro', password: '12345678' }), /ya tiene propietario/);
});

test('roles: nadie escala privilegios', async () => {
  const t = await setup();
  const base = { name: 'Z', email: 'z@x.com', username: 'zeta', password: '12345678' };
  await assert.rejects(t.run(t.admin, 'createUser', { ...base, role: 'admin' }), /Solo el superadministrador/);
  await assert.rejects(t.run(t.admin, 'createUser', { ...base, role: 'superadmin' }), /Solo el superadministrador/);
  await assert.rejects(t.run(t.admin, 'transferOwnership', { uid: t.admin2 }), /Solo el superadministrador/);
  await assert.rejects(t.run(t.owner, 'createUser', { ...base, role: 'dios' }), /Rol no permitido/);
  await assert.rejects(t.run(t.admin, 'updateUser', { uid: t.admin, ...base, role: 'admin' }), /Solo el superadministrador/);
  await assert.rejects(t.run(t.admin, 'saveSettings', DEFAULT_SETTINGS), /Solo el superadministrador/);
  await assert.rejects(t.run(t.admin, 'voidPayment', { paymentId: 'abcdefg', reason: 'x' }), /Solo el superadministrador/);
  await assert.rejects(t.run(t.admin, 'deleteClient', {}), /desconocida/);
  await assert.rejects(t.run(t.admin, 'toString', {}), /desconocida/);
  await t.run(t.owner, 'updateUser', { uid: t.collector, name: 'pedro', email: 'pedro@x.com', username: 'pedro', role: 'cobrador', permissions: ['clientes_crear', 'pagos_registrar'] });
  assert.deepEqual(t.get('users/' + t.collector).permissions, ['pagos_registrar']);
});

test('permisos personalizados, desactivación, contraseña temporal y revocación', async () => {
  const t = await setup();
  await t.run(t.owner, 'updateUser', { uid: t.admin2, name: 'maria', email: 'maria@x.com', username: 'maria', role: 'admin', permissions: [] });
  await assert.rejects(t.run(t.admin2, 'createClient', { requestId: rid(), name: 'a', phone: '60001111', address: 'b' }), /permiso/);
  await t.run(t.owner, 'setUserActive', { uid: t.admin, active: false });
  await assert.rejects(t.run(t.admin, 'session'), /desactivada/);
  assert.equal(t.fb.auth.users.get(t.admin).disabled, true);
  await t.run(t.owner, 'setUserActive', { uid: t.admin, active: true });
  await t.run(t.admin, 'session');
  await t.run(t.owner, 'resetPassword', { uid: t.admin, password: 'nueva-temporal' });
  await assert.rejects(t.run(t.admin, 'logMessage', {}), /contraseña temporal/);
  await t.run(t.owner, 'revokeUser', { uid: t.admin });
  await assert.rejects(t.run(t.admin, 'session'), /desactivada/);
  assert.ok(t.get('users/' + t.admin), 'el registro se conserva');
  assert.ok(t.all('audit').some((a) => a.type === 'acceso_revocado'));
});

test('clientes: sin perfiles duplicados; varios financiamientos en un expediente', async () => {
  const t = await setup();
  const c = await t.client({ phone: '6111-2222' });
  await assert.rejects(t.run(t.admin2, 'createClient', { requestId: rid(), name: 'Ana P', phone: '61112222', address: 'x' }), /ya pertenece/);
  await t.loan(c);
  await t.loan(c, { item: 'Nevera' });
  assert.equal(t.all('financings').filter((f) => f.clientId === c).length, 2);
  assert.equal(t.all('clients').length, 1);
});

test('calendario quincenal y mensual', () => {
  assert.deepEqual(dueDates('2026-01-30', 'quincenal', 4), ['2026-01-30', '2026-02-15', '2026-02-28', '2026-03-15']);
  assert.deepEqual(dueDates('2026-01-31', 'mensual', 3), ['2026-01-31', '2026-02-28', '2026-03-31']);
});

test('quincenal exige que la primera cuota sea 15 o 30', async () => {
  const t = await setup();
  const c = await t.client();
  await assert.rejects(t.loan(c, { firstDueDate: '2026-01-02' }), /15 o 30/);
});

test('mora 10% una sola vez por cuota', async () => {
  const t = await setup();
  const f = await t.loan(await t.client());
  t.go('2026-01-15');
  assert.equal((await t.svc.accrueAll()).generated, 0, 'el día del vencimiento aún no hay mora');
  t.go('2026-01-16');
  assert.equal((await t.svc.accrueAll()).generated, 1);
  assert.equal((await t.svc.accrueAll()).generated, 0);
  t.go('2026-03-05');
  await t.svc.accrueAll();
  await t.svc.accrueAll();
  const fin = t.get('financings/' + f);
  assert.deepEqual(fin.installments.map((q) => q.moraCents), [1000, 1000, 1000, 1000]);
  assert.equal(t.all('events').length, 4);
  assert.equal(view(view(fin, '2026-03-05'), '2026-03-05').moraPendingCents, 4000);
});

test('pagos: respeta la distribución indicada y actualiza saldos', async () => {
  const t = await setup();
  const f = await t.loan(await t.client());
  t.go('2026-01-20');
  await t.pay(t.admin, f, 5000, 0);
  let fin = t.get('financings/' + f);
  assert.equal(fin.capitalPendingCents, 35000);
  assert.equal(fin.moraPendingCents, 1000, 'nada se desvía a interés por su cuenta');
  await t.pay(t.admin2, f, 5000, 1000);
  fin = t.get('financings/' + f);
  assert.equal(fin.capitalPendingCents, 30000);
  assert.equal(fin.moraPendingCents, 0);
  assert.equal(fin.moraPaidCents, 1000);
  await assert.rejects(t.pay(t.admin, f, 100, 500), /supera la mora/);
  await assert.rejects(t.pay(t.admin, f, 40000, 0), /supera el saldo/);
  await assert.rejects(t.run(t.admin, 'registerPayment', { requestId: rid(), financingId: f, capitalCents: 100, interestCents: 0, amountCents: 200, date: '2026-01-20', expectedVersion: fin.version }), /igual al monto/);
});

test('dos administradores a la vez: solo entra un pago', async () => {
  const t = await setup();
  const f = await t.loan(await t.client());
  const results = await Promise.allSettled([t.pay(t.admin, f, 10000), t.pay(t.admin2, f, 10000)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(results.find((r) => r.status === 'rejected').reason.message, /Otra persona/);
  assert.equal(t.get('financings/' + f).capitalPendingCents, 30000);
  await assert.rejects(t.pay(t.admin2, f, 10000), /ya registró/);
  await t.pay(t.admin2, f, 10000, 0, { confirmDuplicate: true });
  assert.equal(t.get('financings/' + f).capitalPendingCents, 20000);
});

test('doble clic: la misma solicitud se aplica una vez', async () => {
  const t = await setup();
  const f = await t.loan(await t.client());
  const req = { requestId: rid(), financingId: f, capitalCents: 10000, interestCents: 0, amountCents: 10000, date: '2026-01-01', expectedVersion: 1 };
  await Promise.all([t.run(t.admin, 'registerPayment', req), t.run(t.admin, 'registerPayment', req)]);
  assert.equal(t.get('financings/' + f).capitalPendingCents, 30000);
  assert.equal(t.all('payments').filter((p) => p.type === 'abono').length, 1);
});

test('pago con fecha anterior anula mora no cobrada; límite para administradores', async () => {
  const t = await setup();
  const f = await t.loan(await t.client());
  t.go('2026-01-17');
  await t.svc.accrueAll();
  await t.pay(t.admin, f, 10000, 0, { date: '2026-01-15' });
  assert.equal(t.get('financings/' + f).moraPendingCents, 0);
  assert.ok(t.all('events').some((e) => e.type === 'mora_anulada'));
  await assert.rejects(t.pay(t.admin, f, 100, 0, { date: '2026-01-02' }), /Solo el superadministrador/);
  await assert.rejects(t.pay(t.admin, f, 100, 0, { date: '2026-02-01' }), /futura/);
});

test('anular un pago restituye saldo y mora sin borrar el registro', async () => {
  const t = await setup();
  const f = await t.loan(await t.client());
  const { paymentId } = await t.pay(t.admin, f, 10000);
  t.go('2026-01-20');
  await t.run(t.owner, 'voidPayment', { paymentId, reason: 'digitado por error' });
  const fin = t.get('financings/' + f);
  assert.equal(fin.capitalPendingCents, 40000);
  assert.equal(fin.moraPendingCents, 1000);
  assert.equal(t.get('payments/' + paymentId).amountCents, 10000);
  assert.equal(t.get('payments/' + paymentId).status, 'anulado');
  await assert.rejects(t.run(t.owner, 'voidPayment', { paymentId, reason: 'x' }), /ya estaba/);
});

test('anulación solo desde el abono más reciente', async () => {
  const t = await setup();
  const f = await t.loan(await t.client());
  const first = await t.pay(t.admin, f, 10000);
  const second = await t.pay(t.admin, f, 10000, 0, { confirmDuplicate: true });
  await assert.rejects(t.run(t.owner, 'voidPayment', { paymentId: first.paymentId, reason: 'x' }), /más reciente/);
  await t.run(t.owner, 'voidPayment', { paymentId: second.paymentId, reason: 'duplicado' });
  t.go('2026-01-20');
  await t.svc.accrueAll();
  assert.equal(t.get('financings/' + f).moraPendingCents, 0);
});

test('abono inicial: exige permiso de pagos y respeta fechas', async () => {
  const t = await setup('2026-03-01');
  const c = await t.client();
  await assert.rejects(t.loan(c), /más de 3 días/);
  await assert.rejects(t.loan(c, { deliveryDate: '2026-04-01', firstDueDate: '2026-04-15' }), /futura/);
  await t.run(t.owner, 'updateUser', { uid: t.admin, name: 'juan', email: 'juan@x.com', username: 'juan', role: 'admin', permissions: ['financiamientos_crear', 'clientes_crear'] });
  await assert.rejects(t.loan(c, { deliveryDate: '2026-03-01', firstDueDate: '2026-03-15' }), /permiso/);
});

test('cambiar teléfono libera el anterior; el historial conserva el nombre', async () => {
  const t = await setup();
  const c = await t.client({ phone: '6111-0000' });
  const f = await t.loan(c);
  await t.run(t.admin, 'updateClient', { clientId: c, name: 'Ana Gómez', phone: '6222-0000', address: 'x', assignedTo: '' });
  assert.equal(t.get('financings/' + f).clientName, 'Ana Gómez');
  assert.equal(t.get(`payments/${f}_inicial`).clientName, 'Ana Pérez');
  await t.client({ phone: '6111-0000' });
});

test('mora sobre la letra, no sobre el saldo: letra de $35 genera $3.50', async () => {
  const t = await setup();
  const f = await t.loan(await t.client(), { totalCents: 35000, downPaymentCents: 0, installmentCents: 3500 });
  t.go('2026-01-16');
  await t.svc.accrueAll();
  assert.equal(t.get('financings/' + f).moraPendingCents, 350);
});

test('referencia bancaria: se guarda y avisa si se repite', async () => {
  const t = await setup();
  const c = await t.client();
  const a = await t.loan(c);
  const b = await t.loan(c, { item: 'Nevera' });
  const { paymentId } = await t.pay(t.admin, a, 3500, 0, { reference: ' ach-123 ', note: 'Transferencia' });
  assert.equal(t.get('payments/' + paymentId).reference, 'ACH-123');
  assert.equal(t.get('payments/' + paymentId).note, 'Transferencia');
  await assert.rejects(t.pay(t.admin2, b, 2000, 0, { reference: 'ACH-123' }), /ya está en un pago/);
  await t.pay(t.admin2, b, 2000, 0, { reference: 'ACH-123', confirmDuplicate: true });
});

test('cobrador: solo clientes asignados', async () => {
  const t = await setup();
  const own = await t.loan(await t.client({ assignedTo: t.collector }));
  const other = await t.loan(await t.client());
  await t.pay(t.collector, own, 10000);
  await assert.rejects(t.pay(t.collector, other, 10000), /no está asignado/);
  await assert.rejects(t.run(t.collector, 'logMessage', { financingId: other }), /no está asignado/);
  await assert.rejects(t.run(t.collector, 'createFinancing', {}), /permiso/);
});

test('reasignar cobrador mueve todo el expediente', async () => {
  const t = await setup();
  const c = await t.client();
  const f = await t.loan(c);
  const client = t.get('clients/' + c);
  await t.run(t.admin, 'updateClient', { ...client, clientId: c, assignedTo: t.collector });
  assert.equal(t.get('financings/' + f).assignedTo, t.collector);
  assert.equal(t.get(`payments/${f}_inicial`).assignedTo, t.collector);
});

test('auditoría identifica quién, cuándo y cuánto', async () => {
  const t = await setup();
  const f = await t.loan(await t.client());
  await t.pay(t.admin, f, 5000);
  const a = t.all('audit').find((x) => x.type === 'pago_registrado');
  assert.equal(a.userId, t.admin);
  assert.equal(a.userName, 'juan');
  assert.equal(a.amountCents, 5000);
  assert.equal(a.financingId, f);
  assert.equal(a.date, '2026-01-01');
  assert.equal(a.time, '10:00:00');
  assert.equal(a.clientName, 'Ana Pérez');
});

test('mensaje de WhatsApp con los datos requeridos', async () => {
  const t = await setup();
  const c = await t.client({ phone: '6123-4567' });
  const f = await t.loan(c);
  const m = whatsapp('atrasada', t.get('clients/' + c), view(t.get('financings/' + f), '2026-01-20'), DEFAULT_SETTINGS);
  for (const part of ['Ana Pérez', 'Televisor', '1 de 4', '$100.00', '15/01/2026', '$410.00']) assert.ok(m.text.includes(part), part);
  assert.ok(m.url.startsWith('https://wa.me/50761234567?text='));
});

async function twoOwners() {
  const t = await setup();
  const { uid } = await t.run(t.owner, 'createUser', { name: 'sofia', role: 'superadmin', email: 'sofia@x.com', username: 'sofia', password: 'temporal-123' });
  await t.run(uid, 'changeOwnPassword', { password: 'definitiva-123' });
  const activeOwners = () => t.all('users').filter((u) => u.role === 'superadmin' && u.active && !u.revoked);
  return { ...t, owner2: uid, activeOwners };
}
const edit = (uid, name, role) => ({ uid, name, email: name + '@x.com', username: name, role });

test('varios superadministradores con el mismo control total', async () => {
  const t = await twoOwners();
  assert.equal(t.activeOwners().length, 2);
  await t.run(t.owner2, 'createUser', { name: 'Leo', role: 'admin', email: 'leo@x.com', username: 'leo', password: '12345678' });
  await t.run(t.owner2, 'setUserActive', { uid: t.owner, active: false });
  await assert.rejects(t.run(t.owner, 'session'), /desactivada/);
  assert.equal(t.fb.auth.users.get(t.owner).disabled, true);
  await t.run(t.owner2, 'setUserActive', { uid: t.owner, active: true });
  assert.equal(t.fb.auth.users.get(t.owner).disabled, false);
  await t.run(t.owner2, 'revokeUser', { uid: t.owner });
  await t.run(t.owner2, 'saveSettings', DEFAULT_SETTINGS);
  assert.equal(t.activeOwners().length, 1);
});

test('nadie puede quitarse a sí mismo el control', async () => {
  const t = await setup();
  await assert.rejects(t.run(t.owner, 'setUserActive', { uid: t.owner, active: false }), /propia cuenta/);
  await assert.rejects(t.run(t.owner, 'revokeUser', { uid: t.owner }), /propia cuenta/);
  await assert.rejects(t.run(t.owner, 'updateUser', edit(t.owner, 'duena', 'admin')), /propia cuenta/);
  await assert.rejects(t.run(t.owner, 'resetPassword', { uid: t.owner, password: '12345678' }), /Configuración/);
});

test('dos propietarios a la vez: nunca quedan cero', async () => {
  const attacks = {
    desactivar: (t, by, to) => t.run(by, 'setUserActive', { uid: to, active: false }),
    revocar: (t, by, to) => t.run(by, 'revokeUser', { uid: to }),
    degradar: (t, by, to) => t.run(by, 'updateUser', edit(to, to === t.owner ? 'duena' : 'sofia', 'admin')),
    restablecer: (t, by, to) => t.run(by, 'resetPassword', { uid: to, password: 'otra-clave-1' }),
  };
  for (const [a, first] of Object.entries(attacks)) {
    for (const [b, second] of Object.entries(attacks)) {
      const t = await twoOwners();
      const r = await Promise.allSettled([first(t, t.owner, t.owner2), second(t, t.owner2, t.owner)]);
      assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1, a + ' / ' + b);
      assert.ok(t.activeOwners().some((u) => !u.mustChangePassword), a + ' / ' + b);
    }
  }
});

test('acciones sobre propietarios exigen contraseña reciente (verificado en el servidor)', async () => {
  const t = await twoOwners();
  const old = (a, d) => t.svc.run(t.owner, a, d, 0);
  for (const [action, data] of [
    ['createUser', { name: 'X', role: 'superadmin', email: 'q@x.com', username: 'qqq', password: '12345678' }],
    ['updateUser', edit(t.admin, 'juan', 'superadmin')],
    ['updateUser', edit(t.owner2, 'sofia', 'admin')],
    ['setUserActive', { uid: t.owner2, active: false }],
    ['revokeUser', { uid: t.owner2 }],
    ['resetPassword', { uid: t.owner2, password: '12345678' }],
    ['transferOwnership', { uid: t.admin, after: 'admin', confirmation: 'TRANSFERIR' }],
  ]) await assert.rejects(old(action, data), (e) => e.code === 'reauth', action);
  assert.equal(t.activeOwners().length, 2);
});

test('transferir propiedad', async () => {
  const t = await setup();
  const send = (uid, extra = {}) => t.run(t.owner, 'transferOwnership', { uid, after: 'inactive', confirmation: 'TRANSFERIR', ...extra });
  await assert.rejects(send(t.admin, { confirmation: 'si' }), /TRANSFERIR/);
  await assert.rejects(send(t.collector), /administrador activo/);
  await assert.rejects(send(t.owner), /otra persona/);
  await send(t.admin);
  assert.equal(t.get('users/' + t.admin).role, 'superadmin');
  assert.equal(t.get('users/' + t.owner).active, false);
  assert.equal(t.fb.auth.users.get(t.owner).disabled, true);
  await assert.rejects(t.run(t.owner, 'saveSettings', DEFAULT_SETTINGS), /desactivada/);
  await t.run(t.admin, 'saveSettings', DEFAULT_SETTINGS);
  const log = t.all('audit').find((a) => a.type === 'propiedad_transferida');
  assert.deepEqual([log.userId, log.targetUserId, log.date, log.time], [t.owner, t.admin, '2026-01-01', '10:00:00']);
});

test('transferir quedando como administrador; heredero sin contraseña propia no sirve', async () => {
  const t = await setup();
  const { uid } = await t.run(t.owner, 'createUser', { name: 'Nuevo', role: 'admin', email: 'n@x.com', username: 'nuevo', password: '12345678' });
  const data = { after: 'admin', confirmation: 'TRANSFERIR' };
  await assert.rejects(t.run(t.owner, 'transferOwnership', { uid, ...data }), /crear su contraseña/);
  await t.run(t.owner, 'transferOwnership', { uid: t.admin, ...data });
  assert.equal(t.get('users/' + t.owner).role, 'admin');
  await assert.rejects(t.run(t.owner, 'saveSettings', DEFAULT_SETTINGS), /Solo el superadministrador/);
});

test('la gestión de propietarios no toca datos financieros', async () => {
  const t = await twoOwners();
  const f = await t.loan(await t.client());
  await t.pay(t.admin, f, 5000);
  const snapshot = () => JSON.stringify(['clients', 'financings', 'payments', 'events'].map((c) => t.all(c)));
  const before = snapshot();
  await t.run(t.owner, 'transferOwnership', { uid: t.admin, after: 'inactive', confirmation: 'TRANSFERIR' });
  await t.run(t.owner2, 'revokeUser', { uid: t.owner });
  assert.equal(snapshot(), before);
});
