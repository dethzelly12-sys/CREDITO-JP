import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { toCents, money } from '../shared/domain.js';
import { call } from './firebase.js';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);
export const newId = () => crypto.randomUUID().replace(/-/g, '');

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const esc = (e) => e.key === 'Escape' && onClose();
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="overlay">
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <header><h2>{title}</h2><button type="button" className="ghost" onClick={onClose} aria-label="Cerrar">✕</button></header>
        {children}
      </div>
    </div>
  );
}

/** Formulario con bloqueo de doble envío y errores visibles. */
export function Form({ onSubmit, submit = 'Guardar', children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  async function send(e) {
    e.preventDefault();
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await onSubmit(); }
    catch (err) { setError(err.message); }
    finally { lock.current = false; setBusy(false); }
  }
  return (
    <form onSubmit={send}>
      <div className="fields">{children}</div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions"><button disabled={busy}>{busy ? 'Guardando…' : submit}</button></div>
    </form>
  );
}

/** Llama al backend; si advierte un posible duplicado, pide confirmación. */
export async function callConfirming(action, data) {
  try { return await call(action, data); }
  catch (e) {
    const flag = { duplicate_phone: 'allowDuplicatePhone', possible_duplicate: 'confirmDuplicate' }[e.code];
    if (flag && confirm(e.message + '\n\n¿Desea continuar de todos modos?')) return call(action, { ...data, [flag]: true });
    throw e;
  }
}

export const Field = ({ label, children, full }) => <label className={full ? 'full' : ''}><span>{label}</span>{children}</label>;

export const Input = ({ label, value, onChange, full, ...rest }) => (
  <Field label={label} full={full}><input value={value ?? ''} onChange={(e) => onChange(e.target.value)} required {...rest} /></Field>
);
export const Money = (props) => <Input inputMode="decimal" placeholder="0.00" {...props} />;
export function parseMoney(v, label) {
  const c = toCents(v);
  if (Number.isNaN(c)) throw new Error(`${label}: escriba un monto como 125.50`);
  return c;
}

export const Select = ({ label, value, onChange, options, full, ...rest }) => (
  <Field label={label} full={full}>
    <select value={value} onChange={(e) => onChange(e.target.value)} {...rest}>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  </Field>
);

const STATES = { al_dia: 'Al día', atrasado: 'Atrasado', pagado: 'Pagado', anulado: 'Anulado', aplicado: 'Aplicado', activo: 'Activo', inactivo: 'Inactivo' };
export const Badge = ({ state }) => <span className={'badge ' + state}>{STATES[state] || state}</span>;
export const Stat = ({ label, value, hint, tone }) => (
  <div className={'stat ' + (tone || '')}><span>{label}</span><strong>{value}</strong>{hint && <small>{hint}</small>}</div>
);
export const Cash = ({ c }) => <span className="num">{money(c)}</span>;

/** columns: [título, render(fila), 'num'?]. En celulares cada fila se muestra como tarjeta. */
export function Table({ columns, rows, empty = 'No hay registros.', rowKey = 'id' }) {
  if (!rows.length) return <p className="empty">{empty}</p>;
  return (
    <div className="tablewrap">
      <table>
        <thead><tr>{columns.map(([t, , c]) => <th key={t} className={c}>{t}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r[rowKey] ?? i}>{columns.map(([t, render, c]) => <td key={t} data-label={t} className={c}>{render(r)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const Title = ({ children, actions }) => <div className="title"><h1>{children}</h1><div className="row">{actions}</div></div>;
