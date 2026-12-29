import { timingSafeEqual, createHash } from 'node:crypto';
import { firebase } from '../../server/admin.js';
import { AppError } from '../../server/service.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const hash = (s) => createHash('sha256').update(String(s)).digest();

async function loginByUsername(service, auth, { username, password }) {
  const bad = new AppError('Usuario o contraseña incorrectos.', 401);
  const email = await service.emailFor(username).catch(() => null);
  if (!email) throw bad;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${process.env.VITE_FIREBASE_API_KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  if (!res.ok) throw bad;
  const { localId } = await res.json();
  return { token: await auth.createCustomToken(localId) };
}

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'Método no permitido.' }, 405);
  try {
    const { action, data = {} } = await req.json();
    const { auth, service } = firebase();
    if (action === 'login') return json(await loginByUsername(service, auth, data));
    if (action === 'bootstrap') {
      const secret = process.env.SETUP_TOKEN;
      if (!secret || secret.length < 16 || !timingSafeEqual(hash(secret), hash(data.setupToken))) throw new AppError('Código de instalación incorrecto.', 403);
      return json(await service.bootstrap(data));
    }
    const token = (req.headers.get('authorization') || '').replace(/^Bearer /, '');
    const decoded = await auth.verifyIdToken(token, true).catch(() => { throw new AppError('Sesión no válida. Vuelva a iniciar sesión.', 401, 'auth'); });
    return json(await service.run(decoded.uid, action, data, decoded.auth_time));
  } catch (e) {
    if (e instanceof AppError) return json({ error: e.message, code: e.code }, e.status);
    console.error(e);
    return json({ error: 'Error del servidor. Intente de nuevo.' }, 500);
  }
};

export const config = { path: '/api' };
