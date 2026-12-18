import React, { createContext, useContext, useState, useEffect } from 'react';
import {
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

const LEGACY_OWNER_SESSION_KEY = 'store_pos_legacy_owner_session_v2';
const LEGACY_STAFF_PIN_KEY = 'store_pos_legacy_staff_pin_v1';
const LEGACY_OWNER_VERIFIED_EMAILS_KEY = 'store_pos_legacy_owner_verified_emails_v1';

const STAFF_SESSION_STORAGE_KEY = 'store_pos_staff_session_v2';
const OWNER_SESSION_STORAGE_KEY = 'store_pos_local_owner_session_v1';
const OWNER_CREDENTIAL_STORAGE_KEY = 'store_pos_local_owner_cred_v1';
const AUTH_SESSION_HINT_KEY = 'store_pos_auth_hint_v1';
const STAFF_PIN_HASH_STORAGE_KEY = 'store_pos_staff_pin_hash_v2';
const ADMIN_KNOWN_PIN_STORAGE_KEY = 'store_pos_admin_known_pin_v1';
const PIN_LOCKOUT_STORAGE_KEY = 'store_pos_pin_lockout_v1';
const STAFF_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12-hour shift auto-expiry

export interface LocalAuthUser {
  uid: string;
  email: string | null;
  isAnonymous: boolean;
  emailVerified: boolean;
}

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

function readStoredOwnerSession(): LocalAuthUser | null {
  try {
    const raw = readStorage(OWNER_SESSION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.role === 'admin' && typeof parsed?.email === 'string' && parsed.email.trim()) {
        return {
          uid: typeof parsed.uid === 'string' ? parsed.uid : 'local-owner',
          email: parsed.email.trim().toLowerCase(),
          isAnonymous: false,
          emailVerified: true,
        };
      }
    }
  } catch {}
  return null;
}

