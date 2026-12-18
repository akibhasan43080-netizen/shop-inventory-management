import { DueRecord } from '../types/inventory';
import { PopulatedThermalReceiptState } from './thermalPrint';

export type FirestoreSyncErrorKind =
  | 'QUOTA_EXCEEDED'
  | 'OFFLINE_UNAVAILABLE'
  | 'PERMISSION_DENIED'
  | 'UNKNOWN';

export interface DatedRecord {
  id: string;
  created_at?: string;
}

/**
 * Classifies a Firestore error so quota exhaustion or transient permission/query issues
 * don't blindly masquerade as a generic offline disconnection without diagnostic clarity.
 */
export function classifyFirestoreSyncError(err: unknown): FirestoreSyncErrorKind {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();

  if (code.includes('resource-exhausted') || msg.includes('quota exceeded') || msg.includes('resource-exhausted')) {
    return 'QUOTA_EXCEEDED';
  }
  if (code.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
    return 'PERMISSION_DENIED';
  }
  if (
    code.includes('unavailable') ||
    msg.includes('offline') ||
    msg.includes('failed to get document because the client is offline') ||
    msg.includes('network')
  ) {
    return 'OFFLINE_UNAVAILABLE';
  }
  return 'UNKNOWN';
}

/**
 * Returns true when an error means the client genuinely cannot reach Firestore right now.
 * Note: quota exhaustion does mean live cloud sync is paused (`isCloudSynced = false`),
 * while transient permission denials on an optional collection should not drop the whole app offline.
 */
export function shouldDropCloudSyncOnListenerError(
  err: unknown,
  isCriticalCollection: boolean
): boolean {
  const kind = classifyFirestoreSyncError(err);
  if (kind === 'QUOTA_EXCEEDED' || kind === 'OFFLINE_UNAVAILABLE') {
    return true;
  }
  if (kind === 'PERMISSION_DENIED') {
    return isCriticalCollection;
  }
  return isCriticalCollection;
}

/**
 * Checks whether a scanned barcode string matches the store's unique per-piece UID pattern (e.g. U-XXXXXXXX).
 */
export function isPieceUidFormat(rawCode: string): boolean {
  const clean = String(rawCode || '').trim().toUpperCase();
  return /^U-[A-Z0-9]{4,24}$/.test(clean);
}

/**
 * Checks whether a log timestamp (ISO string) predates the earliest currently loaded log
 * in a bounded live window, meaning an on-demand historical range fetch may be needed.
 */
export function doesRangePredateLoadedTail(
  rangeStartIso: string,
  loadedLogs: Array<{ created_at?: string }>,
  liveWindowLimit: number
): boolean {
  if (!rangeStartIso || loadedLogs.length < liveWindowLimit) {
    return false;
  }
  let oldestIso = '';
  for (const log of loadedLogs) {
    const ts = log.created_at || '';
    if (!ts) continue;
    if (!oldestIso || ts < oldestIso) {
      oldestIso = ts;
    }
  }
  if (!oldestIso) return false;
  return rangeStartIso < oldestIso;
}

/**
 * Merges a bounded live descending tail (`limit(liveLimit)`) with locally cached historical records.
 *
 * Key guarantee:
 * - Inside the live tail cutoff (from the oldest doc in `liveDocs` upward, OR all records when
 *   `isAuthoritative && liveDocs.length < liveLimit`), `liveDocs` is treated as the exact source
 *   of truth so voids/deletes propagate cleanly without ghost rows coming back from cache.
 * - Older records strictly predating the tail cutoff are preserved up to `maxCached` (only when
 *   the live tail is full, i.e., `liveDocs.length >= liveLimit`).
 */
