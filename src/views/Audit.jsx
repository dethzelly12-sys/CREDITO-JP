import { useEffect, useState } from 'react';
import { watch } from '../firebase.js';
import { fmtDate } from '../../shared/domain.js';
import { useApp, Table, Title, Cash, Input, Select } from '../ui.jsx';

export default function Audit() {
  const { directory } = useApp();
  const [items, setItems] = useState([]);
  const [size, setSize] = useState(300);
  const [q, setQ] = useState({ user: '', from: '', to: '', text: '' });
  const set = (k) => (v) => setQ((s) => ({ ...s, [k]: v }));
  useEffect(() => watch('audit', { orderBy: 'at', limit: size }, setItems, () => {}), [size]);
  const rows = items.filter((a) => (!q.user || a.userId === q.user) && (!q.from || a.date >= q.from) && (!q.to || a.date <= q.to)
    && (a.description + ' ' + (a.item || '')).toLowerCase().includes(q.text.toLowerCase()));
  return (
    <>
      <Title>Auditoría</Title>
      <div className="filters card">
        <Select label="Usuario" value={q.user} onChange={set('user')} options={[['', 'Todos'], ...directory.map((u) => [u.id, u.name]), ['sistema', 'Sistema']]} />
        <Input label="Desde" type="date" value={q.from} onChange={set('from')} required={false} />
        <Input label="Hasta" type="date" value={q.to} onChange={set('to')} required={false} />
        <Input label="Buscar" value={q.text} onChange={set('text')} required={false} />
      </div>
      <section className="card">
        <Table rows={rows} columns={[
          ['Fecha', (a) => fmtDate(a.date)],
          ['Hora', (a) => a.time],
          ['Usuario', (a) => <span title={a.userId}>{a.userName}<small className="muted block">{a.userId.slice(0, 8)}</small></span>],
          ['Operación', (a) => a.description],
          ['Usuario afectado', (a) => a.targetName || '—'],
          ['Cliente', (a) => a.clientName || '—'],
          ['Financiamiento', (a) => a.item || '—'],
          ['Monto', (a) => (a.amountCents == null ? '—' : <Cash c={a.amountCents} />), 'num'],
        ]} />
        {items.length >= size && <button className="secondary" onClick={() => setSize(size + 500)}>Cargar movimientos más antiguos</button>}
      </section>
    </>
  );
}
