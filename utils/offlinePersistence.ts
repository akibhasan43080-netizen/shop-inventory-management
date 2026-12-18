import { classifyFirestoreSyncError } from './firestoreSync';

export const OFFLINE_OUTBOX_STORAGE_KEY = 'store_pos_offline_outbox_v1';
export const STORE_CACHE_EPOCH_KEY = 'store_pos_cache_epoch_v9';
export const LEGACY_FIRESTORE_IDB_PURGE_KEY = 'store_pos_legacy_firestore_idb_purged_v1';
export const OFFLINE_OUTBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Matches ONLY legacy Firestore Web SDK IndexedDB cache databases (e.g. `firestore/[DEFAULT]/...`)
 * and strictly excludes Firebase Auth (`firebaseLocalStorageDb`) and other app databases.
 */
export function isLegacyFirestoreIndexedDbName(dbName: string | null | undefined): boolean {
  if (!dbName || typeof dbName !== 'string') return false;
  const trimmed = dbName.trim();
  return trimmed.startsWith('firestore/');
}

/**
 * Safely deletes stale local Firestore IndexedDB caches left behind by older persistentLocalCache builds
 * on the device's browser. Runs once per device, never touches Firebase Auth sessions or cookies,
 * and NEVER deletes anything from Cloud Firestore.
 */
export async function purgeLegacyFirestoreIndexedDbCaches(params?: {
  storage?: Storage | null;
  force?: boolean;
}): Promise<number> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return 0;
  const targetStorage =
    params?.storage !== undefined
      ? params.storage
      : typeof window.localStorage !== 'undefined'
        ? window.localStorage
        : null;

  try {
    if (!params?.force && targetStorage?.getItem(LEGACY_FIRESTORE_IDB_PURGE_KEY) === '1') {
      return 0;
    }
  } catch {
    // continue safely if localStorage is unavailable
  }

  let deletedCount = 0;
  try {
    const idbFactory = indexedDB as IDBFactory & {
      databases?: () => Promise<Array<{ name?: string }>>;
    };
    if (typeof idbFactory.databases === 'function') {
      const dbs = await idbFactory.databases();
      const targetNames = dbs
        .map(entry => entry?.name)
        .filter((name): name is string => isLegacyFirestoreIndexedDbName(name));

      await Promise.allSettled(
        targetNames.map(
          name =>
            new Promise<void>(resolve => {
              try {
                const req = indexedDB.deleteDatabase(name);
                req.onsuccess = () => {
                  deletedCount += 1;
                  resolve();
                };
                req.onerror = () => resolve();
                req.onblocked = () => resolve();
              } catch {
                resolve();
              }
            })
        )
      );
    }
  } catch {
    // Ignore restricted IndexedDB enumeration environments (e.g. Safari private mode)
  }

  try {
    targetStorage?.setItem(LEGACY_FIRESTORE_IDB_PURGE_KEY, '1');
  } catch {
    // ignore storage write failures
  }
  return deletedCount;
}

/**
 * Clears stale cached catalog/ledger localStorage blobs once whenever the app cache epoch
 * advances, while strictly preserving `OFFLINE_OUTBOX_STORAGE_KEY` and any non-store keys.
 */
export function applyStoreCacheEpochCleanup(params: {
  storage?: Storage | null;
  epochKey?: string;
  keysToClear: readonly string[];
}): boolean {
  const targetStorage =
    params.storage !== undefined
      ? params.storage
      : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage
        : null;
  if (!targetStorage) return false;
  const epochKey = params.epochKey || STORE_CACHE_EPOCH_KEY;
  try {
    if (targetStorage.getItem(epochKey) === '1') {
      return false;
    }
    for (const key of params.keysToClear) {
      if (!key || key === OFFLINE_OUTBOX_STORAGE_KEY) continue;
      targetStorage.removeItem(key);
    }
    targetStorage.setItem(epochKey, '1');
    return true;
  } catch {
    return false;
  }
}

