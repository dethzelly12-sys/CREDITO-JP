// Sustituye a src/firebase.js SOLO en pruebas: misma interfaz, backend real, datos en memoria.
import { createService } from '../../server/service.js';
import { memoryFirebase } from '../fakes.js';

const fb = memoryFirebase();
const service = createService(fb);
let current = null;
const authListeners = new Set();
const emit = () => authListeners.forEach((f) => f(current));

export const configured = true;
export const onAuth = (cb) => { authListeners.add(cb); cb(current); return () => authListeners.delete(cb); };
export const logout = async () => { current = null; emit(); };
let authTime = 0;
export async function reauth(password) {
  if (fb.auth.users.get(current.uid).password !== password) throw new Error('Contraseña incorrecta.');
  authTime = Date.now() / 1000;
}
export async function call(action, data) {
  if (action === 'bootstrap') return service.bootstrap(data);
  return service.run(current.uid, action, data, authTime);
}
export async function login(id, password) {
  const user = [...fb.auth.users.values()].find((u) => (u.email === id || u.email === fb.data.get('usernames/' + id)?.value.email) && u.password === password && !u.disabled);
  if (!user) throw new Error('Usuario o contraseña incorrectos.');
  current = { uid: user.uid };
  authTime = Date.now() / 1000;
  emit();
}
export function watch(name, opts, cb) {
  let last;
  const push = () => {
    const rows = [...fb.data].filter(([k]) => k.startsWith(name + '/')).map(([k, v]) => ({ id: k.split('/')[1], ...structuredClone(v.value) }))
      .filter((r) => !opts.where || r[opts.where[0]] === opts.where[1]);
    const out = opts.docId ? rows.find((r) => r.id === opts.docId) || null : rows;
    const key = JSON.stringify(out);
    if (key !== last) { last = key; cb(out); }
  };
  fb.listeners.add(push);
  queueMicrotask(push);
  return () => fb.listeners.delete(push);
}
window.__test = { fb, service };
