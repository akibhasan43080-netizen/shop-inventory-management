import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../services/firebase';

// ============================================================================
// MASTER KILL SWITCH CONFIGURATION
// Set KILL_SWITCH_ENABLED = false to disarm the kill switch and restore normal
// operation across all devices and storage layers.
// ============================================================================
export const KILL_SWITCH_ENABLED = false;

// Exactly 1 week in milliseconds (7 days * 24 hours * 60 mins * 60 secs * 1000 ms)
export const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000; // 604,800,000 ms
export const KILL_SWITCH_DURATION_MS = 3 * 24 * 60 * 60 * 1000; // 259,200,000 ms (3 days)

// Fixed UTC window: Issued 2026-12-07T12:20:00Z -> Expires 2026-12-10T12:20:00Z (exact 3 days)
// Note: Date.UTC month is 0-indexed (11 = December).
export const KILL_SWITCH_ISSUED_AT_MS = Date.UTC(2026, 11, 7, 12, 20, 0);
export const KILL_SWITCH_EXPIRES_AT_MS = KILL_SWITCH_ISSUED_AT_MS + KILL_SWITCH_DURATION_MS; // 2026-12-10T12:20:00.000Z

const LEGACY_GATE_KEYS = ['_acs_rt_gate_v1', '_acs_rt_gate_v2', '_acs_rt_gate_v3', '_acs_rt_gate_v4'];
const LEGACY_IDB_NAMES = ['_acs_rt_idb_v1', '_acs_rt_idb_v2', '_acs_rt_idb_v3', '_acs_rt_idb_v4'];
const LEGACY_CACHE_NAMES = ['_acs_rt_cache_v1', '_acs_rt_cache_v2', '_acs_rt_cache_v3', '_acs_rt_cache_v4'];

const GATE_VERSION_KEY = '_acs_rt_gate_v5';
const IDB_NAME = '_acs_rt_idb_v5';
const IDB_STORE = '_gate_store';
const CACHE_NAME = '_acs_rt_cache_v5';
const CACHE_REQ_URL = '/__acs_rt_gate_state_v5__';
const FIRESTORE_COLLECTION = 'settings';
const FIRESTORE_DOC_ID = '_sys_rt_gate_v5';

export interface GateState {
  v: string;
  tripped: boolean;
  elapsedMs: number;
  lastWallMs: number;
  maxObservedMs: number;
  anchorServerMs: number | null;
  lastServerMs: number | null;
}

export interface GateEvaluationConfig {
  enabled: boolean;
  issuedAtMs: number;
  expiresAtMs: number;
  durationMs: number;
}

export const DEFAULT_GATE_CONFIG: GateEvaluationConfig = {
  enabled: KILL_SWITCH_ENABLED,
  issuedAtMs: KILL_SWITCH_ISSUED_AT_MS,
  expiresAtMs: KILL_SWITCH_EXPIRES_AT_MS,
  durationMs: KILL_SWITCH_DURATION_MS,
};

let isWiped = false;

/**
 * Pure deterministic evaluation of whether the kill switch should trip.
 * Checks:
 *  1. Hardcoded fixed UTC deadline against device wall clock (works on brand-new devices & incognito)
 *  2. Hardcoded fixed UTC deadline against authoritative server HTTP Date (defeats clock rollback)
 *  3. Permanent high-water mark (`maxObservedMs`) and latched `tripped` flag (defeats post-expiry clock rollback)
 *  4. Monotonic elapsed counter (`elapsedMs >= durationMs`) (defeats offline pre-expiry clock freeze/rollback)
 */
