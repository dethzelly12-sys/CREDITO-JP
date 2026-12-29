import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signInWithCustomToken, signOut, EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { getFirestore, collection, doc, query, where, orderBy, limit, onSnapshot } from 'firebase/firestore';

const env = import.meta.env;
export const configured = !!env.VITE_FIREBASE_API_KEY;
const app = configured && initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID, appId: env.VITE_FIREBASE_APP_ID,
});
const auth = app && getAuth(app);
const db = app && getFirestore(app);

export const onAuth = (cb) => (configured ? onAuthStateChanged(auth, cb) : (cb(null), () => {}));
export const logout = () => signOut(auth);

/** Vuelve a pedir la contraseña; el servidor comprueba la hora de esta confirmación. */
export async function reauth(password) {
  const user = auth.currentUser;
  await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password))
    .catch(() => { throw new Error('Contraseña incorrecta.'); });
  await user.getIdToken(true);
}

export async function call(action, data) {
  const token = await auth?.currentUser?.getIdToken();
  const res = await fetch('/api', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }) },
    body: JSON.stringify({ action, data }),
  }).catch(() => { throw new Error('Sin conexión. Verifique internet y vuelva a intentar.'); });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'Error del servidor.'), { code: body.code });
  return body;
}

export async function login(identifier, password) {
  const id = identifier.trim();
  if (id.includes('@')) {
    await signInWithEmailAndPassword(auth, id, password).catch(() => { throw new Error('Usuario o contraseña incorrectos.'); });
  } else {
    const { token } = await call('login', { username: id, password });
    await signInWithCustomToken(auth, token);
  }
}

/** Escucha en tiempo real. Con `docId` entrega un documento; sin él, una lista. */
export function watch(name, opts, cb, onError) {
  if (opts.docId) return onSnapshot(doc(db, name, opts.docId), (s) => cb(s.exists() ? { id: s.id, ...s.data() } : null), onError);
  const parts = [];
  if (opts.where) parts.push(where(opts.where[0], '==', opts.where[1]));
  if (opts.orderBy) parts.push(orderBy(opts.orderBy, 'desc'));
  if (opts.limit) parts.push(limit(opts.limit));
  return onSnapshot(query(collection(db, name), ...parts), (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), onError);
}
