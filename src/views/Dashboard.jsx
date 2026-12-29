import { useState } from 'react';
import { addDays, capitalDue, fmtDate, money, interestPaid } from '../../shared/domain.js';
import { useApp, Stat, Table, Title, Cash, Badge, Input, Select } from '../ui.jsx';
import { FinancingDetail } from './shared.jsx';

export default function Dashboard() {
  const { clients, fins, payments, today, directory, me } = useApp();
  const [q, setQ] = useState({ client: '', item: '', user: '', state: '', from: '', to: '' });
  const set = (k) => (v) => setQ((s) => ({ ...s, [k]: v }));
  const [open, setOpen] = useState(null);

  const live = fins.filter((f) => f.status !== 'anulado');
  const paid = payments.filter((p) => p.status === 'aplicado');
  const sum = (list, fn) => list.reduce((s, x) => s + fn(x), 0);
  const lateClients = new Set(live.filter((f) => f.state === 'atrasado').map((f) => f.clientId));
  const owing = new Set(live.filter((f) => f.state !== 'pagado').map((f) => f.clientId));
  const todayPays = paid.filter((p) => p.date === today);
  const soon = live.flatMap((f) => f.installments
    .filter((c) => capitalDue(c) > 0 && c.dueDate >= today && c.dueDate <= addDays(today, 7))
    .map((c) => ({ id: f.id + c.n, f, c }))).sort((a, b) => a.c.dueDate.localeCompare(b.c.dueDate));
  const byUser = Object.values(paid.reduce((m, p) => {
    m[p.userId] ||= { id: p.userId, name: p.userName, count: 0, total: 0 };
    m[p.userId].count += 1; m[p.userId].total += p.amountCents;
    return m;
  }, {})).sort((a, b) => b.total - a.total);

  const has = (s, t) => s.toLowerCase().includes(t.trim().toLowerCase());
  const rows = fins.filter((f) => has(f.clientName, q.client) && has(f.item, q.item)
    && (!q.user || f.createdBy === q.user || paid.some((p) => p.financingId === f.id && p.userId === q.user))
    && (!q.state || f.state === q.state)
    && (!q.from || f.deliveryDate >= q.from) && (!q.to || f.deliveryDate <= q.to))
    .sort((a, b) => b.deliveryDate.localeCompare(a.deliveryDate));

  return (
    <>
      <Title>Dashboard</Title>
      <div className="stats">
        <Stat label="Total de clientes" value={clients.length} />
        <Stat label="Total financiado" value={money(sum(live, (f) => f.financedCents))} />
        <Stat label="Total recaudado" value={money(sum(paid, (p) => p.amountCents))} hint="Incluye abonos iniciales" />
        <Stat label="Capital pendiente" value={money(sum(live, (f) => f.capitalPendingCents))} />
        <Stat label="Intereses pendientes" value={money(sum(live, (f) => f.moraPendingCents))} tone="warn" />
        <Stat label="Clientes al día" value={[...owing].filter((c) => !lateClients.has(c)).length} tone="good" />
        <Stat label="Clientes atrasados" value={lateClients.size} tone="bad" />
        <Stat label="Pagos del día" value={money(sum(todayPays, (p) => p.amountCents))} hint={`${todayPays.length} movimiento(s)`} />
      </div>

      <div className="columns">
        <section className="card">
          <h3>Próximos vencimientos (7 días)</h3>
          <Table rows={soon.slice(0, 10)} empty="No hay cuotas por vencer." columns={[
            ['Fecha', (r) => fmtDate(r.c.dueDate)],
            ['Cliente', (r) => <button className="link" onClick={() => setOpen(r.f.id)}>{r.f.clientName}</button>],
            ['Monto', (r) => <Cash c={capitalDue(r.c)} />, 'num'],
          ]} />
        </section>
        <section className="card">
          <h3>Recaudado por administrador</h3>
          <Table rows={byUser} columns={[
            ['Nombre', (r) => r.name],
            ['Pagos', (r) => r.count, 'num'],
            ['Total', (r) => <Cash c={r.total} />, 'num'],
          ]} />
        </section>
      </div>

      <section className="card">
        <h3>Tabla general</h3>
        <div className="filters">
          <Input label="Cliente" value={q.client} onChange={set('client')} required={false} />
          <Input label="Artículo" value={q.item} onChange={set('item')} required={false} />
          {me.role !== 'cobrador' && <Select label="Administrador" value={q.user} onChange={set('user')} options={[['', 'Todos'], ...directory.map((u) => [u.id, u.name])]} />}
          <Select label="Estado" value={q.state} onChange={set('state')} options={[['', 'Todos'], ['al_dia', 'Al día'], ['atrasado', 'Atrasado'], ['pagado', 'Pagado'], ['anulado', 'Anulado']]} />
          <Input label="Entrega desde" type="date" value={q.from} onChange={set('from')} required={false} />
          <Input label="Entrega hasta" type="date" value={q.to} onChange={set('to')} required={false} />
        </div>
        <Table rows={rows} columns={[
          ['Cliente', (f) => <button className="link" onClick={() => setOpen(f.id)}>{f.clientName}</button>],
          ['Fecha de entrega', (f) => fmtDate(f.deliveryDate)],
          ['Artículo', (f) => f.item],
          ['Total', (f) => <Cash c={f.totalCents} />, 'num'],
          ['Pagado', (f) => <Cash c={f.capitalPaidCents + f.installments.reduce((s, c) => s + interestPaid(c), 0)} />, 'num'],
          ['Pendiente', (f) => <Cash c={f.status === 'anulado' ? 0 : f.capitalPendingCents} />, 'num'],
          ['Cuota', (f) => <Cash c={f.installmentCents} />, 'num'],
          ['Interés por mora', (f) => <Cash c={f.moraPendingCents} />, 'num'],
          ['Estado', (f) => <Badge state={f.state} />],
        ]} />
      </section>
      {open && <FinancingDetail financingId={open} onClose={() => setOpen(null)} />}
    </>
  );
}