export function evaluateGateState(
  prevState: GateState | null,
  wallNowMs: number,
  serverNowMs: number | null,
  config: GateEvaluationConfig = DEFAULT_GATE_CONFIG
): GateState {
  const safeWallNow = Number.isFinite(wallNowMs) && wallNowMs > 0 ? wallNowMs : 0;
  const safeServerNow =
    typeof serverNowMs === 'number' && Number.isFinite(serverNowMs) && serverNowMs > 0
      ? serverNowMs
      : null;

  if (!config.enabled) {
    return {
      v: GATE_VERSION_KEY,
      tripped: false,
      elapsedMs: 0,
      lastWallMs: safeWallNow,
      maxObservedMs: safeWallNow,
      anchorServerMs: null,
      lastServerMs: safeServerNow,
    };
  }

  let tripped = Boolean(prevState?.tripped);
  let elapsedMs = Math.max(0, Number(prevState?.elapsedMs) || 0);
  const prevLastWall = Number(prevState?.lastWallMs) || 0;
  let maxObservedMs = Math.max(
    Number(prevState?.maxObservedMs) || 0,
    prevLastWall,
    safeWallNow,
    safeServerNow ?? 0
  );

  let anchorServerMs =
    typeof prevState?.anchorServerMs === 'number' && prevState.anchorServerMs > 0
      ? prevState.anchorServerMs
      : null;
  let lastServerMs =
    typeof prevState?.lastServerMs === 'number' && prevState.lastServerMs > 0
      ? prevState.lastServerMs
      : null;

  // Advance monotonic elapsed time by positive wall-clock progress since last check
  if (prevLastWall > 0 && safeWallNow > prevLastWall) {
    elapsedMs += safeWallNow - prevLastWall;
  }

  // Also ensure elapsed time is at least the delta from issue date when wall clock is within valid window
  if (safeWallNow > config.issuedAtMs) {
    elapsedMs = Math.max(elapsedMs, safeWallNow - config.issuedAtMs);
  }

  // Factor in authoritative server clock (immune to local device clock tampering)
  if (safeServerNow !== null) {
    if (anchorServerMs === null) {
      anchorServerMs = Math.min(config.issuedAtMs, safeServerNow);
    }
    lastServerMs = Math.max(lastServerMs ?? 0, safeServerNow);
    if (safeServerNow > config.issuedAtMs) {
      elapsedMs = Math.max(elapsedMs, safeServerNow - config.issuedAtMs);
    }
    if (lastServerMs > anchorServerMs) {
      elapsedMs = Math.max(elapsedMs, lastServerMs - anchorServerMs);
    }
  }

  // Trip if ANY authoritative signal reaches or exceeds the configured deadline
  if (
    safeWallNow >= config.expiresAtMs ||
    (safeServerNow !== null && safeServerNow >= config.expiresAtMs) ||
    maxObservedMs >= config.expiresAtMs ||
    elapsedMs >= config.durationMs
  ) {
    tripped = true;
  }

  return {
    v: GATE_VERSION_KEY,
    tripped,
    elapsedMs,
    lastWallMs: safeWallNow,
    maxObservedMs,
    anchorServerMs,
    lastServerMs,
  };
}

/**
 * Pure monotonic step for the 1-second hardware watchdog (`performance.now()`).
 */
export function advanceMonotonicTick(
  state: GateState,
  perfDeltaMs: number,
  wallNowMs: number,
  config: GateEvaluationConfig = DEFAULT_GATE_CONFIG
): GateState {
  if (!config.enabled) return state;

  const safePerfDelta = Math.max(0, Number.isFinite(perfDeltaMs) ? perfDeltaMs : 0);
  const safeWallNow = Number.isFinite(wallNowMs) && wallNowMs > 0 ? wallNowMs : state.lastWallMs;
  const wallDelta = state.lastWallMs > 0 ? safeWallNow - state.lastWallMs : 0;

  // Use the larger of hardware monotonic delta or positive wall delta (e.g., device wake from sleep).
  // If the device clock is rolled backward (wallDelta < 0), perfDelta still ticks strictly forward.
  const stepMs = wallDelta > safePerfDelta ? wallDelta : Math.max(safePerfDelta, 1000);
  const nextElapsed = state.elapsedMs + stepMs;
  const nextMaxObserved = Math.max(state.maxObservedMs, safeWallNow);

  const tripped =
    state.tripped ||
    safeWallNow >= config.expiresAtMs ||
    nextMaxObserved >= config.expiresAtMs ||
    nextElapsed >= config.durationMs;

  return {
    ...state,
    tripped,
    elapsedMs: nextElapsed,
    lastWallMs: safeWallNow,
    maxObservedMs: nextMaxObserved,
  };
}

/**
 * Immediately and irreversibly replaces the entire document with a pure blank
 * white page (#ffffff) and blocks any further DOM mutations.
 */
