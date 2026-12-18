import type {
  Category,
  DefectedItemRecord,
  DrawerTransaction,
  DueRecord,
  GeneralCustomerSaleRecord,
  InventoryLog,
  Product,
  SpecialCustomer,
  StockPiece,
  Variant,
} from '../types/inventory';

export const DEFAULT_PAGE_SIZE = 30;
export const LIVE_STOCK_LIMIT = 50;
export const SEARCH_QUERY_LIMIT = 20;

export interface LocalQueryCursor {
  id: string;
}

export interface CollectionPageResult<T> {
  items: T[];
  lastDoc: LocalQueryCursor | null;
  hasMore: boolean;
  fromCache?: boolean;
}

export interface AggregatedCatalogStats {
  totalProducts: number;
  totalVariants: number;
  totalStockUnits: number;
}

export interface AggregatedDueStats {
  activeCount: number;
  settledCount: number;
  totalCount: number;
  totalOutstandingBDT: number;
  totalCollectedDuesBDT: number;
  totalCreditExtendedBDT: number;
}

export interface AggregatedDrawerStats {
  incomeCount: number;
  expenseCount: number;
  totalCount: number;
  cumulativeIncomeBDT: number;
  cumulativeExpenseBDT: number;
  cashBalanceBDT: number;
}

export interface AggregatedCustomerStats {
  specialCount: number;
  generalCount: number;
  generalTotalBillBDT: number;
  generalTotalPaidBDT: number;
  generalTotalDueBDT: number;
}

export interface AggregatedDefectedStats {
  count: number;
  totalQuantity: number;
}

/**
 * Pure helper: computes lexicographical prefix bounds `[start, end]` for indexed string prefix queries.
 */
export function buildPrefixBounds(rawQuery: string): { start: string; end: string } | null {
  const cleaned = rawQuery.trim();
  if (!cleaned) return null;
  return {
    start: cleaned,
    end: `${cleaned}\uf8ff`,
  };
}

/**
 * Pure helper: merges newly fetched items into an existing list without duplicate IDs, preserving order.
 */
export function mergeUniqueById<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
  prepend = false
): T[] {
  if (incoming.length === 0) return [...existing];
  const map = new Map<string, T>();
  if (prepend) {
    for (const item of incoming) map.set(item.id, item);
    for (const item of existing) {
      if (!map.has(item.id)) map.set(item.id, item);
    }
    return Array.from(map.values());
  }
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return Array.from(map.values());
}

/**
 * Pure helper: computes full-ledger due metrics cleanly from aggregation values.
 */
export function deriveDueMetricsFromAggregates(params: {
  activeCount: number;
  settledCount: number;
  activeOutstandingBDT: number;
  activeInitialBDT: number;
  activePaidBDT: number;
  settledInitialBDT: number;
  settledPaidBDT: number;
}): AggregatedDueStats {
  const activeCount = Math.max(0, Number(params.activeCount || 0));
  const settledCount = Math.max(0, Number(params.settledCount || 0));
  const totalOutstandingBDT = Math.max(0, Number(params.activeOutstandingBDT || 0));
  const totalCollectedDuesBDT = Math.max(
    0,
    Number(params.activePaidBDT || 0) + Number(params.settledPaidBDT || 0)
  );
  const totalCreditExtendedBDT = Math.max(
    0,
    Number(params.activeInitialBDT || 0) + Number(params.settledInitialBDT || 0)
  );

  return {
    activeCount,
    settledCount,
    totalCount: activeCount + settledCount,
    totalOutstandingBDT,
    totalCollectedDuesBDT,
    totalCreditExtendedBDT,
  };
}

/**
 * Pure helper: calculates authoritative Cash Drawer balance from aggregates.
 */
export function deriveCashBalanceFromAggregates(params: {
  incomeCount: number;
  expenseCount: number;
  cumulativeIncomeBDT: number;
  cumulativeExpenseBDT: number;
  legacyDueCollectionBDT?: number;
}): AggregatedDrawerStats {
  const incomeCount = Math.max(0, Number(params.incomeCount || 0));
  const expenseCount = Math.max(0, Number(params.expenseCount || 0));
  const cumulativeIncomeBDT = Math.max(0, Number(params.cumulativeIncomeBDT || 0));
  const cumulativeExpenseBDT = Math.max(0, Number(params.cumulativeExpenseBDT || 0));
  const legacyDueCollectionBDT = Math.max(0, Number(params.legacyDueCollectionBDT || 0));

  return {
    incomeCount,
    expenseCount,
    totalCount: incomeCount + expenseCount,
    cumulativeIncomeBDT,
    cumulativeExpenseBDT,
    cashBalanceBDT: cumulativeIncomeBDT - legacyDueCollectionBDT - cumulativeExpenseBDT,
  };
}

