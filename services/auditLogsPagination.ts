import { InventoryLog } from '../types/inventory';
import {
  AUDIT_PAGE_SIZE,
  clampPageNumber,
  computeTotalPages,
  PageCursorAnchor,
} from '../utils/auditPagination';

export interface AuditLogCursor {
  id: string;
}

export interface LogTimeBounds {
  startIso: string;
  endIso: string;
}

export type AuditTypeFilter = 'ALL' | 'SALE' | 'RESTOCK' | 'RETURN' | 'ADJUSTMENT';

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

export async function fetchInventoryLogsCount(_bounds?: LogTimeBounds): Promise<number> {
  return 0;
}

export async function fetchInventoryLogsPage(params: {
  page: number;
  totalCount: number;
  pageSize?: number;
  anchors: Map<number, PageCursorAnchor<AuditLogCursor>>;
  bounds?: LogTimeBounds;
}): Promise<{
  page: number;
  totalPages: number;
  logs: InventoryLog[];
}> {
  const totalPages = computeTotalPages(params.totalCount, params.pageSize ?? AUDIT_PAGE_SIZE);
  const targetPage = clampPageNumber(params.page, totalPages);
  return { page: targetPage, totalPages, logs: [] };
}

export interface FilteredPagerState {
  pages: Map<number, InventoryLog[]>;
  pendingBuffer: InventoryLog[];
  rawCursor: AuditLogCursor | null;
  exhausted: boolean;
}

export function createEmptyFilteredPagerState(): FilteredPagerState {
  return {
    pages: new Map(),
    pendingBuffer: [],
    rawCursor: null,
    exhausted: true,
  };
}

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
  const targetPage = Math.max(1, Math.floor(params.page));
  return {
    page: targetPage,
    logs: [],
    hasNextPage: false,
    knownTotalMatched: 0,
  };
}

export async function searchInventoryLogsIndexed(_rawQuery: string): Promise<InventoryLog[]> {
  return [];
}

export async function searchInventoryLogsAcrossDb<T>(params: {
  enrichFn: (log: InventoryLog) => T;
  matchesFn: (enriched: T) => boolean;
  signal: AbortSignal;
  onProgress: (matches: T[], scannedDocs: number, done: boolean) => void;
  bounds?: LogTimeBounds;
  batchSize?: number;
  maxScanDocs?: number;
}): Promise<void> {
  if (!params.signal.aborted) {
    params.onProgress([], 0, true);
  }
}
