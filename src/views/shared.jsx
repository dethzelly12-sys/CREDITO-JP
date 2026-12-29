// Ventanas reutilizables: clientes, financiamientos, pagos y mensajes.
import { useState } from 'react';
import { call } from '../firebase.js';
import { FREQUENCIES, TEMPLATE_NAMES, can, capitalDue, moraDue, capitalPaid, interestPaid, fmtDate, money, whatsapp, buildSchedule, isQuincenaDay, toCents } from '../../shared/domain.js';
import { useApp, Modal, Form, Input, Money, Select, Field, Table, Badge, Cash, newId, parseMoney, callConfirming } from '../ui.jsx';

export function ClientForm({ client, onClose }) {
  const { collectors } = useApp();
  const [requestId] = useState(newId);
  const [f, setF] = useState({ name: client?.name || '', phone: client?.phone || '', address: client?.address || '', assignedTo: client?.assignedTo || '' });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const options = [['', 'Sin asignar'], ...collectors.map((c) => [c.id, c.name])];
  if (f.assignedTo && !collectors.some((c) => c.id === f.assignedTo)) options.push([f.assignedTo, 'Cobrador inactivo']);
  return (
    <Modal title={client ? 'Editar cliente' : 'Registrar cliente'} onClose={onClose}>
      <Form onSubmit={async () => {
        await callConfirming(client ? 'updateClient' : 'createClient', { ...f, requestId, clientId: client?.id });
        onClose();
      }}>
        <Input full label="Nombre completo" value={f.name} onChange={set('name')} />
        <Input label="Teléfono" type="tel" value={f.phone} onChange={set('phone')} />
        <Select label="Cobrador asignado" value={f.assignedTo} onChange={set('assignedTo')} options={options} />
        <Input full label="Dirección" value={f.address} onChange={set('address')} />
      </Form>
    </Modal>
  );
}

export function FinancingForm({ clientId, onClose }) {
  const { clients, today, me, settings } = useApp();
  const [requestId] = useState(newId);
  const active = clients.filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name));
  const [f, setF] = useState({ clientId: clientId || '', item: '', deliveryDate: today, firstDueDate: '', frequency: 'quincenal', total: '', down: '', installment: '', moraFrom: '' });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const financed = toCents(f.total) - toCents(f.down);
  const quota = toCents(f.installment);
  let preview = null;
  if (f.frequency === 'quincenal' && f.firstDueDate && !isQuincenaDay(f.firstDueDate)) preview = 'La primera cuota debe vencer un día 15 o 30 (o fin de febrero).';
  else if (financed > 0 && quota > 0 && quota <= financed && f.firstDueDate && financed / quota <= 260) {
    const s = buildSchedule({ financedCents: financed, installmentCents: quota, firstDueDate: f.firstDueDate, frequency: f.frequency });
    preview = `${s.length} cuotas · última de ${money(s.at(-1).amountCents)} el ${fmtDate(s.at(-1).dueDate)}`;
  }
  return (
    <Modal title="Nuevo financiamiento" onClose={onClose}>
      <Form onSubmit={async () => {
        await call('createFinancing', {
          requestId, clientId: f.clientId, item: f.item, deliveryDate: f.deliveryDate, firstDueDate: f.firstDueDate, frequency: f.frequency,
          totalCents: parseMoney(f.total, 'Precio total'), downPaymentCents: parseMoney(f.down, 'Abono inicial'),
          installmentCents: parseMoney(f.installment, 'Cuota'), moraFrom: f.moraFrom || undefined,
        });
        onClose();
      }}>
        <Select full required label="Cliente" value={f.clientId} onChange={set('clientId')} disabled={!!clientId}
          options={[['', 'Seleccione…'], ...active.map((c) => [c.id, `${c.name} · ${c.phone}`])]} />
        <Input full label="Artículo adquirido" value={f.item} onChange={set('item')} />
        <Input label="Fecha de entrega" type="date" value={f.deliveryDate} onChange={set('deliveryDate')} />
        <Money label="Precio total" value={f.total} onChange={set('total')} />
        <Money label="Abono inicial" value={f.down} onChange={set('down')} required={false} />
        <Field label="Saldo financiado"><input readOnly value={financed > 0 ? money(financed) : ''} /></Field>
        <Select label="Frecuencia de pago" value={f.frequency} onChange={set('frequency')} options={Object.entries(FREQUENCIES)} />
        <Money label="Monto de cada cuota" value={f.installment} onChange={set('installment')} />
        <Input label="Vence la primera cuota" type="date" value={f.firstDueDate} onChange={set('firstDueDate')} min={f.deliveryDate} />
        {me.role === 'superadmin' && <Input label="Cobrar mora desde (créditos antiguos)" type="date" required={false} value={f.moraFrom} onChange={set('moraFrom')} />}
        <p className="full muted">{preview || 'Complete los montos para ver el plan de cuotas.'} Mora: {settings.moraRateBp / 100}% por cuota vencida.</p>
      </Form>
    </Modal>
  );
}

