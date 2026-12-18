import {
  collection,
  count,
  endAt,
  getAggregateFromServer,
  getCountFromServer,
  limit,
  orderBy,
  query,
  startAfter,
  startAt,
  sum,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db, getDocsServerFirst } from './firebase';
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

export interface CollectionPageResult<T> {
  items: T[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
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
 * Pure helper: computes lexicographical prefix bounds `[start, end]` for Firestore indexed string prefix queries.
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
 * Pure helper: computes full-ledger due metrics cleanly from server aggregation values.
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
 * Pure helper: calculates authoritative Cash Drawer balance from server-side aggregates.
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

async function fetchPaginatedCollection<T extends { id: string }>(params: {
  collectionName: string;
  orderField?: string;
  orderDirection?: 'asc' | 'desc';
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  extraConstraints?: QueryConstraint[];
}): Promise<CollectionPageResult<T>> {
  const {
    collectionName,
    orderField = 'created_at',
    orderDirection = 'desc',
    pageSize = DEFAULT_PAGE_SIZE,
    cursor = null,
    extraConstraints = [],
  } = params;

  const colRef = collection(db, collectionName);
  const constraints: QueryConstraint[] = [
    ...extraConstraints,
    ...(orderField ? [orderBy(orderField, orderDirection)] : []),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(pageSize),
  ];

  const snap = await getDocsServerFirst(query(colRef, ...constraints));
  const items = snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
  const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
  return {
    items,
    lastDoc,
    hasMore: snap.docs.length === pageSize,
    fromCache: snap.metadata.fromCache,
  };
}

export async function fetchCategoriesOnce(
  pageSize: number = LIVE_STOCK_LIMIT
): Promise<CollectionPageResult<Category>> {
  return fetchPaginatedCollection<Category>({
    collectionName: 'categories',
    orderField: 'name',
    orderDirection: 'asc',
    pageSize,
  });
}

export async function fetchProductsPage(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CollectionPageResult<Product>> {
  return fetchPaginatedCollection<Product>({
    collectionName: 'products',
    orderField: 'created_at',
    orderDirection: 'desc',
    pageSize: params?.pageSize ?? DEFAULT_PAGE_SIZE,
    cursor: params?.cursor ?? null,
  });
}

export async function fetchVariantsPage(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CollectionPageResult<Variant>> {
  return fetchPaginatedCollection<Variant>({
    collectionName: 'variants',
    orderField: 'created_at',
    orderDirection: 'desc',
    pageSize: params?.pageSize ?? DEFAULT_PAGE_SIZE,
    cursor: params?.cursor ?? null,
  });
}

export async function fetchStockPiecesPage(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CollectionPageResult<StockPiece>> {
  const pageSize = params?.pageSize ?? LIVE_STOCK_LIMIT;
  const colRef = collection(db, 'stock_pieces');
  const constraints: QueryConstraint[] = [
    where('status', '==', 'IN_STOCK'),
    ...(params?.cursor ? [startAfter(params.cursor)] : []),
    limit(pageSize),
  ];

  const snap = await getDocsServerFirst(query(colRef, ...constraints));
  const items = snap.docs.map((d) => {
    const data = d.data() as StockPiece;
    return { ...data, uid: data.uid || d.id };
  });
  const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
  return {
    items,
    lastDoc,
    hasMore: snap.docs.length === pageSize,
    fromCache: snap.metadata.fromCache,
  };
}

/**
 * Fetches all documents of an ordered collection cleanly using single-field pagination
 * (`orderBy` + `startAfter`, zero composite index needed) so all devices & Incognito converge to the same truth.
 */
export async function fetchAllOrderedCollectionFromServer<T extends { id: string }>(params: {
  collectionName: string;
  orderField?: string;
  orderDirection?: 'asc' | 'desc';
  pageSize?: number;
  maxPages?: number;
}): Promise<{
  items: T[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  truncated: boolean;
  fromCache: boolean;
}> {
  const {
    collectionName,
    orderField = 'created_at',
    orderDirection = 'desc',
    pageSize = 200,
    maxPages = 15,
  } = params;

  const colRef = collection(db, collectionName);
  const collected: T[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  let truncated = false;
  let anyFromCache = false;

  for (let page = 0; page < maxPages; page++) {
    const constraints: QueryConstraint[] = [
      ...(orderField ? [orderBy(orderField, orderDirection)] : []),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize),
    ];
    const snap = await getDocsServerFirst(query(colRef, ...constraints), 10000);
    if (snap.metadata.fromCache) {
      anyFromCache = true;
    }
    if (snap.empty) break;

    for (const d of snap.docs) {
      collected.push({ ...(d.data() as T), id: d.id });
    }
    cursor = snap.docs[snap.docs.length - 1];
    if (snap.docs.length < pageSize) {
      break;
    }
    if (page === maxPages - 1) {
      truncated = true;
    }
  }

  return {
    items: collected,
    lastDoc: cursor,
    truncated,
    fromCache: anyFromCache,
  };
}

/**
 * Fetches all active IN_STOCK piece records using single-field equality filter + startAfter
 * (zero composite index required) so every device & Incognito has 100% identical barcode pieces.
 */
export async function fetchAllActiveStockPiecesFromServer(params?: {
  pageSize?: number;
  maxPages?: number;
}): Promise<{
  items: StockPiece[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  truncated: boolean;
  fromCache: boolean;
}> {
  const pageSize = params?.pageSize ?? 200;
  const maxPages = params?.maxPages ?? 25;
  const colRef = collection(db, 'stock_pieces');
  const collected: StockPiece[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  let truncated = false;
  let anyFromCache = false;

  for (let page = 0; page < maxPages; page++) {
    const constraints: QueryConstraint[] = [
      where('status', '==', 'IN_STOCK'),
      ...(cursor ? [startAfter(cursor)] : []),
      limit(pageSize),
    ];
    const snap = await getDocsServerFirst(query(colRef, ...constraints), 10000);
    if (snap.metadata.fromCache) {
      anyFromCache = true;
    }
    if (snap.empty) break;

    for (const d of snap.docs) {
      const data = d.data() as StockPiece;
      collected.push({ ...data, uid: data.uid || d.id });
    }
    cursor = snap.docs[snap.docs.length - 1];
    if (snap.docs.length < pageSize) {
      break;
    }
    if (page === maxPages - 1) {
      truncated = true;
    }
  }

  return {
    items: collected,
    lastDoc: cursor,
    truncated,
    fromCache: anyFromCache,
  };
}

export async function fetchDueRecordsPage(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
  statusGroup?: 'ACTIVE' | 'PAID' | 'ALL';
}): Promise<CollectionPageResult<DueRecord>> {
  const statusGroup = params?.statusGroup ?? 'ALL';
  if (statusGroup === 'ACTIVE') {
    // Single equality/in filter without composite orderBy index requirement
    const colRef = collection(db, 'due_records');
    const constraints: QueryConstraint[] = [
      where('status', 'in', ['PENDING', 'PARTIAL']),
      ...(params?.cursor ? [startAfter(params.cursor)] : []),
      limit(params?.pageSize ?? DEFAULT_PAGE_SIZE),
    ];
    const snap = await getDocsServerFirst(query(colRef, ...constraints));
    const items = snap.docs.map((d) => ({ ...(d.data() as DueRecord), id: d.id }));
    return {
      items,
      lastDoc: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
      hasMore: snap.docs.length === (params?.pageSize ?? DEFAULT_PAGE_SIZE),
      fromCache: snap.metadata.fromCache,
    };
  }

  return fetchPaginatedCollection<DueRecord>({
    collectionName: 'due_records',
    orderField: 'created_at',
    orderDirection: 'desc',
    pageSize: params?.pageSize ?? DEFAULT_PAGE_SIZE,
    cursor: params?.cursor ?? null,
  });
}

export async function fetchDrawerTransactionsPage(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CollectionPageResult<DrawerTransaction>> {
  return fetchPaginatedCollection<DrawerTransaction>({
    collectionName: 'drawer_transactions',
    orderField: 'created_at',
    orderDirection: 'desc',
    pageSize: params?.pageSize ?? DEFAULT_PAGE_SIZE,
    cursor: params?.cursor ?? null,
  });
}

export async function fetchSpecialCustomersPage(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CollectionPageResult<SpecialCustomer>> {
  return fetchPaginatedCollection<SpecialCustomer>({
    collectionName: 'special_customers',
    orderField: 'created_at',
    orderDirection: 'desc',
    pageSize: params?.pageSize ?? DEFAULT_PAGE_SIZE,
    cursor: params?.cursor ?? null,
  });
}

export async function fetchGeneralCustomerSalesPage(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CollectionPageResult<GeneralCustomerSaleRecord>> {
  return fetchPaginatedCollection<GeneralCustomerSaleRecord>({
    collectionName: 'general_customer_sales',
    orderField: 'created_at',
    orderDirection: 'desc',
    pageSize: params?.pageSize ?? DEFAULT_PAGE_SIZE,
    cursor: params?.cursor ?? null,
  });
}

export async function fetchDefectedItemsPage(params?: {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<CollectionPageResult<DefectedItemRecord>> {
  return fetchPaginatedCollection<DefectedItemRecord>({
    collectionName: 'defected_items',
    orderField: 'created_at',
    orderDirection: 'desc',
    pageSize: params?.pageSize ?? DEFAULT_PAGE_SIZE,
    cursor: params?.cursor ?? null,
  });
}

// ==========================================
// SERVER-SIDE AGGREGATIONS (0 document downloads)
// ==========================================

export async function fetchCatalogServerStats(): Promise<AggregatedCatalogStats> {
  const [prodCountSnap, variantAggSnap] = await Promise.all([
    getCountFromServer(collection(db, 'products')),
    getAggregateFromServer(collection(db, 'variants'), {
      variantCount: count(),
      totalUnits: sum('stock_quantity'),
    }),
  ]);

  const variantData = variantAggSnap.data();
  return {
    totalProducts: prodCountSnap.data().count,
    totalVariants: Number(variantData.variantCount || 0),
    totalStockUnits: Number(variantData.totalUnits || 0),
  };
}

export async function fetchDueServerStats(): Promise<AggregatedDueStats> {
  const dueRef = collection(db, 'due_records');
  const [activeAggSnap, settledAggSnap] = await Promise.all([
    getAggregateFromServer(query(dueRef, where('status', 'in', ['PENDING', 'PARTIAL'])), {
      rowCount: count(),
      outstandingSum: sum('due_amount_bdt'),
      initialSum: sum('initial_due_bdt'),
      paidSum: sum('paid_amount_bdt'),
    }),
    getAggregateFromServer(query(dueRef, where('status', '==', 'PAID')), {
      rowCount: count(),
      initialSum: sum('initial_due_bdt'),
      paidSum: sum('paid_amount_bdt'),
    }),
  ]);

  const activeData = activeAggSnap.data();
  const settledData = settledAggSnap.data();

  return deriveDueMetricsFromAggregates({
    activeCount: Number(activeData.rowCount || 0),
    settledCount: Number(settledData.rowCount || 0),
    activeOutstandingBDT: Number(activeData.outstandingSum || 0),
    activeInitialBDT: Number(activeData.initialSum || 0),
    activePaidBDT: Number(activeData.paidSum || 0),
    settledInitialBDT: Number(settledData.initialSum || 0),
    settledPaidBDT: Number(settledData.paidSum || 0),
  });
}

export async function fetchDrawerServerStats(): Promise<AggregatedDrawerStats> {
  const drawerRef = collection(db, 'drawer_transactions');
  const [incomeAggSnap, expenseAggSnap, legacyDueAggSnap] = await Promise.all([
    getAggregateFromServer(query(drawerRef, where('type', '==', 'INCOME')), {
      rowCount: count(),
      amountSum: sum('amount_bdt'),
    }),
    getAggregateFromServer(query(drawerRef, where('type', '==', 'EXPENSE')), {
      rowCount: count(),
      amountSum: sum('amount_bdt'),
    }),
    getAggregateFromServer(
      query(drawerRef, where('category', 'in', ['Due Collection', 'বাকি আদায়', 'বকেয়া আদায়'])),
      {
        amountSum: sum('amount_bdt'),
      }
    ),
  ]);

  const incomeData = incomeAggSnap.data();
  const expenseData = expenseAggSnap.data();
  const legacyData = legacyDueAggSnap.data();

  return deriveCashBalanceFromAggregates({
    incomeCount: Number(incomeData.rowCount || 0),
    expenseCount: Number(expenseData.rowCount || 0),
    cumulativeIncomeBDT: Number(incomeData.amountSum || 0),
    cumulativeExpenseBDT: Number(expenseData.amountSum || 0),
    legacyDueCollectionBDT: Number(legacyData.amountSum || 0),
  });
}

export async function fetchCustomerServerStats(): Promise<AggregatedCustomerStats> {
  const [specialCountSnap, generalAggSnap] = await Promise.all([
    getCountFromServer(collection(db, 'special_customers')),
    getAggregateFromServer(collection(db, 'general_customer_sales'), {
      rowCount: count(),
      billSum: sum('total_bill_bdt'),
      paidSum: sum('paid_amount_bdt'),
      dueSum: sum('due_amount_bdt'),
    }),
  ]);

  const generalData = generalAggSnap.data();
  return {
    specialCount: specialCountSnap.data().count,
    generalCount: Number(generalData.rowCount || 0),
    generalTotalBillBDT: Number(generalData.billSum || 0),
    generalTotalPaidBDT: Number(generalData.paidSum || 0),
    generalTotalDueBDT: Number(generalData.dueSum || 0),
  };
}

export async function fetchDefectedServerStats(): Promise<AggregatedDefectedStats> {
  const defectedAggSnap = await getAggregateFromServer(collection(db, 'defected_items'), {
    rowCount: count(),
    quantitySum: sum('quantity'),
  });

  const data = defectedAggSnap.data();
  return {
    count: Number(data.rowCount || 0),
    totalQuantity: Number(data.quantitySum || 0),
  };
}

// ==========================================
// INDEXED FIELD SEARCH HELPERS (where + limit(20))
// ==========================================

async function runPrefixQuery<T extends { id: string }>(
  collectionName: string,
  field: string,
  rawPrefix: string,
  maxResults: number = SEARCH_QUERY_LIMIT
): Promise<T[]> {
  const bounds = buildPrefixBounds(rawPrefix);
  if (!bounds) return [];
  try {
    const q = query(
      collection(db, collectionName),
      orderBy(field),
      startAt(bounds.start),
      endAt(bounds.end),
      limit(maxResults)
    );
    const snap = await getDocsServerFirst(q);
    return snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
  } catch {
    return [];
  }
}

async function runEqualityQuery<T extends { id: string }>(
  collectionName: string,
  field: string,
  value: string,
  maxResults: number = SEARCH_QUERY_LIMIT
): Promise<T[]> {
  const cleaned = value.trim();
  if (!cleaned) return [];
  try {
    const q = query(
      collection(db, collectionName),
      where(field, '==', cleaned),
      limit(maxResults)
    );
    const snap = await getDocsServerFirst(q);
    return snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
  } catch {
    return [];
  }
}

export async function searchCatalogByIndexedFields(rawTerm: string): Promise<{
  products: Product[];
  variants: Variant[];
}> {
  const term = rawTerm.trim();
  if (!term) return { products: [], variants: [] };

  const upperTerm = term.toUpperCase();
  const titleTerm = term.charAt(0).toUpperCase() + term.slice(1);

  const [
    skuExactVariants,
    skuPrefixVariants,
    designProducts,
    nameExactPrefixProducts,
    nameTitlePrefixProducts,
  ] = await Promise.all([
    runEqualityQuery<Variant>('variants', 'sku', upperTerm, SEARCH_QUERY_LIMIT),
    runPrefixQuery<Variant>('variants', 'sku', upperTerm, SEARCH_QUERY_LIMIT),
    runPrefixQuery<Product>('products', 'design_code', upperTerm, SEARCH_QUERY_LIMIT),
    runPrefixQuery<Product>('products', 'name', term, SEARCH_QUERY_LIMIT),
    titleTerm !== term
      ? runPrefixQuery<Product>('products', 'name', titleTerm, SEARCH_QUERY_LIMIT)
      : Promise.resolve([] as Product[]),
  ]);

  const products = mergeUniqueById(
    designProducts,
    mergeUniqueById(nameExactPrefixProducts, nameTitlePrefixProducts)
  ).slice(0, SEARCH_QUERY_LIMIT);

  let variants = mergeUniqueById(skuExactVariants, skuPrefixVariants).slice(0, SEARCH_QUERY_LIMIT);

  // Also pull variants linked to matched products (bounded to top 5 products, limit 20)
  if (products.length > 0 && variants.length < SEARCH_QUERY_LIMIT) {
    const productIds = products.slice(0, 10).map((p) => p.id);
    try {
      const snap = await getDocsServerFirst(
        query(
          collection(db, 'variants'),
          where('product_id', 'in', productIds),
          limit(SEARCH_QUERY_LIMIT)
        )
      );
      const productVariants = snap.docs.map((d) => ({ ...(d.data() as Variant), id: d.id }));
      variants = mergeUniqueById(variants, productVariants).slice(0, SEARCH_QUERY_LIMIT);
    } catch {
      // Ignore fallback failures
    }
  }

  return { products, variants };
}

export async function searchDuesByIndexedFields(rawTerm: string): Promise<DueRecord[]> {
  const term = rawTerm.trim();
  if (!term) return [];

  const upper = term.toUpperCase();
  const normalizedReceipt = upper.startsWith('#') ? upper : `#${upper}`;
  const titleTerm = term.charAt(0).toUpperCase() + term.slice(1);

  const [
    byReceipt,
    byReceiptPrefix,
    byPhonePrefix,
    byNamePrefix,
    byTitleNamePrefix,
    bySkuPrefix,
  ] = await Promise.all([
    runEqualityQuery<DueRecord>('due_records', 'receipt_number', normalizedReceipt, SEARCH_QUERY_LIMIT),
    runPrefixQuery<DueRecord>('due_records', 'receipt_number', normalizedReceipt, SEARCH_QUERY_LIMIT),
    runPrefixQuery<DueRecord>('due_records', 'customer_phone', term, SEARCH_QUERY_LIMIT),
    runPrefixQuery<DueRecord>('due_records', 'customer_name', term, SEARCH_QUERY_LIMIT),
    titleTerm !== term
      ? runPrefixQuery<DueRecord>('due_records', 'customer_name', titleTerm, SEARCH_QUERY_LIMIT)
      : Promise.resolve([] as DueRecord[]),
    runPrefixQuery<DueRecord>('due_records', 'sku', upper, SEARCH_QUERY_LIMIT),
  ]);

  let merged = mergeUniqueById(byReceipt, byReceiptPrefix);
  merged = mergeUniqueById(merged, byPhonePrefix);
  merged = mergeUniqueById(merged, byNamePrefix);
  merged = mergeUniqueById(merged, byTitleNamePrefix);
  merged = mergeUniqueById(merged, bySkuPrefix);
  return merged.slice(0, SEARCH_QUERY_LIMIT);
}

export async function searchCustomersByIndexedFields(rawTerm: string): Promise<{
  specialCustomers: SpecialCustomer[];
  generalSales: GeneralCustomerSaleRecord[];
}> {
  const term = rawTerm.trim();
  if (!term) return { specialCustomers: [], generalSales: [] };

  const upper = term.toUpperCase();
  const normalizedReceipt = upper.startsWith('#') ? upper : `#${upper}`;
  const titleTerm = term.charAt(0).toUpperCase() + term.slice(1);

  const [
    spName,
    spTitleName,
    spPhone,
    genReceipt,
    genReceiptPrefix,
    genPhone,
    genName,
    genTitleName,
    genSku,
  ] = await Promise.all([
    runPrefixQuery<SpecialCustomer>('special_customers', 'name', term, SEARCH_QUERY_LIMIT),
    titleTerm !== term
      ? runPrefixQuery<SpecialCustomer>('special_customers', 'name', titleTerm, SEARCH_QUERY_LIMIT)
      : Promise.resolve([] as SpecialCustomer[]),
    runPrefixQuery<SpecialCustomer>('special_customers', 'phone', term, SEARCH_QUERY_LIMIT),
    runEqualityQuery<GeneralCustomerSaleRecord>(
      'general_customer_sales',
      'receipt_number',
      normalizedReceipt,
      SEARCH_QUERY_LIMIT
    ),
    runPrefixQuery<GeneralCustomerSaleRecord>(
      'general_customer_sales',
      'receipt_number',
      normalizedReceipt,
      SEARCH_QUERY_LIMIT
    ),
    runPrefixQuery<GeneralCustomerSaleRecord>('general_customer_sales', 'customer_phone', term, SEARCH_QUERY_LIMIT),
    runPrefixQuery<GeneralCustomerSaleRecord>('general_customer_sales', 'customer_name', term, SEARCH_QUERY_LIMIT),
    titleTerm !== term
      ? runPrefixQuery<GeneralCustomerSaleRecord>('general_customer_sales', 'customer_name', titleTerm, SEARCH_QUERY_LIMIT)
      : Promise.resolve([] as GeneralCustomerSaleRecord[]),
    runPrefixQuery<GeneralCustomerSaleRecord>('general_customer_sales', 'sku', upper, SEARCH_QUERY_LIMIT),
  ]);

  const specialCustomers = mergeUniqueById(
    spName,
    mergeUniqueById(spTitleName, spPhone)
  ).slice(0, SEARCH_QUERY_LIMIT);

  let generalSales = mergeUniqueById(genReceipt, genReceiptPrefix);
  generalSales = mergeUniqueById(generalSales, genPhone);
  generalSales = mergeUniqueById(generalSales, genName);
  generalSales = mergeUniqueById(generalSales, genTitleName);
  generalSales = mergeUniqueById(generalSales, genSku);

  return {
    specialCustomers,
    generalSales: generalSales.slice(0, SEARCH_QUERY_LIMIT),
  };
}

export async function searchLogsByIndexedFields(rawTerm: string): Promise<InventoryLog[]> {
  const term = rawTerm.trim();
  if (!term) return [];

  const upper = term.toUpperCase();
  const normalizedReceipt = upper.startsWith('#') ? upper : `#${upper}`;

  const [byReceipt, byReceiptPrefix, bySkuPrefix] = await Promise.all([
    runEqualityQuery<InventoryLog>('inventory_logs', 'receipt_number', normalizedReceipt, SEARCH_QUERY_LIMIT),
    runPrefixQuery<InventoryLog>('inventory_logs', 'receipt_number', normalizedReceipt, SEARCH_QUERY_LIMIT),
    runPrefixQuery<InventoryLog>('inventory_logs', 'sku', upper, SEARCH_QUERY_LIMIT),
  ]);

  return mergeUniqueById(byReceipt, mergeUniqueById(byReceiptPrefix, bySkuPrefix)).slice(
    0,
    SEARCH_QUERY_LIMIT
  );
}

export async function searchDefectedByIndexedFields(rawTerm: string): Promise<DefectedItemRecord[]> {
  const term = rawTerm.trim();
  if (!term) return [];
  const upper = term.toUpperCase();
  const titleTerm = term.charAt(0).toUpperCase() + term.slice(1);

  const [bySku, byProduct, byTitleProduct] = await Promise.all([
    runPrefixQuery<DefectedItemRecord>('defected_items', 'sku', upper, SEARCH_QUERY_LIMIT),
    runPrefixQuery<DefectedItemRecord>('defected_items', 'product_name', term, SEARCH_QUERY_LIMIT),
    titleTerm !== term
      ? runPrefixQuery<DefectedItemRecord>('defected_items', 'product_name', titleTerm, SEARCH_QUERY_LIMIT)
      : Promise.resolve([] as DefectedItemRecord[]),
  ]);

  return mergeUniqueById(bySku, mergeUniqueById(byProduct, byTitleProduct)).slice(0, SEARCH_QUERY_LIMIT);
}

export async function searchDrawerByIndexedFields(rawTerm: string): Promise<DrawerTransaction[]> {
  const term = rawTerm.trim();
  if (!term) return [];
  const titleTerm = term.charAt(0).toUpperCase() + term.slice(1);
  const upper = term.toUpperCase();
  const normalizedReceipt = upper.startsWith('#') ? upper : `#${upper}`;

  const [byCategory, byTitleCategory, byReceipt] = await Promise.all([
    runPrefixQuery<DrawerTransaction>('drawer_transactions', 'category', term, SEARCH_QUERY_LIMIT),
    titleTerm !== term
      ? runPrefixQuery<DrawerTransaction>('drawer_transactions', 'category', titleTerm, SEARCH_QUERY_LIMIT)
      : Promise.resolve([] as DrawerTransaction[]),
    runEqualityQuery<DrawerTransaction>('drawer_transactions', 'receipt_number', normalizedReceipt, SEARCH_QUERY_LIMIT),
  ]);

  return mergeUniqueById(byReceipt, mergeUniqueById(byCategory, byTitleCategory)).slice(0, SEARCH_QUERY_LIMIT);
}
