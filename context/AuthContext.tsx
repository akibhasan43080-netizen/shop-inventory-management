import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  User,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signInAnonymously,
  signOut as fbSignOut,
  onAuthStateChanged,
} from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import { auth, db, getDocServerFirst } from '../services/firebase';
import {
  isHiddenAdminEmail,
  isBuiltInOwnerEmail,
  isAuthorizedOwnerEmail,
  isValidOwnerEmail,
  getVisibleAccountLabel,
  hashStaffPin,
  hashStaffPinPbkdf2,
  verifyStaffPinHashAsync,
  isValidStaffPinHashFormat,
  PinLockoutState,
  evaluatePinLockout,
  recordFailedPinAttempt,
  clearPinLockout,
} from '../utils/securityGuards';

export const DEFAULT_STAFF_PIN = '1234';

// Legacy insecure keys to purge automatically on boot and sign-out
const LEGACY_OWNER_SESSION_KEY = 'arshod_owner_session_v2';
const LEGACY_STAFF_PIN_KEY = 'arshod_staff_pin_v1';
const LEGACY_OWNER_VERIFIED_EMAILS_KEY = 'arshod_owner_verified_emails_v1';

const STAFF_SESSION_STORAGE_KEY = 'arshod_staff_session_v2';
const AUTH_SESSION_HINT_KEY = 'arshod_auth_hint_v1';
const STAFF_PIN_HASH_STORAGE_KEY = 'arshod_staff_pin_hash_v2';
const PIN_LOCKOUT_STORAGE_KEY = 'arshod_pin_lockout_v1';
const STAFF_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12-hour shift auto-expiry

const SENSITIVE_APP_CACHE_KEYS = [
  'arshod_products_v2',
  'arshod_variants_v2',
  'arshod_categories_v2',
  'arshod_logs_v2',
  'arshod_stock_pieces_v1',
  'arshod_used_piece_uids_v1',
  'arshod_dues_v2',
  'arshod_drawer_v1',
  'arshod_special_customers_v1',
  'arshod_general_customer_sales_v1',
  'arshod_defected_items_v1',
  'arshod_receipts_v1',
  'arshod_google_user_email_v1',
  STAFF_SESSION_STORAGE_KEY,
  LEGACY_OWNER_VERIFIED_EMAILS_KEY,
  LEGACY_OWNER_SESSION_KEY,
  LEGACY_STAFF_PIN_KEY,
];

function readStorage(key: string): string | null {
  try {
    const val = localStorage.getItem(key);
    if (val) return val;
  } catch {}
  try {
    const val = sessionStorage.getItem(key);
    if (val) return val;
  } catch {}
  return null;
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
  try {
    sessionStorage.setItem(key, value);
  } catch {}
}

function removeStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {}
  try {
    sessionStorage.removeItem(key);
  } catch {}
  try {
    if (typeof document !== 'undefined') {
      document.cookie = `${key}=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`;
    }
  } catch {}
}

function purgeSensitiveLocalCaches(): void {
  SENSITIVE_APP_CACHE_KEYS.forEach((key) => removeStorage(key));
  removeStorage(AUTH_SESSION_HINT_KEY);
}

/**
 * UI-only fast-boot hint (NEVER elevates privileges — `role` still strictly waits for Firebase Auth).
 * Avoids showing a white loading splash to logged-out or Incognito users on cold start.
 */
function hasPersistedAuthHint(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (readStorage(AUTH_SESSION_HINT_KEY) === '1') return true;
    if (readStorage(STAFF_SESSION_STORAGE_KEY)) return true;
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith('firebase:authUser:')) {
        return true;
      }
    }
  } catch {}
  return false;
}

function readPinLockout(): PinLockoutState {
  try {
    const raw = readStorage(PIN_LOCKOUT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.failedAttempts === 'number' && typeof parsed?.lockedUntilMs === 'number') {
        return {
          failedAttempts: parsed.failedAttempts,
          lockedUntilMs: parsed.lockedUntilMs,
        };
      }
    }
  } catch {}
  return clearPinLockout();
}

