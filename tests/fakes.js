// Firebase simulado en memoria, solo para pruebas.
export function memoryFirebase() {
  const data = new Map(); // ruta -> { value }
  const listeners = new Set();
  const copy = (v) => (v === undefined ? undefined : structuredClone(v));
  const snap = (path) => {
    const rec = data.get(path);
    return { id: path.split('/')[1], exists: !!rec, data: () => copy(rec?.value), ref: docRef(...path.split('/')) };
  };
  const docRef = (c, i) => ({ path: `${c}/${i}`, id: i, get: async () => snap(`${c}/${i}`) });
  const query = (c, filters = []) => ({
    c, filters,
    doc: (i) => docRef(c, i),
    where: (f, op, v) => query(c, [...filters, [f, v]]),
    get: async () => ({ docs: [...data.keys()].filter((p) => p.startsWith(c + '/') && filters.every(([f, v]) => data.get(p).value[f] === v)).map(snap) }),
  });
  const apply = (ops) => {
    for (const [op, path, value] of ops) {
      if (op === 'create' && data.has(path)) throw new Error('ya existe ' + path);
      if (op === 'update' && !data.has(path)) throw new Error('no existe ' + path);
    }
    for (const [op, path, value] of ops) {
      if (op === 'delete') data.delete(path);
      else data.set(path, { value: op === 'update' ? { ...data.get(path).value, ...copy(value) } : copy(value) });
    }
    if (ops.length) listeners.forEach((fn) => fn());
  };
  // El Admin SDK de Firestore bloquea los documentos leídos en una transacción:
  // aquí se reproduce ejecutando las transacciones una detrás de otra.
  let queue = Promise.resolve();
  const db = {
    collection: (c) => query(c),
    batch() {
      const ops = [];
      return { update: (r, v) => ops.push(['update', r.path, v]), commit: async () => apply(ops) };
    },
    runTransaction(fn) {
      const run = queue.then(async () => {
        const ops = [];
        const tx = {
          get: async (r) => {
            if (ops.length) throw new Error('Firestore exige leer antes de escribir');
            await new Promise((ok) => setTimeout(ok, 0));
            return r.get();
          },
          set: (r, v) => ops.push(['set', r.path, v]),
          create: (r, v) => ops.push(['create', r.path, v]),
          update: (r, v) => ops.push(['update', r.path, v]),
          delete: (r) => ops.push(['delete', r.path]),
        };
        const out = await fn(tx);
        apply(ops);
        return out;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
  const users = new Map();
  let n = 0;
  const auth = {
    users,
    async createUser(u) {
      if ([...users.values()].some((x) => x.email === u.email)) throw Object.assign(new Error('dup'), { code: 'auth/email-already-exists' });
      const uid = 'uid_' + String(++n).padStart(4, '0');
      users.set(uid, { ...u, uid, disabled: false });
      return { uid };
    },
    async updateUser(uid, patch) { Object.assign(users.get(uid), patch); },
    async deleteUser(uid) { users.delete(uid); },
    async revokeRefreshTokens() {},
  };
  return { db, auth, data, listeners };
}
