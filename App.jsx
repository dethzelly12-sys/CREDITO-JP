import { useEffect, useMemo, useState } from 'react';
import { configured, onAuth, login, logout, watch, call } from './firebase.js';
import { DEFAULT_SETTINGS, ROLES, can, todayIn, view } from '../shared/domain.js';
import { Ctx, Form, Input } from './ui.jsx';
import Dashboard from './views/Dashboard.jsx';
import Clients from './views/Clients.jsx';
import Financings from './views/Financings.jsx';
import Payments from './views/Payments.jsx';
import Collections from './views/Collections.jsx';
import Reports from './views/Reports.jsx';
import Users from './views/Users.jsx';
import Audit from './views/Audit.jsx';
import Settings from './views/Settings.jsx';

export default function App() {
  const [auth, setAuth] = useState(undefined);
  const [me, setMe] = useState(undefined);
  useEffect(() => onAuth((u) => { setAuth(u); setMe(undefined); }), []);
  useEffect(() => {
    if (!auth) return;
    return watch('users', { docId: auth.uid }, (u) => setMe(u && { ...u, uid: auth.uid }), () => setMe(null));
  }, [auth]);

  if (auth === undefined) return <div className="center">Cargando…</div>;
  if (!auth) return <Login />;
  if (me === undefined) return <div className="center">Cargando…</div>;
  if (!me || !me.active) {
    return <div className="center"><div className="card narrow"><h2>Acceso desactivado</h2><p>Comuníquese con el propietario del sistema.</p><button onClick={logout}>Volver</button></div></div>;
  }
  if (me.mustChangePassword) return <ChangePassword forced />;
  return <Shell key={me.uid + me.role} me={me} />;
}

function Login() {
  const [setup, setSetup] = useState(location.hash === '#instalar');
  const [f, setF] = useState({ identifier: '', password: '', name: '', email: '', username: '', setupToken: '' });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  return (
    <div className="center login">
      <div className="card narrow">
        <div className="brand">Créditos y Cobranza</div>
        <h2>{setup ? 'Configurar propietario' : 'Iniciar sesión'}</h2>
        {!configured && <p className="error">Falta configurar las variables VITE_FIREBASE_* (vea la guía LEEME).</p>}
        {setup ? (
          <Form submit="Crear propietario" onSubmit={async () => {
            await call('bootstrap', f);
            await login(f.email, f.password);
            history.replaceState(null, '', location.pathname);
          }}>
            <Input full label="Código de instalación" type="password" value={f.setupToken} onChange={set('setupToken')} />
            <Input full label="Nombre completo" value={f.name} onChange={set('name')} />
            <Input full label="Correo" type="email" value={f.email} onChange={set('email')} />
            <Input full label="Usuario" value={f.username} onChange={set('username')} />
            <Input full label="Contraseña (mínimo 8)" type="password" minLength={8} value={f.password} onChange={set('password')} />
          </Form>
        ) : (
          <Form submit="Entrar" onSubmit={() => login(f.identifier, f.password)}>
            <Input full label="Usuario o correo" autoComplete="username" value={f.identifier} onChange={set('identifier')} />
            <Input full label="Contraseña" type="password" autoComplete="current-password" value={f.password} onChange={set('password')} />
          </Form>
        )}
        <button type="button" className="link" onClick={() => setSetup(!setup)}>{setup ? 'Ya tengo cuenta' : 'Primera instalación'}</button>
      </div>
    </div>
  );
}

export function ChangePassword({ forced }) {
  const [p, setP] = useState('');
  const [q, setQ] = useState('');
  const [done, setDone] = useState(false);
  const form = (
    <Form submit="Cambiar contraseña" onSubmit={async () => {
      if (p !== q) throw new Error('Las contraseñas no coinciden.');
      await call('changeOwnPassword', { password: p });
      setDone(true);
      // Al cambiar la contraseña Firebase cierra la sesión anterior.
      await logout();
    }}>
      <Input full label="Contraseña nueva (mínimo 8)" type="password" minLength={8} autoComplete="new-password" value={p} onChange={setP} />
      <Input full label="Repetir contraseña" type="password" autoComplete="new-password" value={q} onChange={setQ} />
    </Form>
  );
  if (!forced) return <>{form}{done && <p>Contraseña actualizada.</p>}</>;
  return (
    <div className="center"><div className="card narrow">
      <h2>Cree su contraseña</h2>
      <p className="muted">La contraseña que recibió es temporal. Al guardar, inicie sesión con la nueva.</p>
      {form}
      <button type="button" className="link" onClick={logout}>Cerrar sesión</button>
    </div></div>
  );
}