function savePinLockout(state: PinLockoutState): void {
  writeStorage(PIN_LOCKOUT_STORAGE_KEY, JSON.stringify(state));
}

function readValidStaffShiftSnapshot(expectedFirebaseUid?: string): {
  role: UserRole;
  staffName: string;
} {
  // Always purge legacy insecure owner session, owner cache & plaintext PIN caches
  removeStorage(LEGACY_OWNER_SESSION_KEY);
  removeStorage(LEGACY_STAFF_PIN_KEY);
  removeStorage(LEGACY_OWNER_VERIFIED_EMAILS_KEY);

  try {
    const cachedStaff = readStorage(STAFF_SESSION_STORAGE_KEY);
    if (cachedStaff) {
      const parsed = JSON.parse(cachedStaff);
      const issuedAt = typeof parsed?.timestamp === 'number' ? parsed.timestamp : 0;
      const isFresh = Date.now() - issuedAt < STAFF_SESSION_MAX_AGE_MS;
      const boundUid = typeof parsed?.uid === 'string' ? parsed.uid : '';
      const uidMatches =
        !boundUid || !expectedFirebaseUid || boundUid === expectedFirebaseUid;

      if (parsed?.role === 'staff' && isFresh && uidMatches) {
        return {
          role: 'staff',
          staffName: parsed?.name || 'Counter Staff',
        };
      }
      removeStorage(STAFF_SESSION_STORAGE_KEY);
    }
  } catch {}

  return {
    role: null,
    staffName: 'Counter Staff',
  };
}

/**
 * Verifies whether a Firebase-authenticated email holds full store owner/admin privileges.
 * Checks built-in owner & silent root identities first, then checks the /owner_accounts/{email} Firestore registry.
 */
async function verifyAuthorizedOwnerSession(email?: string | null): Promise<boolean> {
  if (!email || typeof email !== 'string') return false;
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return false;

  if (isAuthorizedOwnerEmail(cleanEmail)) {
    return true;
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const snap = await getDocServerFirst(doc(db, 'owner_accounts', cleanEmail), 8000);
      return snap.exists() && snap.data()?.active === true;
    } catch (err) {
      const code = String((err as { code?: unknown })?.code || '').toLowerCase();
      const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
      const isTransient =
        code.includes('unavailable') ||
        code.includes('deadline-exceeded') ||
        msg.includes('timeout') ||
        msg.includes('network') ||
        msg.includes('offline');
      if (attempt === 0 && isTransient) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      console.warn('Owner account verification failed:', err);
      return false;
    }
  }
  return false;
}

export type UserRole = 'admin' | 'staff' | null;