export function mergeLiveTailWithCachedDocs<T extends DatedRecord>(params: {
  liveDocs: T[];
  cachedDocs: T[];
  liveLimit: number;
  isAuthoritative: boolean;
  maxCached?: number;
}): T[] {
  const {
    liveDocs,
    cachedDocs,
    liveLimit,
    isAuthoritative,
    maxCached = 500,
  } = params;

  const liveMap = new Map<string, T>();
  for (const doc of liveDocs) {
    if (doc && doc.id) {
      liveMap.set(doc.id, doc);
    }
  }

  // If the server confirms fewer docs than liveLimit, the live snapshot already contains the entire collection.
  if (isAuthoritative && liveDocs.length < liveLimit) {
    return Array.from(liveMap.values())
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .slice(0, maxCached);
  }

  // Determine the oldest timestamp covered by the live tail window
  let tailCutoffIso = '';
  if (liveDocs.length >= liveLimit) {
    for (const doc of liveDocs) {
      const ts = doc.created_at || '';
      if (!ts) continue;
      if (!tailCutoffIso || ts < tailCutoffIso) {
        tailCutoffIso = ts;
      }
    }
  }

  const mergedMap = new Map<string, T>(liveMap);

  for (const cached of cachedDocs) {
    if (!cached || !cached.id || mergedMap.has(cached.id)) continue;
    if (!isAuthoritative) {
      // Cache-only boot snapshot before server responds: preserve cached history
      mergedMap.set(cached.id, cached);
      continue;
    }
    // Authoritative full tail: only retain cached rows strictly older than the tail cutoff
    const cachedTs = cached.created_at || '';
    if (tailCutoffIso && cachedTs && cachedTs < tailCutoffIso) {
      mergedMap.set(cached.id, cached);
    }
  }

  return Array.from(mergedMap.values())
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, maxCached);
}

/**
 * Merges live unpaid dues (`status in ['PENDING', 'PARTIAL']`), live recent dues (`limit(recentLimit)`),
 * and cached settled dues while preventing deleted or voided dues from resurfacing.
 */
export function mergeDuesWithCache(params: {
  unpaidDocs: DueRecord[];
  recentDocs: DueRecord[];
  cachedDocs: DueRecord[];
  recentLimit: number;
  isUnpaidAuthoritative: boolean;
  isRecentAuthoritative: boolean;
  maxCached?: number;
}): DueRecord[] {
  const {
    unpaidDocs,
    recentDocs,
    cachedDocs,
    recentLimit,
    isUnpaidAuthoritative,
    isRecentAuthoritative,
    maxCached = 500,
  } = params;

  const mergedMap = new Map<string, DueRecord>();

  // Put recent first, then let unpaidDocs overlay with guaranteed live status
  for (const d of recentDocs) {
    if (d && d.id) mergedMap.set(d.id, d);
  }
  for (const d of unpaidDocs) {
    if (d && d.id) mergedMap.set(d.id, d);
  }

  // If the authoritative recent window did not hit recentLimit, recentDocs already covers all records
  if (isRecentAuthoritative && recentDocs.length < recentLimit) {
    return Array.from(mergedMap.values())
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .slice(0, maxCached);
  }

  let recentCutoffIso = '';
  if (recentDocs.length >= recentLimit) {
    for (const d of recentDocs) {
      const ts = d.created_at || '';
      if (!ts) continue;
      if (!recentCutoffIso || ts < recentCutoffIso) {
        recentCutoffIso = ts;
      }
    }
  }

  const unpaidIds = new Set(unpaidDocs.map(d => d.id));

  for (const cached of cachedDocs) {
    if (!cached || !cached.id || mergedMap.has(cached.id)) continue;

    if (!isRecentAuthoritative) {
      mergedMap.set(cached.id, cached);
      continue;
    }

    // Only keep older PAID cached history strictly below the recent window cutoff.
    // An older cached PENDING/PARTIAL record not present in an authoritative unpaid snapshot was deleted or settled elsewhere.
    const cachedTs = cached.created_at || '';
    const isOlderThanCutoff = Boolean(recentCutoffIso && cachedTs && cachedTs < recentCutoffIso);
    if (!isOlderThanCutoff) continue;

    if (isUnpaidAuthoritative && cached.status !== 'PAID' && !unpaidIds.has(cached.id)) {
      continue;
    }

    mergedMap.set(cached.id, cached);
  }

  return Array.from(mergedMap.values())
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, maxCached);
}

