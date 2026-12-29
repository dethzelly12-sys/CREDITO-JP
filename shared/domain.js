// Reglas de negocio compartidas por el servidor y el navegador.
// El dinero se maneja en centavos (enteros) y las fechas como 'AAAA-MM-DD'.

export const toCents = (v) => {
  const s = String(v ?? '').trim().replace(',', '.');
  if (s === '') return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(Number(s) * 100);
};
export const money = (c) => '$' + ((c || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const todayIn = (tz = 'America/Panama', now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(s)) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const addDays = (s, n) => {
  const d = new Date(s + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const ymd = (y, m, d) => {
  const base = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  base.setUTCDate(Math.min(d, last));
  return base.toISOString().slice(0, 10);
};
export const fmtDate = (s) => (s ? s.split('-').reverse().join('/') : '');

export const FREQUENCIES = {
  semanal: 'Semanal',
  cada15: 'Cada 15 días',
  quincenal: 'Quincenal (15 y 30)',
  mensual: 'Mensual',
};

/** Para "Quincenal (15 y 30)" la primera cuota debe caer en día 15 o 30 (fin de febrero). */
export function isQuincenaDay(s) {
  const d = Number(s.slice(8));
  return d === 15 || d === 30 || (s.slice(5, 7) === '02' && addDays(s, 1).slice(8) === '01');
}

export function dueDates(first, frequency, count) {
  const [y, m, d] = first.split('-').map(Number);
  const out = [];
  if (frequency === 'quincenal') {
    let year = y, month = m - 1, half = d <= 15 ? 0 : 1;
    out.push(first);
    while (out.length < count) {
      if (half === 0) half = 1; else { half = 0; month += 1; }
      out.push(ymd(year, month, half === 0 ? 15 : 30));
    }
    return out;
  }
  for (let i = 0; i < count; i++) {
    if (frequency === 'semanal') out.push(addDays(first, 7 * i));
    else if (frequency === 'cada15') out.push(addDays(first, 15 * i));
    else out.push(ymd(y, m - 1 + i, d));
  }
  return out;
}

export function buildSchedule({ financedCents, installmentCents, firstDueDate, frequency }) {
  const count = Math.ceil(financedCents / installmentCents);
  return dueDates(firstDueDate, frequency, count).map((dueDate, i) => ({
    n: i + 1,
    dueDate,
    amountCents: i === count - 1 ? financedCents - installmentCents * (count - 1) : installmentCents,
    moraCents: 0,
    moraSeq: 0,
    apps: [], // abonos aplicados: { paymentId, date, capitalCents, interestCents }
  }));
}

export const capitalPaid = (q) => q.apps.reduce((s, a) => s + a.capitalCents, 0);
export const interestPaid = (q) => q.apps.reduce((s, a) => s + a.interestCents, 0);
export const capitalDue = (q) => q.amountCents - capitalPaid(q);
export const moraDue = (q) => q.moraCents - interestPaid(q);

/**
 * Genera (una sola vez por cuota) la mora que corresponda a la fecha `today`.
 * Es idempotente: ejecutarla muchas veces no duplica intereses.
 * Si un pago con fecha anterior demuestra que la cuota se pagó a tiempo,
 * anula la mora que todavía no se haya cobrado.
 */
export function accrue(financing, today) {
  const f = structuredClone(financing);
  const events = [];
  if (f.status === 'anulado') return { financing: f, events };
  for (const q of f.installments) {
    const limit = addDays(q.dueDate, f.graceDays || 0);
    const onTime = q.apps.filter((a) => a.date <= limit).reduce((s, a) => s + a.capitalCents, 0);
    const late = today > limit && onTime < q.amountCents && !(f.moraFrom && q.dueDate < f.moraFrom);
    if (late && !q.moraCents) {
      const cents = Math.round((q.amountCents * f.moraRateBp) / 10000);
      if (cents > 0) {
        q.moraCents = cents;
        q.moraSeq += 1;
        events.push({ type: 'mora_generada', n: q.n, seq: q.moraSeq, cents, date: addDays(limit, 1) });
      }
    } else if (!late && q.moraCents && interestPaid(q) === 0) {
      events.push({ type: 'mora_anulada', n: q.n, seq: q.moraSeq, cents: q.moraCents, date: today });
      q.moraCents = 0;
    }
  }
  Object.assign(f, summarize(f));
  return { financing: f, events };
}

export function summarize(f) {
  const sum = (fn) => f.installments.reduce((s, q) => s + fn(q), 0);
  const capitalPendingCents = sum(capitalDue);
  const moraGeneratedCents = sum((q) => q.moraCents);
  const moraPaidCents = sum(interestPaid);
  const moraPendingCents = moraGeneratedCents - moraPaidCents;
  const status = f.status === 'anulado' ? 'anulado' : capitalPendingCents + moraPendingCents === 0 ? 'pagado' : 'activo';
  return {
    capitalPaidCents: f.downPaymentCents + sum(capitalPaid),
    capitalPendingCents, moraGeneratedCents, moraPaidCents, moraPendingCents, status,
  };
}

/** Estado visible a una fecha: al_dia | atrasado | pagado | anulado. */
export function view(financing, today) {
  const f = accrue(financing, today).financing;
  const overdue = f.installments.filter((q) => q.dueDate < today && capitalDue(q) + moraDue(q) > 0);
  const next = f.installments.find((q) => capitalDue(q) > 0);
  const state = f.status === 'anulado' || f.status === 'pagado' ? f.status : overdue.length ? 'atrasado' : 'al_dia';
  return { ...f, state, overdue, next };
}

export const PERMISSIONS = {
  clientes_crear: 'Registrar clientes',
  clientes_editar: 'Editar y desactivar clientes',
  financiamientos_crear: 'Crear financiamientos',
  pagos_registrar: 'Registrar abonos',
  mensajes: 'Generar mensajes de cobranza',
  reportes: 'Consultar y exportar reportes',
};
export const ROLES = { superadmin: 'Superadministrador', admin: 'Administrador', cobrador: 'Cobrador' };
export const ROLE_DEFAULTS = {
  superadmin: Object.keys(PERMISSIONS),
  admin: Object.keys(PERMISSIONS),
  cobrador: ['pagos_registrar', 'mensajes'],
};
// Un cobrador nunca recibe permisos fuera de esta lista.
export const ROLE_ALLOWED = { superadmin: Object.keys(PERMISSIONS), admin: Object.keys(PERMISSIONS), cobrador: ['pagos_registrar', 'mensajes'] };
export const can = (user, perm) => !!user?.active && (user.role === 'superadmin' || (user.permissions || []).includes(perm));

export const DEFAULT_SETTINGS = {
  businessName: 'Mi Negocio',
  timezone: 'America/Panama',
  countryCode: '507',
  moraRateBp: 1000,
  graceDays: 0,
  backdateDays: 3,
  templates: {
    recordatorio: 'Hola {cliente}, le recordamos su cuota {cuota} de {articulo} por {monto}, con fecha de pago {fecha}. Saldo pendiente: {saldo}. Gracias. {negocio}',
    vencimiento: 'Hola {cliente}, su cuota {cuota} de {articulo} por {monto} vence el {fecha}. Saldo pendiente: {saldo}. {negocio}',
    atrasada: 'Hola {cliente}, su cuota {cuota} de {articulo} por {monto}, con fecha de pago {fecha}, está atrasada. Interés por mora pendiente: {mora}. Saldo pendiente: {saldo}. {negocio}',
    saldo: 'Hola {cliente}, el saldo pendiente de {articulo} es {saldo}. Próxima cuota: {cuota}, por {monto}, con fecha de pago {fecha}. {negocio}',
  },
};
export const TEMPLATE_NAMES = {
  recordatorio: 'Recordatorio de pago', vencimiento: 'Aviso de vencimiento',
  atrasada: 'Cuota atrasada', saldo: 'Saldo pendiente',
};

/** Mensaje y enlace de WhatsApp. `f` debe venir de view(). Devuelve null si no hay cuota aplicable. */
export function whatsapp(type, client, f, settings) {
  const q = type === 'atrasada' ? f.overdue[0] : type === 'saldo' || type === 'vencimiento' ? f.next : f.overdue[0] || f.next;
  if (!q || f.state === 'anulado' || f.state === 'pagado') return null;
  const data = {
    cliente: client.name, articulo: f.item, cuota: `${q.n} de ${f.installments.length}`,
    monto: money(capitalDue(q)), fecha: fmtDate(q.dueDate),
    saldo: money(f.capitalPendingCents + f.moraPendingCents), mora: money(f.moraPendingCents),
    negocio: settings.businessName,
  };
  const text = settings.templates[type].replace(/\{(\w+)\}/g, (m, k) => data[k] ?? m);
  let phone = String(client.phone || '').replace(/\D/g, '');
  if (phone.length <= 8) phone = settings.countryCode + phone;
  return { text, url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}` };
}