interface AuthContextType {
  currentUser: User | null;
  role: UserRole;
  loading: boolean;
  hasFirebaseSession: boolean;
  isOwnerAdmin: boolean;
  isStaff: boolean;
  displayAccountLabel: string;
  staffMemberName: string;
  staffPin: string;
  pinLockoutSeconds: number;
  loginAsStaff: (pin: string) => Promise<{ success: boolean; error?: string; lockedSeconds?: number }>;
  signInAdmin: (email: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  signIn: (email: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  resetPassword: (email: string) => Promise<{ success: boolean; message?: string; error?: string }>;
  updateStaffPin: (newPin: string) => Promise<{ success: boolean; error?: string }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [hasFirebaseSession, setHasFirebaseSession] = useState<boolean>(false);
  // Never elevate role from localStorage before Firebase Auth state resolves
  const [role, setRole] = useState<UserRole>(null);
  const [staffMemberName, setStaffMemberName] = useState<string>('Counter Staff');

  // Store authoritative PIN hash for verification; plaintext PIN is kept ONLY in memory for verified owner session
  const [staffPinHash, setStaffPinHash] = useState<string>(() => {
    const stored = readStorage(STAFF_PIN_HASH_STORAGE_KEY);
    return isValidStaffPinHashFormat(stored) ? (stored as string) : hashStaffPin(DEFAULT_STAFF_PIN);
  });
  const [adminKnownPin, setAdminKnownPin] = useState<string>(DEFAULT_STAFF_PIN);
  const [pinLockoutSeconds, setPinLockoutSeconds] = useState<number>(() => {
    return evaluatePinLockout(readPinLockout()).remainingSeconds;
  });

  const [loading, setLoading] = useState<boolean>(() => hasPersistedAuthHint());
  const isExplicitSignOutRef = useRef(false);
  const staffLoginInFlightRef = useRef(false);
  const activeAuthSessionRef = useRef<string | null>(null);
  const pinHashSyncedRef = useRef(false);

  // Tick down active PIN lockout timer every second
  useEffect(() => {
    if (pinLockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      const check = evaluatePinLockout(readPinLockout());
      setPinLockoutSeconds(check.remainingSeconds);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pinLockoutSeconds]);

  // Synchronize salted Staff PIN hash from settings/pin_check (hash-only; never exposes plaintext PIN)
  useEffect(() => {
    let isMounted = true;
    const fetchRemotePinHash = async () => {
      try {
        const pinCheckRef = doc(db, 'settings', 'pin_check');
        const snap = await getDocServerFirst(pinCheckRef, 5000);
        if (!snap.metadata.fromCache) {
          pinHashSyncedRef.current = true;
        }
        if (snap.exists() && isMounted) {
          const data = snap.data();
          if (isValidStaffPinHashFormat(data?.staff_pin_hash)) {
            setStaffPinHash(data.staff_pin_hash);
            writeStorage(STAFF_PIN_HASH_STORAGE_KEY, data.staff_pin_hash);
          }
        }
      } catch (err) {
        console.warn('Could not read remote staff PIN hash:', err);
      }
    };

    void fetchRemotePinHash();
    let lastFocusPinSyncAt = Date.now();
    const handleFocusRefresh = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const now = Date.now();
      if (now - lastFocusPinSyncAt < 60_000) return;
      lastFocusPinSyncAt = now;
      void fetchRemotePinHash();
    };
    window.addEventListener('online', handleFocusRefresh);
    window.addEventListener('focus', handleFocusRefresh);
    return () => {
      isMounted = false;
      window.removeEventListener('online', handleFocusRefresh);
      window.removeEventListener('focus', handleFocusRefresh);
    };
  }, []);

  // Monitor genuine Firebase Auth state — Owners use Google/Email Auth, Floor Staff use Firebase Anonymous Auth
  useEffect(() => {
    // Purge legacy insecure caches immediately on mount
    removeStorage(LEGACY_OWNER_SESSION_KEY);
    removeStorage(LEGACY_STAFF_PIN_KEY);
    removeStorage(LEGACY_OWNER_VERIFIED_EMAILS_KEY);

    let isMounted = true;

    // Hard cap on initial auth splash so weak mobile networks never trap the UI on a white screen
    const bootSafetyTimer = window.setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 1600);

    const syncOwnerPinMetadata = async () => {
      try {
        const secSnap = await getDocServerFirst(doc(db, 'settings', 'security'), 5000);
        if (isMounted && secSnap.exists()) {
          const secData = secSnap.data();
          const remotePin = secData?.staff_pin;
          if (typeof remotePin === 'string' && /^\d{4}$/.test(remotePin)) {
            setAdminKnownPin(remotePin);
            const existingHash = typeof secData?.staff_pin_hash === 'string' ? secData.staff_pin_hash : '';
            const hasStrongMatchingHash =
              existingHash.startsWith('pbkdf2_v1$') &&
              (await verifyStaffPinHashAsync(remotePin, existingHash));

            const hashed = hasStrongMatchingHash ? existingHash : await hashStaffPinPbkdf2(remotePin);
            if (!isMounted) return;
            setStaffPinHash(hashed);
            writeStorage(STAFF_PIN_HASH_STORAGE_KEY, hashed);

            setDoc(
              doc(db, 'settings', 'pin_check'),
              { staff_pin_hash: hashed, updated_at: Date.now() },
              { merge: true }
            ).catch(() => {});
          }
        } else if (isMounted) {
          const defaultHash = await hashStaffPinPbkdf2(DEFAULT_STAFF_PIN);
          if (!isMounted) return;
          setStaffPinHash(defaultHash);
          writeStorage(STAFF_PIN_HASH_STORAGE_KEY, defaultHash);
          setDoc(
            doc(db, 'settings', 'pin_check'),
            { staff_pin_hash: defaultHash, updated_at: Date.now() },
            { merge: true }
          ).catch(() => {});
        }
      } catch (err) {
        console.warn('Could not sync owner security PIN metadata:', err);
      }
    };

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      window.clearTimeout(bootSafetyTimer);

      // 1. Verified Store Owner session (non-anonymous Firebase user with verified + allowlisted email)
      if (user && !user.isAnonymous && user.email) {
        const cleanEmail = user.email.trim().toLowerCase();
        const sessionKey = `admin:${user.uid}`;

        if (!user.emailVerified) {
          activeAuthSessionRef.current = null;
          await fbSignOut(auth).catch(() => {});
          if (!isMounted) return;
          setCurrentUser(null);
          setHasFirebaseSession(false);
          setRole(null);
          setLoading(false);
          return;
        }

        const isAuthorized = await verifyAuthorizedOwnerSession(cleanEmail);
        if (!isMounted) return;

        if (isAuthorized) {
          if (activeAuthSessionRef.current === sessionKey) {
            setLoading(false);
            return;
          }
          activeAuthSessionRef.current = sessionKey;
          isExplicitSignOutRef.current = false;
          writeStorage(AUTH_SESSION_HINT_KEY, '1');
          setCurrentUser(user);
          setHasFirebaseSession(true);
          setRole('admin');
          removeStorage(STAFF_SESSION_STORAGE_KEY);
          setLoading(false);
          void syncOwnerPinMetadata();
          return;
        }

        // Non-authorized email user: sign out immediately
        activeAuthSessionRef.current = null;
        removeStorage(AUTH_SESSION_HINT_KEY);
        await fbSignOut(auth).catch(() => {});
        if (!isMounted) return;
        setCurrentUser(null);
        setHasFirebaseSession(false);
        setRole(null);
        setLoading(false);
        return;
      }

      // 2. Authenticated Floor Staff session (active Firebase Anonymous Auth + fresh UID-bound shift token)
      if (user && user.isAnonymous) {
        if (!isMounted) return;
        const staffSnap = readValidStaffShiftSnapshot(user.uid);
        if (!isExplicitSignOutRef.current && (staffSnap.role === 'staff' || staffLoginInFlightRef.current)) {
          const sessionKey = `staff:${user.uid}`;
          if (activeAuthSessionRef.current === sessionKey) {
            setLoading(false);
            return;
          }
          activeAuthSessionRef.current = sessionKey;
          writeStorage(AUTH_SESSION_HINT_KEY, '1');
          setCurrentUser(null);
          setHasFirebaseSession(true);
          setRole('staff');
          setStaffMemberName(staffSnap.staffName);
          setLoading(false);
          return;
        }
        // Stale or explicitly signed-out anonymous session -> clean sign out
        activeAuthSessionRef.current = null;
        removeStorage(AUTH_SESSION_HINT_KEY);
        await fbSignOut(auth).catch(() => {});
        if (!isMounted) return;
        setCurrentUser(null);
        setHasFirebaseSession(false);
        setRole(null);
        setLoading(false);
        return;
      }

      // 3. No active Firebase Auth user -> always stay locked until verified PIN or Owner login
      if (!isMounted) return;
      activeAuthSessionRef.current = null;
      removeStorage(AUTH_SESSION_HINT_KEY);
      setCurrentUser(null);
      setHasFirebaseSession(false);
      if (!staffLoginInFlightRef.current) {
        setRole(null);
      }
      setLoading(false);
    });

    // Cross-tab logout sync
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === STAFF_SESSION_STORAGE_KEY && !e.newValue && (!auth.currentUser || auth.currentUser.isAnonymous)) {
        activeAuthSessionRef.current = null;
        setRole(null);
        setHasFirebaseSession(false);
      }
    };
    window.addEventListener('storage', handleStorageChange);

    return () => {
      isMounted = false;
      window.clearTimeout(bootSafetyTimer);
      unsubscribe();
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  // Re-establish Firebase Anonymous Auth and sync remote PIN hash automatically when internet returns
  // after an offline Staff shift sign-in or transient auth network error (so Staff never stays stuck at 0 data).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let isMounted = true;
    let reconnectInFlight = false;

    const handleReconnect = async () => {
      if (reconnectInFlight || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return;
      }
      reconnectInFlight = true;
      try {
        if (!pinHashSyncedRef.current) {
          try {
            const snap = await getDocServerFirst(doc(db, 'settings', 'pin_check'), 5000);
            if (!snap.metadata.fromCache) {
              pinHashSyncedRef.current = true;
            }
            if (snap.exists() && isMounted) {
              const remoteHash = snap.data()?.staff_pin_hash;
              if (isValidStaffPinHashFormat(remoteHash)) {
                setStaffPinHash(remoteHash);
                writeStorage(STAFF_PIN_HASH_STORAGE_KEY, remoteHash);
              }
            }
          } catch {
            // Keep cached PIN hash if still unreachable
          }
        }

        if (
          role === 'staff' &&
          !hasFirebaseSession &&
          !isExplicitSignOutRef.current &&
          !staffLoginInFlightRef.current
        ) {
          if (auth.currentUser?.isAnonymous) {
            activeAuthSessionRef.current = `staff:${auth.currentUser.uid}`;
            setHasFirebaseSession(true);
            return;
          }
          if (!auth.currentUser) {
            staffLoginInFlightRef.current = true;
            try {
              const cred = await signInAnonymously(auth);
              if (!isMounted || isExplicitSignOutRef.current) return;
              writeStorage(
                STAFF_SESSION_STORAGE_KEY,
                JSON.stringify({
                  role: 'staff',
                  name: 'Counter Staff',
                  uid: cred.user.uid,
                  timestamp: Date.now(),
                })
              );
              activeAuthSessionRef.current = `staff:${cred.user.uid}`;
              setHasFirebaseSession(true);
            } catch (err) {
              console.warn('Reconnect staff Firebase session upgrade deferred:', err);
            } finally {
              staffLoginInFlightRef.current = false;
            }
          }
        }
      } finally {
        reconnectInFlight = false;
      }
    };

    if (role === 'staff' && !hasFirebaseSession && typeof navigator !== 'undefined' && navigator.onLine !== false) {
      void handleReconnect();
    }

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void handleReconnect();
      }
    };

    const retryIntervalId =
      role === 'staff' && !hasFirebaseSession
        ? window.setInterval(() => {
            void handleReconnect();
          }, 4000)
        : null;

    window.addEventListener('online', handleReconnect);
    window.addEventListener('focus', handleReconnect);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      isMounted = false;
      if (retryIntervalId !== null) window.clearInterval(retryIntervalId);
      window.removeEventListener('online', handleReconnect);
      window.removeEventListener('focus', handleReconnect);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [role, hasFirebaseSession]);

  const isOwnerAdmin = role === 'admin' && currentUser !== null && !currentUser.isAnonymous && currentUser.emailVerified;
  const isStaff = role === 'staff' && !isOwnerAdmin;

  // Login as Floor Staff using 4-digit PIN (with PBKDF2 verification + brute-force lockout protection)
  const loginAsStaff = async (
    pin: string
  ): Promise<{ success: boolean; error?: string; lockedSeconds?: number }> => {
    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      return { success: false, error: 'Please enter a valid 4-digit Staff PIN.' };
    }

    const lockoutState = readPinLockout();
    const lockoutCheck = evaluatePinLockout(lockoutState);
    if (lockoutCheck.isLocked) {
      setPinLockoutSeconds(lockoutCheck.remainingSeconds);
      return {
        success: false,
        lockedSeconds: lockoutCheck.remainingSeconds,
        error: `Too many incorrect attempts. Please wait ${lockoutCheck.remainingSeconds}s before trying again.`,
      };
    }

    let authoritativeHash = staffPinHash;
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      try {
        const snap = await getDocServerFirst(doc(db, 'settings', 'pin_check'), 4000);
        if (!snap.metadata.fromCache) {
          pinHashSyncedRef.current = true;
        }
        if (snap.exists()) {
          const remoteHash = snap.data()?.staff_pin_hash;
          if (isValidStaffPinHashFormat(remoteHash)) {
            authoritativeHash = remoteHash;
            setStaffPinHash(authoritativeHash);
            writeStorage(STAFF_PIN_HASH_STORAGE_KEY, authoritativeHash);
          }
        }
      } catch {
        // Offline or slow network fallback uses cached salted PIN hash
      }
    }

    const isMatch = await verifyStaffPinHashAsync(cleanPin, authoritativeHash);
    if (!isMatch) {
      const updatedLockout = recordFailedPinAttempt(lockoutState);
      savePinLockout(updatedLockout);
      const afterCheck = evaluatePinLockout(updatedLockout);
      if (afterCheck.isLocked) {
        setPinLockoutSeconds(afterCheck.remainingSeconds);
        return {
          success: false,
          lockedSeconds: afterCheck.remainingSeconds,
          error: `Too many incorrect PIN attempts. Counter locked for ${afterCheck.remainingSeconds}s.`,
        };
      }
      return {
        success: false,
        error: 'Incorrect PIN. Please try again or ask the Store Owner.',
      };
    }

    savePinLockout(clearPinLockout());
    setPinLockoutSeconds(0);
    isExplicitSignOutRef.current = false;
    staffLoginInFlightRef.current = true;

    try {
      // Sign out any lingering owner account before establishing an isolated Anonymous Staff session
      if (auth.currentUser && !auth.currentUser.isAnonymous) {
        purgeSensitiveLocalCaches();
        await fbSignOut(auth).catch(() => {});
      }

      let activeUid = auth.currentUser?.isAnonymous ? auth.currentUser.uid : '';
      let firebaseAuthed = Boolean(auth.currentUser?.isAnonymous);

      writeStorage(
        STAFF_SESSION_STORAGE_KEY,
        JSON.stringify({
          role: 'staff',
          name: 'Counter Staff',
          uid: activeUid || undefined,
          timestamp: Date.now(),
        })
      );

      if (!firebaseAuthed) {
        try {
          const cred = await signInAnonymously(auth);
          activeUid = cred.user.uid;
          firebaseAuthed = true;
          writeStorage(
            STAFF_SESSION_STORAGE_KEY,
            JSON.stringify({
              role: 'staff',
              name: 'Counter Staff',
              uid: activeUid,
              timestamp: Date.now(),
            })
          );
        } catch (err: any) {
          const code = err?.code || '';
          if (code === 'auth/admin-restricted-operation' || code === 'auth/operation-not-allowed') {
            removeStorage(STAFF_SESSION_STORAGE_KEY);
            return {
              success: false,
              error:
                'Anonymous sign-in is disabled in Firebase Console. Ask the Store Owner to enable Authentication → Sign-in method → Anonymous.',
            };
          }
          if (code !== 'auth/network-request-failed') {
            removeStorage(STAFF_SESSION_STORAGE_KEY);
            return {
              success: false,
              error: 'Could not establish a secure counter session. Please check your connection and try again.',
            };
          }
        }
      }

      activeAuthSessionRef.current = firebaseAuthed && activeUid ? `staff:${activeUid}` : null;
      writeStorage(AUTH_SESSION_HINT_KEY, '1');
      setCurrentUser(null);
      setHasFirebaseSession(firebaseAuthed);
      setRole('staff');
      setStaffMemberName('Counter Staff');
      return { success: true };
    } finally {
      staffLoginInFlightRef.current = false;
    }
  };

  // Sign In with Email & Password (strictly Firebase-verified + emailVerified + allowlisted owner/hidden root)
  const signInAdmin = async (email: string, pass: string): Promise<{ success: boolean; error?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !isValidOwnerEmail(cleanEmail)) {
      return {
        success: false,
        error: 'Please enter a valid owner email address.',
      };
    }

    if (!pass) {
      return {
        success: false,
        error: 'Please enter your password.',
      };
    }

    isExplicitSignOutRef.current = false;

    try {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, pass);
      const isAuthorized = await verifyAuthorizedOwnerSession(cred.user.email);

      if (!isAuthorized) {
        await fbSignOut(auth).catch(() => {});
        return {
          success: false,
          error: 'Access denied. This account is not authorized for Store Owner access.',
        };
      }

      if (!cred.user.emailVerified) {
        await sendEmailVerification(cred.user).catch(() => {});
        await fbSignOut(auth).catch(() => {});
        return {
          success: false,
          error:
            'Please verify your email address first. A verification link has been sent to your inbox.',
        };
      }

      activeAuthSessionRef.current = `admin:${cred.user.uid}`;
      writeStorage(AUTH_SESSION_HINT_KEY, '1');
      removeStorage(STAFF_SESSION_STORAGE_KEY);
      setCurrentUser(cred.user);
      setHasFirebaseSession(true);
      setRole('admin');
      return { success: true };
    } catch (err: any) {
      const code = err?.code || '';

      if (code === 'auth/operation-not-allowed') {
        return {
          success: false,
          error:
            'Email/Password sign-in is disabled in Firebase Console. Enable Email/Password under Authentication → Sign-in method.',
        };
      }

      // Auto-provision password account on first sign-in for authorized built-in owner or silent root identity
      if (
        (code === 'auth/user-not-found' || code === 'auth/invalid-credential') &&
        (isHiddenAdminEmail(cleanEmail) || isBuiltInOwnerEmail(cleanEmail))
      ) {
        try {
          const newCred = await createUserWithEmailAndPassword(auth, cleanEmail, pass);
          if (!newCred.user.emailVerified) {
            await sendEmailVerification(newCred.user).catch(() => {});
            await fbSignOut(auth).catch(() => {});
            return {
              success: false,
              error:
                'Owner account created. Please click the verification link sent to your email before signing in.',
            };
          }
          activeAuthSessionRef.current = `admin:${newCred.user.uid}`;
          removeStorage(STAFF_SESSION_STORAGE_KEY);
          setCurrentUser(newCred.user);
          setHasFirebaseSession(true);
          setRole('admin');
          return { success: true };
        } catch (createErr: any) {
          const createCode = createErr?.code || '';
          if (createCode === 'auth/operation-not-allowed') {
            return {
              success: false,
              error:
                'Email/Password sign-in is disabled in Firebase Console. Enable Email/Password under Authentication → Sign-in method.',
            };
          }
          if (createCode === 'auth/email-already-in-use') {
            return {
              success: false,
              error:
                'Incorrect password for this account. Use Forgot password below or update/reset the user password in Firebase Authentication.',
            };
          }
          if (createCode === 'auth/weak-password') {
            return {
              success: false,
              error: 'Password must be at least 6 characters long.',
            };
          }
          return {
            success: false,
            error: 'Authentication failed. Please verify your credentials.',
          };
        }
      }

      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential' || code === 'auth/user-not-found') {
        return {
          success: false,
          error: 'Incorrect email or password. Use Forgot password below if you need to reset it.',
        };
      }

      if (code === 'auth/too-many-requests') {
        return {
          success: false,
          error: 'Too many failed sign-in attempts. Please wait a few minutes and try again.',
        };
      }

      return {
        success: false,
        error: 'Owner authentication failed. Please verify your credentials and try again.',
      };
    }
  };

  // Update 4-Digit Staff PIN (Strictly verified owner session only, hashed with PBKDF2-SHA256)
  const updateStaffPin = async (newPin: string): Promise<{ success: boolean; error?: string }> => {
    if (!isOwnerAdmin || !currentUser) {
      return { success: false, error: 'Only the verified Store Owner can change the Staff PIN.' };
    }

    const cleanPin = newPin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      return { success: false, error: 'PIN must be exactly 4 numeric digits.' };
    }

    const hashed = await hashStaffPinPbkdf2(cleanPin);
    setAdminKnownPin(cleanPin);
    setStaffPinHash(hashed);
    writeStorage(STAFF_PIN_HASH_STORAGE_KEY, hashed);

    try {
      const nowMs = Date.now();
      const securityDocRef = doc(db, 'settings', 'security');
      const pinCheckDocRef = doc(db, 'settings', 'pin_check');
      const actorLabel = isHiddenAdminEmail(currentUser.email)
        ? 'owner'
        : currentUser.email || 'owner';

      await Promise.all([
        // Owner-only private document (stores plaintext PIN for owner's "Show PIN" view)
        setDoc(
          securityDocRef,
          {
            staff_pin: cleanPin,
            staff_pin_hash: hashed,
            updated_at: nowMs,
            updated_by: actorLabel,
          },
          { merge: true }
        ),
        // Hash-only verification document (never stores plaintext PIN)
        setDoc(
          pinCheckDocRef,
          {
            staff_pin_hash: hashed,
            updated_at: nowMs,
          },
          { merge: true }
        ),
      ]);
    } catch (err) {
      console.warn('Could not persist staff PIN to Firestore:', err);
      return { success: false, error: 'Failed to save Staff PIN to Cloud database. Please try again.' };
    }

    return { success: true };
  };

  const resetPassword = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !isValidOwnerEmail(cleanEmail)) {
      return {
        success: false,
        error: 'Please enter a valid registered Store Owner email address.',
      };
    }

    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      return {
        success: true,
        message: 'Password reset link sent. Please check your inbox or spam folder.',
      };
    } catch (err: any) {
      if (err?.code === 'auth/operation-not-allowed') {
        return {
          success: false,
          error: 'Email/Password sign-in is disabled in Firebase Console.',
        };
      }
      console.error('Password reset error:', err);
      return {
        success: false,
        error: 'Failed to send password reset email. Please try again.',
      };
    }
  };

  const signOut = async () => {
    isExplicitSignOutRef.current = true;
    staffLoginInFlightRef.current = false;
    activeAuthSessionRef.current = null;
    purgeSensitiveLocalCaches();
    setCurrentUser(null);
    setHasFirebaseSession(false);
    setRole(null);
    try {
      await fbSignOut(auth);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const displayAccountLabel = getVisibleAccountLabel(currentUser?.email, 'Store Owner');

  return (
    <AuthContext.Provider
      value={{
        currentUser: isOwnerAdmin ? currentUser : null,
        role: isOwnerAdmin ? 'admin' : isStaff ? 'staff' : null,
        loading,
        hasFirebaseSession,
        isOwnerAdmin,
        isStaff,
        displayAccountLabel,
        staffMemberName,
        staffPin: isOwnerAdmin ? adminKnownPin : '',
        pinLockoutSeconds,
        loginAsStaff,
        signInAdmin,
        signIn: signInAdmin,
        resetPassword,
        updateStaffPin,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
