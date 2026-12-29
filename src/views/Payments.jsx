import { useState } from 'react';
import { call } from '../firebase.js';
import { can, fmtDate } from '../../shared/domain.js';
import { useApp, Table, Title, Cash, Badge, Modal } from '../ui.jsx';
import { PaymentForm } from './shared.jsx';

export default function Payments() {
  const { payments, fins, me } = useApp();
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(false);
  const [target, setTarget] = useState(null);
  const rows = payments.filter((p) => [p.clientName, p.item, p.userName, p.reference, p.note].join(' ').toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const open = fins.filter((f) => f.state === 'al_dia' || f.state === 'atrasado').sort((a, b) => a.clientName.localeCompare(b.clientName));
  return (
    <>
      <Title actions={can(me, 'pagos_registrar') && <button onClick={() => setPicking(true)}>Registrar abono</button>}>Pagos y abonos</Title>
      <section className="card">
        <input className="search" placeholder="Buscar cliente, artículo, referencia o quien registró" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Table rows={rows} columns={[
          ['Fecha', (p) => fmtDate(p.date)],
          ['Cliente', (p) => <a href={'#clientes/' + p.clientId}>{p.clientName}</a>],
          ['Artículo', (p) => p.item],
          ['Recibido', (p) => <Cash c={p.amountCents} />, 'num'],
          ['Interés', (p) => <Cash c={p.interestCents} />, 'num'],
          ['Capital', (p) => <Cash c={p.capitalCents} />, 'num'],
          ['Saldo', (p) => <Cash c={p.balanceAfterCents} />, 'num'],
          ['Referencia', (p) => p.reference || '—'],
          ['Observaciones', (p) => p.note || '—'],
          ['Registró', (p) => p.userName],
          ['Estado', (p) => <>
            <Badge state={p.status} />
            {me.role === 'superadmin' && p.type === 'abono' && p.status === 'aplicado' && (
              <button className="link danger-link" onClick={async () => {
                const reason = prompt('Motivo de la anulación del pago:');
                if (reason) await call('voidPayment', { paymentId: p.id, reason }).catch((e) => alert(e.message));
              }}>Anular</button>
            )}
          </>],
        ]} />
      </section>
      {picking && (
        <Modal title="¿A qué crédito se abona?" onClose={() => setPicking(false)}>
          <Table rows={open} empty="No hay créditos con saldo." columns={[
            ['Cliente', (f) => f.clientName],
            ['Artículo', (f) => f.item],
            ['', (f) => <button onClick={() => { setTarget(f.id); setPicking(false); }}>Elegir</button>],
          ]} />
        </Modal>
      )}
      {target && <PaymentForm financingId={target} onClose={() => setTarget(null)} />}
    </>
  );
}
