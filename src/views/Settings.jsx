import { useState } from 'react';
import { call } from '../firebase.js';
import { ROLES, TEMPLATE_NAMES } from '../../shared/domain.js';
import { ChangePassword } from '../App.jsx';
import { useApp, Title, Form, Input, Field } from '../ui.jsx';

export default function Settings() {
  const { me, settings } = useApp();
  return (
    <>
      <Title>Configuración</Title>
      <section className="card narrow-left">
        <h3>Mi cuenta</h3>
        <p>{me.name} · {me.username} · {me.email} · {ROLES[me.role]}</p>
        <ChangePassword />
      </section>
      {me.role === 'superadmin' && <System settings={settings} />}
    </>
  );
}

function System({ settings }) {
  const [f, setF] = useState({ ...settings, mora: String(settings.moraRateBp / 100) });
  const [saved, setSaved] = useState(false);
  const set = (k) => (v) => { setSaved(false); setF((s) => ({ ...s, [k]: v })); };
  return (
    <section className="card narrow-left">
      <h3>Sistema</h3>
      <Form onSubmit={async () => {
        await call('saveSettings', { ...f, moraRateBp: Math.round(Number(f.mora) * 100), graceDays: Number(f.graceDays), backdateDays: Number(f.backdateDays) });
        setSaved(true);
      }}>
        <Input full label="Nombre del negocio" value={f.businessName} onChange={set('businessName')} />
        <Input label="Zona horaria" value={f.timezone} onChange={set('timezone')} />
        <Input label="Código de país (WhatsApp)" value={f.countryCode} onChange={set('countryCode')} />
        <Input label="Interés por mora (%)" type="number" min="0" max="100" step="0.01" value={f.mora} onChange={set('mora')} />
        <Input label="Días de gracia" type="number" min="0" max="60" value={f.graceDays} onChange={set('graceDays')} />
        <Input label="Días hacia atrás permitidos en pagos" type="number" min="0" max="365" value={f.backdateDays} onChange={set('backdateDays')} />
        <p className="full muted">El porcentaje de mora y los días de gracia se aplican a los financiamientos nuevos. Marcadores para mensajes: {'{cliente} {articulo} {cuota} {monto} {fecha} {saldo} {mora} {negocio}'}</p>
        {Object.entries(TEMPLATE_NAMES).map(([k, label]) => (
          <Field full key={k} label={label}><textarea rows={3} value={f.templates[k]} onChange={(e) => set('templates')({ ...f.templates, [k]: e.target.value })} /></Field>
        ))}
      </Form>
      {saved && <p className="ok">Configuración guardada.</p>}
    </section>
  );
}
