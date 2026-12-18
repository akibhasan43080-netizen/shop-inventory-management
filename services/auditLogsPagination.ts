import {
  collection,
  getCountFromServer,
  limit,
  limitToLast,
  orderBy,
  query,
  startAfter,
  endBefore,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import { db, getDocsServerFirst, handleFirestoreError, OperationType } from './firebase';
import { InventoryLog } from '../types/inventory';
import {
  AUDIT_PAGE_SIZE,
  clampPageNumber,
  computeTotalPages,
  PageCursorAnchor,
  planFirestorePageLoad,
} from '../utils/auditPagination';

export interface LogTimeBounds {
  startIso: string;
  endIso: string;
}

export type AuditTypeFilter = 'ALL' | 'SALE' | 'RESTOCK' | 'RETURN' | 'ADJUSTMENT';

function isPermissionDeniedError(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  const msg = err instanceof Error ? err.message : String(err);
  return code === 'permission-denied' || /missing or insufficient permissions/i.test(msg);
}

function buildRangeConstraints(bounds?: LogTimeBounds): QueryConstraint[] {
  if (!bounds) return [];
  return [
    where('created_at', '>=', bounds.startIso),
    where('created_at', '<=', bounds.endIso),
  ];
}

function docToInventoryLog(d: QueryDocumentSnapshot<DocumentData>): InventoryLog {
  return { ...(d.data() as InventoryLog), id: d.id };
}

export function matchesInventoryLogTypeFilter(
  log: InventoryLog,
  typeFilter: AuditTypeFilter
): boolean {
  if (typeFilter === 'ALL') return true;
  const isRet = Boolean(
    log.is_return ||
      (log.notes && /\breturn\b|পণ্য রিটার্ন|ফেরত/i.test(log.notes))
  );
  if (typeFilter === 'RETURN') return isRet;
  if (typeFilter === 'RESTOCK') return log.type === 'RESTOCK' && !isRet;
  return log.type === typeFilter;
}

/**
 * Fetches exact server-side count of inventory_logs (zero document reads).
 */
export async function fetchInventoryLogsCount(bounds?: LogTimeBounds): Promise<number> {
  const logsRef = collection(db, 'inventory_logs');
  try {
    const q = bounds
      ? query(logsRef, ...buildRangeConstraints(bounds))
      : logsRef;
    const snap = await getCountFromServer(q);
    return snap.data().count;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.LIST, 'inventory_logs');
    }
    throw err;
  }
}

/**
 * Fetches ONLY the selected page (up to `pageSize` = 100 docs) from Firestore `inventory_logs`.
 * Uses directional cursor anchors (`startAfter`, `endBefore` + `limitToLast`, or ascending `limit` for last page)
 * so navigating pages never fetches the full database at once.
 */