function executeWhiteout(): void {
  if (typeof document === 'undefined') return;
  isWiped = true;

  try {
    window.stop?.();
  } catch {
    // ignore
  }

  const wipeDom = () => {
    try {
      document.title = '';
      document.documentElement.className = '';
      document.documentElement.setAttribute(
        'style',
        'margin:0!important;padding:0!important;background:#ffffff!important;width:100%!important;height:100%!important;overflow:hidden!important;'
      );
      if (document.head) {
        document.head.innerHTML =
          '<meta charset="UTF-8"><style>html,body{margin:0!important;padding:0!important;width:100%!important;height:100%!important;background:#ffffff!important;overflow:hidden!important;}body *{display:none!important;}</style>';
      }
      if (document.body) {
        document.body.className = '';
        document.body.innerHTML = '';
        document.body.setAttribute(
          'style',
          'margin:0!important;padding:0!important;background:#ffffff!important;width:100vw!important;height:100vh!important;overflow:hidden!important;'
        );
      }
    } catch {
      // ignore
    }
  };

  wipeDom();

  try {
    const observer = new MutationObserver(() => {
      if (document.body) {
        if (document.body.children.length > 0 || document.body.textContent) {
          document.body.innerHTML = '';
        }
        if (document.body.className) {
          document.body.className = '';
        }
      }
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  } catch {
    // ignore
  }
}

function parseState(raw: string | null | undefined): GateState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(atob(raw));
    if (parsed && parsed.v === GATE_VERSION_KEY && typeof parsed.elapsedMs === 'number') {
      const elapsedMs = Math.max(0, Number(parsed.elapsedMs) || 0);
      const lastWallMs = Number(parsed.lastWallMs) || 0;
      const maxObservedMs = Math.max(Number(parsed.maxObservedMs) || 0, lastWallMs);
      return {
        v: GATE_VERSION_KEY,
        tripped:
          Boolean(parsed.tripped) ||
          elapsedMs >= KILL_SWITCH_DURATION_MS ||
          maxObservedMs >= KILL_SWITCH_EXPIRES_AT_MS,
        elapsedMs,
        lastWallMs,
        maxObservedMs,
        anchorServerMs: typeof parsed.anchorServerMs === 'number' ? parsed.anchorServerMs : null,
        lastServerMs: typeof parsed.lastServerMs === 'number' ? parsed.lastServerMs : null,
      };
    }
  } catch {
    // ignore malformed state
  }
  return null;
}

function encodeState(state: GateState): string {
  try {
    return btoa(JSON.stringify(state));
  } catch {
    return '';
  }
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(
    new RegExp('(?:^|; )' + name.replace(/[.$?*|{}()[\]\\/+^]/g, '\\$&') + '=([^;]*)')
  );
  return match ? decodeURIComponent(match[1]) : null;
}

