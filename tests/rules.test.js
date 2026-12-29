// Requiere el emulador oficial: npm i -g firebase-tools && npm run test:rules (necesita Java).
import { test, before, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where } from 'firebase/firestore';

let env;
const as = (uid) => env.authenticatedContext(uid).firestore();
const user = (role, extra = {}) => ({ role, active: true, revoked: false, mustChangePassword: false, ...extra });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-creditos', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const seed = {
      'users/owner': user('superadmin'), 'users/owner2': user('superadmin'), 'users/exowner': user('superadmin', { active: false }), 'users/admin': user('admin'), 'users/cob': user('cobrador'),
      'users/off': user('admin', { active: false }), 'users/temp': user('admin', { mustChangePassword: true }),
      'clients/mine': { assignedTo: 'cob' }, 'clients/other': { assignedTo: '' },
      'payments/p1': { assignedTo: '' }, 'audit/a1': { type: 'x' }, 'usernames/juan': { email: 'j@x.com' },
    };
    for (const [p, v] of Object.entries(seed)) await setDoc(doc(db, p), v);
  });
});
after(() => env.cleanup());

test('nadie escribe desde el navegador, ni el propietario', async () => {
  for (const uid of ['owner', 'admin', 'cob']) {
    await assertFails(updateDoc(doc(as(uid), 'users/' + uid), { role: 'superadmin' }));
    await assertFails(setDoc(doc(as(uid), 'payments/nuevo'), { amountCents: 1 }));
    await assertFails(deleteDoc(doc(as(uid), 'payments/p1')));
    await assertFails(deleteDoc(doc(as(uid), 'audit/a1')));
  }
});
test('auditoría solo para el propietario', async () => {
  await assertSucceeds(getDoc(doc(as('owner'), 'audit/a1')));
  await assertFails(getDoc(doc(as('admin'), 'audit/a1')));
});
test('cobrador solo lee lo asignado', async () => {
  await assertSucceeds(getDoc(doc(as('cob'), 'clients/mine')));
  await assertFails(getDoc(doc(as('cob'), 'clients/other')));
  await assertSucceeds(getDocs(query(collection(as('cob'), 'clients'), where('assignedTo', '==', 'cob'))));
  await assertFails(getDocs(collection(as('cob'), 'clients')));
});
test('inactivos, contraseña temporal y anónimos no leen datos', async () => {
  for (const uid of ['off', 'temp', 'desconocido']) await assertFails(getDoc(doc(as(uid), 'clients/other')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'clients/other')));
  await assertFails(getDoc(doc(as('admin'), 'usernames/juan')));
});
test('un segundo propietario lee la auditoría; uno desactivado no', async () => {
  await assertSucceeds(getDoc(doc(as('owner2'), 'audit/a1')));
  await assertFails(getDoc(doc(as('exowner'), 'audit/a1')));
  await assertFails(updateDoc(doc(as('owner2'), 'users/owner'), { active: false }));
});
