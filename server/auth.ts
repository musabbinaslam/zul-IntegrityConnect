// Sign-in check for the API. With Firebase configured, every request must carry a valid ID token.
import type { NextFunction, Request, Response } from 'express';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { AppConfig } from '../shared/types.ts';
import { FirestoreStore, MemoryStore, type ClientStore } from './store.ts';

const env = process.env;
const webConfig =
  env.FIREBASE_PROJECT_ID && env.FIREBASE_WEB_API_KEY
    ? {
        apiKey: env.FIREBASE_WEB_API_KEY,
        authDomain: env.FIREBASE_AUTH_DOMAIN ?? `${env.FIREBASE_PROJECT_ID}.firebaseapp.com`,
        projectId: env.FIREBASE_PROJECT_ID,
        appId: env.FIREBASE_APP_ID ?? '',
      }
    : null;

export const localMode = webConfig === null;

if (localMode && env.NODE_ENV === 'production') {
  console.error('Firebase is not configured (FIREBASE_PROJECT_ID, FIREBASE_WEB_API_KEY). Refusing to run without sign-in.');
  process.exit(1);
}

export const appConfig: AppConfig = {
  auth: localMode ? 'local' : 'firebase',
  firebase: webConfig,
  authEmulator: env.FIREBASE_AUTH_EMULATOR_HOST ?? null,
};

let auth: Auth | null = null;
export let store: ClientStore;

if (localMode) {
  store = new MemoryStore();
} else {
  // With the emulators no credentials are needed; otherwise GOOGLE_APPLICATION_CREDENTIALS points at the service account file.
  const emulated = Boolean(env.FIREBASE_AUTH_EMULATOR_HOST && env.FIRESTORE_EMULATOR_HOST);
  const app = initializeApp({
    projectId: env.FIREBASE_PROJECT_ID,
    ...(emulated ? {} : { credential: applicationDefault() }),
  });
  auth = getAuth(app);
  store = new FirestoreStore(getFirestore(app));
}

declare module 'express-serve-static-core' {
  interface Request {
    uid?: string;
  }
}

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!auth) {
    req.uid = 'local';
    next();
    return;
  }
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  try {
    if (!token) throw new Error('no token');
    // The second argument also rejects accounts that were disabled or signed out everywhere.
    req.uid = (await auth.verifyIdToken(token, true)).uid;
    next();
  } catch {
    res.status(401).json({ error: 'Sign in again to continue.' });
  }
}
