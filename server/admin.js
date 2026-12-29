import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { createService } from './service.js';

export function firebase() {
  if (!getApps().length) {
    const { FIREBASE_PROJECT_ID: projectId, FIREBASE_CLIENT_EMAIL: clientEmail, FIREBASE_PRIVATE_KEY: key } = process.env;
    if (!projectId || !clientEmail || !key) throw new Error('Faltan las variables FIREBASE_* en Netlify.');
    initializeApp({ credential: cert({ projectId, clientEmail, privateKey: key.replace(/\\n/g, '\n').replace(/^"|"$/g, '') }) });
  }
  const db = getFirestore();
  const auth = getAuth();
  return { db, auth, service: createService({ db, auth }) };
}