export interface VariantStockDeltaOp {
  variantId: string;
  delta: number;
  updatedAt: string;
  wholesalePrice?: number;
}

export type OfflineOutboxOp =
  | {
      opId: string;
      kind: 'set';
      col: string;
      id: string;
      data: Record<string, unknown>;
      merge?: boolean;
      createdAtMs: number;
    }
  | {
      opId: string;
      kind: 'update';
      col: string;
      id: string;
      data: Record<string, unknown>;
      createdAtMs: number;
    }
  | {
      opId: string;
      kind: 'delete';
      col: string;
      id: string;
      createdAtMs: number;
    }
  | {
      opId: string;
      kind: 'variant_delta';
      variantId: string;
      delta: number;
      updatedAt: string;
      wholesalePrice?: number;
      createdAtMs: number;
    };

export function createOutboxOpId(prefix = 'op'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Identifies Firestore errors caused by offline state, dropped sockets, or transient unavailability
 * so transactions can cleanly fall back to persistent offline increment/batch queues.
 */
export function isOfflineOrTransientWriteError(err: unknown): boolean {
  const kind = classifyFirestoreSyncError(err);
  if (kind === 'OFFLINE_UNAVAILABLE') {
    return true;
  }
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    code.includes('deadline-exceeded') ||
    code.includes('aborted') ||
    code.includes('failed-precondition') ||
    msg.includes('client is offline') ||
    msg.includes('network error') ||
    msg.includes('failed to get document') ||
    msg.includes('transaction') && msg.includes('offline')
  );
}

/**
 * Drops stale/expired offline outbox operations older than `maxAgeMs` (default 24h)
 * so leftover failed writes from old browser sessions never block fresh live Firestore updates.
 */
export function pruneStaleOfflineOutboxOps(
  ops: readonly OfflineOutboxOp[],
  nowMs: number = Date.now(),
  maxAgeMs: number = OFFLINE_OUTBOX_MAX_AGE_MS
): OfflineOutboxOp[] {
  if (!Array.isArray(ops) || ops.length === 0) return [];
  return ops.filter(op => {
    if (!op || typeof op !== 'object') return false;
    const createdAt = typeof op.createdAtMs === 'number' && Number.isFinite(op.createdAtMs) ? op.createdAtMs : 0;
    // Only age-expire real Unix epoch timestamps (ms since 1970, > 2001); keep synthetic small timestamps untouched
    if (createdAt < 1_000_000_000_000) return true;
    return nowMs - createdAt <= maxAgeMs;
  });
}

export function readOfflineOutbox(storage?: Storage | null): OfflineOutboxOp[] {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage
        : null;
  if (!targetStorage) return [];
  try {
    const raw = targetStorage.getItem(OFFLINE_OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is OfflineOutboxOp =>
        Boolean(item && typeof item === 'object' && typeof item.opId === 'string' && typeof item.kind === 'string')
    );
    const fresh = pruneStaleOfflineOutboxOps(valid);
    if (fresh.length !== valid.length) {
      writeOfflineOutbox(fresh, targetStorage);
    }
    return fresh;
  } catch {
    return [];
  }
}

export function writeOfflineOutbox(ops: OfflineOutboxOp[], storage?: Storage | null): void {
  const targetStorage =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined' && window.localStorage
        ? window.localStorage
        : null;
  if (!targetStorage) return;
  try {
    if (ops.length === 0) {
      targetStorage.removeItem(OFFLINE_OUTBOX_STORAGE_KEY);
    } else {
      targetStorage.setItem(OFFLINE_OUTBOX_STORAGE_KEY, JSON.stringify(ops));
    }
  } catch (err) {
    console.warn('Failed persisting offline outbox:', err);
  }
}

