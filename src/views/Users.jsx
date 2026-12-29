import { useEffect, useState } from 'react';
import { call, reauth, watch } from '../firebase.js';
import { PERMISSIONS, ROLES, ROLE_DEFAULTS, ROLE_ALLOWED } from '../../shared/domain.js';
import { useApp, Table, Title, Badge, Modal, Form, Input, Select } from '../ui.jsx';

const when = (iso, tz) => (iso ? new Date(iso).toLocaleString('es-PA', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' }) : 'Nunca');

export default function Users() {
  const { settings, me } = useApp();
  const [users, setUsers] = useState([]);
  const [modal, setModal] = useState(null);
  useEffect(() => watch('users', {}, setUsers, () => {}), []);
  const owners = users.filter((u) => u.role === 'superadmin' && u.active && !u.revoked);
  const act = (action, u, title, data = {}) => {
    if (u.role === 'superadmin') setModal({ type: 'secure', action, title, data: { uid: u.id, ...data } });
    else if (confirm(`¿${title}?`)) call(action, { uid: u.id, ...data }).catch((e) => alert(e.message));
  };
  return (
    <>
      <Title actions={<>
        <button className="secondary" onClick={() => setModal({ type: 'transfer' })}>Transferir propiedad</button>
        <button onClick={() => setModal({ type: 'form' })}>Agregar administrador</button>
      </>}>Administradores</Title>
      {owners.length === 1 && <p className="error">Solo hay un superadministrador activo. Agregue otro para que la empresa no dependa de una sola persona.</p>}
      <section className="card">
        <Table rows={users} columns={[
          ['Nombre', (u) => <span>{u.name}{u.id === me.uid && <small className="muted"> (usted)</small>}</span>],
          ['Correo', (u) => u.email],
          ['Usuario', (u) => u.username],
          ['Rol', (u) => ROLES[u.role]],
          ['Creado', (u) => when(u.createdAt, settings.timezone)],
          ['Último acceso', (u) => when(u.lastAccessAt, settings.timezone)],
          ['Estado', (u) => (u.revoked ? <span className="badge anulado">Revocado</span> : <Badge state={u.active ? 'activo' : 'inactivo'} />)],
          ['Acciones', (u) => !u.revoked && (
            <div className="row">
              <button className="secondary" onClick={() => setModal({ type: 'form', user: u })}>Editar y permisos</button>
              {u.id !== me.uid && <>
                <button className="secondary" onClick={() => act('setUserActive', u, `${u.active ? 'Desactivar' : 'Reactivar'} a ${u.name}`, { active: !u.active })}>{u.active ? 'Desactivar' : 'Reactivar'}</button>
                <button className="secondary" onClick={() => setModal({ type: 'reset', user: u })}>Restablecer acceso</button>
                <button className="danger" onClick={() => act('revokeUser', u, `Revocar DEFINITIVAMENTE el acceso de ${u.name} (su historial se conserva)`)}>Revocar</button>
              </>}
            </div>
          )],
        ]} />
      </section>
      {modal?.type === 'form' && <UserForm user={modal.user} onClose={() => setModal(null)} />}
      {modal?.type === 'reset' && <ResetForm user={modal.user} onClose={() => setModal(null)} />}
      {modal?.type === 'secure' && <SecureAction {...modal} onClose={() => setModal(null)} />}
      {modal?.type === 'transfer' && <TransferForm users={users} onClose={() => setModal(null)} />}
    </>
  );
}

const Password = ({ value, onChange }) => (
  <Input full label="Su contraseña actual" type="password" autoComplete="current-password" value={value} onChange={onChange} />
);

function SecureAction({ action, title, data, onClose }) {
  const [password, setPassword] = useState('');
  return (
    <Modal title="Confirmación de seguridad" onClose={onClose}>
      <p>{title}. Esta cuenta tiene control total del sistema.</p>
      <Form submit="Confirmar" onSubmit={async () => { await reauth(password); await call(action, data); onClose(); }}>
        <Password value={password} onChange={setPassword} />
      </Form>
    </Modal>
  );
}

function TransferForm({ users, onClose }) {
  const { me } = useApp();
  const [f, setF] = useState({ uid: '', after: 'admin', confirmation: '', password: '' });
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const options = users.filter((u) => u.id !== me.uid && u.active && !u.revoked && u.role !== 'cobrador' && !u.mustChangePassword);
  return (
    <Modal title="Transferir propiedad" onClose={onClose}>
      <p className="muted">La persona elegida tendrá control total y usted dejará de ser superadministrador. Solo aparecen administradores activos que ya crearon su contraseña.</p>
      <Form submit="Transferir el control" onSubmit={async () => {
        await reauth(f.password);
        await call('transferOwnership', { uid: f.uid, after: f.after, confirmation: f.confirmation.trim().toUpperCase() });
        onClose();
      }}>
        <Select full required label="Nuevo responsable" value={f.uid} onChange={set('uid')} options={[['', 'Seleccione…'], ...options.map((u) => [u.id, `${u.name} · ${u.username}`])]} />
        <Select full label="Mi cuenta quedará" value={f.after} onChange={set('after')} options={[['admin', 'Como administrador'], ['inactive', 'Sin acceso (dejo la empresa)']]} />
        <Input full label="Escriba TRANSFERIR" value={f.confirmation} onChange={set('confirmation')} />
        <Password value={f.password} onChange={set('password')} />
      </Form>
    </Modal>
  );
}

function UserForm({ user, onClose }) {
  const { me } = useApp();
  const self = user?.id === me.uid;
  const [f, setF] = useState(user
    ? { name: user.name, email: user.email, username: user.username, role: user.role, permissions: user.permissions }
    : { name: '', email: '', username: '', password: '', role: 'admin', permissions: ROLE_DEFAULTS.admin });
  const [mine, setMine] = useState('');
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const toggle = (p) => set('permissions')(f.permissions.includes(p) ? f.permissions.filter((x) => x !== p) : [...f.permissions, p]);
  const sensitive = f.role === 'superadmin' || user?.role === 'superadmin';
  return (
    <Modal title={user ? 'Editar administrador' : 'Agregar administrador'} onClose={onClose}>
      <Form onSubmit={async () => {
        if (sensitive) await reauth(mine);
        await call(user ? 'updateUser' : 'createUser', { ...f, uid: user?.id });
        onClose();
      }}>
        <Input full label="Nombre" value={f.name} onChange={set('name')} />
        <Input full label="Correo electrónico" type="email" value={f.email} onChange={set('email')} />
        <Input label="Usuario" value={f.username} onChange={set('username')} />
        <Select label="Rol" value={f.role} disabled={self} onChange={(role) => setF((s) => ({ ...s, role, permissions: ROLE_DEFAULTS[role] }))} options={Object.entries(ROLES)} />
        {!user && <Input full label="Contraseña temporal (mínimo 8)" type="text" minLength={8} value={f.password} onChange={set('password')} />}
        {f.role === 'superadmin'
          ? <p className="full muted">Control total: usuarios, anulaciones, configuración y auditoría.</p>
          : <fieldset className="full">
              <legend>Permisos</legend>
              {ROLE_ALLOWED[f.role].map((p) => (
                <label key={p} className="check"><input type="checkbox" checked={f.permissions.includes(p)} onChange={() => toggle(p)} /> {PERMISSIONS[p]}</label>
              ))}
            </fieldset>}
        {sensitive && <Password value={mine} onChange={setMine} />}
      </Form>
    </Modal>
  );
}

function ResetForm({ user, onClose }) {
  const [password, setPassword] = useState('');
  const [mine, setMine] = useState('');
  const sensitive = user.role === 'superadmin';
  return (
    <Modal title={`Restablecer acceso de ${user.name}`} onClose={onClose}>
      <Form onSubmit={async () => {
        if (sensitive) await reauth(mine);
        await call('resetPassword', { uid: user.id, password });
        onClose();
      }}>
        <Input full label="Nueva contraseña temporal (mínimo 8)" type="text" minLength={8} value={password} onChange={setPassword} />
        {sensitive && <Password value={mine} onChange={setMine} />}
      </Form>
    </Modal>
  );
}