/**
 * Caps the retained thermal receipts map stored in memory / localStorage so high-volume POS stores
 * never exceed browser storage quotas. Full history remains available on-demand via `getDoc('receipts', id)`.
 */
export function trimRetainedReceiptsForCache(
  receiptsMap: Record<string, PopulatedThermalReceiptState>,
  maxEntries = 120
): Record<string, PopulatedThermalReceiptState> {
  const entries = Object.entries(receiptsMap);
  if (entries.length <= maxEntries) {
    return receiptsMap;
  }

  const sorted = [...entries].sort(
    (a, b) => (b[1]?.timestampMs || 0) - (a[1]?.timestampMs || 0)
  );
  const next: Record<string, PopulatedThermalReceiptState> = {};
  for (let i = 0; i < Math.max(1, maxEntries) && i < sorted.length; i++) {
    next[sorted[i][0]] = sorted[i][1];
  }
  return next;
}

/**
 * Merges a bounded live descending tail (`limit(liveLimit)`) into full in-memory state cleanly:
 * - Preserves records strictly at or older than the live window cutoff (`<= tailCutoffIso`) so full-hydrated history #51+ is never erased.
 * - Immediately drops any record newer than `tailCutoffIso` (`> tailCutoffIso`) that is absent from an authoritative live tail (meaning it was deleted on another device).
 * - If the authoritative live snapshot has fewer docs than `liveLimit`, replaces the entire non-pending collection with `liveDocs`.
 */
export function mergeLiveWindowWithFullState<T extends DatedRecord>(params: {
  liveDocs: readonly T[];
  existingDocs: readonly T[];
  liveLimit: number;
  isAuthoritative: boolean;
  pendingOutboxIds?: ReadonlySet<string>;
  recentLocalIds?: ReadonlySet<string>;
  maxItems?: number;
}): T[] {
  const {
    liveDocs,
    existingDocs,
    liveLimit,
    isAuthoritative,
    pendingOutboxIds = new Set<string>(),
    recentLocalIds = new Set<string>(),
    maxItems = 3000,
  } = params;

  const liveMap = new Map<string, T>();
  for (const doc of liveDocs) {
    if (doc && doc.id) {
      liveMap.set(doc.id, doc);
    }
  }

  const protectedIds = new Set<string>([...pendingOutboxIds, ...recentLocalIds]);

  if (!isAuthoritative) {
    if (liveDocs.length === 0) {
      return [...existingDocs].slice(0, maxItems);
    }
    const merged = new Map<string, T>();
    for (const prev of existingDocs) {
      if (prev?.id) merged.set(prev.id, prev);
    }
    for (const doc of liveDocs) {
      if (doc?.id && !protectedIds.has(doc.id)) {
        merged.set(doc.id, doc);
      }
    }
    return Array.from(merged.values())
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .slice(0, maxItems);
  }

  // If authoritative live window returned fewer docs than liveLimit, it is the complete collection.
  if (liveDocs.length < liveLimit) {
    const merged = new Map<string, T>();
    for (const doc of liveDocs) {
      if (doc?.id) merged.set(doc.id, doc);
    }
    for (const prev of existingDocs) {
      if (prev?.id && protectedIds.has(prev.id)) {
        merged.set(prev.id, prev);
      }
    }
    return Array.from(merged.values())
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .slice(0, maxItems);
  }

  let tailCutoffIso = '';
  for (const doc of liveDocs) {
    const ts = doc.created_at || '';
    if (!ts) continue;
    if (!tailCutoffIso || ts < tailCutoffIso) {
      tailCutoffIso = ts;
    }
  }

  const merged = new Map<string, T>();
  for (const doc of liveDocs) {
    if (doc?.id) merged.set(doc.id, doc);
  }

  for (const prev of existingDocs) {
    if (!prev || !prev.id) continue;
    if (protectedIds.has(prev.id)) {
      merged.set(prev.id, prev);
      continue;
    }
    if (merged.has(prev.id)) continue;

    const prevTs = prev.created_at || '';
    // Only keep non-tail records that sit at or older than the cutoff; records strictly newer than cutoff vanished from server -> deleted!
    if (tailCutoffIso && prevTs && prevTs <= tailCutoffIso) {
      merged.set(prev.id, prev);
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, maxItems);
}

/**
 * Reconciles an entire collection against an authoritative paginated server snapshot:
 * - Overwrites stale/cached docs with fresh server copies.
 * - Purges EVERY record deleted or voided on any other device (even docs older than top-50).
 * - Preserves only un-synced pending outbox items and brand-new local creates (<30s).
 */
export function reconcileAuthoritativeCollection<
  T extends { id: string; created_at?: string; updated_at?: string }
>(params: {
  serverDocs: readonly T[];
  existing: readonly T[];
  pendingOutboxIds?: ReadonlySet<string>;
  recentLocalIds?: ReadonlySet<string>;
  maxItems?: number;
}): T[] {
  const {
    serverDocs,
    existing,
    pendingOutboxIds = new Set<string>(),
    recentLocalIds = new Set<string>(),
    maxItems = 3000,
  } = params;

  const protectedIds = new Set<string>([...pendingOutboxIds, ...recentLocalIds]);
  const merged = new Map<string, T>();

  for (const doc of serverDocs) {
    if (doc && doc.id) {
      merged.set(doc.id, doc);
    }
  }

  for (const prev of existing) {
    if (!prev || !prev.id) continue;
    if (protectedIds.has(prev.id)) {
      const serverCopy = merged.get(prev.id);
      if (!serverCopy || pendingOutboxIds.has(prev.id)) {
        merged.set(prev.id, prev);
      } else {
        const prevTs = prev.updated_at || prev.created_at || '';
        const serverTs = serverCopy.updated_at || serverCopy.created_at || '';
        if (prevTs > serverTs) {
          merged.set(prev.id, prev);
        }
      }
    }
  }

  return Array.from(merged.values())
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, maxItems);
}

