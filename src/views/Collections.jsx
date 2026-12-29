import { useState } from 'react';
import { addDays, can, capitalDue, daysBetween, fmtDate } from '../../shared/domain.js';
import { useApp, Table, Title, Cash } from '../ui.jsx';
import { PaymentForm, MessageModal, FinancingDetail } from './shared.jsx';

const TABS = { atrasados: 'Atrasados', hoy: 'Vencen hoy', proximos: 'Próximos 15 días' };

export default function Collections() {
  const { fins, today, me } = useApp();
  const [tab, setTab] = useState('atrasados');
  const [modal, setModal] = useState(null);
  const open = fins.filter((f) => f.state === 'al_dia' || f.state === 'atrasado');
  const lists = {
    atrasados: open.filter((f) => f.overdue.length).map((f) => ({ f, q: f.overdue[0] })),
    hoy: open.flatMap((f) => f.installments.filter((q) => q.dueDate === today && capitalDue(q) > 0).map((q) => ({ f, q }))),
    proximos: open.flatMap((f) => f.installments.filter((q) => q.dueDate > today && q.dueDate <= addDays(today, 15) && capitalDue(q) > 0).map((q) => ({ f, q }))),
  };
  const rows = lists[tab].map((r) => ({ ...r, id: r.f.id + r.q.n })).sort((a, b) => a.q.dueDate.localeCompare(b.q.dueDate));
  return (
    <>
      <Title>Cobranza</Title>
      <div className="tabs">{Object.entries(TABS).map(([k, t]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{t} ({lists[k].length})</button>)}</div>
      <section className="card">
        <Table rows={rows} empty="Nada pendiente en esta lista." columns={[
          ['Cliente', (r) => <a href={'#clientes/' + r.f.clientId}>{r.f.clientName}</a>],
          ['Artículo', (r) => <button className="link" onClick={() => setModal({ type: 'detail', id: r.f.id })}>{r.f.item}</button>],
          ['Cuota', (r) => `${r.q.n} de ${r.f.installments.length}`],
          ['Fecha', (r) => <span>{fmtDate(r.q.dueDate)}{r.q.dueDate < today && <small className="late"> · {daysBetween(r.q.dueDate, today)} días</small>}</span>],
          ['Monto cuota', (r) => <Cash c={capitalDue(r.q)} />, 'num'],
          ['Mora', (r) => <Cash c={r.f.moraPendingCents} />, 'num'],
          ['Saldo total', (r) => <Cash c={r.f.capitalPendingCents + r.f.moraPendingCents} />, 'num'],
          ['', (r) => <div className="row">
            {can(me, 'mensajes') && <button className="secondary" onClick={() => setModal({ type: 'msg', id: r.f.id })}>WhatsApp</button>}
            {can(me, 'pagos_registrar') && <button onClick={() => setModal({ type: 'pay', id: r.f.id })}>Abonar</button>}
          </div>],
        ]} />
      </section>
      {modal?.type === 'pay' && <PaymentForm financingId={modal.id} onClose={() => setModal(null)} />}
      {modal?.type === 'msg' && <MessageModal financingId={modal.id} onClose={() => setModal(null)} />}
      {modal?.type === 'detail' && <FinancingDetail financingId={modal.id} onClose={() => setModal(null)} />}
    </>
  );
}