const PAGES = [
  ['dashboard', 'Dashboard', Dashboard],
  ['clientes', 'Clientes', Clients],
  ['financiamientos', 'Financiamientos', Financings],
  ['pagos', 'Pagos y abonos', Payments],
  ['cobranza', 'Cobranza', Collections],
  ['reportes', 'Reportes', Reports, (me) => can(me, 'reportes')],
  ['administradores', 'Administradores', Users, (me) => me.role === 'superadmin'],
  ['auditoria', 'Auditoría', Audit, (me) => me.role === 'superadmin'],
  ['configuracion', 'Configuración', Settings],
];

function useData(me) {
  const [data, setData] = useState({});
  const [error, setError] = useState('');
  useEffect(() => {
    const scoped = me.role === 'cobrador' ? { where: ['assignedTo', me.uid] } : {};
    const put = (k) => (v) => setData((d) => ({ ...d, [k]: v }));
    const fail = () => setError('No se pudieron leer los datos. Verifique su conexión y que las reglas de Firestore estén publicadas.');
    const subs = ['clients', 'financings', 'payments', 'events'].map((c) => watch(c, scoped, put(c), fail));
    subs.push(watch('settings', { docId: 'main' }, put('settings'), fail));
    if (me.role !== 'cobrador') subs.push(watch('directory', {}, put('directory'), fail));
    return () => subs.forEach((stop) => stop());
  }, [me.uid, me.role]);
  return { data, error };
}

function Shell({ me }) {
  const { data, error } = useData(me);
  const [route, setRoute] = useState(location.hash.slice(1) || 'dashboard');
  const [menu, setMenu] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    const onHash = () => { setRoute(location.hash.slice(1) || 'dashboard'); setMenu(false); scrollTo(0, 0); };
    addEventListener('hashchange', onHash);
    const timer = setInterval(() => tick((n) => n + 1), 60000);
    call('session').catch(() => {});
    return () => { removeEventListener('hashchange', onHash); clearInterval(timer); };
  }, []);

  const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  const today = todayIn(settings.timezone);
  const fins = useMemo(() => (data.financings || []).map((f) => view(f, today)), [data.financings, today]);
  const loaded = data.clients && data.financings && data.payments && data.events;

  const pages = PAGES.filter(([, , , allowed]) => !allowed || allowed(me));
  const [page, param] = route.split('/');
  const current = pages.find(([k]) => k === page) || pages[0];
  const View = current[2];
  const ctx = {
    me, settings, today, fins,
    clients: data.clients || [], payments: data.payments || [], events: data.events || [],
    directory: data.directory || [],
    collectors: (data.directory || []).filter((u) => u.role === 'cobrador' && u.active),
  };

  return (
    <Ctx.Provider value={ctx}>
      <div className="layout">
        <header className="topbar"><button className="ghost" onClick={() => setMenu(!menu)} aria-label="Menú">☰</button><b>{settings.businessName}</b></header>
        {menu && <div className="shade" onClick={() => setMenu(false)} />}
        <aside className={menu ? 'open' : ''}>
          <div className="brand">{settings.businessName}</div>
          <nav>
            {pages.map(([k, label]) => <a key={k} href={'#' + k} className={current[0] === k ? 'active' : ''}>{label}</a>)}
            <button className="navbtn" onClick={() => { location.hash = ''; logout(); }}>Cerrar sesión</button>
          </nav>
          <div className="who"><b>{me.name}</b><span>{ROLES[me.role]}</span></div>
        </aside>
        <main>
          {error && <p className="error">{error}</p>}
          {loaded ? <View param={param} /> : <p className="muted">Cargando datos…</p>}
        </main>
      </div>
    </Ctx.Provider>
  );
}
