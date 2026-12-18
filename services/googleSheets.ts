import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import {
  Product,
  Variant,
  Category,
  InventoryLog,
  DueRecord,
  DrawerTransaction,
  DefectedItemRecord,
  SpecialCustomer,
  GeneralCustomerSaleRecord,
} from '../types/inventory';
import { calculateAnalytics } from '../utils/analytics';
import { computePeriodFinancials, formatRemainingIncomeFormula } from '../utils/ledger';
import { computeCashDrawerBalance } from '../utils/cashRegister';
import { formatDualUnitTotals, isGaugeParentCategory, roundStockQuantity } from '../utils/units';
import {
  diffFixedMatrix,
  planKeyedSheetDiff,
  KeyedRowEntry,
  SheetValuePatch,
  normalizeSheetCell,
  sanitizeSheetTextCell,
} from '../utils/sheetsDiff';
import firebaseConfig from '../../firebase-applet-config.json';

export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

// Isolated Firebase Auth instance strictly for Google Workspace (Sheets) OAuth tokens.
// Routes OAuth via firebaseConfig.authDomain (never dynamic JS origins) and keeps the
// Store Owner's primary Email/Password Firebase session completely untouched.
const SHEETS_OAUTH_APP_NAME = 'arshod-sheets-oauth';
function getSheetsOAuthClient() {
  const existing = getApps().find((a) => a.name === SHEETS_OAUTH_APP_NAME);
  const oauthApp = existing || initializeApp(firebaseConfig, SHEETS_OAUTH_APP_NAME);
  return getAuth(oauthApp);
}

// In-memory token cache (NEVER persisted in localStorage or sessionStorage per security guidelines)
let cachedAccessToken: string | null = null;
let cachedGoogleUser: User | null = null;
let tokenExpiresAtMs = 0;
let proactiveRefreshTimer: ReturnType<typeof setTimeout> | null = null;
const SHEETS_AUTH_EXPIRED_CODE = 'SHEETS_AUTH_EXPIRED';

export const SPREADSHEET_ID_LOCAL_KEY = 'arshod_google_sheet_id_v1';
export const USER_EMAIL_LOCAL_KEY = 'arshod_google_user_email_v1';
const AUTO_SYNC_SETTING_KEY = 'arshod_sheets_auto_sync_v1';

export const SHEET_TAB_NAMES = {
  OVERVIEW: '📊 Overview & Summary',
  CATALOG: '📦 Inventory Catalog',
  LOGS: '📜 Audit Trail & Logs',
  DUES: '📒 Due Tracker (বাকি খাতা)',
  DRAWER: '💵 Cash Drawer',
  CUSTOMERS: '👥 Customer Ledger',
} as const;

export interface GoogleSheetsSyncStatus {
  isConnected: boolean;
  /** True when this browser tab holds a live OAuth access token ready for instant background writes. */
  hasActiveToken: boolean;
  userEmail: string | null;
  spreadsheetId: string | null;
  spreadsheetUrl: string | null;
  lastSyncedAt: string | null;
  isSyncing: boolean;
  autoSyncEnabled: boolean;
  error: string | null;
}

type SyncStatusListener = (status: GoogleSheetsSyncStatus) => void;
const listeners = new Set<SyncStatusListener>();

const getInitialStatus = (): GoogleSheetsSyncStatus => {
  const localSheetId = typeof window !== 'undefined' ? localStorage.getItem(SPREADSHEET_ID_LOCAL_KEY) : null;
  const localEmail = typeof window !== 'undefined' ? localStorage.getItem(USER_EMAIL_LOCAL_KEY) : null;
  const localAutoSync = typeof window !== 'undefined' ? localStorage.getItem(AUTO_SYNC_SETTING_KEY) : null;

  return {
    isConnected: !!localSheetId,
    hasActiveToken: false,
    userEmail: localEmail || null,
    spreadsheetId: localSheetId,
    spreadsheetUrl: localSheetId ? `https://docs.google.com/spreadsheets/d/${localSheetId}/edit` : null,
    lastSyncedAt: null,
    isSyncing: false,
    autoSyncEnabled: localAutoSync !== 'false',
    error: null,
  };
};

let currentStatus: GoogleSheetsSyncStatus = getInitialStatus();

// Single-flight locks & in-memory sheet cache for true incremental cell-level patching
let masterSpreadsheetResolvePromise: Promise<{ spreadsheetId: string; sheetIds: Record<string, number> }> | null = null;
let cachedSheetIdsForSpreadsheet: { spreadsheetId: string; sheetIds: Record<string, number> } | null = null;
let hydratedCacheSpreadsheetId: string | null = null;
let cachedSheetRows: {
  overview: (string | number)[][];
  catalog: (string | number)[][];
  logs: (string | number)[][];
  dues: (string | number)[][];
  drawer: (string | number)[][];
  customers: (string | number)[][];
} = {
  overview: [],
  catalog: [],
  logs: [],
  dues: [],
  drawer: [],
  customers: [],
};

interface PendingSyncArgs {
  products: Product[];
  variants: Variant[];
  categories: Category[];
  logs: InventoryLog[];
  dueRecords: DueRecord[];
  drawerTransactions?: DrawerTransaction[];
  defectedItems?: DefectedItemRecord[];
  specialCustomers?: SpecialCustomer[];
  generalCustomerSales?: GeneralCustomerSaleRecord[];
  forceRefreshFromSheet?: boolean;
}

let isSyncInFlight = false;
let queuedSyncArgs: PendingSyncArgs | null = null;

function notifyListeners() {
  listeners.forEach(fn => fn({ ...currentStatus }));
}

export function subscribeToGoogleSheetsStatus(listener: SyncStatusListener): () => void {
  listeners.add(listener);
  listener({ ...currentStatus });
  return () => {
    listeners.delete(listener);
  };
}

export function getGoogleSheetsStatus(): GoogleSheetsSyncStatus {
  return { ...currentStatus };
}

export function getCachedAccessToken(): string | null {
  return cachedAccessToken;
}

function clearProactiveRefreshTimer() {
  if (proactiveRefreshTimer) {
    clearTimeout(proactiveRefreshTimer);
    proactiveRefreshTimer = null;
  }
}

function clearActiveAccessToken() {
  clearProactiveRefreshTimer();
  cachedAccessToken = null;
  tokenExpiresAtMs = 0;
  currentStatus.hasActiveToken = false;
}

function setActiveAccessToken(token: string, expiresInSeconds?: number) {
  cachedAccessToken = token;
  const ttlSec = Math.max(300, Number(expiresInSeconds) || 3500);
  tokenExpiresAtMs = Date.now() + ttlSec * 1000;
  currentStatus.hasActiveToken = true;
  currentStatus.error = null;

  clearProactiveRefreshTimer();
  if (typeof window !== 'undefined') {
    const expiryDelayMs = Math.max(60_000, ttlSec * 1000 - 15_000);
    proactiveRefreshTimer = setTimeout(() => {
      proactiveRefreshTimer = null;
      if (Date.now() >= tokenExpiresAtMs - 15_000) {
        clearActiveAccessToken();
        notifyListeners();
      }
    }, expiryDelayMs);
  }
}