/**
 * Reconciles active IN_STOCK pieces against the complete server active-pieces query.
 * Eliminates ghost pieces sold/removed on other devices while preserving pending offline/just-minted pieces.
 */
export function reconcileAuthoritativePieces<
  T extends { uid: string; status: string; created_at?: string; updated_at?: string }
>(params: {
  serverActivePieces: readonly T[];
  existing: readonly T[];
  pendingOutboxIds?: ReadonlySet<string>;
  recentLocalMintedUids?: ReadonlySet<string>;
  knownNonActiveUids?: ReadonlySet<string>;
}): T[] {
  const {
    serverActivePieces,
    existing,
    pendingOutboxIds = new Set<string>(),
    recentLocalMintedUids = new Set<string>(),
    knownNonActiveUids = new Set<string>(),
  } = params;

  const byUidUpper = new Map<string, T>();

  for (const piece of serverActivePieces) {
    if (!piece?.uid || piece.status !== 'IN_STOCK') continue;
    const uidUpper = piece.uid.trim().toUpperCase();
    if (pendingOutboxIds.has(piece.uid) || pendingOutboxIds.has(uidUpper)) continue;
    if (knownNonActiveUids.has(uidUpper)) continue;
    byUidUpper.set(uidUpper, piece);
  }

  for (const prev of existing) {
    if (!prev?.uid || prev.status !== 'IN_STOCK') continue;
    const uidUpper = prev.uid.trim().toUpperCase();
    if (knownNonActiveUids.has(uidUpper)) continue;
    const isPending = pendingOutboxIds.has(prev.uid) || pendingOutboxIds.has(uidUpper);
    const isRecentMint = recentLocalMintedUids.has(uidUpper);
    if (isPending || (isRecentMint && !byUidUpper.has(uidUpper))) {
      byUidUpper.set(uidUpper, prev);
    }
  }

  return Array.from(byUidUpper.values()).sort((a, b) =>
    (b.created_at || '').localeCompare(a.created_at || '')
  );
}