export function enqueueOfflineOutboxOps(
  incomingOps: OfflineOutboxOp[],
  storage?: Storage | null
): OfflineOutboxOp[] {
  if (!incomingOps || incomingOps.length === 0) {
    return readOfflineOutbox(storage);
  }
  const existing = readOfflineOutbox(storage);
  const existingIds = new Set(existing.map(o => o.opId));
  const combined = [...existing];
  for (const op of incomingOps) {
    if (!op || !op.opId || existingIds.has(op.opId)) continue;
    existingIds.add(op.opId);
    combined.push(op);
  }
  writeOfflineOutbox(combined, storage);
  return combined;
}

export function removeOfflineOutboxOpsById(
  completedOpIds: readonly string[],
  storage?: Storage | null
): OfflineOutboxOp[] {
  if (!completedOpIds || completedOpIds.length === 0) {
    return readOfflineOutbox(storage);
  }
  const doneSet = new Set(completedOpIds);
  const remaining = readOfflineOutbox(storage).filter(op => !doneSet.has(op.opId));
  writeOfflineOutbox(remaining, storage);
  return remaining;
}

export function clearOfflineOutbox(storage?: Storage | null): void {
  writeOfflineOutbox([], storage);
}

/**
 * Returns document IDs that currently have un-synced mutations in the offline outbox for a given collection.
 */
export function getPendingOutboxIdsForCollection(
  col: string,
  storage?: Storage | null
): Set<string> {
  const ids = new Set<string>();
  for (const op of readOfflineOutbox(storage)) {
    if (op.kind === 'variant_delta' && col === 'variants') {
      ids.add(op.variantId);
    } else if (op.kind !== 'variant_delta' && op.col === col && op.id) {
      ids.add(op.id);
    }
  }
  return ids;
}

/**
 * Orders outbox operations deterministically by creation timestamp (FIFO),
 * ensuring doc creations (`set`) run before `update`, `variant_delta`, and `delete` ops at the same timestamp.
 */
export function sortOfflineOutboxOps(ops: readonly OfflineOutboxOp[]): OfflineOutboxOp[] {
  const kindRank: Record<OfflineOutboxOp['kind'], number> = {
    set: 0,
    update: 1,
    variant_delta: 2,
    delete: 3,
  };
  return [...ops].sort((a, b) => {
    const timeDiff = (a.createdAtMs || 0) - (b.createdAtMs || 0);
    if (timeDiff !== 0) return timeDiff;
    return (kindRank[a.kind] ?? 9) - (kindRank[b.kind] ?? 9);
  });
}

/**
 * Coordinates offline outbox flushing across multiple open browser tabs on the same device
 * using the Web Locks API when available so `increment(delta)` ops are never replayed twice concurrently.
 */
export async function runWithOfflineOutboxLock<T>(
  task: () => Promise<T>,
  lockName = 'store_pos_offline_outbox_flush_v1'
): Promise<{ acquired: boolean; result?: T }> {
  const locks =
    typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function'
      ? navigator.locks
      : null;

  if (!locks) {
    const result = await task();
    return { acquired: true, result };
  }

  return await locks.request(lockName, { ifAvailable: true }, async lock => {
    if (!lock) {
      return { acquired: false };
    }
    const result = await task();
    return { acquired: true, result };
  });
}

/**
 * Executes atomic variant stock deltas online via Firestore transaction (including Incognito / memoryLocalCache),
 * and automatically queues persistent FieldValue.increment(delta) updates (when IndexedDB persistence is active)
 * or localStorage outbox deltas during internet outages / unauthenticated states.
 */