export async function fetchInventoryLogsPage(params: {
  page: number;
  totalCount: number;
  pageSize?: number;
  anchors: Map<number, PageCursorAnchor<QueryDocumentSnapshot<DocumentData>>>;
  bounds?: LogTimeBounds;
}): Promise<{
  page: number;
  totalPages: number;
  logs: InventoryLog[];
}> {
  const {
    totalCount,
    pageSize = AUDIT_PAGE_SIZE,
    anchors,
    bounds,
  } = params;

  const totalPages = computeTotalPages(totalCount, pageSize);
  const targetPage = clampPageNumber(params.page, totalPages);

  if (totalCount <= 0) {
    return { page: 1, totalPages: 1, logs: [] };
  }

  const logsRef = collection(db, 'inventory_logs');
  const rangeConstraints = buildRangeConstraints(bounds);
  const plan = planFirestorePageLoad(targetPage, totalCount, anchors, pageSize);

  const runDescPage = async (cursorAfter?: QueryDocumentSnapshot<DocumentData>) => {
    const constraints: QueryConstraint[] = [
      ...rangeConstraints,
      orderBy('created_at', 'desc'),
      ...(cursorAfter ? [startAfter(cursorAfter)] : []),
      limit(pageSize),
    ];
    const snap = await getDocsServerFirst(query(logsRef, ...constraints));
    return snap.docs;
  };

  const runBeforePage = async (cursorBefore: QueryDocumentSnapshot<DocumentData>) => {
    const constraints: QueryConstraint[] = [
      ...rangeConstraints,
      orderBy('created_at', 'desc'),
      endBefore(cursorBefore),
      limitToLast(pageSize),
    ];
    const snap = await getDocsServerFirst(query(logsRef, ...constraints));
    return snap.docs;
  };

  const runLastPage = async (lastPageCount: number) => {
    const constraints: QueryConstraint[] = [
      ...rangeConstraints,
      orderBy('created_at', 'asc'),
      limit(lastPageCount),
    ];
    const snap = await getDocsServerFirst(query(logsRef, ...constraints));
    return [...snap.docs].reverse();
  };

  const cacheDocsForPage = (
    pageNum: number,
    docs: QueryDocumentSnapshot<DocumentData>[]
  ) => {
    if (docs.length > 0) {
      anchors.set(pageNum, {
        startCursor: docs[0],
        endCursor: docs[docs.length - 1],
      });
    }
  };

  try {
    let resultDocs: QueryDocumentSnapshot<DocumentData>[] = [];

    switch (plan.strategy) {
      case 'FIRST_PAGE': {
        resultDocs = await runDescPage();
        cacheDocsForPage(1, resultDocs);
        break;
      }
      case 'AFTER_CURSOR': {
        const anchor = anchors.get(plan.anchorPage);
        resultDocs = await runDescPage(anchor?.endCursor || undefined);
        cacheDocsForPage(targetPage, resultDocs);
        break;
      }
      case 'BEFORE_CURSOR': {
        const anchor = anchors.get(plan.anchorPage);
        if (anchor?.startCursor) {
          resultDocs = await runBeforePage(anchor.startCursor);
          cacheDocsForPage(targetPage, resultDocs);
        }
        break;
      }
      case 'LAST_PAGE': {
        resultDocs = await runLastPage(plan.lastPageCount);
        cacheDocsForPage(totalPages, resultDocs);
        break;
      }
      case 'STEP_FORWARD': {
        let currentPage = plan.fromPage;
        let cursor = currentPage > 0 ? anchors.get(currentPage)?.endCursor || undefined : undefined;
        while (currentPage < targetPage) {
          currentPage += 1;
          const docs = await runDescPage(cursor);
          cacheDocsForPage(currentPage, docs);
          resultDocs = docs;
          if (docs.length < pageSize) break;
          cursor = docs[docs.length - 1];
        }
        break;
      }
      case 'STEP_BACKWARD': {
        let currentPage = plan.fromPage;
        if (currentPage > totalPages) {
          const remainder = totalCount % pageSize;
          const lastCount = remainder === 0 ? pageSize : remainder;
          const lastDocs = await runLastPage(lastCount);
          cacheDocsForPage(totalPages, lastDocs);
          currentPage = totalPages;
          resultDocs = lastDocs;
        }
        while (currentPage > targetPage) {
          const anchor = anchors.get(currentPage);
          if (!anchor?.startCursor) break;
          currentPage -= 1;
          const docs = await runBeforePage(anchor.startCursor);
          cacheDocsForPage(currentPage, docs);
          resultDocs = docs;
          if (docs.length === 0) break;
        }
        break;
      }
    }

    return {
      page: targetPage,
      totalPages,
      logs: resultDocs.map(docToInventoryLog),
    };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.LIST, 'inventory_logs');
    }
    throw err;
  }
}

export interface FilteredPagerState {
  pages: Map<number, InventoryLog[]>;
  pendingBuffer: InventoryLog[];
  rawCursor: QueryDocumentSnapshot<DocumentData> | null;
  exhausted: boolean;
}

export function createEmptyFilteredPagerState(): FilteredPagerState {
  return {
    pages: new Map(),
    pendingBuffer: [],
    rawCursor: null,
    exhausted: false,
  };
}

/**
 * Loads ONLY enough chronological Firestore batches to satisfy the selected page
 * of 100 matching items for a specific movement-type filter (no composite index needed).
 */
