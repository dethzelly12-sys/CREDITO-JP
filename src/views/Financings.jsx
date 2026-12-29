import { useState } from 'react';
import { can, fmtDate, FREQUENCIES } from '../../shared/domain.js';
import { useApp, Table, Title, Cash, Badge } from '../ui.jsx';
import { FinancingForm, FinancingDetail } from './shared.jsx';

export default function Financings() {
  const { fins, me } = useApp();
  const [search, setSearch] = useState('');
  const [state, setState] = useState('');
  const [modal, setModal] = useState(null);
  const rows = fins.filter((f) => (f.clientName + ' ' + f.item).toLowerCase().includes(search.toLowerCase()) && (!state || f.state === state))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <Title actions={can(me, 'financiamientos_crear') && <button onClick={() => setModal({ type: 'new' })}>Nuevo financiamiento</button>}>Financiamientos</Title>
      <section className="card">
        <div className="row">
          <input className="search" placeholder="Buscar cliente o artículo" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="Estado" value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">Todos los estados</option><option value="al_dia">Al día</option><option value="atrasado">Atrasado</option><option value="pagado">Pagado</option><option value="anulado">Anulado</option>
          </select>
        </div>
        <Table rows={rows} columns={[
          ['Artículo', (f) => <button className="link" onClick={() => setModal({ type: 'detail', id: f.id })}>{f.item}</button>],
          ['Cliente', (f) => <a href={'#clientes/' + f.clientId}>{f.clientName}</a>],
          ['Entrega', (f) => fmtDate(f.deliveryDate)],
          ['Frecuencia', (f) => FREQUENCIES[f.frequency]],
          ['Cuota', (f) => <Cash c={f.installmentCents} />, 'num'],
          ['Pendiente', (f) => <Cash c={f.status === 'anulado' ? 0 : f.capitalPendingCents} />, 'num'],
          ['Vence', (f) => fmtDate(f.finalDueDate)],
          ['Estado', (f) => <Badge state={f.state} />],
        ]} />
      </section>
      {modal?.type === 'new' && <FinancingForm onClose={() => setModal(null)} />}
      {modal?.type === 'detail' && <FinancingDetail financingId={modal.id} onClose={() => setModal(null)} />}
    </>
  );
}