export function setAutoSyncEnabled(enabled: boolean) {
  currentStatus.autoSyncEnabled = enabled;
  try {
    localStorage.setItem(AUTO_SYNC_SETTING_KEY, enabled ? 'true' : 'false');
  } catch {}
  notifyListeners();
}

function resetInMemorySheetCache() {
  cachedSheetIdsForSpreadsheet = null;
  hydratedCacheSpreadsheetId = null;
  cachedSheetRows = {
    overview: [],
    catalog: [],
    logs: [],
    dues: [],
    drawer: [],
    customers: [],
  };
}

/**
 * Read saved master spreadsheet ID from localStorage and Firestore so we NEVER accidentally
 * create a duplicate spreadsheet when one already exists for this store.
 */
async function readPersistedSpreadsheetConfig(): Promise<{
  spreadsheetId: string | null;
  userEmail: string | null;
  lastSyncedAt: string | null;
}> {
  let spreadsheetId: string | null = currentStatus.spreadsheetId;
  let userEmail: string | null = currentStatus.userEmail;
  let lastSyncedAt: string | null = currentStatus.lastSyncedAt;

  try {
    const localId = localStorage.getItem(SPREADSHEET_ID_LOCAL_KEY);
    if (!spreadsheetId && localId) spreadsheetId = localId;
    const localEmail = localStorage.getItem(USER_EMAIL_LOCAL_KEY);
    if (!userEmail && localEmail) userEmail = localEmail;
  } catch {}

  try {
    const sheetsDocRef = doc(db, 'settings', 'google_sheets');
    const snap = await getDoc(sheetsDocRef);
    if (snap.exists()) {
      const data = snap.data();
      if (typeof data?.spreadsheet_id === 'string' && data.spreadsheet_id.trim()) {
        // Firestore is the shared source of truth across devices
        spreadsheetId = data.spreadsheet_id.trim();
        try {
          localStorage.setItem(SPREADSHEET_ID_LOCAL_KEY, spreadsheetId);
        } catch {}
      } else if (data?.spreadsheet_id === null) {
        // Fresh launch state with null inputs in Firestore clears any stale local browser cache
        spreadsheetId = null;
        userEmail = null;
        lastSyncedAt = null;
        try {
          localStorage.removeItem(SPREADSHEET_ID_LOCAL_KEY);
          localStorage.removeItem(USER_EMAIL_LOCAL_KEY);
        } catch {}
      }
      if (typeof data?.user_email === 'string' && data.user_email.trim()) {
        userEmail = data.user_email.trim();
      }
      if (typeof data?.last_synced_at === 'string' && data.last_synced_at.trim()) {
        lastSyncedAt = data.last_synced_at.trim();
      }
    }
  } catch (e) {
    console.warn('Could not read remote google_sheets settings from Firestore:', e);
  }

  return { spreadsheetId, userEmail, lastSyncedAt };
}

/**
 * Reset in-memory and local Google Sheets state during a one-time fresh launch wipe.
 */
export function resetGoogleSheetsForFreshLaunch(): void {
  clearActiveAccessToken();
  cachedGoogleUser = null;
  resetInMemorySheetCache();
  currentStatus.isConnected = false;
  currentStatus.hasActiveToken = false;
  currentStatus.isSyncing = false;
  currentStatus.spreadsheetId = null;
  currentStatus.spreadsheetUrl = null;
  currentStatus.userEmail = null;
  currentStatus.lastSyncedAt = null;
  currentStatus.error = null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.removeItem(SPREADSHEET_ID_LOCAL_KEY);
      localStorage.removeItem(USER_EMAIL_LOCAL_KEY);
    }
  } catch {}
  notifyListeners();
}

/**
 * Check whether an unexpired in-memory Google Sheets access token is available.
 * Never invokes raw GIS origin-bound iframes so dynamic preview/production origins never fail.
 */
export async function refreshAccessTokenSilently(_options?: {
  ignoreCooldown?: boolean;
}): Promise<string | null> {
  const now = Date.now();
  if (cachedAccessToken && (tokenExpiresAtMs === 0 || now < tokenExpiresAtMs - 10_000)) {
    return cachedAccessToken;
  }
  return null;
}

/**
 * Guarantee an unexpired in-memory access token if one is active for this session.
 */
export async function ensureValidAccessToken(options?: {
  forceRefresh?: boolean;
  ignoreCooldown?: boolean;
}): Promise<string | null> {
  if (options?.forceRefresh) {
    clearActiveAccessToken();
    notifyListeners();
    return null;
  }

  const now = Date.now();
  if (cachedAccessToken && (tokenExpiresAtMs === 0 || now < tokenExpiresAtMs - 10_000)) {
    return cachedAccessToken;
  }

  if (tokenExpiresAtMs > 0 && now >= tokenExpiresAtMs - 10_000) {
    clearActiveAccessToken();
    notifyListeners();
  }

  return null;
}

/**
 * Initialize stored configuration on boot (preserves linked Master Spreadsheet ID).
 */
export async function initGoogleSheetsService() {
  try {
    const savedAutoSync = localStorage.getItem(AUTO_SYNC_SETTING_KEY);
    currentStatus.autoSyncEnabled = savedAutoSync !== 'false';

    const persisted = await readPersistedSpreadsheetConfig();
    if (persisted.spreadsheetId) {
      currentStatus.spreadsheetId = persisted.spreadsheetId;
      currentStatus.spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${persisted.spreadsheetId}/edit`;
      currentStatus.isConnected = true;
      currentStatus.userEmail = persisted.userEmail || currentStatus.userEmail;
      currentStatus.lastSyncedAt = persisted.lastSyncedAt || currentStatus.lastSyncedAt;
    } else {
      currentStatus.spreadsheetId = null;
      currentStatus.spreadsheetUrl = null;
      currentStatus.isConnected = false;
      currentStatus.userEmail = null;
      currentStatus.lastSyncedAt = null;
    }
    currentStatus.hasActiveToken = !!cachedAccessToken && !!currentStatus.spreadsheetId;

    notifyListeners();
  } catch (err) {
    console.warn('initGoogleSheetsService error:', err);
  }
}

// Clear in-memory Sheets access token whenever the Store Owner signs out of Firebase
onAuthStateChanged(auth, (user) => {
  if (!user) {
    clearActiveAccessToken();
    cachedGoogleUser = null;
    resetInMemorySheetCache();
    void fbSignOut(getSheetsOAuthClient()).catch(() => {});
    notifyListeners();
  } else if (cachedAccessToken) {
    currentStatus.isConnected = true;
    currentStatus.hasActiveToken = true;
    notifyListeners();
  }
});

/**
 * Connect to Google Sheets via Firebase Authentication (GoogleAuthProvider + signInWithPopup).
 * Routes OAuth through Firebase's authorized authDomain handler (never raw page origins),
 * immediately enables live sync, and preserves any previously linked master spreadsheet.
 */
export async function connectGoogleSheets(): Promise<{ success: boolean; error?: string }> {
  currentStatus.isSyncing = false;
  currentStatus.error = null;
  notifyListeners();

  try {
    // Refresh persisted spreadsheet ID first so we never lose link to the existing Master Sheet
    const persisted = await readPersistedSpreadsheetConfig();
    if (persisted.spreadsheetId) {
      currentStatus.spreadsheetId = persisted.spreadsheetId;
      currentStatus.spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${persisted.spreadsheetId}/edit`;
      if (persisted.userEmail && !currentStatus.userEmail) {
        currentStatus.userEmail = persisted.userEmail;
      }
    }

    return await connectViaFirebaseAuth();
  } catch (err: any) {
    console.error('connectGoogleSheets failed:', err);
    currentStatus.isSyncing = false;
    currentStatus.error = err.message || 'Google authorization failed.';
    notifyListeners();
    return { success: false, error: currentStatus.error || undefined };
  }
}

