import { useState } from 'react';
import { addDays, fmtDate, money } from '../../shared/domain.js';
import { useApp, Table, Title, Cash, Stat, Input, Select } from '../ui.jsx';
import { exportExcel, exportPdf } from '../export.js';

const PERIODS = [['dia', 'Día'], ['semana', 'Semana'], ['quincena', 'Quincena'], ['mes', 'Mes'], ['rango', 'Rango libre']];

export function range(period, ref, from, to) {
  if (period === 'dia') return [ref, ref];
  if (period === 'semana') {
    const monday = addDays(ref, -((new Date(ref + 'T00:00:00Z').getUTCDay() + 6) % 7));
    return [monday, addDays(monday, 6)];
  }
  const month = ref.slice(0, 8);
  const [y, m] = ref.split('-').map(Number);
  const last = month + String(new Date(Date.UTC(y, m, 0)).getUTCDate());
  if (period === 'quincena') return Number(ref.slice(8)) <= 15 ? [month + '01', month + '15'] : [month + '16', last];
  if (period === 'mes') return [month + '01', last];
  return [from || '0000-01-01', to || '9999-12-31'];
}

export default function Reports() {
  const { payments, fins, clients, directory, today, settings } = useApp();
  const [q, setQ] = useState({ period: 'mes', ref: today, from: today, to: today, client: '', user: '' });
  const set = (k) => (v) => setQ((s) => ({ ...s, [k]: v }));
  const [from, to] = range(q.period, q.ref || today, q.from, q.to);

  const pays = payments.filter((p) => p.status === 'aplicado' && p.date >= from && p.date <= to
    && (!q.client || p.clientId === q.client) && (!q.user || p.userId === q.user))
    .sort((a, b) => a.date.localeCompare(b.date));
  // Los saldos son los actuales; el filtro de administrador se aplica a quien creó el crédito.
  const pending = fins.filter((f) => f.status !== 'anulado' && f.status !== 'pagado'
    && (!q.client || f.clientId === q.client) && (!q.user || f.createdBy === q.user));
  const sum = (l, fn) => l.reduce((s, x) => s + fn(x), 0);
  const group = (key, name) => Object.values(pays.reduce((m, p) => {
    const g = (m[p[key]] ||= { id: p[key], name: p[name], count: 0, capital: 0, interest: 0, total: 0 });
    g.count += 1; g.capital += p.capitalCents; g.interest += p.interestCents; g.total += p.amountCents;
    return m;
  }, {})).sort((a, b) => b.total - a.total);
  const byUser = group('userId', 'userName');
  const byClient = group('clientId', 'clientName');

  const totals = [
    ['Total recaudado', sum(pays, (p) => p.amountCents)],
    ['Capital recuperado', sum(pays, (p) => p.capitalCents)],
    ['Intereses cobrados', sum(pays, (p) => p.interestCents)],
    ['Capital pendiente (hoy)', sum(pending, (f) => f.capitalPendingCents)],
    ['Intereses pendientes (hoy)', sum(pending, (f) => f.moraPendingCents)],
  ];
  const groupRows = (l) => l.map((g) => [g.name, g.count, g.capital, g.interest, g.total]);
  const sections = () => [
    { title: 'Resumen', head: ['Concepto', 'Monto'], rows: totals, money: [1] },
    { title: 'Pagos', head: ['Fecha', 'Cliente', 'Artículo', 'Recibido', 'Capital', 'Interés', 'Registró', 'Referencia', 'Observaciones'], rows: pays.map((p) => [fmtDate(p.date), p.clientName, p.item, p.amountCents, p.capitalCents, p.interestCents, p.userName, p.reference || '', p.note || '']), money: [3, 4, 5] },
    { title: 'Por administrador', head: ['Administrador', 'Pagos', 'Capital', 'Interés', 'Total'], rows: groupRows(byUser), money: [2, 3, 4] },
    { title: 'Por cliente', head: ['Cliente', 'Pagos', 'Capital', 'Interés', 'Total'], rows: groupRows(byClient), money: [2, 3, 4] },
    { title: 'Saldos pendientes', head: ['Cliente', 'Artículo', 'Capital', 'Interés', 'Total'], rows: pending.map((f) => [f.clientName, f.item, f.capitalPendingCents, f.moraPendingCents, f.capitalPendingCents + f.moraPendingCents]), money: [2, 3, 4] },
  ];
  const period = q.period === 'rango' && (!q.from || !q.to) ? 'Todo el historial' : `${fmtDate(from)} al ${fmtDate(to)}`;
  const run = (fn) => fn().catch((e) => alert('No se pudo exportar: ' + e.message));
  const file = `Reporte ${from} a ${to}`;
  const groupCols = (label) => [[label, (g) => g.name], ['Pagos', (g) => g.count, 'num'], ['Capital', (g) => <Cash c={g.capital} />, 'num'], ['Interés', (g) => <Cash c={g.interest} />, 'num'], ['Total', (g) => <Cash c={g.total} />, 'num']];

  return (
    <>
      <Title actions={<>
        <button className="secondary" onClick={() => run(() => exportExcel(file, sections()))}>Exportar Excel</button>
        <button onClick={() => run(() => exportPdf(`${settings.businessName} · Reporte`, `Periodo: ${period}`, sections()))}>Exportar PDF</button>
      </>}>Reportes</Title>
      <div className="filters card">
        <Select label="Periodo" value={q.period} onChange={set('period')} options={PERIODS} />
        {q.period === 'rango'
          ? <><Input label="Desde" type="date" value={q.from} onChange={set('from')} required={false} /><Input label="Hasta" type="date" value={q.to} onChange={set('to')} required={false} /></>
          : <Input label="Fecha de referencia" type="date" value={q.ref} onChange={set('ref')} />}
        <Select label="Cliente" value={q.client} onChange={set('client')} options={[['', 'Todos'], ...clients.map((c) => [c.id, c.name])]} />
        <Select label="Administrador" value={q.user} onChange={set('user')} options={[['', 'Todos'], ...directory.map((u) => [u.id, u.name])]} />
      </div>
      <p className="muted">Periodo: {period}</p>
      <div className="stats">{totals.map(([l, v]) => <Stat key={l} label={l} value={money(v)} />)}</div>
      <section className="card"><h3>Por administrador</h3><Table rows={byUser} columns={groupCols('Administrador')} /></section>
      <section className="card"><h3>Por cliente</h3><Table rows={byClient} columns={groupCols('Cliente')} /></section>
      <section className="card"><h3>Saldos pendientes</h3><Table rows={pending} columns={[
        ['Cliente', (f) => f.clientName], ['Artículo', (f) => f.item],
        ['Capital', (f) => <Cash c={f.capitalPendingCents} />, 'num'], ['Interés', (f) => <Cash c={f.moraPendingCents} />, 'num'],
      ]} /></section>
    </>
  );
}