/**
 * Reconciles full-catalog state once all product/variant pages have been fetched from the server.
 * Purges stale ghost records leftover from Chrome IndexedDB / localStorage that were deleted on another device,
 * while preserving live tail items, paginated server items, pending offline outbox mutations, and brand-new local creates.
 */
export function reconcileFullCatalogSnapshot<T extends { id: string; created_at?: string }>(params: {
  existing: T[];
  serverIds: Set<string>;
  pendingOutboxIds?: Set<string>;
  recentLocalIds?: Set<string>;
  maxItems?: number;
}): T[] {
  const {
    existing,
    serverIds,
    pendingOutboxIds = new Set<string>(),
    recentLocalIds = new Set<string>(),
    maxItems = 2000,
  } = params;

  const filtered: T[] = [];
  const seen = new Set<string>();
  for (const item of existing) {
    if (!item || !item.id || seen.has(item.id)) continue;
    if (serverIds.has(item.id) || pendingOutboxIds.has(item.id) || recentLocalIds.has(item.id)) {
      seen.add(item.id);
      filtered.push(item);
    }
  }
  return filtered
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
    .slice(0, maxItems);
}

/**
 * Merges newly created StockPiece records (from `created_at >= deltaSinceIso` listener) into memory
 * without overwriting pending offline mutations or resurrecting pieces already known to be SOLD/REMOVED.
 */
export function mergeNewlyCreatedStockPieces<
  T extends { uid: string; status: string; created_at?: string; updated_at?: string }
>(params: {
  existing: T[];
  createdDocs: T[];
  pendingOutboxIds?: Set<string>;
  knownNonActiveUids?: Set<string>;
}): { next: T[]; changed: boolean; addedActive: T[] } {
  const {
    existing,
    createdDocs,
    pendingOutboxIds = new Set<string>(),
    knownNonActiveUids = new Set<string>(),
  } = params;

  const byUidUpper = new Map<string, T>();
  for (const item of existing) {
    if (item?.uid) {
      byUidUpper.set(item.uid.trim().toUpperCase(), item);
    }
  }

  let changed = false;
  const addedActive: T[] = [];

  for (const doc of createdDocs) {
    if (!doc?.uid) continue;
    const uidUpper = doc.uid.trim().toUpperCase();
    if (pendingOutboxIds.has(doc.uid) || pendingOutboxIds.has(uidUpper)) continue;

    if (doc.status === 'IN_STOCK') {
      if (knownNonActiveUids.has(uidUpper)) continue;
      if (!byUidUpper.has(uidUpper)) {
        byUidUpper.set(uidUpper, doc);
        addedActive.push(doc);
        changed = true;
      }
    } else if (byUidUpper.has(uidUpper)) {
      // If a newly fetched piece is already SOLD/REMOVED and we had it in memory, remove it
      byUidUpper.delete(uidUpper);
      changed = true;
    }
  }

  return {
    next: changed ? Array.from(byUidUpper.values()) : existing,
    changed,
    addedActive,
  };
}

export interface VariantPieceFetchTrackerEntry {
  lastSuccessQty: number;
  syncedSession: boolean;
  inFlight: boolean;
}

/**
 * Determines whether BarcodeTagSheet should fetch active pieces from Firestore for a stocked variant.
 * Never permanently locks out future fetches when earlier attempts ran before Firebase Auth or while offline.
 */
export function shouldFetchVariantPiecesForTags(params: {
  loadedCount: number;
  stockQuantity: number;
  hasFirebaseSession: boolean;
  isCloudSynced: boolean;
  tracker?: VariantPieceFetchTrackerEntry;
}): boolean {
  const { loadedCount, stockQuantity, hasFirebaseSession, isCloudSynced, tracker } = params;
  if (stockQuantity <= 0 || loadedCount >= stockQuantity) {
    return false;
  }
  if (!hasFirebaseSession || !isCloudSynced) {
    return false;
  }
  if (!tracker) {
    return true;
  }
  if (tracker.inFlight) {
    return false;
  }
  if (!tracker.syncedSession) {
    return true;
  }
  return stockQuantity > tracker.lastSuccessQty;
}