async function connectViaFirebaseAuth(): Promise<{ success: boolean; error?: string }> {
  try {
    const sheetsAuth = getSheetsOAuthClient();
    const provider = new GoogleAuthProvider();
    provider.addScope(SHEETS_SCOPE);
    provider.setCustomParameters({
      prompt: currentStatus.spreadsheetId ? 'select_account' : 'consent',
      ...(currentStatus.userEmail ? { login_hint: currentStatus.userEmail } : {}),
    });

    const result = await signInWithPopup(sheetsAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);

    if (!credential?.accessToken) {
      throw new Error('Google did not return an access token for Google Sheets. Please grant spreadsheet permission when prompted.');
    }

    setActiveAccessToken(credential.accessToken, 3500);
    cachedGoogleUser = result.user;

    const email = result.user.email || currentStatus.userEmail || '';
    currentStatus.userEmail = email;
    currentStatus.isConnected = true;
    currentStatus.autoSyncEnabled = true;
    currentStatus.isSyncing = false;
    currentStatus.error = null;
    resetInMemorySheetCache();

    try {
      localStorage.setItem(USER_EMAIL_LOCAL_KEY, email);
      localStorage.setItem(AUTO_SYNC_SETTING_KEY, 'true');
    } catch {}

    notifyListeners();
    return { success: true };
  } catch (err: any) {
    console.error('connectViaFirebaseAuth failed:', err);
    currentStatus.isSyncing = false;
    const code = err?.code || '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      currentStatus.error = 'Google sign-in popup was closed before completing authorization.';
    } else if (code === 'auth/popup-blocked') {
      currentStatus.error = 'Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
    } else if (code === 'auth/unauthorized-domain') {
      currentStatus.error = `This domain (${typeof window !== 'undefined' ? window.location.hostname : ''}) is not yet added to Firebase Authorized Domains.`;
    } else if (code === 'auth/operation-not-allowed') {
      currentStatus.error = 'Google Sign-In is disabled in Firebase Authentication settings.';
    } else {
      currentStatus.error = err?.message || 'Google Sheets authorization was cancelled.';
    }
    notifyListeners();
    return { success: false, error: currentStatus.error || undefined };
  }
}

export function disconnectGoogleSheets() {
  clearActiveAccessToken();
  cachedGoogleUser = null;
  currentStatus.isConnected = false;
  currentStatus.isSyncing = false;
  currentStatus.userEmail = null;
  currentStatus.error = null;
  resetInMemorySheetCache();
  void fbSignOut(getSheetsOAuthClient()).catch(() => {});
  // Note: We intentionally keep SPREADSHEET_ID_LOCAL_KEY and Firestore settings/google_sheets
  // intact so reconnecting links back to the exact same Master Spreadsheet instead of creating duplicates.
  notifyListeners();
}

/**
 * Resolve the single master Google Spreadsheet and its tab sheetIds.
 * Uses a single-flight promise lock AND always checks localStorage + Firestore before
 * ever creating a spreadsheet so duplicate spreadsheets can NEVER be created accidentally.
 */