export function PaymentForm({ financingId, onClose }) {
  const { fins, today } = useApp();
  const f = fins.find((x) => x.id === financingId);
  const [requestId, setRequestId] = useState(newId);
  const [capital, setCapital] = useState('');
  const [interest, setInterest] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [seen, setSeen] = useState(f?.version); // saldo que la persona tenía a la vista
  if (!f) return null;
  const total = (toCents(capital) || 0) + (toCents(interest) || 0);
  return (
    <Modal title="Registrar abono" onClose={onClose}>
      <div className="summary">
        <div><b>{f.clientName}</b><span>{f.item}</span></div>
        <div><span>Capital pendiente</span><b>{money(f.capitalPendingCents)}</b></div>
        <div><span>Mora pendiente</span><b>{money(f.moraPendingCents)}</b></div>
        {f.next && <div><span>Cuota {f.next.n} · {fmtDate(f.next.dueDate)}</span><b>{money(capitalDue(f.next))}</b></div>}
      </div>
      {f.version !== seen && (
        <p className="error">Este crédito cambió mientras lo tenía abierto. Revise los saldos de arriba.{' '}
          <button type="button" className="link" onClick={() => setSeen(f.version)}>Ya los revisé</button>
        </p>
      )}
      <Form submit={`Guardar abono de ${money(total)}`} onSubmit={async () => {
        const capitalCents = parseMoney(capital, 'Capital');
        const interestCents = parseMoney(interest, 'Interés');
        try {
          await callConfirming('registerPayment', {
            requestId, financingId, date, note, reference, capitalCents, interestCents,
            amountCents: capitalCents + interestCents, expectedVersion: seen,
          });
        } catch (e) {
          // Si el servidor rechazó el pago, el siguiente intento es una solicitud nueva.
          // Si falló la conexión se conserva el identificador para no duplicar.
          if (e.code) setRequestId(newId());
          throw e;
        }
        onClose();
      }}>
        <Money label="Capital abonado" value={capital} onChange={setCapital} required={false} />
        <Money label="Interés pagado" value={interest} onChange={setInterest} required={false} disabled={!f.moraPendingCents} />
        <Field label="Monto recibido"><input readOnly value={money(total)} /></Field>
        <Input label="Fecha del pago" type="date" value={date} onChange={setDate} max={today} min={f.deliveryDate} />
        <Input full label="Referencia del pago bancario (opcional)" value={reference} onChange={setReference} required={false} maxLength={60} />
        <Field full label="Observaciones (opcional)"><textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <p className="full muted">El sistema aplica cada monto tal como lo indique, a las cuotas más antiguas primero.</p>
      </Form>
    </Modal>
  );
}