function readValidStaffShiftSnapshot(): {
  role: UserRole;
  staffName: string;
} {
  removeStorage(LEGACY_OWNER_SESSION_KEY);
  removeStorage(LEGACY_STAFF_PIN_KEY);
  removeStorage(LEGACY_OWNER_VERIFIED_EMAILS_KEY);

  try {
    const cachedStaff = readStorage(STAFF_SESSION_STORAGE_KEY);
    if (cachedStaff) {
      const parsed = JSON.parse(cachedStaff);
      const issuedAt = typeof parsed?.timestamp === 'number' ? parsed.timestamp : 0;
      const isFresh = Date.now() - issuedAt < STAFF_SESSION_MAX_AGE_MS;

      if (parsed?.role === 'staff' && isFresh) {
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

interface StoredOwnerCred {
  email: string;
  passHash: string;
}

function readStoredOwnerCred(): StoredOwnerCred | null {
  try {
    const raw = readStorage(OWNER_CREDENTIAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (typeof parsed?.email === 'string' && typeof parsed?.passHash === 'string') {
      return { email: parsed.email.trim().toLowerCase(), passHash: parsed.passHash };
    }
  } catch {}
  return null;
}

export type UserRole = 'admin' | 'staff' | null;

interface AuthContextType {
  currentUser: LocalAuthUser | null;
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
  const initialOwner = readStoredOwnerSession();
  const initialStaff = initialOwner ? { role: null as UserRole, staffName: 'Counter Staff' } : readValidStaffShiftSnapshot();

  const [currentUser, setCurrentUser] = useState<LocalAuthUser | null>(initialOwner);
  const [role, setRole] = useState<UserRole>(initialOwner ? 'admin' : initialStaff.role);
  const [staffMemberName, setStaffMemberName] = useState<string>(initialStaff.staffName);

  const [staffPinHash, setStaffPinHash] = useState<string>(() => {
    const stored = readStorage(STAFF_PIN_HASH_STORAGE_KEY);
    return isValidStaffPinHashFormat(stored) ? (stored as string) : hashStaffPin(DEFAULT_STAFF_PIN);
  });

  const [adminKnownPin, setAdminKnownPin] = useState<string>(() => {
    const stored = readStorage(ADMIN_KNOWN_PIN_STORAGE_KEY);
    return stored && /^\d{4}$/.test(stored) ? stored : DEFAULT_STAFF_PIN;
  });

  const [pinLockoutSeconds, setPinLockoutSeconds] = useState<number>(() => {
    return evaluatePinLockout(readPinLockout()).remainingSeconds;
  });

  const [loading] = useState<boolean>(false);

  // Tick down active PIN lockout timer every second
  useEffect(() => {
    if (pinLockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      const check = evaluatePinLockout(readPinLockout());
      setPinLockoutSeconds(check.remainingSeconds);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pinLockoutSeconds]);

  // Cross-tab logout sync
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === STAFF_SESSION_STORAGE_KEY && !e.newValue && role === 'staff') {
        setRole(null);
      }
      if (e.key === OWNER_SESSION_STORAGE_KEY && !e.newValue && role === 'admin') {
        setCurrentUser(null);
        setRole(null);
      }
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, [role]);

  const isOwnerAdmin = role === 'admin' && currentUser !== null;
  const isStaff = role === 'staff' && !isOwnerAdmin;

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

    const isMatch = await verifyStaffPinHashAsync(cleanPin, staffPinHash);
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
    removeStorage(OWNER_SESSION_STORAGE_KEY);
    writeStorage(
      STAFF_SESSION_STORAGE_KEY,
      JSON.stringify({
        role: 'staff',
        name: 'Counter Staff',
        uid: 'local-staff',
        timestamp: Date.now(),
      })
    );
    writeStorage(AUTH_SESSION_HINT_KEY, '1');
    setCurrentUser(null);
    setRole('staff');
    setStaffMemberName('Counter Staff');
    return { success: true };
  };

  // Local template Owner Sign-In (persists credentials & session in browser localStorage)
  const signInAdmin = async (email: string, pass: string): Promise<{ success: boolean; error?: string }> => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !isValidOwnerEmail(cleanEmail)) {
      return {
        success: false,
        error: 'Please enter a valid owner email address.',
      };
    }

    if (!pass || pass.length < 6) {
      return {
        success: false,
        error: 'Password must be at least 6 characters long.',
      };
    }

    const existingCred = readStoredOwnerCred();
    if (existingCred && existingCred.email === cleanEmail) {
      const ok = await verifyStaffPinHashAsync(pass, existingCred.passHash);
      if (!ok) {
        return {
          success: false,
          error: 'Incorrect password for this local owner account. Use Forgot password below to reset it.',
        };
      }
    } else {
      const passHash = await hashStaffPinPbkdf2(pass);
      writeStorage(OWNER_CREDENTIAL_STORAGE_KEY, JSON.stringify({ email: cleanEmail, passHash }));
    }

    const localOwner: LocalAuthUser = {
      uid: 'local-owner',
      email: cleanEmail,
      isAnonymous: false,
      emailVerified: true,
    };

    removeStorage(STAFF_SESSION_STORAGE_KEY);
    writeStorage(
      OWNER_SESSION_STORAGE_KEY,
      JSON.stringify({ role: 'admin', uid: localOwner.uid, email: cleanEmail, timestamp: Date.now() })
    );
    writeStorage(AUTH_SESSION_HINT_KEY, '1');
    setCurrentUser(localOwner);
    setRole('admin');
    return { success: true };
  };

  const updateStaffPin = async (newPin: string): Promise<{ success: boolean; error?: string }> => {
    if (!isOwnerAdmin || !currentUser) {
      return { success: false, error: 'Only the Store Owner can change the Staff PIN.' };
    }

    const cleanPin = newPin.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      return { success: false, error: 'PIN must be exactly 4 numeric digits.' };
    }

    const hashed = await hashStaffPinPbkdf2(cleanPin);
    setAdminKnownPin(cleanPin);
    setStaffPinHash(hashed);
    writeStorage(STAFF_PIN_HASH_STORAGE_KEY, hashed);
    writeStorage(ADMIN_KNOWN_PIN_STORAGE_KEY, cleanPin);

    return { success: true };
  };

  const resetPassword = async (email: string) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !isValidOwnerEmail(cleanEmail)) {
      return {
        success: false,
        error: 'Please enter a valid Store Owner email address.',
      };
    }

    const existingCred = readStoredOwnerCred();
    if (!existingCred || existingCred.email === cleanEmail) {
      removeStorage(OWNER_CREDENTIAL_STORAGE_KEY);
      return {
        success: true,
        message: 'Local owner credentials cleared. You can now sign in with a new password.',
      };
    }

    removeStorage(OWNER_CREDENTIAL_STORAGE_KEY);
    return {
      success: true,
      message: 'Local owner credentials reset. Enter your desired password to sign in.',
    };
  };

  const signOut = async () => {
    removeStorage(STAFF_SESSION_STORAGE_KEY);
    removeStorage(OWNER_SESSION_STORAGE_KEY);
    removeStorage(AUTH_SESSION_HINT_KEY);
    setCurrentUser(null);
    setRole(null);
  };

  const displayAccountLabel = getVisibleAccountLabel(currentUser?.email, 'Store Owner');

  return (
    <AuthContext.Provider
      value={{
        currentUser: isOwnerAdmin ? currentUser : null,
        role: isOwnerAdmin ? 'admin' : isStaff ? 'staff' : null,
        loading,
        hasFirebaseSession: false,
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