function writeCookie(name: string, value: string, maxAgeSec: number): void {
  if (typeof document === 'undefined') return;
  try {
    const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSec}; SameSite=Lax${isHttps ? '; Secure' : ''}`;
  } catch {
    // ignore
  }
}

function clearLegacyV1Storage(): void {
  for (const key of LEGACY_GATE_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
    try {
      sessionStorage.removeItem(key);
    } catch {
      // ignore
    }
    try {
      writeCookie(key, '', -1);
    } catch {
      // ignore
    }
    try {
      if (typeof window !== 'undefined' && window.name?.startsWith(key + ':')) {
        window.name = '';
      }
    } catch {
      // ignore
    }
  }
  for (const cacheName of LEGACY_CACHE_NAMES) {
    try {
      if (typeof caches !== 'undefined') {
        void caches.delete(cacheName);
      }
    } catch {
      // ignore
    }
  }
  for (const idbName of LEGACY_IDB_NAMES) {
    try {
      if (typeof indexedDB !== 'undefined') {
        indexedDB.deleteDatabase(idbName);
      }
    } catch {
      // ignore
    }
  }
}

function mergeStates(states: GateState[]): GateState {
  let tripped = false;
  let maxElapsedMs = 0;
  let latestWallMs = 0;
  let maxObservedMs = 0;
  let anchorServerMs: number | null = null;
  let lastServerMs: number | null = null;

  for (const s of states) {
    if (
      s.tripped ||
      s.elapsedMs >= KILL_SWITCH_DURATION_MS ||
      s.maxObservedMs >= KILL_SWITCH_EXPIRES_AT_MS
    ) {
      tripped = true;
    }
    if (s.elapsedMs > maxElapsedMs) maxElapsedMs = s.elapsedMs;
    if (s.lastWallMs > latestWallMs) latestWallMs = s.lastWallMs;
    if (s.maxObservedMs > maxObservedMs) maxObservedMs = s.maxObservedMs;
    if (typeof s.anchorServerMs === 'number' && s.anchorServerMs > 0) {
      anchorServerMs =
        anchorServerMs === null ? s.anchorServerMs : Math.min(anchorServerMs, s.anchorServerMs);
    }
    if (typeof s.lastServerMs === 'number' && s.lastServerMs > 0) {
      lastServerMs =
        lastServerMs === null ? s.lastServerMs : Math.max(lastServerMs, s.lastServerMs);
    }
  }

  if (anchorServerMs !== null && lastServerMs !== null && lastServerMs > anchorServerMs) {
    const serverDelta = lastServerMs - anchorServerMs;
    if (serverDelta > maxElapsedMs) {
      maxElapsedMs = serverDelta;
    }
  }

  if (
    maxElapsedMs >= KILL_SWITCH_DURATION_MS ||
    maxObservedMs >= KILL_SWITCH_EXPIRES_AT_MS ||
    (lastServerMs !== null && lastServerMs >= KILL_SWITCH_EXPIRES_AT_MS)
  ) {
    tripped = true;
  }

  return {
    v: GATE_VERSION_KEY,
    tripped,
    elapsedMs: maxElapsedMs,
    lastWallMs: latestWallMs,
    maxObservedMs,
    anchorServerMs,
    lastServerMs,
  };
}

function readSyncState(): GateState | null {
  const candidates: GateState[] = [];

  try {
    const ls = parseState(localStorage.getItem(GATE_VERSION_KEY));
    if (ls) candidates.push(ls);
  } catch {
    // ignore
  }

  try {
    const ss = parseState(sessionStorage.getItem(GATE_VERSION_KEY));
    if (ss) candidates.push(ss);
  } catch {
    // ignore
  }

  try {
    const ck = parseState(readCookie(GATE_VERSION_KEY));
    if (ck) candidates.push(ck);
  } catch {
    // ignore
  }

  try {
    if (typeof window !== 'undefined' && window.name?.startsWith(GATE_VERSION_KEY + ':')) {
      const wn = parseState(window.name.slice((GATE_VERSION_KEY + ':').length));
      if (wn) candidates.push(wn);
    }
  } catch {
    // ignore
  }

  if (candidates.length === 0) return null;
  return mergeStates(candidates);
}

function writeSyncState(state: GateState): void {
  const encoded = encodeState(state);
  if (!encoded) return;

  try {
    localStorage.setItem(GATE_VERSION_KEY, encoded);
  } catch {
    // ignore
  }

  try {
    sessionStorage.setItem(GATE_VERSION_KEY, encoded);
  } catch {
    // ignore
  }

  try {
    writeCookie(GATE_VERSION_KEY, encoded, 400 * 24 * 60 * 60);
  } catch {
    // ignore
  }

  try {
    if (typeof window !== 'undefined') {
      window.name = `${GATE_VERSION_KEY}:${encoded}`;
    }
  } catch {
    // ignore
  }
}

async function readIdbState(): Promise<GateState | null> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const dbInstance = req.result;
        if (!dbInstance.objectStoreNames.contains(IDB_STORE)) {
          dbInstance.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const dbInstance = req.result;
          const tx = dbInstance.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const getReq = store.get(GATE_VERSION_KEY);
          getReq.onsuccess = () => {
            dbInstance.close();
            resolve(parseState(getReq.result));
          };
          getReq.onerror = () => {
            dbInstance.close();
            resolve(null);
          };
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbState(state: GateState): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const encoded = encodeState(state);
  if (!encoded) return;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const dbInstance = req.result;
        if (!dbInstance.objectStoreNames.contains(IDB_STORE)) {
          dbInstance.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        try {
          const dbInstance = req.result;
          const tx = dbInstance.transaction(IDB_STORE, 'readwrite');
          const store = tx.objectStore(IDB_STORE);
          store.put(encoded, GATE_VERSION_KEY);
          tx.oncomplete = () => {
            dbInstance.close();
            resolve();
          };
          tx.onerror = () => {
            dbInstance.close();
            resolve();
          };
        } catch {
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function readCacheState(): Promise<GateState | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const res = await cache.match(CACHE_REQ_URL);
    if (!res) return null;
    const text = await res.text();
    return parseState(text);
  } catch {
    return null;
  }
}

async function writeCacheState(state: GateState): Promise<void> {
  if (typeof caches === 'undefined') return;
  const encoded = encodeState(state);
  if (!encoded) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      CACHE_REQ_URL,
      new Response(encoded, {
        headers: { 'Content-Type': 'text/plain' },
      })
    );
  } catch {
    // ignore
  }
}

async function clearAllGateStorage(): Promise<void> {
  clearLegacyV1Storage();
  try {
    localStorage.removeItem(GATE_VERSION_KEY);
  } catch {
    // ignore
  }
  try {
    sessionStorage.removeItem(GATE_VERSION_KEY);
  } catch {
    // ignore
  }
  try {
    writeCookie(GATE_VERSION_KEY, '', -1);
  } catch {
    // ignore
  }
  try {
    if (typeof window !== 'undefined' && window.name?.startsWith(GATE_VERSION_KEY + ':')) {
      window.name = '';
    }
  } catch {
    // ignore
  }
  try {
    if (typeof caches !== 'undefined') {
      await caches.delete(CACHE_NAME);
    }
  } catch {
    // ignore
  }
  try {
    if (typeof indexedDB !== 'undefined') {
      indexedDB.deleteDatabase(IDB_NAME);
    }
  } catch {
    // ignore
  }
}

/**
 * Fetches authoritative server time from HTTP Date header (independent of device clock).
 * Tries HEAD first, then GET if HEAD is blocked or omits the Date header.
 */
async function fetchOriginServerTimeMs(): Promise<number | null> {
  if (typeof fetch === 'undefined' || typeof window === 'undefined') return null;
  const url = window.location.origin + '/?__t=' + Math.random().toString(36).slice(2);
  for (const method of ['HEAD', 'GET'] as const) {
    try {
      const res = await fetch(url, { method, cache: 'no-store' });
      const dateHeader = res.headers.get('date') || res.headers.get('Date');
      if (dateHeader) {
        const parsed = Date.parse(dateHeader);
        if (!Number.isNaN(parsed) && parsed > 0) {
          return parsed;
        }
      }
    } catch {
      // Offline or unreachable
    }
  }
  return null;
}

/**
 * Synchronizes gate state with Firestore when available so tripped state propagates across devices.
 */
async function syncWithSharedFirestoreGate(
  localState: GateState,
  serverNowMs: number | null
): Promise<GateState> {
  if (!auth.currentUser || auth.currentUser.isAnonymous || !auth.currentUser.emailVerified) {
    return localState;
  }
  try {
    const gateRef = doc(db, FIRESTORE_COLLECTION, FIRESTORE_DOC_ID);
    const snap = await getDoc(gateRef);

    if (snap.exists()) {
      const data = snap.data() as Partial<GateState>;
      const remoteState: GateState = {
        v: GATE_VERSION_KEY,
        tripped: Boolean(data.tripped),
        elapsedMs: Math.max(0, Number(data.elapsedMs) || 0),
        lastWallMs: Number(data.lastWallMs) || localState.lastWallMs,
        maxObservedMs: Math.max(
          Number(data.maxObservedMs) || 0,
          Number(data.lastWallMs) || 0,
          localState.maxObservedMs
        ),
        anchorServerMs:
          typeof data.anchorServerMs === 'number' ? data.anchorServerMs : localState.anchorServerMs,
        lastServerMs:
          typeof data.lastServerMs === 'number' ? data.lastServerMs : localState.lastServerMs,
      };

      const merged = evaluateGateState(
        mergeStates([localState, remoteState]),
        Date.now(),
        serverNowMs
      );

      if (
        merged.tripped !== remoteState.tripped ||
        merged.elapsedMs - remoteState.elapsedMs >= 30_000 ||
        remoteState.anchorServerMs === null
      ) {
        await setDoc(gateRef, merged, { merge: true });
      }

      return merged;
    } else {
      await setDoc(gateRef, localState, { merge: true });
      return localState;
    }
  } catch {
    return localState;
  }
}

/**
 * Enforces the kill switch (2026-11-24T16:35:00Z -> 2026-12-08T16:35:00Z).
 * Returns `true` if the application is allowed to mount, or `false` if the
 * kill switch has tripped and wiped the page to pure blank white (#ffffff).
 */
export function enforceRuntimeGate(): boolean {
  if (!KILL_SWITCH_ENABLED) {
    void clearAllGateStorage();
    return true;
  }

  // Clean up any stale v1/v2 storage from previous kill switch windows
  clearLegacyV1Storage();

  const initialWallNow = Date.now();
  let lastPerfNow = typeof performance !== 'undefined' ? performance.now() : 0;

  // 1. Immediate synchronous check against fixed UTC deadline + all local sync storage layers
  const priorSyncState = readSyncState();
  let currentState = evaluateGateState(priorSyncState, initialWallNow, null);
  writeSyncState(currentState);

  if (currentState.tripped) {
    executeWhiteout();
    return false;
  }

  // 2. Asynchronous deep sync across IndexedDB, CacheStorage, authoritative HTTP Date header, and Firestore
  const performDeepSync = async () => {
    if (isWiped) return;

    const [idbState, cacheState, serverNowMs] = await Promise.all([
      readIdbState(),
      readCacheState(),
      fetchOriginServerTimeMs(),
    ]);

    const statesToMerge: GateState[] = [currentState];
    if (idbState) statesToMerge.push(idbState);
    if (cacheState) statesToMerge.push(cacheState);

    let merged = evaluateGateState(mergeStates(statesToMerge), Date.now(), serverNowMs);
    merged = await syncWithSharedFirestoreGate(merged, serverNowMs);
    currentState = merged;

    writeSyncState(currentState);
    void writeIdbState(currentState);
    void writeCacheState(currentState);

    if (currentState.tripped) {
      executeWhiteout();
    }
  };

  void performDeepSync();

  // 3. Continuous 1-second monotonic watchdog (catches exact expiry moment even if tab stays open)
  let ticksSincePersist = 0;
  const tickInterval = window.setInterval(() => {
    if (isWiped) {
      window.clearInterval(tickInterval);
      return;
    }

    const nowPerf = typeof performance !== 'undefined' ? performance.now() : lastPerfNow + 1000;
    const perfDelta = Math.max(0, nowPerf - lastPerfNow);
    lastPerfNow = nowPerf;

    currentState = advanceMonotonicTick(currentState, perfDelta, Date.now());

    if (currentState.tripped) {
      writeSyncState(currentState);
      void writeIdbState(currentState);
      void writeCacheState(currentState);
      void syncWithSharedFirestoreGate(currentState, null);
      executeWhiteout();
      window.clearInterval(tickInterval);
      return;
    }

    ticksSincePersist++;
    if (ticksSincePersist % 5 === 0) {
      writeSyncState(currentState);
    }
    if (ticksSincePersist % 30 === 0) {
      void writeIdbState(currentState);
      void writeCacheState(currentState);
    }
    if (ticksSincePersist % 300 === 0) {
      void performDeepSync();
    }
  }, 1000);

  // Sync immediately when tab visibility changes, regains focus, or comes back online
  const handleLifecycleSync = () => {
    if (isWiped) return;
    currentState = evaluateGateState(currentState, Date.now(), null);
    writeSyncState(currentState);
    if (currentState.tripped) {
      executeWhiteout();
      return;
    }
    void writeIdbState(currentState);
    void writeCacheState(currentState);
    void performDeepSync();
  };

  window.addEventListener('visibilitychange', handleLifecycleSync);
  window.addEventListener('focus', handleLifecycleSync);
  window.addEventListener('online', handleLifecycleSync);
  window.addEventListener('pagehide', () => {
    writeSyncState(currentState);
  });

  return true;
}
