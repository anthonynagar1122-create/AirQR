/**
 * Firebase bootstrap. The app runs on Firebase when VITE_FIREBASE_API_KEY and
 * VITE_FIREBASE_PROJECT_ID are set (in .env.local or the Vercel project's
 * Environment Variables). Without them it falls back to browser-local storage.
 */
import { getApp, getApps, initializeApp, type FirebaseOptions } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';

const env = import.meta.env;

/** Reads VITE_FIREBASE_<NAME>, falling back to FIREBASE_<NAME> / FIREBASE_<camelName>. */
const pick = (name: string, camel: string): string | undefined => {
  const v = env[`VITE_FIREBASE_${name}`] ?? env[`FIREBASE_${name}`] ?? env[`FIREBASE_${camel}`] ?? env[`VITE_FIREBASE_${camel}`];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

export const firebaseConfig: FirebaseOptions = {
  apiKey: pick('API_KEY', 'apiKey'),
  authDomain: pick('AUTH_DOMAIN', 'authDomain'),
  projectId: pick('PROJECT_ID', 'projectId'),
  storageBucket: pick('STORAGE_BUCKET', 'storageBucket'),
  messagingSenderId: pick('MESSAGING_SENDER_ID', 'messagingSenderId'),
  appId: pick('APP_ID', 'appId'),
  measurementId: pick('MEASUREMENT_ID', 'measurementId'),
};

export const firebaseEnabled = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

/** Shared demo restaurant is opt-in on Firebase, because every visitor shares one account. */
export const demoEnabled = !firebaseEnabled || env.VITE_ENABLE_DEMO === 'true';

const app = firebaseEnabled ? (getApps().length ? getApp() : initializeApp(firebaseConfig)) : null;

export const fbAuth = app ? getAuth(app) : null;

export const fs = app
  ? initializeFirestore(app, {
      ignoreUndefinedProperties: true,
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    })
  : null;

// Local development against `firebase emulators:start` (VITE_USE_EMULATORS=true).
const useEmulators = env.VITE_USE_EMULATORS === 'true';
if (useEmulators && fbAuth && fs) {
  connectAuthEmulator(fbAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(fs, '127.0.0.1', 8080);
}

/** A second app instance lets an owner create staff logins without being signed out. */
export function secondaryAuth() {
  const name = 'staff-provisioning';
  const second = getApps().find((a) => a.name === name) ?? initializeApp(firebaseConfig, name);
  const a = getAuth(second);
  if (useEmulators && !a.emulatorConfig) connectAuthEmulator(a, 'http://127.0.0.1:9099', { disableWarnings: true });
  return a;
}

/** Turns Firebase error codes into messages a restaurant owner understands. */
export function friendlyError(e: unknown): Error {
  const code = (e as { code?: string })?.code ?? '';
  const map: Record<string, string> = {
    'auth/email-already-in-use': 'An account with this email already exists',
    'auth/invalid-email': 'Enter a valid email',
    'auth/weak-password': 'Password must be at least 8 characters',
    'auth/invalid-credential': 'Wrong email or password',
    'auth/wrong-password': 'Wrong email or password',
    'auth/user-not-found': 'Wrong email or password',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/network-request-failed': 'No internet connection',
    'auth/requires-recent-login': 'Please log out and log in again, then retry',
    'permission-denied': 'You do not have permission to do that',
    unavailable: 'Cannot reach the server. Check your internet connection.',
  };
  if (map[code]) return new Error(map[code]);
  return e instanceof Error ? e : new Error(String(e));
}
