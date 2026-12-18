import { initializeApp, getApps, getApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  getAuth,
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App instance
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const config = firebaseConfig as Record<string, any>;

// Initialize Firebase App Check (bot protection) automatically once reCAPTCHA site key is configured
const recaptchaSiteKey =
  (typeof config.recaptchaSiteKey === 'string' && config.recaptchaSiteKey.trim()) ||
  (typeof import.meta !== 'undefined' &&
    typeof import.meta.env?.VITE_RECAPTCHA_SITE_KEY === 'string' &&
    import.meta.env.VITE_RECAPTCHA_SITE_KEY.trim()) ||
  '';

if (typeof window !== 'undefined' && recaptchaSiteKey) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('Firebase App Check initialization skipped:', err);
  }
}

// Initialize Firebase Auth synchronously with IndexedDB + localStorage persistence fallback
function createAuthInstance(): Auth {
  if (typeof window !== 'undefined') {
    try {
      return initializeAuth(app, {
        persistence: [indexedDBLocalPersistence, browserLocalPersistence],
        popupRedirectResolver: browserPopupRedirectResolver,
      });
    } catch {
      // Fallback to existing auth instance on HMR / re-evaluation
    }
  }
  return getAuth(app);
}

export const auth = createAuthInstance();

// Initialize Cloud Firestore strictly against the isolated configured database ID ("arshod-inventory")
// with memoryLocalCache() so every device (normal Chrome, mobile Chrome, desktop, and Incognito)
// connects directly to live authoritative Cloud Firestore immediately on load/reload with zero stale
// IndexedDB cache, zero stuck pending mutations, and zero multi-tab IndexedDB lock startup delays.
// Genuine offline outages are handled cleanly by our durable localStorage outbox & offline fallback.
const databaseId: string | undefined = config.firestoreDatabaseId || undefined;

function createFirestoreInstance(): Firestore {
  if (typeof window !== 'undefined') {
    try {
      const memorySettings = {
        ignoreUndefinedProperties: true,
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      };
      return databaseId
        ? initializeFirestore(app, memorySettings, databaseId)
        : initializeFirestore(app, memorySettings);
    } catch {
      // Fallback if Firestore was already initialized in HMR/strict mode
    }
  }
  return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
}

export const db = createFirestoreInstance();
export const isFirestorePersistentCacheEnabled = false;

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isTransientServerReadError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('cancelled') ||
    code.includes('aborted') ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('firestore-server-timeout') ||
    msg.includes('failed to get document')
  );
}

async function raceWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('firestore-server-timeout')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Online-first single document read: fetches authoritative server data when online
 * and falls back to Chrome IndexedDB cache strictly on offline/network outages.
 */
export async function getDocServerFirst<T = DocumentData>(
  docRef: DocumentReference<T>,
  timeoutMs = 8000
): Promise<DocumentSnapshot<T>> {
  if (isBrowserOffline()) {
    return getDoc(docRef);
  }
  try {
    return await raceWithTimeout(getDocFromServer(docRef), timeoutMs);
  } catch (err) {
    if (isTransientServerReadError(err)) {
      return getDoc(docRef);
    }
    throw err;
  }
}

/**
 * Online-first query read: fetches authoritative server documents when online
 * and falls back to Chrome IndexedDB cache strictly on offline/network outages.
 */
export async function getDocsServerFirst<T = DocumentData>(
  q: Query<T>,
  timeoutMs = 10000
): Promise<QuerySnapshot<T>> {
  if (isBrowserOffline()) {
    return getDocs(q);
  }
  try {
    return await raceWithTimeout(getDocsFromServer(q), timeoutMs);
  } catch (err) {
    if (isTransientServerReadError(err)) {
      return getDocs(q);
    }
    throw err;
  }
}

export async function testConnection(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await getDocServerFirst(doc(db, 'settings', 'pin_check'), 2500);
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export default app;