function emptyPage<T>(): CollectionPageResult<T> {
  return { items: [], lastDoc: null, hasMore: false, fromCache: false };
}

export async function fetchCategoriesOnce(
  _pageSize: number = LIVE_STOCK_LIMIT
): Promise<CollectionPageResult<Category>> {
  return emptyPage();
}

export async function fetchProductsPage(_params?: {
  pageSize?: number;
  cursor?: LocalQueryCursor | null;
}): Promise<CollectionPageResult<Product>> {
  return emptyPage();
}

export async function fetchVariantsPage(_params?: {
  pageSize?: number;
  cursor?: LocalQueryCursor | null;
}): Promise<CollectionPageResult<Variant>> {
  return emptyPage();
}

export async function fetchStockPiecesPage(_params?: {
  pageSize?: number;
  cursor?: LocalQueryCursor | null;
}): Promise<CollectionPageResult<StockPiece>> {
  return emptyPage();
}

export async function fetchAllOrderedCollectionFromServer<T extends { id: string }>(_params: {
  collectionName: string;
  orderField?: string;
  orderDirection?: 'asc' | 'desc';
  pageSize?: number;
  maxPages?: number;
}): Promise<{
  items: T[];
  lastDoc: LocalQueryCursor | null;
  truncated: boolean;
  fromCache: boolean;
}> {
  return { items: [], lastDoc: null, truncated: false, fromCache: false };
}

export async function fetchAllActiveStockPiecesFromServer(_params?: {
  pageSize?: number;
  maxPages?: number;
}): Promise<{
  items: StockPiece[];
  lastDoc: LocalQueryCursor | null;
  truncated: boolean;
  fromCache: boolean;
}> {
  return { items: [], lastDoc: null, truncated: false, fromCache: false };
}

export async function fetchDueRecordsPage(_params?: {
  pageSize?: number;
  cursor?: LocalQueryCursor | null;
  statusGroup?: 'ACTIVE' | 'PAID' | 'ALL';
}): Promise<CollectionPageResult<DueRecord>> {
  return emptyPage();
}

export async function fetchDrawerTransactionsPage(_params?: {
  pageSize?: number;
  cursor?: LocalQueryCursor | null;
}): Promise<CollectionPageResult<DrawerTransaction>> {
  return emptyPage();
}

export async function fetchSpecialCustomersPage(_params?: {
  pageSize?: number;
  cursor?: LocalQueryCursor | null;
}): Promise<CollectionPageResult<SpecialCustomer>> {
  return emptyPage();
}

export async function fetchGeneralCustomerSalesPage(_params?: {
  pageSize?: number;
  cursor?: LocalQueryCursor | null;
}): Promise<CollectionPageResult<GeneralCustomerSaleRecord>> {
  return emptyPage();
}

export async function fetchDefectedItemsPage(_params?: {
  pageSize?: number;
  cursor?: LocalQueryCursor | null;
}): Promise<CollectionPageResult<DefectedItemRecord>> {
  return emptyPage();
}

export async function fetchCatalogServerStats(): Promise<AggregatedCatalogStats | null> {
  return null;
}

export async function fetchDueServerStats(): Promise<AggregatedDueStats | null> {
  return null;
}

export async function fetchDrawerServerStats(): Promise<AggregatedDrawerStats | null> {
  return null;
}

export async function fetchCustomerServerStats(): Promise<AggregatedCustomerStats | null> {
  return null;
}

export async function fetchDefectedServerStats(): Promise<AggregatedDefectedStats | null> {
  return null;
}

export async function searchCatalogByIndexedFields(_rawTerm: string): Promise<{
  products: Product[];
  variants: Variant[];
}> {
  return { products: [], variants: [] };
}

export async function searchDuesByIndexedFields(_rawTerm: string): Promise<DueRecord[]> {
  return [];
}

export async function searchCustomersByIndexedFields(_rawTerm: string): Promise<{
  specialCustomers: SpecialCustomer[];
  generalSales: GeneralCustomerSaleRecord[];
}> {
  return { specialCustomers: [], generalSales: [] };
}

export async function searchLogsByIndexedFields(_rawTerm: string): Promise<InventoryLog[]> {
  return [];
}

export async function searchDefectedByIndexedFields(_rawTerm: string): Promise<DefectedItemRecord[]> {
  return [];
}

export async function searchDrawerByIndexedFields(_rawTerm: string): Promise<DrawerTransaction[]> {
  return [];
}