async function resolveMasterSpreadsheet(
  token: string
): Promise<{ spreadsheetId: string; sheetIds: Record<string, number> }> {
  if (
    cachedSheetIdsForSpreadsheet &&
    currentStatus.spreadsheetId &&
    cachedSheetIdsForSpreadsheet.spreadsheetId === currentStatus.spreadsheetId
  ) {
    return cachedSheetIdsForSpreadsheet;
  }

  if (masterSpreadsheetResolvePromise) {
    return masterSpreadsheetResolvePromise;
  }

  masterSpreadsheetResolvePromise = (async () => {
    // Step 1: Always check memory, localStorage, AND Firestore before considering creation
    const persisted = await readPersistedSpreadsheetConfig();
    const existingId = persisted.spreadsheetId || currentStatus.spreadsheetId;

    if (existingId) {
      currentStatus.spreadsheetId = existingId;
      currentStatus.spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${existingId}/edit`;

      const checkRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${existingId}?fields=spreadsheetId,sheets.properties`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10000),
        }
      );

      if (checkRes.status === 401 || checkRes.status === 403) {
        clearActiveAccessToken();
        notifyListeners();
        throw new Error(SHEETS_AUTH_EXPIRED_CODE);
      }

      if (checkRes.status === 404) {
        // NEVER silently spawn a second spreadsheet if an existing ID is missing
        throw new Error(
          'Linked Google Spreadsheet could not be found in Drive. Please verify it was not deleted or moved to Trash.'
        );
      }

      if (!checkRes.ok) {
        const errText = await checkRes.text();
        throw new Error(`Could not verify existing Google Spreadsheet (${checkRes.status}): ${errText}`);
      }

      const meta = await checkRes.json();
      const sheetIds: Record<string, number> = {};
      for (const s of meta.sheets || []) {
        if (s.properties?.title && typeof s.properties?.sheetId === 'number') {
          sheetIds[s.properties.title] = s.properties.sheetId;
        }
      }

      // Ensure all 6 required tabs exist (only add missing tabs; never delete user tabs)
      const requiredTabs = [
        SHEET_TAB_NAMES.OVERVIEW,
        SHEET_TAB_NAMES.CATALOG,
        SHEET_TAB_NAMES.LOGS,
        SHEET_TAB_NAMES.DUES,
        SHEET_TAB_NAMES.DRAWER,
        SHEET_TAB_NAMES.CUSTOMERS,
      ];

      const missingTabs = requiredTabs.filter(tab => sheetIds[tab] === undefined);
      if (missingTabs.length > 0) {
        const addRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${existingId}:batchUpdate`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              requests: missingTabs.map(title => ({
                addSheet: { properties: { title } },
              })),
            }),
            signal: AbortSignal.timeout(10000),
          }
        );
        if (addRes.ok) {
          const addData = await addRes.json();
          for (const reply of addData.replies || []) {
            const props = reply?.addSheet?.properties;
            if (props?.title && typeof props?.sheetId === 'number') {
              sheetIds[props.title] = props.sheetId;
            }
          }
        }
      }

      cachedSheetIdsForSpreadsheet = { spreadsheetId: existingId, sheetIds };
      notifyListeners();
      return cachedSheetIdsForSpreadsheet;
    }

    // Step 2: ONLY create a new spreadsheet when NO spreadsheet ID exists anywhere (memory, localStorage, or Firestore)
    const createPayload = {
      properties: {
        title: 'Arshod Cloth Store — Master Store Database (লাইভ ডাটাবেজ)',
        locale: 'en_US',
        timeZone: 'Asia/Dhaka',
      },
      sheets: [
        {
          properties: {
            title: SHEET_TAB_NAMES.OVERVIEW,
            gridProperties: { rowCount: 100, columnCount: 10, frozenRowCount: 2 },
          },
        },
        {
          properties: {
            title: SHEET_TAB_NAMES.CATALOG,
            gridProperties: { rowCount: 1000, columnCount: 14, frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: SHEET_TAB_NAMES.LOGS,
            gridProperties: { rowCount: 5000, columnCount: 13, frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: SHEET_TAB_NAMES.DUES,
            gridProperties: { rowCount: 2000, columnCount: 15, frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: SHEET_TAB_NAMES.DRAWER,
            gridProperties: { rowCount: 3000, columnCount: 9, frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: SHEET_TAB_NAMES.CUSTOMERS,
            gridProperties: { rowCount: 2000, columnCount: 11, frozenRowCount: 1 },
          },
        },
      ],
    };

    const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(createPayload),
      signal: AbortSignal.timeout(12000),
    });

    if (createRes.status === 401 || createRes.status === 403) {
      clearActiveAccessToken();
      notifyListeners();
      throw new Error(SHEETS_AUTH_EXPIRED_CODE);
    }

    if (!createRes.ok) {
      const errText = await createRes.text();
      throw new Error(`Failed to create Google Spreadsheet: ${errText}`);
    }

    const created = await createRes.json();
    const newId: string = created.spreadsheetId;
    const sheetIds: Record<string, number> = {};
    for (const s of created.sheets || []) {
      if (s.properties?.title && typeof s.properties?.sheetId === 'number') {
        sheetIds[s.properties.title] = s.properties.sheetId;
      }
    }

    currentStatus.spreadsheetId = newId;
    currentStatus.spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${newId}/edit`;
    cachedSheetIdsForSpreadsheet = { spreadsheetId: newId, sheetIds };
    // Brand-new empty spreadsheet -> mark cache hydrated as empty
    hydratedCacheSpreadsheetId = newId;
    cachedSheetRows = {
      overview: [],
      catalog: [],
      logs: [],
      dues: [],
      drawer: [],
      customers: [],
    };

    try {
      localStorage.setItem(SPREADSHEET_ID_LOCAL_KEY, newId);
      await setDoc(
        doc(db, 'settings', 'google_sheets'),
        {
          spreadsheet_id: newId,
          spreadsheet_url: currentStatus.spreadsheetUrl,
          user_email: currentStatus.userEmail || '',
          updated_at: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch (err) {
      console.warn('Could not persist sheet ID to Firestore:', err);
    }

    notifyListeners();
    return cachedSheetIdsForSpreadsheet;
  })();

  try {
    return await masterSpreadsheetResolvePromise;
  } finally {
    masterSpreadsheetResolvePromise = null;
  }
}

/**
 * Read current sheet contents once per session (or on manual refresh) so our diff engine
 * knows the exact values sitting in Google Sheets and only patches changed cells.
 */
async function hydrateExistingSheetCache(spreadsheetId: string, token: string): Promise<void> {
  const ranges = [
    `'${SHEET_TAB_NAMES.OVERVIEW}'!A1:D60`,
    `'${SHEET_TAB_NAMES.CATALOG}'!A1:N5000`,
    `'${SHEET_TAB_NAMES.LOGS}'!A1:M10000`,
    `'${SHEET_TAB_NAMES.DUES}'!A1:O5000`,
    `'${SHEET_TAB_NAMES.DRAWER}'!A1:I5000`,
    `'${SHEET_TAB_NAMES.CUSTOMERS}'!A1:K5000`,
  ];

  const query = ranges.map(r => `ranges=${encodeURIComponent(r)}`).join('&');
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${query}&valueRenderOption=UNFORMATTED_VALUE`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12000),
    }
  );

  if (res.status === 401 || res.status === 403) {
    clearActiveAccessToken();
    notifyListeners();
    throw new Error(SHEETS_AUTH_EXPIRED_CODE);
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Could not read existing Google Sheet state (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const valueRanges = data.valueRanges || [];

  cachedSheetRows = {
    overview: (valueRanges[0]?.values as (string | number)[][]) || [],
    catalog: (valueRanges[1]?.values as (string | number)[][]) || [],
    logs: (valueRanges[2]?.values as (string | number)[][]) || [],
    dues: (valueRanges[3]?.values as (string | number)[][]) || [],
    drawer: (valueRanges[4]?.values as (string | number)[][]) || [],
    customers: (valueRanges[5]?.values as (string | number)[][]) || [],
  };
  hydratedCacheSpreadsheetId = spreadsheetId;
}

export const CATALOG_HEADERS = [
  'SKU Barcode',
  'Demographic',
  'Sub-Category',
  'Product Design Name',
  'Size',
  'Color',
  'Stock Quantity',
  'Retail Price (৳)',
  'Wholesale Cost (৳)',
  'Total Retail Value (৳)',
  'Total Wholesale Cost (৳)',
  'Potential Margin (৳)',
  'Min Stock Alert',
  'Stock Status',
];

export const LOG_HEADERS = [
  'Timestamp (Date & Time)',
  'Transaction Type',
  'SKU Barcode',
  'Product / Style Name',
  'Quantity Delta',
  'Stock Before',
  'Stock After',
  'Retail Price (৳)',
  'Wholesale Cost (৳)',
  'Discount Amount (৳)',
  'Staff / Receipt / Invoice Notes',
  'Created At (ISO)',
  'Record ID',
];

export const DUE_HEADERS = [
  'Receipt / Invoice #',
  'Customer Name',
  'Customer Phone',
  'Product / Item',
  'Quantity',
  'Total Bill (৳)',
  'Discount (৳)',
  'Paid Amount (৳)',
  'Outstanding Due (৳)',
  'Payment Method',
  'Status',
  'Date Created',
  'Last Updated',
  'Ledger Notes',
  'Record ID',
];

export const DRAWER_HEADERS = [
  'Timestamp (Date & Time)',
  'Transaction Type',
  'Category',
  'Amount (৳)',
  'Recorded By',
  'Role',
  'Notes',
  'Created At (ISO)',
  'Record ID',
];

export const CUSTOMER_HEADERS = [
  'Customer Type',
  'Customer Name',
  'Phone Number',
  'Address / Reference',
  'Total Purchased (৳)',
  'Total Paid (৳)',
  'Outstanding Due (৳)',
  'Transactions Count',
  'Last Activity',
  'Notes',
  'Record ID',
];

function makeLogKey(createdAtIso: string, sku: string, type: string, changeAmount: string | number): string | null {
  const iso = normalizeSheetCell(createdAtIso);
  const cleanSku = normalizeSheetCell(sku);
  const cleanType = normalizeSheetCell(type);
  const cleanDelta = normalizeSheetCell(changeAmount).replace(/^\+/, '');
  if (!iso && !cleanSku) return null;
  return `${iso}|${cleanSku}|${cleanType}|${cleanDelta}`;
}

function makeDueKey(
  receiptNumber: string,
  customerName: string,
  productName: string,
  dateCreated: string
): string | null {
  const rec = normalizeSheetCell(receiptNumber);
  const cust = normalizeSheetCell(customerName);
  const prod = normalizeSheetCell(productName);
  const created = normalizeSheetCell(dateCreated);
  if (!rec && !cust) return null;
  return `${rec}|${cust}|${prod}|${created}`;
}

export function extractCatalogRowKey(row: (string | number)[]): string | null {
  return normalizeSheetCell(row[0]) || null;
}

export function extractLogRowKey(row: (string | number)[]): string | null {
  const recordId = normalizeSheetCell(row[12]);
  if (recordId) return recordId;
  return makeLogKey(String(row[11] ?? ''), String(row[2] ?? ''), String(row[1] ?? ''), row[4] ?? '');
}

export function extractDueRowKey(row: (string | number)[]): string | null {
  const recordId = normalizeSheetCell(row[14]);
  if (recordId) return recordId;
  return makeDueKey(String(row[0] ?? ''), String(row[1] ?? ''), String(row[3] ?? ''), String(row[11] ?? ''));
}

export function extractDrawerRowKey(row: (string | number)[]): string | null {
  const recordId = normalizeSheetCell(row[8]);
  if (recordId) return recordId;
  const iso = normalizeSheetCell(row[7]);
  const cat = normalizeSheetCell(row[2]);
  const amt = normalizeSheetCell(row[3]);
  if (!iso && !cat) return null;
  return `${iso}|${cat}|${amt}`;
}

export function extractCustomerRowKey(row: (string | number)[]): string | null {
  const recordId = normalizeSheetCell(row[10]);
  if (recordId) return recordId;
  const custType = normalizeSheetCell(row[0]);
  const name = normalizeSheetCell(row[1]);
  const phone = normalizeSheetCell(row[2]);
  if (!name && !phone) return null;
  return `${custType}|${name}|${phone}`;
}

/**
 * Build target rows & stable keys for all 6 organized tabs in the single Master Spreadsheet
 */
export function buildTargetSheetData(
  products: Product[],
  variants: Variant[],
  categories: Category[],
  logs: InventoryLog[],
  dueRecords: DueRecord[],
  dhakaTime: string,
  drawerTransactions: DrawerTransaction[] = [],
  defectedItems: DefectedItemRecord[] = [],
  specialCustomers: SpecialCustomer[] = [],
  generalCustomerSales: GeneralCustomerSaleRecord[] = []
) {
  const analytics = calculateAnalytics(logs, variants, products, categories, 'last_month', dueRecords, undefined, undefined, drawerTransactions);
  const periodCash = computePeriodFinancials({
    analyticsSummary: analytics,
    drawerTransactions,
    timeframe: 'last_month',
  });
  const drawerBalance = computeCashDrawerBalance({ drawerTransactions });
  const totalPieceUnits = roundStockQuantity(analytics.totalPieceStockUnits ?? 0, false);
  const totalGaugeUnits = roundStockQuantity(analytics.totalGaugeStockUnits ?? 0, true);
  const totalPhysicalUnits = roundStockQuantity(totalPieceUnits + totalGaugeUnits, totalGaugeUnits > 0);
  const totalOutstandingDue = dueRecords.reduce((sum, d) => sum + (d.due_amount_bdt || 0), 0);
  const activeDueAccounts = dueRecords.filter(d => (d.due_amount_bdt || 0) > 0).length;
  const totalDefectedUnits = roundStockQuantity(
    defectedItems.reduce((sum, d) => sum + (d.quantity || 0), 0),
    true
  );

  // 1. Overview Sheet Values (fixed metric positions)
  const overviewValues: (string | number)[][] = [
    ['ARSHOD CLOTH STORE — BOUTIQUE INVENTORY & FINANCIAL MASTER LEDGER', '', '', ''],
    [`Auto-Synchronized Live Database Copy · Last Updated: ${dhakaTime}`, '', '', ''],
    ['', '', '', ''],
    ['METRIC / EXECUTIVE FIELD', 'CURRENT VALUE', 'STATUS / CONTEXT', ''],
    ['Total Retail Inventory Valuation', analytics.totalRetailValuationBDT, 'Sum of all physical items × unit retail selling price', ''],
    ['Total Wholesale Inventory Cost', analytics.totalWholesaleValuationBDT, 'Sum of all physical items × wholesale acquisition cost', ''],
    ['Projected Gross Profit Margin', analytics.projectedGrossMarginBDT, 'Total Retail Value - Total Wholesale Cost', ''],
    ['Average Wholesale-to-Retail Markup', `${analytics.averageMarkupPct}%`, 'Storewide average profit markup rate', ''],
    ['Total Sales Revenue (Last Month, After Discounts)', analytics.totalRevenueBDT, 'Sales revenue after discounts (before returns & dues)', ''],
    ['Remaining Income / Net Cash Flow (Last Month)', periodCash.pureProfitBDT, formatRemainingIncomeFormula(periodCash, 'en', amt => `৳${amt}`), ''],
    ['Total Discounts Given (Last Month)', analytics.totalDiscountGivenBDT, 'Total bill discounts granted to customers last month', ''],
    ['Average Daily Sales Run Rate (Last Month)', analytics.averageDailySalesBDT, 'Average net sales revenue per day last month', ''],
    ['', '', '', ''],
    ['CUSTOMER CREDIT & DUE METRICS (বাকি খাতা)', 'VALUE', 'STATUS', ''],
    ['Total Outstanding Due Balance (৳)', totalOutstandingDue, 'Unsettled customer receivables', ''],
    ['Total Credit Customers / Ledger Entries', dueRecords.length, 'Total registered customer due records', ''],
    ['Unsettled / Active Due Records', activeDueAccounts, 'Accounts requiring payment collection', ''],
    ['', '', '', ''],
    ['PHYSICAL STOCK VOLUME & ALERT AUDIT', 'COUNT', 'HEALTH CHECK', ''],
    ['Total Physical Stock Units', formatDualUnitTotals(totalPieceUnits, totalGaugeUnits, 'en'), `Combined: ${totalPhysicalUnits} (${totalPieceUnits} pcs + ${totalGaugeUnits} gauge)`, ''],
    ['Active SKU Variant Styles', variants.length, 'Unique size / gauge & color matrix variations', ''],
    ['Critical / Low Stock Alert Styles', analytics.criticalStockouts.length, 'Styles at or below minimum threshold alert', ''],
    ['Total Units Sold (Last Month, Net)', formatDualUnitTotals(analytics.totalPieceUnitsSold ?? 0, analytics.totalGaugeUnitsSold ?? 0, 'en'), `Returned: ${formatDualUnitTotals(analytics.totalPieceUnitsReturned ?? 0, analytics.totalGaugeUnitsReturned ?? 0, 'en')}`, ''],
    ['Total Units Restocked (Last Month)', formatDualUnitTotals(analytics.totalPieceUnitsRestocked ?? 0, analytics.totalGaugeUnitsRestocked ?? 0, 'en'), 'Supplier garment & fabric lots (excludes returns)', ''],
    ['Defected Units (All-Time)', totalDefectedUnits, 'Defected items separated from sellable stock', ''],
    ['Net Stock Volume Delta', analytics.netVolumeDelta >= 0 ? `+${analytics.netVolumeDelta}` : `${analytics.netVolumeDelta}`, 'Restocked minus net sold units delta', ''],
    ['', '', '', ''],
    ['DATABASE HEALTH & SYNC STATUS', 'LIVE SYNC ACTIVE', `Last pushed: ${dhakaTime}`, ''],
    ['', '', '', ''],
    ['CASH DRAWER & CUSTOMER LEDGER SUMMARY', 'VALUE', 'STATUS', ''],
    ['Net Cash Drawer Balance (৳)', drawerBalance.cashBalanceBDT, `Income: ৳${drawerBalance.cumulativeIncomeBDT} · Expense: ৳${drawerBalance.cumulativeExpenseBDT}`, ''],
    ['Special & General Customer Records', specialCustomers.length + generalCustomerSales.length, `Special: ${specialCustomers.length} · General Sales: ${generalCustomerSales.length}`, ''],
  ];

  // 2. Inventory Catalog keyed by SKU
  const catMap = new Map<string, Category>(categories.map(c => [c.id, c]));
  const prodMap = new Map<string, Product>(products.map(p => [p.id, p]));

  const catalogEntries: KeyedRowEntry[] = variants.map(v => {
    const prod = prodMap.get(v.product_id);
    const cat = prod ? catMap.get(prod.category_id) : undefined;
    const parent = prod?.parent_category || cat?.parent_category || 'MALE';
    const isGauge = isGaugeParentCategory(parent);
    const qty = roundStockQuantity(v.stock_quantity || 0, isGauge);
    const wholesale = v.wholesale_price || prod?.wholesale_price || Math.round(v.price * 0.65);
    const retailVal = Math.round(qty * v.price);
    const wholesaleVal = Math.round(qty * wholesale);
    const margin = retailVal - wholesaleVal;

    let status = 'In Stock';
    if (v.stock_quantity === 0) status = 'OUT OF STOCK';
    else if (v.stock_quantity <= v.min_stock_alert) status = 'LOW STOCK ALERT';

    return {
      key: normalizeSheetCell(v.sku),
      row: [
        sanitizeSheetTextCell(v.sku),
        sanitizeSheetTextCell(parent),
        sanitizeSheetTextCell(cat ? cat.name : 'General'),
        sanitizeSheetTextCell(prod ? prod.name : 'Unnamed Product'),
        sanitizeSheetTextCell(v.size),
        sanitizeSheetTextCell(v.color),
        qty,
        v.price,
        wholesale,
        retailVal,
        wholesaleVal,
        margin,
        v.min_stock_alert,
        status,
      ],
    };
  });

  // 3. Audit Trail & Stock Logs (chronological order, keyed by immutable log.id so in-place exchange note updates patch exact row)
  const logEntries: KeyedRowEntry[] = [...logs]
    .sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime())
    .map(log => {
      const dateFormatted = log.created_at
        ? new Date(log.created_at).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' })
        : '—';
      const deltaDisplay = log.change_amount > 0 ? `+${log.change_amount}` : log.change_amount;
      const key =
        normalizeSheetCell(log.id) ||
        makeLogKey(log.created_at || '', log.sku, log.type, log.change_amount) ||
        'log-unknown';
      return {
        key,
        row: [
          dateFormatted,
          sanitizeSheetTextCell(log.type),
          sanitizeSheetTextCell(log.sku),
          sanitizeSheetTextCell(log.product_name || '—'),
          deltaDisplay,
          log.previous_stock ?? '—',
          log.new_stock ?? '—',
          log.retail_price ?? '—',
          log.wholesale_price ?? '—',
          log.discount_amount || 0,
          sanitizeSheetTextCell(log.notes || '—'),
          sanitizeSheetTextCell(log.created_at || '—'),
          sanitizeSheetTextCell(log.id || ''),
        ],
      };
    });

  // 4. Due Tracker (chronological order, keyed by immutable due.id so customer name/phone edits and payments update in-place)
  const dueEntries: KeyedRowEntry[] = [...dueRecords]
    .sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime())
    .map(due => {
      const createdDate = due.created_at
        ? new Date(due.created_at).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' })
        : '—';
      const updatedDate = due.updated_at
        ? new Date(due.updated_at).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' })
        : '—';
      const receipt = due.receipt_number || '—';
      const customer = due.customer_name || 'Walk-in Customer';
      const product = due.product_name || due.sku || '—';
      const key =
        normalizeSheetCell(due.id) ||
        makeDueKey(receipt, customer, product, createdDate) ||
        'due-unknown';

      return {
        key,
        row: [
          sanitizeSheetTextCell(receipt),
          sanitizeSheetTextCell(customer),
          sanitizeSheetTextCell(due.customer_phone || '—'),
          sanitizeSheetTextCell(product),
          due.quantity || 1,
          due.total_bill_bdt || 0,
          due.discount_amount_bdt || 0,
          due.paid_amount_bdt || 0,
          due.due_amount_bdt || 0,
          sanitizeSheetTextCell(due.payment_method || 'CASH'),
          sanitizeSheetTextCell(due.status || 'PENDING'),
          createdDate,
          updatedDate,
          sanitizeSheetTextCell(due.notes || '—'),
          sanitizeSheetTextCell(due.id || ''),
        ],
      };
    });

  // 5. Cash Drawer Transactions (chronological order, keyed by immutable tx.id)
  const drawerEntries: KeyedRowEntry[] = [...drawerTransactions]
    .sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime())
    .map(tx => {
      const dateFormatted = tx.created_at
        ? new Date(tx.created_at).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' })
        : '—';
      const key =
        normalizeSheetCell(tx.id) ||
        `${normalizeSheetCell(tx.created_at)}|${normalizeSheetCell(tx.category)}|${normalizeSheetCell(tx.amount_bdt)}`;
      return {
        key,
        row: [
          dateFormatted,
          sanitizeSheetTextCell(tx.type),
          sanitizeSheetTextCell(tx.category || 'General'),
          tx.amount_bdt || 0,
          sanitizeSheetTextCell(tx.recorded_by || '—'),
          sanitizeSheetTextCell(tx.recorded_role || '—'),
          sanitizeSheetTextCell(tx.notes || '—'),
          sanitizeSheetTextCell(tx.created_at || '—'),
          sanitizeSheetTextCell(tx.id || ''),
        ],
      };
    });

  // 6. Customer Ledger (Special Customers + General Customer Sales, keyed by immutable record ID)
  const specialCustomerEntries: KeyedRowEntry[] = [...specialCustomers]
    .sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime())
    .map(sc => {
      const txs = sc.transactions || [];
      const totalPurchased = txs.reduce((s, t) => s + (t.total_bill_bdt || 0), 0);
      const totalPaid = txs.reduce((s, t) => s + (t.paid_amount_bdt || 0), 0);
      const totalDue = txs.reduce((s, t) => s + (t.due_amount_bdt || 0), 0);
      const lastActivity = sc.updated_at || sc.created_at
        ? new Date(sc.updated_at || sc.created_at).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' })
        : '—';
      return {
        key: normalizeSheetCell(sc.id) || `SPECIAL|${normalizeSheetCell(sc.name)}|${normalizeSheetCell(sc.phone)}`,
        row: [
          'SPECIAL',
          sanitizeSheetTextCell(sc.name || '—'),
          sanitizeSheetTextCell(sc.phone || '—'),
          sanitizeSheetTextCell(sc.address || '—'),
          totalPurchased,
          totalPaid,
          totalDue,
          txs.length,
          lastActivity,
          sanitizeSheetTextCell(sc.notes || '—'),
          sanitizeSheetTextCell(sc.id || ''),
        ],
      };
    });

  const generalCustomerEntries: KeyedRowEntry[] = [...generalCustomerSales]
    .sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime())
    .map(gs => {
      const lastActivity = gs.created_at
        ? new Date(gs.created_at).toLocaleString('en-US', { timeZone: 'Asia/Dhaka' })
        : '—';
      return {
        key: normalizeSheetCell(gs.id) || `GENERAL|${normalizeSheetCell(gs.receipt_number)}|${normalizeSheetCell(gs.customer_phone)}`,
        row: [
          'GENERAL',
          sanitizeSheetTextCell(gs.customer_name || 'Walk-in Customer'),
          sanitizeSheetTextCell(gs.customer_phone || '—'),
          sanitizeSheetTextCell(gs.receipt_number || gs.customer_ref || '—'),
          gs.total_bill_bdt || 0,
          gs.paid_amount_bdt || 0,
          gs.due_amount_bdt || 0,
          gs.quantity || 1,
          lastActivity,
          sanitizeSheetTextCell(`${gs.product_name || '—'} (${gs.payment_method || 'CASH'})`),
          sanitizeSheetTextCell(gs.id || ''),
        ],
      };
    });

  const customerEntries: KeyedRowEntry[] = [
    ...specialCustomerEntries,
    ...generalCustomerEntries,
  ];

  return {
    overviewValues,
    catalogEntries,
    logEntries,
    dueEntries,
    drawerEntries,
    customerEntries,
  };
}

/**
 * Execute one incremental sync cycle against the single Master Google Spreadsheet.
 */
async function executeIncrementalSync(
  args: PendingSyncArgs,
  allowAuthRetry = true
): Promise<{ success: boolean; spreadsheetUrl?: string; error?: string; patchedRanges?: number }> {
  const token = await ensureValidAccessToken();
  if (!token) {
    currentStatus.isSyncing = false;
    currentStatus.hasActiveToken = false;
    notifyListeners();
    return {
      success: false,
      error: 'Google Sheets authorization required. Please click Connect in Google Sheets settings.',
    };
  }

  currentStatus.isSyncing = true;
  currentStatus.error = null;
  notifyListeners();

  try {
    const { spreadsheetId, sheetIds } = await resolveMasterSpreadsheet(token);

    // Hydrate our in-memory snapshot from the actual Google Sheet on first sync or manual refresh
    if (args.forceRefreshFromSheet || hydratedCacheSpreadsheetId !== spreadsheetId) {
      await hydrateExistingSheetCache(spreadsheetId, token);
    }

    const now = new Date();
    const dhakaTime = now.toLocaleString('en-US', { timeZone: 'Asia/Dhaka' }) + ' (BST)';

    const {
      overviewValues,
      catalogEntries,
      logEntries,
      dueEntries,
      drawerEntries,
      customerEntries,
    } = buildTargetSheetData(
      args.products,
      args.variants,
      args.categories,
      args.logs,
      args.dueRecords,
      dhakaTime,
      args.drawerTransactions || [],
      args.defectedItems || [],
      args.specialCustomers || [],
      args.generalCustomerSales || []
    );

    // Plan surgical diffs for the 5 keyed data tables + 1 fixed overview matrix
    const catalogPlan = planKeyedSheetDiff(
      SHEET_TAB_NAMES.CATALOG,
      CATALOG_HEADERS,
      cachedSheetRows.catalog,
      catalogEntries,
      extractCatalogRowKey
    );

    const logsPlan = planKeyedSheetDiff(
      SHEET_TAB_NAMES.LOGS,
      LOG_HEADERS,
      cachedSheetRows.logs,
      logEntries,
      extractLogRowKey
    );

    const duesPlan = planKeyedSheetDiff(
      SHEET_TAB_NAMES.DUES,
      DUE_HEADERS,
      cachedSheetRows.dues,
      dueEntries,
      extractDueRowKey
    );

    const drawerPlan = planKeyedSheetDiff(
      SHEET_TAB_NAMES.DRAWER,
      DRAWER_HEADERS,
      cachedSheetRows.drawer,
      drawerEntries,
      extractDrawerRowKey
    );

    const customersPlan = planKeyedSheetDiff(
      SHEET_TAB_NAMES.CUSTOMERS,
      CUSTOMER_HEADERS,
      cachedSheetRows.customers,
      customerEntries,
      extractCustomerRowKey
    );

    const overviewPlan = diffFixedMatrix(
      SHEET_TAB_NAMES.OVERVIEW,
      cachedSheetRows.overview,
      overviewValues,
      4
    );

    // Check if any real data changed (exclude only the 2 timestamp cells on Overview if nothing else changed)
    const nonTimestampOverviewPatches = overviewPlan.valueUpdates.filter(
      p => p.range !== `'${SHEET_TAB_NAMES.OVERVIEW}'!A2` && p.range !== `'${SHEET_TAB_NAMES.OVERVIEW}'!C28`
    );

    const hasRealChanges =
      cachedSheetRows.overview.length === 0 ||
      nonTimestampOverviewPatches.length > 0 ||
      catalogPlan.valueUpdates.length > 0 ||
      catalogPlan.deleteRowIndices0Based.length > 0 ||
      logsPlan.valueUpdates.length > 0 ||
      logsPlan.deleteRowIndices0Based.length > 0 ||
      duesPlan.valueUpdates.length > 0 ||
      duesPlan.deleteRowIndices0Based.length > 0 ||
      drawerPlan.valueUpdates.length > 0 ||
      drawerPlan.deleteRowIndices0Based.length > 0 ||
      customersPlan.valueUpdates.length > 0 ||
      customersPlan.deleteRowIndices0Based.length > 0;

    const allValuePatches: SheetValuePatch[] = hasRealChanges
      ? [
          ...overviewPlan.valueUpdates,
          ...catalogPlan.valueUpdates,
          ...logsPlan.valueUpdates,
          ...duesPlan.valueUpdates,
          ...drawerPlan.valueUpdates,
          ...customersPlan.valueUpdates,
        ]
      : [];

    // 1. Apply ONLY changed cell / appended row patches in ONE batchUpdate call using RAW input
    // so numbers stay real numbers and phone numbers (017...), dates, and deltas (+5) are never mangled
    if (allValuePatches.length > 0) {
      const updateRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            valueInputOption: 'RAW',
            data: allValuePatches,
          }),
          signal: AbortSignal.timeout(12000),
        }
      );

      if (updateRes.status === 401 || updateRes.status === 403) {
        clearActiveAccessToken();
        notifyListeners();
        throw new Error(SHEETS_AUTH_EXPIRED_CODE);
      }

      if (!updateRes.ok) {
        const errText = await updateRes.text();
        // Invalidate cache so next sync re-reads exact state from Google Sheets
        hydratedCacheSpreadsheetId = null;
        throw new Error(`Google Sheets API Error (${updateRes.status}): ${errText}`);
      }
    }

    // 2. Surgically remove ONLY deleted rows (sorted bottom-up per tab) without rewriting other rows
    const deleteRequests: any[] = [];
    const appendDeleteRequests = (tabName: string, indices0Based: number[]) => {
      const sheetId = sheetIds[tabName];
      if (typeof sheetId !== 'number' || indices0Based.length === 0) return;
      for (const rowIdx of indices0Based) {
        deleteRequests.push({
          deleteDimension: {
            range: {
              sheetId,
              dimension: 'ROWS',
              startIndex: rowIdx,
              endIndex: rowIdx + 1,
            },
          },
        });
      }
    };

    appendDeleteRequests(SHEET_TAB_NAMES.CATALOG, catalogPlan.deleteRowIndices0Based);
    appendDeleteRequests(SHEET_TAB_NAMES.LOGS, logsPlan.deleteRowIndices0Based);
    appendDeleteRequests(SHEET_TAB_NAMES.DUES, duesPlan.deleteRowIndices0Based);
    appendDeleteRequests(SHEET_TAB_NAMES.DRAWER, drawerPlan.deleteRowIndices0Based);
    appendDeleteRequests(SHEET_TAB_NAMES.CUSTOMERS, customersPlan.deleteRowIndices0Based);

    if (deleteRequests.length > 0) {
      const delRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ requests: deleteRequests }),
          signal: AbortSignal.timeout(12000),
        }
      );

      if (!delRes.ok) {
        // Force fresh read next time if row deletion failed
        hydratedCacheSpreadsheetId = null;
        const errText = await delRes.text();
        throw new Error(`Google Sheets Row Cleanup Error (${delRes.status}): ${errText}`);
      }
    }

    // 3. Update local mirror cache to match exact sheet state after patches + deletions
    if (hasRealChanges) {
      cachedSheetRows = {
        overview: overviewPlan.nextCachedRows,
        catalog: catalogPlan.nextCachedRows,
        logs: logsPlan.nextCachedRows,
        dues: duesPlan.nextCachedRows,
        drawer: drawerPlan.nextCachedRows,
        customers: customersPlan.nextCachedRows,
      };
    }

    const timestamp = now.toISOString();
    currentStatus.lastSyncedAt = timestamp;
    currentStatus.isConnected = true;
    currentStatus.hasActiveToken = true;
    currentStatus.error = null;

    // Persist metadata in Firestore background
    try {
      setDoc(
        doc(db, 'settings', 'google_sheets'),
        {
          spreadsheet_id: spreadsheetId,
          spreadsheet_url: currentStatus.spreadsheetUrl,
          last_synced_at: timestamp,
          user_email: currentStatus.userEmail || '',
          variants_count: args.variants.length,
          logs_count: args.logs.length,
          dues_count: args.dueRecords.length,
        },
        { merge: true }
      ).catch(() => {});
    } catch {}

    return {
      success: true,
      spreadsheetUrl: currentStatus.spreadsheetUrl || undefined,
      patchedRanges: allValuePatches.length + deleteRequests.length,
    };
  } catch (err: any) {
    // If token expired mid-flight, silently renew once and immediately retry without user intervention
    if (err?.message === SHEETS_AUTH_EXPIRED_CODE && allowAuthRetry) {
      const renewedToken = await refreshAccessTokenSilently({ ignoreCooldown: true });
      if (renewedToken) {
        return executeIncrementalSync(args, false);
      }
      currentStatus.error = 'Google authorization token expired. Please reconnect Google Sheets.';
      return { success: false, error: currentStatus.error };
    }

    console.error('syncDatabaseToGoogleSheets error:', err);
    currentStatus.error =
      err?.message === SHEETS_AUTH_EXPIRED_CODE
        ? 'Google authorization token expired. Please reconnect Google Sheets.'
        : (err.message || 'Failed to sync to Google Sheets.');
    return { success: false, error: currentStatus.error || undefined };
  } finally {
    currentStatus.isSyncing = false;
    notifyListeners();
  }
}

/**
 * Public entry point: Serialized incremental sync.
 * If a sync is already running when a new database change arrives, queues the latest state
 * and immediately patches the delta once the active request completes.
 */
export async function syncDatabaseToGoogleSheets(
  products: Product[],
  variants: Variant[],
  categories: Category[],
  logs: InventoryLog[],
  dueRecords: DueRecord[],
  options?: {
    forceRefreshFromSheet?: boolean;
    drawerTransactions?: DrawerTransaction[];
    defectedItems?: DefectedItemRecord[];
    specialCustomers?: SpecialCustomer[];
    generalCustomerSales?: GeneralCustomerSaleRecord[];
  }
): Promise<{ success: boolean; spreadsheetUrl?: string; error?: string }> {
  const nextArgs: PendingSyncArgs = {
    products,
    variants,
    categories,
    logs,
    dueRecords,
    drawerTransactions: options?.drawerTransactions,
    defectedItems: options?.defectedItems,
    specialCustomers: options?.specialCustomers,
    generalCustomerSales: options?.generalCustomerSales,
    forceRefreshFromSheet: options?.forceRefreshFromSheet,
  };

  if (isSyncInFlight) {
    // Coalesce concurrent updates cleanly; will run immediately after current sync finishes
    queuedSyncArgs = {
      ...nextArgs,
      forceRefreshFromSheet: Boolean(queuedSyncArgs?.forceRefreshFromSheet || nextArgs.forceRefreshFromSheet),
    };
    return { success: true, spreadsheetUrl: currentStatus.spreadsheetUrl || undefined };
  }

  isSyncInFlight = true;
  let lastResult: { success: boolean; spreadsheetUrl?: string; error?: string } = { success: true };

  try {
    let currentArgs: PendingSyncArgs | null = nextArgs;
    while (currentArgs) {
      lastResult = await executeIncrementalSync(currentArgs);
      if (!lastResult.success) {
        queuedSyncArgs = null;
        break;
      }
      currentArgs = queuedSyncArgs;
      queuedSyncArgs = null;
    }
    return lastResult;
  } finally {
    isSyncInFlight = false;
  }
}
