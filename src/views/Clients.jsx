import { useState } from 'react';
import { call } from '../firebase.js';
import { can, fmtDate, money, FREQUENCIES } from '../../shared/domain.js';
import { useApp, Table, Title, Cash, Badge, Stat } from '../ui.jsx';
import { ClientForm, FinancingForm, FinancingDetail } from './shared.jsx';

export default function Clients({ param }) {
  return param ? <Profile id={param} /> : <List />;
}

function List() {
  const { clients, fins, me } = useApp();
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(false);
  const rows = clients.filter((c) => (c.name + ' ' + c.phone).toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const balance = (c) => fins.filter((f) => f.clientId === c.id && f.status !== 'anulado').reduce((s, f) => s + f.capitalPendingCents + f.moraPendingCents, 0);
  return (
    <>
      <Title actions={can(me, 'clientes_crear') && <button onClick={() => setModal(true)}>Registrar cliente</button>}>Clientes</Title>
      <section className="card">
        <input className="search" placeholder="Buscar por nombre o teléfono" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Table rows={rows} columns={[
          ['Nombre', (c) => <a href={'#clientes/' + c.id}>{c.name}</a>],
          ['Teléfono', (c) => c.phone],
          ['Dirección', (c) => c.address],
          ['Registro', (c) => fmtDate(c.registeredAt)],
          ['Saldo total', (c) => <Cash c={balance(c)} />, 'num'],
          ['Estado', (c) => <Badge state={c.active ? 'activo' : 'inactivo'} />],
        ]} />
      </section>
      {modal && <ClientForm onClose={() => setModal(false)} />}
    </>
  );
}

function Profile({ id }) {
  const { clients, fins, payments, events, me } = useApp();
  const [modal, setModal] = useState(null);
  const c = clients.find((x) => x.id === id);
  if (!c) return <p className="empty">Cliente no disponible. <a href="#clientes">Volver</a></p>;
  const mine = fins.filter((f) => f.clientId === id);
  const live = mine.filter((f) => f.status !== 'anulado');
  const history = [
    ...mine.map((f) => ({ id: 'f' + f.id, at: f.createdAt, date: f.deliveryDate, type: 'Financiamiento', item: f.item, detail: `${FREQUENCIES[f.frequency]}${f.status === 'anulado' ? ' · ANULADO' : ''}`, cents: f.totalCents, who: f.createdByName })),
    ...payments.filter((p) => p.clientId === id).map((p) => ({ id: 'p' + p.id, at: p.createdAt, date: p.date, type: p.type === 'inicial' ? 'Abono inicial' : 'Abono', item: p.item, detail: `Capital ${money(p.capitalCents)} · Interés ${money(p.interestCents)} · Saldo ${money(p.balanceAfterCents)}${p.reference ? ` · Ref. ${p.reference}` : ''}${p.note ? ` · ${p.note}` : ''}${p.status === 'anulado' ? ` · ANULADO por ${p.voidedBy}` : ''}`, cents: p.amountCents, who: p.userName })),
    ...events.filter((e) => e.clientId === id).map((e) => ({ id: 'e' + e.id, at: e.at, date: e.date, type: e.type === 'mora_generada' ? 'Mora generada' : 'Mora anulada', item: e.item, detail: `Cuota ${e.n} vencida`, cents: e.cents, who: e.userName })),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at));

  return (
    <>
      <a href="#clientes" className="back">← Clientes</a>
      <Title actions={<>
        {can(me, 'clientes_editar') && <button className="secondary" onClick={() => setModal({ type: 'edit' })}>Editar</button>}
        {can(me, 'clientes_editar') && <button className="secondary" onClick={() => confirm(`¿${c.active ? 'Desactivar' : 'Reactivar'} a ${c.name}?`) && call('setClientActive', { clientId: id, active: !c.active }).catch((e) => alert(e.message))}>{c.active ? 'Desactivar' : 'Reactivar'}</button>}
        {can(me, 'financiamientos_crear') && c.active && <button onClick={() => setModal({ type: 'fin' })}>Nuevo financiamiento</button>}
      </>}>{c.name}</Title>
      <p className="muted">{c.phone} · {c.address} · Registrado el {fmtDate(c.registeredAt)} {!c.active && <Badge state="inactivo" />}</p>
      <div className="stats">
        <Stat label="Capital pendiente" value={money(live.reduce((s, f) => s + f.capitalPendingCents, 0))} />
        <Stat label="Mora pendiente" value={money(live.reduce((s, f) => s + f.moraPendingCents, 0))} tone="warn" />
        <Stat label="Cuotas vencidas" value={live.reduce((s, f) => s + f.overdue.length, 0)} tone="bad" />
      </div>
      <section className="card">
        <h3>Financiamientos</h3>
        <Table rows={mine} columns={[
          ['Artículo', (f) => <button className="link" onClick={() => setModal({ type: 'detail', id: f.id })}>{f.item}</button>],
          ['Entrega', (f) => fmtDate(f.deliveryDate)],
          ['Total', (f) => <Cash c={f.totalCents} />, 'num'],
          ['Pendiente', (f) => <Cash c={f.status === 'anulado' ? 0 : f.capitalPendingCents} />, 'num'],
          ['Mora', (f) => <Cash c={f.moraPendingCents} />, 'num'],
          ['Estado', (f) => <Badge state={f.state} />],
        ]} />
      </section>
      <section className="card">
        <h3>Historial completo</h3>
        <Table rows={history} columns={[
          ['Fecha', (r) => fmtDate(r.date)],
          ['Movimiento', (r) => r.type],
          ['Artículo', (r) => r.item],
          ['Detalle', (r) => r.detail],
          ['Monto', (r) => <Cash c={r.cents} />, 'num'],
          ['Responsable', (r) => r.who],
        ]} />
      </section>
      {modal?.type === 'edit' && <ClientForm client={c} onClose={() => setModal(null)} />}
      {modal?.type === 'fin' && <FinancingForm clientId={id} onClose={() => setModal(null)} />}
      {modal?.type === 'detail' && <FinancingDetail financingId={modal.id} onClose={() => setModal(null)} />}
    </>
  );
}