export function MessageModal({ financingId, onClose }) {
  const { fins, clients, settings } = useApp();
  const f = fins.find((x) => x.id === financingId);
  const client = clients.find((c) => c.id === f?.clientId);
  const [type, setType] = useState(f?.state === 'atrasado' ? 'atrasada' : 'recordatorio');
  if (!f || !client) return null;
  const m = whatsapp(type, client, f, settings);
  return (
    <Modal title="Mensaje de WhatsApp" onClose={onClose}>
      <div className="fields">
        <Select full label="Tipo de mensaje" value={type} onChange={setType} options={Object.entries(TEMPLATE_NAMES)} />
      </div>
      {m ? <pre className="message">{m.text}</pre> : <p className="muted">Este tipo de mensaje no aplica: no hay una cuota {type === 'atrasada' ? 'atrasada' : 'pendiente'}.</p>}
      <div className="actions">
        {m && <a className="button" href={m.url} target="_blank" rel="noreferrer" onClick={() => call('logMessage', { financingId }).catch(() => {})}>Abrir WhatsApp</a>}
      </div>
    </Modal>
  );
}

export function FinancingDetail({ financingId, onClose }) {
  const { fins, me, today, payments } = useApp();
  const [modal, setModal] = useState(null);
  const f = fins.find((x) => x.id === financingId);
  if (!f) return null;
  if (modal === 'pay') return <PaymentForm financingId={f.id} onClose={() => setModal(null)} />;
  if (modal === 'msg') return <MessageModal financingId={f.id} onClose={() => setModal(null)} />;
  const open = f.state === 'al_dia' || f.state === 'atrasado';
  return (
    <Modal wide title={`${f.item} · ${f.clientName}`} onClose={onClose}>
      <div className="summary">
        <div><span>Estado</span><Badge state={f.state} /></div>
        <div><span>Precio</span><b>{money(f.totalCents)}</b></div>
        <div><span>Abono inicial</span><b>{money(f.downPaymentCents)}</b></div>
        <div><span>Saldo financiado</span><b>{money(f.financedCents)}</b></div>
        <div><span>Capital pendiente</span><b>{money(f.capitalPendingCents)}</b></div>
        <div><span>Mora pendiente</span><b>{money(f.moraPendingCents)}</b></div>
        <div><span>Entrega</span><b>{fmtDate(f.deliveryDate)}</b></div>
        <div><span>Frecuencia</span><b>{FREQUENCIES[f.frequency]}</b></div>
        <div><span>Vencimiento final</span><b>{fmtDate(f.finalDueDate)}</b></div>
        <div><span>Registrado por</span><b>{f.createdByName}</b></div>
      </div>
      {f.status === 'anulado' && <p className="error">Anulado por {f.voidedBy}: {f.voidReason}</p>}
      <div className="row">
        {open && can(me, 'pagos_registrar') && <button onClick={() => setModal('pay')}>Registrar abono</button>}
        {open && can(me, 'mensajes') && <button className="secondary" onClick={() => setModal('msg')}>WhatsApp</button>}
        {me.role === 'superadmin' && f.status !== 'anulado' && !payments.some((p) => p.financingId === f.id && p.type === 'abono' && p.status === 'aplicado') && (
          <button className="danger" onClick={async () => {
            const reason = prompt('Motivo de la anulación del financiamiento:');
            if (reason) await call('voidFinancing', { financingId: f.id, reason }).catch((e) => alert(e.message));
          }}>Anular</button>
        )}
      </div>
      <h3>Cuotas</h3>
      <Table rowKey="n" rows={f.installments} columns={[
        ['N.º', (q) => q.n],
        ['Vence', (q) => fmtDate(q.dueDate)],
        ['Cuota', (q) => <Cash c={q.amountCents} />, 'num'],
        ['Capital pagado', (q) => <Cash c={capitalPaid(q)} />, 'num'],
        ['Mora', (q) => <Cash c={q.moraCents} />, 'num'],
        ['Mora pagada', (q) => <Cash c={interestPaid(q)} />, 'num'],
        ['Estado', (q) => capitalDue(q) + moraDue(q) === 0 ? <Badge state="pagado" /> : <Badge state={q.dueDate < today && f.status !== 'anulado' ? 'atrasado' : 'al_dia'} />],
      ]} />
    </Modal>
  );
}