export async function fetchFilteredInventoryLogsPage(params: {
  page: number;
  typeFilter: AuditTypeFilter;
  state: FilteredPagerState;
  pageSize?: number;
  bounds?: LogTimeBounds;
}): Promise<{
  page: number;
  logs: InventoryLog[];
  hasNextPage: boolean;
  knownTotalMatched: number;
}> {
  const {
    typeFilter,
    state,
    pageSize = AUDIT_PAGE_SIZE,
    bounds,
  } = params;
  const targetPage = Math.max(1, Math.floor(params.page));

  const logsRef = collection(db, 'inventory_logs');
  const rangeConstraints = buildRangeConstraints(bounds);
  const scanBatchSize = Math.max(60, pageSize * 2);

  const flushCompletePages = () => {
    while (state.pendingBuffer.length >= pageSize) {
      const nextPageNum = state.pages.size + 1;
      state.pages.set(nextPageNum, state.pendingBuffer.splice(0, pageSize));
    }
  };

  try {
    while (!state.pages.has(targetPage) && !state.exhausted) {
      const constraints: QueryConstraint[] = [
        ...rangeConstraints,
        orderBy('created_at', 'desc'),
        ...(state.rawCursor ? [startAfter(state.rawCursor)] : []),
        limit(scanBatchSize),
      ];
      const snap = await getDocsServerFirst(query(logsRef, ...constraints));
      if (snap.empty) {
        state.exhausted = true;
        break;
      }

      state.rawCursor = snap.docs[snap.docs.length - 1];
      for (const docSnap of snap.docs) {
        const log = docToInventoryLog(docSnap);
        if (matchesInventoryLogTypeFilter(log, typeFilter)) {
          state.pendingBuffer.push(log);
        }
      }

      flushCompletePages();

      if (snap.docs.length < scanBatchSize) {
        state.exhausted = true;
      }
    }

    if (state.exhausted && state.pendingBuffer.length > 0) {
      const nextPageNum = state.pages.size + 1;
      state.pages.set(nextPageNum, state.pendingBuffer.splice(0));
    }

    // If we still need to know if there's at least 1 more page beyond targetPage when not exhausted:
    const pageLogs = state.pages.get(targetPage) || [];
    const totalFullAndPartial =
      Array.from(state.pages.values()).reduce((sum, arr) => sum + arr.length, 0) +
      state.pendingBuffer.length;
    const hasNextPage = state.pages.has(targetPage + 1) || state.pendingBuffer.length > 0 || !state.exhausted;

    return {
      page: targetPage,
      logs: pageLogs,
      hasNextPage,
      knownTotalMatched: totalFullAndPartial,
    };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.LIST, 'inventory_logs');
    }
    throw err;
  }
}

/**
 * Indexed fast lookup (limit(20)) for receipt numbers and SKUs in `inventory_logs`.
 * Avoids scanning hundreds of historical documents for common receipt/SKU queries.
 */
export async function searchInventoryLogsIndexed(rawQuery: string): Promise<InventoryLog[]> {
  const term = rawQuery.trim();
  if (!term) return [];

  const upper = term.toUpperCase();
  const normalizedReceipt = upper.startsWith('#') ? upper : `#${upper}`;
  const logsRef = collection(db, 'inventory_logs');

  try {
    const [receiptSnap, skuSnap] = await Promise.all([
      getDocsServerFirst(query(logsRef, where('receipt_number', '==', normalizedReceipt), limit(20))),
      getDocsServerFirst(query(logsRef, where('sku', '==', upper), limit(20))),
    ]);

    const seen = new Map<string, InventoryLog>();
    for (const d of receiptSnap.docs) seen.set(d.id, docToInventoryLog(d));
    for (const d of skuSnap.docs) seen.set(d.id, docToInventoryLog(d));
    return Array.from(seen.values()).slice(0, 20);
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.LIST, 'inventory_logs');
    }
    return [];
  }
}

/**
 * Progressively searches across Firestore `inventory_logs` in small bounded chunks (50 docs/step)
 * only when fallback text matching (e.g. customer name / freeform notes) finds no indexed hit.
 */
export async function searchInventoryLogsAcrossDb<T>(params: {
  enrichFn: (log: InventoryLog) => T;
  matchesFn: (enriched: T) => boolean;
  signal: AbortSignal;
  onProgress: (matches: T[], scannedDocs: number, done: boolean) => void;
  bounds?: LogTimeBounds;
  batchSize?: number;
  maxScanDocs?: number;
}): Promise<void> {
  const {
    enrichFn,
    matchesFn,
    signal,
    onProgress,
    bounds,
    batchSize = 50,
    maxScanDocs = 250,
  } = params;

  const logsRef = collection(db, 'inventory_logs');
  const rangeConstraints = buildRangeConstraints(bounds);
  const allMatches: T[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  let scanned = 0;

  try {
    while (!signal.aborted && scanned < maxScanDocs) {
      const constraints: QueryConstraint[] = [
        ...rangeConstraints,
        orderBy('created_at', 'desc'),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(batchSize),
      ];
      const snap = await getDocsServerFirst(query(logsRef, ...constraints));
      if (signal.aborted) return;

      if (snap.empty) {
        onProgress([...allMatches], scanned, true);
        return;
      }

      scanned += snap.docs.length;
      cursor = snap.docs[snap.docs.length - 1];

      for (const d of snap.docs) {
        const enriched = enrichFn(docToInventoryLog(d));
        if (matchesFn(enriched)) {
          allMatches.push(enriched);
        }
      }

      const isDone = snap.docs.length < batchSize || scanned >= maxScanDocs;
      onProgress([...allMatches], scanned, isDone);
      if (isDone) return;
    }
  } catch (err) {
    if (signal.aborted) return;
    if (isPermissionDeniedError(err)) {
      handleFirestoreError(err, OperationType.LIST, 'inventory_logs');
    }
    throw err;
  }
}