export async function persistVariantStockDeltas(params: {
  deltas: VariantStockDeltaOp[];
  isOnline: boolean;
  hasFirebaseSession: boolean;
  isPersistentCacheEnabled: boolean;
  runTransactionFn: (deltas: VariantStockDeltaOp[]) => Promise<void>;
  applyIncrementFallbackFn: (deltas: VariantStockDeltaOp[]) => Promise<void> | void;
  enqueueOutboxFn: (deltas: VariantStockDeltaOp[]) => void;
}): Promise<'TRANSACTION' | 'INCREMENT_QUEUED' | 'OUTBOX_QUEUED' | 'NOOP'> {
  const cleanDeltas = (params.deltas || []).filter(d => d && d.variantId);
  if (cleanDeltas.length === 0) return 'NOOP';

  // Without an active Firebase Auth token, queue in the durable localStorage outbox until authenticated.
  if (!params.hasFirebaseSession) {
    params.enqueueOutboxFn(cleanDeltas);
    return 'OUTBOX_QUEUED';
  }

  // While genuinely offline:
  // - If IndexedDB persistent cache is active, queue atomic FieldValue.increment(delta) directly in Firestore cache.
  // - If IndexedDB persistent cache is unavailable (Incognito/private mode), queue in outbox so memory cache loss won't drop deltas.
  if (!params.isOnline) {
    if (!params.isPersistentCacheEnabled) {
      params.enqueueOutboxFn(cleanDeltas);
      return 'OUTBOX_QUEUED';
    }
    try {
      await params.applyIncrementFallbackFn(cleanDeltas);
      return 'INCREMENT_QUEUED';
    } catch {
      params.enqueueOutboxFn(cleanDeltas);
      return 'OUTBOX_QUEUED';
    }
  }

  // Online path (ALWAYS runs in BOTH normal browsers AND Incognito / memoryLocalCache):
  // Try server-clamped transaction first, falling back cleanly if the network drops mid-flight.
  try {
    await params.runTransactionFn(cleanDeltas);
    return 'TRANSACTION';
  } catch (err) {
    if (isOfflineOrTransientWriteError(err)) {
      if (params.isPersistentCacheEnabled) {
        try {
          await params.applyIncrementFallbackFn(cleanDeltas);
          return 'INCREMENT_QUEUED';
        } catch {
          params.enqueueOutboxFn(cleanDeltas);
          return 'OUTBOX_QUEUED';
        }
      }
      params.enqueueOutboxFn(cleanDeltas);
      return 'OUTBOX_QUEUED';
    }
    throw err;
  }
}

export interface BootMergeableRecord {
  id: string;
  created_at?: string;
  updated_at?: string;
}

/**
 * Safely hydrates non-live collections during boot/reconnect:
 * - Never wipes localStorage-hydrated records when Firestore returns an empty `fromCache` result.
 * - Preserves newer locally edited records and any IDs still waiting in the offline outbox.
 */
export function mergeOfflineBootList<T extends BootMergeableRecord>(params: {
  existing: readonly T[];
  incoming: readonly T[];
  fromCache: boolean;
  pendingOutboxIds?: ReadonlySet<string>;
  maxItems?: number;
}): T[] {
  const { existing, incoming, fromCache, pendingOutboxIds, maxItems = 1000 } = params;

  if (!fromCache) {
    if (!pendingOutboxIds || pendingOutboxIds.size === 0) {
      return [...incoming].slice(0, maxItems);
    }
    const merged = new Map<string, T>();
    for (const item of incoming) {
      if (item && item.id) merged.set(item.id, item);
    }
    for (const prev of existing) {
      if (prev && prev.id && pendingOutboxIds.has(prev.id)) {
        merged.set(prev.id, prev);
      }
    }
    return Array.from(merged.values())
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .slice(0, maxItems);
  }

  // Cache-only boot snapshot (offline or before server responds): never let an empty or older cache clobber local state
  if (incoming.length === 0) {
    return [...existing].slice(0, maxItems);
  }

  const merged = new Map<string, T>();
  for (const item of incoming) {
    if (item && item.id) merged.set(item.id, item);
  }
  for (const prev of existing) {
    if (!prev || !prev.id) continue;
    const cachedMatch = merged.get(prev.id);
    if (!cachedMatch) {
      merged.set(prev.id, prev);
      continue;
    }
    const prevTs = prev.updated_at || prev.created_at || '';
    const cachedTs = cachedMatch.updated_at || cachedMatch.created_at || '';
    if ((pendingOutboxIds && pendingOutboxIds.has(prev.id)) || prevTs > cachedTs) {
      merged.set(prev.id, prev);
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, maxItems);
}
