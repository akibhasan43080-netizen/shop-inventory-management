import React, { createContext, useContext, useState, useEffect, useMemo, useRef } from 'react';
import { getActiveBranding } from '../config/branding';
import { 
  Category, 
  Product, 
  Variant, 
  InventoryLog, 
  DashboardMetrics, 
  InventoryLogType,
  ParentCategory,
  TimeframeFilter,
  CustomDateRange,
  Analytics30DaySummary,
  DueRecord,
  DueMetrics,
  DuePaymentEntry,
  PaymentMethod,
  DrawerTransaction,
  DrawerTransactionType,
  SpecialCustomer,
  SpecialCustomerTransaction,
  GeneralCustomerSaleRecord,
  DefectedItemRecord,
  StockPiece,
  StockPieceSource,
  SaleConfirmationItem,
  PosCartItem,
  BillLineItemSummary
} from '../types/inventory';
import {
  INITIAL_CATEGORIES,
  INITIAL_PRODUCTS,
  INITIAL_VARIANTS,
  INITIAL_LOGS,
  INITIAL_DUES,
  INITIAL_DRAWER_TRANSACTIONS,
  DEFAULT_DRAWER_CATEGORIES,
  INITIAL_SPECIAL_CUSTOMERS,
  INITIAL_GENERAL_CUSTOMER_SALES,
  INITIAL_DEFECTED_ITEMS
} from '../data/initialData';
import {
  calculateMetrics,
  applyStockChange,
  STANDARD_SIZES,
  normalizeCustomSizesList,
  normalizeSizesList,
  mergeAvailableSizes,
  renameSizeInList,
  deleteSizeFromList,
} from '../utils/matrix';
import { computeVariantShortBarcode, resolveCollisionFreeDesignCode, sanitizeCode128BarcodeValue } from '../utils/sku';
import { calculateAnalytics, formatDateKey } from '../utils/analytics';
import {
  buildDueCustomerContactPatch,
  buildGeneralSaleCustomerContactPatch,
  computeReturnDueAdjustment,
  computeReturnRefundBounds,
  isReturnCreditPaymentEntry,
  normalizePhoneDigits,
  normalizeReceiptCode,
  parseCustomerReference,
  reconcileDueDeletion,
} from '../utils/ledger';
import {
  calculateExchangeFinancials,
  buildExchangeAuditNotes,
  buildOriginalSaleExchangePatch,
  OriginalSaleExchangePatch,
  ExchangeFinancialResult,
} from '../utils/exchange';
import { planVoidSaleBill, VoidSaleBillPlan } from '../utils/voidBill';
import { planUndoStockLog, UndoStockLogPlan } from '../utils/undoStockLog';
import {
  mintStockPieces,
  backfillMissingPiecesForVariants,
  reconcilePiecesOnStockChange,
  isSampleBarcode,
} from '../utils/pieceUid';
import {
  stripUndefinedDeep,
  sanitizeFirestorePayload,
  buildStaffDuePaymentPatch,
  buildStaffDuePhonePatch,
  buildStaffPieceUpdatePatch,
  filterBackfillPiecesForRole,
} from '../utils/firestoreSanitize';
import { validateAndSanitizeImportPayload } from '../utils/importValidation';
import {
  CashDrawerBalanceSummary,
  computeCashDrawerBalance,
} from '../utils/cashRegister';
import { normalizeSmsPhoneInput } from '../utils/smsCampaign';
import {
  classifyFirestoreSyncError,
  isPieceUidFormat,
  mergeDuesWithCache,
  mergeLiveWindowWithFullState,
  mergeNewlyCreatedStockPieces,
  reconcileAuthoritativeCollection,
  reconcileAuthoritativePieces,
  shouldDropCloudSyncOnListenerError,
  trimRetainedReceiptsForCache,
} from '../utils/firestoreSync';
import {
  OFFLINE_OUTBOX_STORAGE_KEY,
  STORE_CACHE_EPOCH_KEY,
  VariantStockDeltaOp,
  applyStoreCacheEpochCleanup,
  createOutboxOpId,
  enqueueOfflineOutboxOps,
  getPendingOutboxIdsForCollection,
  isOfflineOrTransientWriteError,
  mergeOfflineBootList,
  persistVariantStockDeltas,
  readOfflineOutbox,
  removeOfflineOutboxOpsById,
  runWithOfflineOutboxLock,
  sortOfflineOutboxOps,
} from '../utils/offlinePersistence';
import { normalizeScannedBarcode } from '../utils/scannerInput';
import {
  RESETTABLE_SETTING_DOC_IDS,
  STORE_DATA_COLLECTIONS,
} from '../utils/freshStart';
import {
  DEFAULT_PAGE_SIZE,
  LIVE_STOCK_LIMIT,
  SEARCH_QUERY_LIMIT,
  mergeUniqueById,
  fetchAllActiveStockPiecesFromServer,
  fetchAllOrderedCollectionFromServer,
  fetchProductsPage,
  fetchVariantsPage,
  fetchStockPiecesPage,
  fetchDueRecordsPage,
  fetchDrawerTransactionsPage,
  fetchSpecialCustomersPage,
  fetchGeneralCustomerSalesPage,
  fetchDefectedItemsPage,
  fetchCatalogServerStats,
  fetchDueServerStats,
  fetchDrawerServerStats,
  fetchCustomerServerStats,
  fetchDefectedServerStats,
  searchCatalogByIndexedFields,
  searchDuesByIndexedFields,
  searchCustomersByIndexedFields,
  searchLogsByIndexedFields,
  searchDefectedByIndexedFields,
  searchDrawerByIndexedFields,
  type AggregatedCatalogStats,
  type AggregatedDueStats,
  type AggregatedDrawerStats,
  type AggregatedCustomerStats,
  type AggregatedDefectedStats,
  type LocalQueryCursor,
} from '../services/firestoreQueries';
import { 
  initGoogleSheetsService, 
  getGoogleSheetsStatus, 
  subscribeToGoogleSheetsStatus, 
  connectGoogleSheets as connectGoogleSheetsService, 
  disconnectGoogleSheets, 
  syncDatabaseToGoogleSheets, 
  setAutoSyncEnabled, 
  GoogleSheetsSyncStatus, 
  getCachedAccessToken,
  ensureValidAccessToken,
  resetGoogleSheetsForFreshLaunch,
  SPREADSHEET_ID_LOCAL_KEY,
  USER_EMAIL_LOCAL_KEY,
} from '../services/googleSheets';
import { useAuth } from './AuthContext';
import {
  validateReturnAgainstBill,
  validateCashDrawerEntry,
  getMaxAllowedDiscountBDT,
  extractReceiptNumber,
  normalizeReceiptInput,
} from '../utils/securityGuards';
import {
  addItemToPosCart,
  updatePosCartItemQty,
  removePosCartItem,
  getPosCartTotals,
  allocateBillAmountsAcrossItems,
  formatMultiItemSummaryLabel,
  buildBillLineItemSummaries,
  AddItemToPosCartOptions,
  CartAddResult,
  PosCartTotals,
} from '../utils/posCart';
import { PopulatedThermalReceiptState, ReceiptLanguage } from '../utils/thermalPrint';
import {
  RETAINED_RECEIPTS_STORAGE_KEY,
  normalizeRetainedReceiptRecord,
  buildRetainedReceiptFirestoreDoc,
  serializeRetainedReceiptsMap,
  deserializeRetainedReceiptsMap,
  computeHistoricalDailyInvoiceSerial,
  buildRetainedReceiptForExchange,
} from '../utils/receiptRetention';

import {
  formatStockQuantity,
  formatUnitQuantity,
  getUnitLabel,
  isGaugeParentCategory,
  resolveStockUnit,
  roundStockQuantity,
} from '../utils/units';

interface AddProductInput {
  name: string; // Product Design name, e.g. "Regular Panjabi"
  design_code: string; // e.g. "REG"
  parent_category: ParentCategory; // 'MALE' | 'FEMALE' | 'BOYS' | 'GIRLS' | 'KIDS' | 'FABRIC'
  category_id: string; // Sub-Category id
  base_price: number;
  wholesale_price?: number;
  description: string;
}

interface AddVariantInput {
  size: string;
  color: string;
  sku: string; // Strictly auto-generated Item Code
  price: number;
  wholesale_price?: number;
  stock_quantity: number;
  min_stock_alert: number;
}

interface AddDueInput {
  receipt_number?: string;
  customer_name: string;
  customer_phone?: string;
  variant_id?: string;
  sku?: string;
  product_name: string;
  quantity: number;
  unit?: 'PIECE' | 'GAUGE';
  total_bill_bdt: number;
  discount_amount_bdt?: number;
  paid_amount_bdt: number;
  due_amount_bdt: number;
  payment_method: PaymentMethod;
  notes?: string;
  items?: BillLineItemSummary[];
}

export type BarcodeLookupResult =
  | { kind: 'SAMPLE'; code: string }
  | { kind: 'ALREADY_SOLD'; piece: StockPiece; variant?: Variant; product?: Product }
  | { kind: 'REMOVED'; piece: StockPiece }
  | { kind: 'PIECE_MATCH'; piece: StockPiece; variant: Variant; product: Product; category?: Category }
  | { kind: 'SKU_MATCH'; variant: Variant; product: Product; category?: Category }
  | { kind: 'NOT_FOUND'; code: string };

interface StockUpdatePieceOptions {
  targetPieceUid?: string;
  receiptNumber?: string;
  source?: StockPieceSource;
  paymentMethod?: PaymentMethod;
  paidAmountBDT?: number;
  dueAmountBDT?: number;
  customerRef?: string;
  isReturn?: boolean;
  returnQuantity?: number;
  refundAmountBDT?: number;
  isDefected?: boolean;
}

export interface CompletePosSaleParams {
  variantId: string;
  scannedPieceUid?: string;
  quantity: number;
  paymentMethod: PaymentMethod;
  customerRef: string;
  specialCustomerId?: string;
  grossBDT: number;
  discountBDT: number;
  totalBDT: number;
  paidAmountBDT: number;
  dueAmountBDT: number;
  receiptNumber: string;
  operatorLabel?: string;
  channelLabel?: string;
}

export interface MultiItemSaleLineInput {
  variantId: string;
  quantity: number;
  scannedPieceUids?: string[];
}

export interface CompleteMultiItemPosSaleParams {
  items: MultiItemSaleLineInput[];
  paymentMethod: PaymentMethod;
  customerRef: string;
  specialCustomerId?: string;
  discountBDT: number;
  dueAmountBDT: number;
  receiptNumber: string;
  operatorLabel?: string;
  channelLabel?: string;
}

export interface VoidSaleBillResult {
  success: boolean;
  message: string;
  plan?: VoidSaleBillPlan;
}

export interface UndoStockLogResult {
  success: boolean;
  message: string;
  plan?: UndoStockLogPlan;
}

export interface CollectionPaginationStatus {
  hasMore: boolean;
  isLoadingMore: boolean;
}

export interface InventoryPaginationState {
  variants: CollectionPaginationStatus;
  products: CollectionPaginationStatus;
  logs: CollectionPaginationStatus;
  dues: CollectionPaginationStatus;
  drawer: CollectionPaginationStatus;
  specialCustomers: CollectionPaginationStatus;
  generalSales: CollectionPaginationStatus;
  defected: CollectionPaginationStatus;
  stockPieces: CollectionPaginationStatus;
}

export interface InventoryServerStats {
  catalog: AggregatedCatalogStats | null;
  dues: AggregatedDueStats | null;
  drawer: AggregatedDrawerStats | null;
  customers: AggregatedCustomerStats | null;
  defected: AggregatedDefectedStats | null;
}

interface InventoryContextType {
  products: Product[];
  variants: Variant[];
  categories: Category[];
  logs: InventoryLog[];
  stockPieces: StockPiece[];
  dues: DueRecord[];
  dueMetrics: DueMetrics;
  metrics: DashboardMetrics;
  analyticsSummary: Analytics30DaySummary;
  timeframe: TimeframeFilter;
  setTimeframe: (tf: TimeframeFilter) => void;
  customDateRange: CustomDateRange;
  setCustomDateRange: (range: CustomDateRange) => void;
  isCloudSynced: boolean;
  cloudSyncError: string | null;
  dismissCloudSyncError: () => void;
  addProductWithVariants: (product: AddProductInput, variants: AddVariantInput[]) => { product: Product; variants: Variant[]; mintedPieces: StockPiece[] };
  updateVariantStock: (
    variantId: string,
    changeAmount: number,
    type: InventoryLogType,
    notes?: string,
    wholesalePrice?: number,
    discountAmount?: number,
    paidFromDrawer?: boolean,
    pieceOptions?: StockUpdatePieceOptions
  ) => { success: boolean; message: string; log?: InventoryLog; addedPieces?: StockPiece[]; removedPieces?: StockPiece[] };
  completePosSale: (params: CompletePosSaleParams) => {
    success: boolean;
    message: string;
    log?: InventoryLog;
    removedPieces?: StockPiece[];
    dueRecord?: DueRecord;
  };
  completeMultiItemPosSale: (params: CompleteMultiItemPosSaleParams) => {
    success: boolean;
    message: string;
    receiptNumber?: string;
    logs?: InventoryLog[];
    removedPieces?: StockPiece[];
    dueRecord?: DueRecord;
  };
  posCart: PosCartItem[];
  posCartTotals: PosCartTotals;
  addToPosCart: (
    item: SaleConfirmationItem,
    qtyToAdd?: number,
    options?: AddItemToPosCartOptions
  ) => CartAddResult;
  updatePosCartQty: (variantId: string, nextQty: number) => void;
  removeFromPosCart: (variantId: string) => void;
  clearPosCart: () => void;
  isCartCheckoutOpen: boolean;
  setIsCartCheckoutOpen: (open: boolean) => void;
  processProductReturn: (params: {
    variantId: string;
    receiptNumber?: string;
    returnQuantity: number;
    refundToCustomer: boolean;
    refundAmountBDT: number;
    isDefected?: boolean;
    optionalNotes?: string;
  }) => { success: boolean; message: string; log?: InventoryLog; dueCreditAppliedBDT?: number };
  processProductExchange: (params: {
    returnedVariantId: string;
    receiptNumber: string;
    returnQuantity: number;
    replacementVariantId: string;
    replacementQuantity: number;
    discountBDT: number;
    dueAmountBDT: number;
    paymentMethod: PaymentMethod;
    customerRef?: string;
    specialCustomerId?: string;
    refundSurplusFromDrawer?: boolean;
    optionalNotes?: string;
    operatorLabel?: string;
  }) => {
    success: boolean;
    message: string;
    exchangeReceiptNumber?: string;
    restockLog?: InventoryLog;
    saleLog?: InventoryLog;
    financials?: ExchangeFinancialResult;
    dueRecord?: DueRecord;
  };
  voidSaleBill: (
    receiptNumber: string,
    options?: { clickedLog?: InventoryLog; extraLogs?: InventoryLog[]; extraPieces?: StockPiece[] }
  ) => VoidSaleBillResult;
  prepareVoidBillAssets: (
    receiptNumber: string,
    clickedLog?: InventoryLog
  ) => Promise<{ extraLogs: InventoryLog[]; extraPieces: StockPiece[] }>;
  undoStockLog: (
    log: InventoryLog,
    options?: {
      extraPieces?: StockPiece[];
      extraDefectedItems?: DefectedItemRecord[];
      extraDues?: DueRecord[];
      extraGeneralSales?: GeneralCustomerSaleRecord[];
    }
  ) => UndoStockLogResult;
  prepareUndoStockLogAssets: (
    log: InventoryLog
  ) => Promise<{
    extraPieces: StockPiece[];
    extraDefectedItems: DefectedItemRecord[];
    extraDues: DueRecord[];
    extraGeneralSales: GeneralCustomerSaleRecord[];
  }>;
  defectedItems: DefectedItemRecord[];
  deleteDefectedItem: (id: string) => void;
  updateVariant: (variantId: string, updates: Partial<Variant>) => void;
  updateProduct: (productId: string, updates: Partial<Product>) => void;
  deleteProduct: (productId: string) => void;
  deleteVariant: (variantId: string) => void;
  addCategory: (name: string, parentCategory: ParentCategory, description?: string) => Category;
  updateCategory: (categoryId: string, updates: { name: string; description?: string }) => void;
  deleteCategory: (categoryId: string) => { success: boolean; reason?: string };
  addDueRecord: (input: AddDueInput) => DueRecord;
  createDueEntry: (input: AddDueInput) => { success: boolean; message: string; due?: DueRecord };
  recordDuePayment: (dueId: string, amount: number, paymentMethod: PaymentMethod, notes?: string) => DueRecord | null;
  updateDueCustomerInfo: (dueId: string, updates: { customer_name: string; customer_phone: string }) => boolean;
  deleteDueRecord: (dueId: string) => void;
  drawerTransactions: DrawerTransaction[];
  drawerCategories: string[];
  addDrawerCategory: (name: string) => void;
  deleteDrawerCategory: (name: string) => void;
  availableSizes: string[];
  customSizes: string[];
  addCustomSizes: (sizes: string[]) => void;
  renameSize: (oldSize: string, newSize: string) => { success: boolean; reason?: 'empty' | 'too_long' | 'duplicate' | 'not_found'; formatted?: string };
  deleteSize: (size: string) => void;
  restoreDefaultSizes: () => void;
  addDrawerTransaction: (type: DrawerTransactionType, amountBdt: number, notes?: string, recordedBy?: string, category?: string) => DrawerTransaction;
  deleteDrawerTransaction: (id: string) => void;
  cashDrawerBalance: CashDrawerBalanceSummary;
  isCashDrawerOpen: boolean;
  setIsCashDrawerOpen: (open: boolean) => void;
  specialCustomers: SpecialCustomer[];
  generalCustomerSales: GeneralCustomerSaleRecord[];
  addSpecialCustomer: (input: {
    name: string;
    phone: string;
    address?: string;
    notes?: string;
    initialTransactions?: SpecialCustomerTransaction[];
  }) => SpecialCustomer;
  updateSpecialCustomer: (id: string, updates: { name?: string; phone?: string; address?: string; notes?: string }) => void;
  deleteSpecialCustomer: (id: string) => void;
  addSpecialCustomerTransaction: (
    customerId: string,
    txInput: Omit<SpecialCustomerTransaction, 'id' | 'created_at'>,
    options?: { syncStockAndCash?: boolean }
  ) => SpecialCustomerTransaction | null;
  recordCustomerSale: (params: Omit<GeneralCustomerSaleRecord, 'id' | 'created_at'> & { specialCustomerId?: string }) => void;
  updateGeneralCustomerSaleInfo: (saleId: string, updates: { customer_name: string; customer_phone: string }) => boolean;
  deleteGeneralCustomerSale: (id: string) => void;
  retainCustomerPhoneNumbers: (
    entries: Array<{
      phone: string;
      dueIds?: string[];
      specialCustomerIds?: string[];
      generalSaleIds?: string[];
    }>
  ) => { updatedDueCount: number; updatedSpecialCount: number; updatedGeneralCount: number };
  findVariantBySku: (sku: string) => { variant: Variant; product: Product; category?: Category } | null;
  findVariantById: (id: string) => { variant: Variant; product: Product; category?: Category } | null;
  findByBarcodeCode: (rawCode: string) => BarcodeLookupResult;
  lookupBarcodeCodeAsync: (
    rawCode: string,
    options?: { verifyOnlinePiece?: boolean }
  ) => Promise<BarcodeLookupResult>;
  lookupSaleLogsByReceiptAsync: (receiptNumber: string) => Promise<InventoryLog[]>;
  ensureLogsLoadedForRange: (startIso: string, endIso?: string) => Promise<void>;
  ensureFullGeneralCustomerSalesLoaded: () => Promise<void>;
  loadActivePiecesForVariant: (variantId: string) => Promise<StockPiece[]>;
  getActivePiecesForVariant: (variantId: string) => StockPiece[];
  pagination: InventoryPaginationState;
  serverStats: InventoryServerStats;
  loadMoreVariants: () => Promise<number>;
  loadMoreLogs: () => Promise<number>;
  loadMoreDues: () => Promise<number>;
  loadMoreDrawerTransactions: () => Promise<number>;
  loadMoreSpecialCustomers: () => Promise<number>;
  loadMoreGeneralSales: () => Promise<number>;
  loadMoreDefectedItems: () => Promise<number>;
  loadMoreStockPieces: () => Promise<number>;
  searchCatalogFirestore: (queryTerm: string) => Promise<{ products: Product[]; variants: Variant[] }>;
  searchDuesFirestore: (queryTerm: string) => Promise<DueRecord[]>;
  searchCustomersFirestore: (queryTerm: string) => Promise<{
    specialCustomers: SpecialCustomer[];
    generalSales: GeneralCustomerSaleRecord[];
  }>;
  searchDrawerFirestore: (queryTerm: string) => Promise<DrawerTransaction[]>;
  searchDefectedFirestore: (queryTerm: string) => Promise<DefectedItemRecord[]>;
  searchLogsFirestore: (queryTerm: string) => Promise<InventoryLog[]>;
  searchGlobalFirestore: (queryTerm: string) => Promise<{
    products: Product[];
    variants: Variant[];
    dues: DueRecord[];
    logs: InventoryLog[];
    specialCustomers: SpecialCustomer[];
    generalSales: GeneralCustomerSaleRecord[];
  }>;
  refreshServerAggregations: () => Promise<void>;
  resetToDefaultData: () => void;
  clearAllStoreData: () => Promise<{ success: boolean; deletedDocs: number; error?: string }>;
  importDataJson: (jsonString: string) => boolean;
  retainedReceipts: Record<string, PopulatedThermalReceiptState>;
  saveRetainedReceipt: (receipt: PopulatedThermalReceiptState) => PopulatedThermalReceiptState | null;
  getOrFetchRetainedReceipt: (receiptNumber: string) => Promise<PopulatedThermalReceiptState | null>;
  googleSheetsStatus: GoogleSheetsSyncStatus;
  connectGoogleSheets: () => Promise<{ success: boolean; error?: string }>;
  disconnectGoogleSheets: () => void;
  syncGoogleSheetsNow: () => Promise<{ success: boolean; spreadsheetUrl?: string; error?: string }>;
  setAutoSyncGoogleSheets: (enabled: boolean) => void;
}

const InventoryContext = createContext<InventoryContextType | null>(null);

const STORAGE_KEY_PRODUCTS = 'store_pos_products_v2';
const STORAGE_KEY_VARIANTS = 'store_pos_variants_v2';
const STORAGE_KEY_CATEGORIES = 'store_pos_categories_v2';
const STORAGE_KEY_LOGS = 'store_pos_logs_v2';
const STORAGE_KEY_STOCK_PIECES = 'store_pos_stock_pieces_v1';
const STORAGE_KEY_USED_PIECE_UIDS = 'store_pos_used_piece_uids_v1';
const STORAGE_KEY_DUES = 'store_pos_dues_v2';
const STORAGE_KEY_DRAWER = 'store_pos_drawer_v1';
const STORAGE_KEY_DRAWER_CATEGORIES = 'store_pos_drawer_categories_v1';
const STORAGE_KEY_CUSTOM_SIZES = 'store_pos_custom_sizes_v1';
const STORAGE_KEY_AVAILABLE_SIZES = 'store_pos_available_sizes_v1';
const STORAGE_KEY_SPECIAL_CUSTOMERS = 'store_pos_special_customers_v1';
const STORAGE_KEY_GENERAL_CUSTOMER_SALES = 'store_pos_general_customer_sales_v1';
const STORAGE_KEY_DEFECTED_ITEMS = 'store_pos_defected_items_v1';
const STORAGE_KEY_DB_SEEDED = 'store_pos_db_seeded_v1';
const STORAGE_KEY_DRAWER_HYDRATED = 'store_pos_drawer_hydrated_v1';
const STORAGE_KEY_FRESH_WIPE_LOCAL = 'store_pos_fresh_wipe_local_v3';
const STORAGE_KEY_FRESH_WIPE_DB = 'store_pos_fresh_wipe_db_v3';
const FRESH_WIPE_FIRESTORE_SENTINEL_ID = 'fresh_wipe_20261208_launch_v3';

// Bounded Firestore query windows: live stock sync strictly capped at limit(50);
// all non-live collections fetched via one-time limit(30) queries + startAfter cursor pagination.
const MAX_CACHED_LOGS = 500;
const MAX_CACHED_DUES = 500;
const MAX_CACHED_DRAWER = 500;
const MAX_CACHED_SPECIAL_CUSTOMERS = 500;
const MAX_CACHED_GENERAL_SALES = 500;
const MAX_CACHED_DEFECTED = 500;
const MAX_CACHED_RECEIPTS_IN_MEMORY = 120;

const INITIAL_PAGINATION_STATE: InventoryPaginationState = {
  variants: { hasMore: false, isLoadingMore: false },
  products: { hasMore: false, isLoadingMore: false },
  logs: { hasMore: false, isLoadingMore: false },
  dues: { hasMore: false, isLoadingMore: false },
  drawer: { hasMore: false, isLoadingMore: false },
  specialCustomers: { hasMore: false, isLoadingMore: false },
  generalSales: { hasMore: false, isLoadingMore: false },
  defected: { hasMore: false, isLoadingMore: false },
  stockPieces: { hasMore: false, isLoadingMore: false },
};

const STORE_LOCAL_STORAGE_KEYS = [
  STORAGE_KEY_CATEGORIES,
  STORAGE_KEY_PRODUCTS,
  STORAGE_KEY_VARIANTS,
  STORAGE_KEY_LOGS,
  STORAGE_KEY_DUES,
  STORAGE_KEY_DRAWER,
  STORAGE_KEY_DRAWER_CATEGORIES,
  STORAGE_KEY_CUSTOM_SIZES,
  STORAGE_KEY_AVAILABLE_SIZES,
  STORAGE_KEY_SPECIAL_CUSTOMERS,
  STORAGE_KEY_GENERAL_CUSTOMER_SALES,
  STORAGE_KEY_DEFECTED_ITEMS,
  STORAGE_KEY_STOCK_PIECES,
  STORAGE_KEY_USED_PIECE_UIDS,
  STORAGE_KEY_DB_SEEDED,
  STORAGE_KEY_DRAWER_HYDRATED,
  RETAINED_RECEIPTS_STORAGE_KEY,
  SPREADSHEET_ID_LOCAL_KEY,
  USER_EMAIL_LOCAL_KEY,
  'daily_invoice_serial',
  'store_pos_boys_girls_cats_seeded_v1',
];

const clearAllStoreLocalStorageKeys = (options?: { includeOutbox?: boolean }) => {
  const keys = options?.includeOutbox
    ? [...STORE_LOCAL_STORAGE_KEYS, OFFLINE_OUTBOX_STORAGE_KEY]
    : STORE_LOCAL_STORAGE_KEYS;
  keys.forEach(key => {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore storage removal errors
    }
  });
};

const clearAllLocalDataIfRequestedOnce = () => {
  if (typeof window === 'undefined' || !window.localStorage) return;
  applyStoreCacheEpochCleanup({
    storage: window.localStorage,
    epochKey: STORE_CACHE_EPOCH_KEY,
    keysToClear: STORE_LOCAL_STORAGE_KEYS,
  });
};

export const InventoryProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  clearAllLocalDataIfRequestedOnce();
  const { isOwnerAdmin, isStaff, role, currentUser, hasFirebaseSession } = useAuth();
  const [posCartRaw, setPosCartRaw] = useState<PosCartItem[]>([]);
  const [isCartCheckoutOpen, setIsCartCheckoutOpen] = useState<boolean>(false);

  const readStoredLocalArray = <T,>(storageKey: string, fallback: T[]): T[] => {
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) return parsed as T[];
      }
    } catch {
      // ignore storage read errors
    }
    return fallback;
  };

  // Local-first template persistence: read from localStorage (unless cleared by user), falling back to INITIAL_* demo data.
  const readOfflineFallbackArray = <T,>(storageKey: string, fallback: T[]): T[] => {
    try {
      if (typeof window !== 'undefined' && window.localStorage?.getItem(STORAGE_KEY_FRESH_WIPE_LOCAL) === '1') {
        return readStoredLocalArray(storageKey, []);
      }
    } catch {}
    return readStoredLocalArray(storageKey, fallback);
  };

  const hasHydratedStoreRef = useRef<boolean>(true);
  const quotaFallbackAppliedRef = useRef<boolean>(false);

  const [categories, setCategories] = useState<Category[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_CATEGORIES, INITIAL_CATEGORIES)
  );

  const [products, setProducts] = useState<Product[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_PRODUCTS, INITIAL_PRODUCTS)
  );

  const [variants, setVariants] = useState<Variant[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_VARIANTS, INITIAL_VARIANTS)
  );

  const [logs, setLogs] = useState<InventoryLog[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_LOGS, INITIAL_LOGS)
  );

  const [dues, setDues] = useState<DueRecord[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_DUES, INITIAL_DUES)
  );

  const [drawerTransactions, setDrawerTransactions] = useState<DrawerTransaction[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_DRAWER, INITIAL_DRAWER_TRANSACTIONS)
  );

  const [specialCustomers, setSpecialCustomers] = useState<SpecialCustomer[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_SPECIAL_CUSTOMERS, INITIAL_SPECIAL_CUSTOMERS)
  );

  const [generalCustomerSales, setGeneralCustomerSales] = useState<GeneralCustomerSaleRecord[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_GENERAL_CUSTOMER_SALES, INITIAL_GENERAL_CUSTOMER_SALES)
  );

  const [drawerCategories, setDrawerCategories] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY_DRAWER_CATEGORIES);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
      return DEFAULT_DRAWER_CATEGORIES;
    } catch {
      return DEFAULT_DRAWER_CATEGORIES;
    }
  });

  const [availableSizes, setAvailableSizes] = useState<string[]>(() => {
    try {
      const storedFull = localStorage.getItem(STORAGE_KEY_AVAILABLE_SIZES);
      if (storedFull) {
        const parsedFull = JSON.parse(storedFull);
        if (Array.isArray(parsedFull)) {
          return normalizeSizesList(parsedFull).slice(0, 100);
        }
      }
      const storedLegacy = localStorage.getItem(STORAGE_KEY_CUSTOM_SIZES);
      if (storedLegacy) {
        const parsedLegacy = JSON.parse(storedLegacy);
        if (Array.isArray(parsedLegacy)) {
          const legacyCustom = normalizeCustomSizesList(parsedLegacy, STANDARD_SIZES);
          return mergeAvailableSizes(STANDARD_SIZES, legacyCustom).slice(0, 100);
        }
      }
      return [...STANDARD_SIZES];
    } catch {
      return [...STANDARD_SIZES];
    }
  });

  const customSizes = useMemo(
    () =>
      availableSizes.filter(
        sz => !STANDARD_SIZES.some(std => std.toLowerCase() === sz.toLowerCase())
      ),
    [availableSizes]
  );

  const [defectedItems, setDefectedItems] = useState<DefectedItemRecord[]>(() =>
    readOfflineFallbackArray(STORAGE_KEY_DEFECTED_ITEMS, INITIAL_DEFECTED_ITEMS)
  );

  const [stockPieces, setStockPieces] = useState<StockPiece[]>(() =>
    readOfflineFallbackArray<StockPiece>(STORAGE_KEY_STOCK_PIECES, []).filter(
      (p: StockPiece) => p && p.status === 'IN_STOCK'
    )
  );

  const [retainedReceipts, setRetainedReceipts] = useState<Record<string, PopulatedThermalReceiptState>>(() => {
    try {
      const stored = localStorage.getItem(RETAINED_RECEIPTS_STORAGE_KEY);
      if (stored) {
        return trimRetainedReceiptsForCache(
          deserializeRetainedReceiptsMap(JSON.parse(stored)),
          MAX_CACHED_RECEIPTS_IN_MEMORY
        );
      }
      return {};
    } catch {
      return {};
    }
  });
  const retainedReceiptsRef = useRef(retainedReceipts);
  retainedReceiptsRef.current = retainedReceipts;

  // Short-lived local buffers so brand-new products/minted UIDs created seconds ago are never dropped
  // while batch writes or initial server reconciliation complete
  const recentLocalMintedPiecesRef = useRef<Map<string, { piece: StockPiece; addedAt: number }>>(new Map());
  const rememberLocalMintedPieces = (piecesList: StockPiece[]) => {
    const now = Date.now();
    recentLocalMintedPiecesRef.current.forEach((entry, key) => {
      if (now - entry.addedAt > 60_000) recentLocalMintedPiecesRef.current.delete(key);
    });
    for (const p of piecesList) {
      if (p?.uid && p.status === 'IN_STOCK') {
        recentLocalMintedPiecesRef.current.set(p.uid.trim().toUpperCase(), { piece: p, addedAt: now });
      }
    }
  };
  const getFreshLocalMintedPiecesForVariant = (variantId: string): StockPiece[] => {
    const now = Date.now();
    const out: StockPiece[] = [];
    recentLocalMintedPiecesRef.current.forEach((entry, key) => {
      if (now - entry.addedAt > 30_000) {
        recentLocalMintedPiecesRef.current.delete(key);
        return;
      }
      if (entry.piece.variant_id === variantId && !soldPieceCacheRef.current.has(key)) {
        out.push(entry.piece);
      }
    });
    return out;
  };

  const recentLocalAddedCatalogIdsRef = useRef<{
    products: Map<string, number>;
    variants: Map<string, number>;
  }>({ products: new Map(), variants: new Map() });
  const rememberLocalCatalogAdd = (productId: string, variantIds: string[]) => {
    const now = Date.now();
    recentLocalAddedCatalogIdsRef.current.products.forEach((ts, k) => {
      if (now - ts > 60_000) recentLocalAddedCatalogIdsRef.current.products.delete(k);
    });
    recentLocalAddedCatalogIdsRef.current.variants.forEach((ts, k) => {
      if (now - ts > 60_000) recentLocalAddedCatalogIdsRef.current.variants.delete(k);
    });
    if (productId) recentLocalAddedCatalogIdsRef.current.products.set(productId, now);
    variantIds.forEach(id => {
      if (id) recentLocalAddedCatalogIdsRef.current.variants.set(id, now);
    });
  };
  const getFreshLocalCatalogIdSet = (kind: 'products' | 'variants'): Set<string> => {
    const now = Date.now();
    const map = recentLocalAddedCatalogIdsRef.current[kind];
    const ids = new Set<string>();
    map.forEach((ts, id) => {
      if (now - ts <= 30_000) ids.add(id);
      else map.delete(id);
    });
    return ids;
  };

  // Session cache of non-active (SOLD / REMOVED) piece UIDs fetched on demand or sold this session
  const soldPieceCacheRef = useRef<Map<string, StockPiece>>(new Map());
  const rememberNonActivePieces = (piecesList: StockPiece[]) => {
    for (const p of piecesList) {
      if (p?.uid && p.status !== 'IN_STOCK') {
        const uidUpper = p.uid.trim().toUpperCase();
        soldPieceCacheRef.current.set(uidUpper, p);
        recentLocalMintedPiecesRef.current.delete(uidUpper);
      }
    }
  };
  const clearRestoredPiecesFromSoldCache = (piecesList: StockPiece[]) => {
    for (const p of piecesList) {
      if (p?.uid) {
        soldPieceCacheRef.current.delete(p.uid.trim().toUpperCase());
      }
    }
  };

  // Permanent database-wide set of all ever-issued piece UIDs (active + sold + removed) so no UID ever repeats
  const usedPieceUidsRef = useRef<Set<string>>(new Set());
  if (usedPieceUidsRef.current.size === 0) {
    try {
      const storedUids = localStorage.getItem(STORAGE_KEY_USED_PIECE_UIDS);
      if (storedUids) {
        const parsed = JSON.parse(storedUids);
        if (Array.isArray(parsed)) {
          parsed.forEach((u: unknown) => {
            if (typeof u === 'string' && u.trim()) {
              usedPieceUidsRef.current.add(u.trim().toUpperCase());
            }
          });
        }
      }
    } catch {
      // ignore storage read error
    }
    stockPieces.forEach(p => {
      if (p.uid) usedPieceUidsRef.current.add(p.uid.trim().toUpperCase());
    });
  }

  const lastPersistedUidCountRef = useRef<number>(0);

  const persistUsedUidsLocally = () => {
    if (usedPieceUidsRef.current.size === lastPersistedUidCountRef.current) return;
    try {
      localStorage.setItem(
        STORAGE_KEY_USED_PIECE_UIDS,
        JSON.stringify(Array.from(usedPieceUidsRef.current))
      );
      lastPersistedUidCountRef.current = usedPieceUidsRef.current.size;
    } catch {
      // ignore quota errors
    }
  };

  const hasFirebaseSessionRef = useRef<boolean>(false);
  hasFirebaseSessionRef.current = false;
  const outboxFlushInFlightRef = useRef<boolean>(false);
  const outboxRetryTimerRef = useRef<number | null>(null);

  const scheduleOutboxFlush = (_delayMs = 2000) => {
    // No-op in local template mode
  };

  const dispatchFirestoreMixedOps = (
    _ops: Array<
      | { kind: 'set'; col: string; id: string; data: unknown; merge?: boolean }
      | { kind: 'update'; col: string; id: string; data: Record<string, unknown> }
      | { kind: 'delete'; col: string; id: string }
    >
  ) => {
    hasHydratedStoreRef.current = true;
  };

  const dispatchVariantStockDeltas = (_deltas: VariantStockDeltaOp[]) => {
    hasHydratedStoreRef.current = true;
  };

  const flushOfflineOutboxToFirestore = async () => {
    // No-op in local template mode
  };

  const commitFirestoreSetOps = (_ops: Array<{ col: string; id: string; data: unknown }>) => {
    hasHydratedStoreRef.current = true;
  };

  const wipeAllStoreCollectionsInFirestore = async (_options?: {
    onlyBeforeIso?: string;
  }): Promise<number> => {
    return 0;
  };

  const persistPiecesToFirestore = (_piecesToWrite: StockPiece[]) => {
    // Persisted locally via localStorage effect
  };

  const persistPieceUpdatesToFirestore = (_piecesToUpdate: StockPiece[]) => {
    // Persisted locally via localStorage effect
  };

  const [isCashDrawerOpen, setIsCashDrawerOpen] = useState(false);

  const [isCloudSynced, setIsCloudSynced] = useState<boolean>(true);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const dismissCloudSyncError = () => setCloudSyncError(null);
  const isInitialSyncDone = useRef(true);
  const [piecesSyncReady, setPiecesSyncReady] = useState(true);

  const fullHydratedCollectionsRef = useRef<Record<keyof InventoryPaginationState, boolean>>({
    variants: true,
    products: true,
    logs: true,
    dues: true,
    drawer: true,
    specialCustomers: true,
    generalSales: true,
    defected: true,
    stockPieces: true,
  });
  const reconcileCollectionsRef = useRef<
    ((keys: Array<keyof InventoryPaginationState>, options?: { force?: boolean }) => Promise<void>) | null
  >(null);
  const lastFullReconcileAtRef = useRef<number>(0);

  const isOwnerAdminRef = useRef(isOwnerAdmin);
  isOwnerAdminRef.current = isOwnerAdmin;

  // Hydration, cursor pagination & server aggregation state
  const generalSalesHydratedRef = useRef(false);
  const generalSalesHydrationPromiseRef = useRef<Promise<void> | null>(null);
  const fetchedLogRangeStartRef = useRef<string | null>(null);
  const lastRequestedLogRangeStartRef = useRef<string | null>(null);
  const ensureLogsLoadedForRangeRef = useRef<((startIso: string) => Promise<void>) | null>(null);
  const rangeLogsFetchInFlightRef = useRef<Promise<void> | null>(null);
  const receiptLogLookupCacheRef = useRef<Map<string, { logs: InventoryLog[]; fetchedAt: number }>>(new Map());
  const lastDailyAnalyticsSigRef = useRef<string>('');
  const generalCustomerSalesRef = useRef(generalCustomerSales);
  generalCustomerSalesRef.current = generalCustomerSales;

  const [pagination, setPagination] = useState<InventoryPaginationState>(INITIAL_PAGINATION_STATE);
  const serverAnchoredCursorsRef = useRef<Record<keyof InventoryPaginationState, boolean>>({
    variants: false,
    products: false,
    logs: false,
    dues: false,
    drawer: false,
    specialCustomers: false,
    generalSales: false,
    defected: false,
    stockPieces: false,
  });
  const paginationCursorsRef = useRef<{
    variants: LocalQueryCursor | null;
    products: LocalQueryCursor | null;
    logs: LocalQueryCursor | null;
    dues: LocalQueryCursor | null;
    drawer: LocalQueryCursor | null;
    specialCustomers: LocalQueryCursor | null;
    generalSales: LocalQueryCursor | null;
    defected: LocalQueryCursor | null;
    stockPieces: LocalQueryCursor | null;
  }>({
    variants: null,
    products: null,
    logs: null,
    dues: null,
    drawer: null,
    specialCustomers: null,
    generalSales: null,
    defected: null,
    stockPieces: null,
  });

  const [serverStats, setServerStats] = useState<InventoryServerStats>({
    catalog: null,
    dues: null,
    drawer: null,
    customers: null,
    defected: null,
  });

  const setCollectionPagination = (
    key: keyof InventoryPaginationState,
    patch: Partial<CollectionPaginationStatus>
  ) => {
    setPagination(prev => ({
      ...prev,
      [key]: { ...prev[key], ...patch },
    }));
  };

  const paginationRef = useRef(pagination);
  paginationRef.current = pagination;
  const statsRefreshTimerRef = useRef<number | null>(null);
  const localCacheTimersRef = useRef<Record<string, number>>({});

  const resetInMemoryStoreState = (options?: { keepOutbox?: boolean }) => {
    if (typeof window !== 'undefined') {
      Object.values(localCacheTimersRef.current).forEach(id => window.clearTimeout(id));
      if (outboxRetryTimerRef.current !== null) {
        window.clearTimeout(outboxRetryTimerRef.current);
        outboxRetryTimerRef.current = null;
      }
      if (statsRefreshTimerRef.current) {
        window.clearTimeout(statsRefreshTimerRef.current);
        statsRefreshTimerRef.current = null;
      }
    }
    localCacheTimersRef.current = {};
    pendingCacheWritesRef.current.clear();
    isInitialSyncDone.current = false;
    hasHydratedStoreRef.current = false;
    quotaFallbackAppliedRef.current = false;
    lastFullReconcileAtRef.current = 0;
    rangeLogsFetchInFlightRef.current = null;
    generalSalesHydrationPromiseRef.current = null;
    lastRequestedLogRangeStartRef.current = null;
    lastDailyAnalyticsSigRef.current = '';
    setPosCartRaw([]);
    setIsCartCheckoutOpen(false);
    setCategories([]);
    setProducts([]);
    setVariants([]);
    setLogs([]);
    setStockPieces([]);
    setDues([]);
    setDrawerTransactions([]);
    setDrawerCategories(DEFAULT_DRAWER_CATEGORIES);
    setAvailableSizes([...STANDARD_SIZES]);
    setSpecialCustomers([]);
    setGeneralCustomerSales([]);
    setDefectedItems([]);
    setRetainedReceipts({});
    setPagination(INITIAL_PAGINATION_STATE);
    setServerStats({ catalog: null, dues: null, drawer: null, customers: null, defected: null });
    fullHydratedCollectionsRef.current = {
      variants: false,
      products: false,
      logs: false,
      dues: false,
      drawer: false,
      specialCustomers: false,
      generalSales: false,
      defected: false,
      stockPieces: false,
    };
    serverAnchoredCursorsRef.current = {
      variants: false,
      products: false,
      logs: false,
      dues: false,
      drawer: false,
      specialCustomers: false,
      generalSales: false,
      defected: false,
      stockPieces: false,
    };
    paginationCursorsRef.current = {
      variants: null,
      products: null,
      logs: null,
      dues: null,
      drawer: null,
      specialCustomers: null,
      generalSales: null,
      defected: null,
      stockPieces: null,
    };
    recentLocalMintedPiecesRef.current.clear();
    recentLocalAddedCatalogIdsRef.current.products.clear();
    recentLocalAddedCatalogIdsRef.current.variants.clear();
    usedPieceUidsRef.current.clear();
    lastPersistedUidCountRef.current = 0;
    soldPieceCacheRef.current.clear();
    receiptLogLookupCacheRef.current.clear();
    fetchedLogRangeStartRef.current = null;
    generalSalesHydratedRef.current = false;
    clearAllStoreLocalStorageKeys({ includeOutbox: !options?.keepOutbox });
    resetGoogleSheetsForFreshLaunch();
  };

  useEffect(() => {
    return () => {
      if (statsRefreshTimerRef.current) {
        window.clearTimeout(statsRefreshTimerRef.current);
      }
    };
  }, []);

  const refreshServerAggregations = async () => {
    // Local template mode: metrics are derived directly from local state
  };

  const scheduleStatsRefresh = (
    _domain: 'catalog' | 'dues' | 'drawer' | 'customers' | 'defected' | 'all'
  ) => {
    // Local template mode: no remote aggregations
  };

  // Automatically backfill locally unique Piece UIDs when catalog variants exist without stockPieces
  useEffect(() => {
    if (!role || variants.length === 0) {
      return;
    }
    const fabricProductIds = new Set(
      products.filter(p => isGaugeParentCategory(p.parent_category)).map(p => p.id)
    );
    const fabricVariantIds = new Set(
      variants.filter(v => fabricProductIds.has(v.product_id)).map(v => v.id)
    );
    const { nextPieces, updatedPieces, changed } = backfillMissingPiecesForVariants(
      variants,
      stockPieces,
      usedPieceUidsRef.current,
      fabricVariantIds
    );
    if (changed) {
      persistUsedUidsLocally();
      if (updatedPieces.length > 0) {
        rememberNonActivePieces(updatedPieces);
      }
      setStockPieces(nextPieces.filter(p => p && p.status === 'IN_STOCK'));
    }
  }, [role, products, variants, stockPieces]);

  // Debounced localStorage cache persistence (writes ONLY while authenticated; preserves data across role switches)
  const hasActiveRoleRef = useRef<boolean>(Boolean(role));
  hasActiveRoleRef.current = Boolean(role);

  const pendingCacheWritesRef = useRef<Map<string, { value: unknown; afterWrite?: () => void }>>(new Map());

  const flushPendingLocalCacheWrites = () => {
    if (typeof window === 'undefined' || !hasActiveRoleRef.current) return;
    Object.values(localCacheTimersRef.current).forEach(id => window.clearTimeout(id));
    localCacheTimersRef.current = {};
    pendingCacheWritesRef.current.forEach((entry, key) => {
      try {
        localStorage.setItem(key, JSON.stringify(entry.value));
        entry.afterWrite?.();
      } catch (e) {
        console.error(`Failed flushing ${key}`, e);
      }
    });
    pendingCacheWritesRef.current.clear();
  };

  const scheduleLocalCacheWrite = (key: string, value: unknown, afterWrite?: () => void) => {
    if (typeof window === 'undefined' || !hasActiveRoleRef.current || !hasHydratedStoreRef.current) return;
    pendingCacheWritesRef.current.set(key, { value, afterWrite });
    const existing = localCacheTimersRef.current[key];
    if (existing) window.clearTimeout(existing);
    localCacheTimersRef.current[key] = window.setTimeout(() => {
      delete localCacheTimersRef.current[key];
      const entry = pendingCacheWritesRef.current.get(key);
      pendingCacheWritesRef.current.delete(key);
      if (!hasActiveRoleRef.current || !hasHydratedStoreRef.current || !entry) return;
      try {
        localStorage.setItem(key, JSON.stringify(entry.value));
        entry.afterWrite?.();
      } catch (e) {
        console.error(`Failed saving ${key}`, e);
      }
    }, 1500);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingLocalCacheWrites();
      }
    };
    window.addEventListener('pagehide', flushPendingLocalCacheWrites);
    window.addEventListener('beforeunload', flushPendingLocalCacheWrites);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushPendingLocalCacheWrites);
      window.removeEventListener('beforeunload', flushPendingLocalCacheWrites);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushPendingLocalCacheWrites();
    };
  }, []);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_CATEGORIES, categories);
  }, [categories]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_PRODUCTS, products.slice(0, 1000));
  }, [products]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_VARIANTS, variants.slice(0, 1000));
  }, [variants]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_LOGS, logs.slice(0, MAX_CACHED_LOGS));
  }, [logs]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_DUES, dues.slice(0, MAX_CACHED_DUES));
  }, [dues]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_DRAWER, drawerTransactions.slice(0, MAX_CACHED_DRAWER));
  }, [drawerTransactions]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_DRAWER_CATEGORIES, drawerCategories);
  }, [drawerCategories]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_AVAILABLE_SIZES, availableSizes);
  }, [availableSizes]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_SPECIAL_CUSTOMERS, specialCustomers.slice(0, MAX_CACHED_SPECIAL_CUSTOMERS));
  }, [specialCustomers]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_GENERAL_CUSTOMER_SALES, generalCustomerSales.slice(0, MAX_CACHED_GENERAL_SALES));
  }, [generalCustomerSales]);

  useEffect(() => {
    scheduleLocalCacheWrite(STORAGE_KEY_DEFECTED_ITEMS, defectedItems.slice(0, MAX_CACHED_DEFECTED));
  }, [defectedItems]);

  useEffect(() => {
    const activeOnly = stockPieces.filter(p => p && p.status === 'IN_STOCK');
    scheduleLocalCacheWrite(STORAGE_KEY_STOCK_PIECES, activeOnly, () => {
      stockPieces.forEach(p => {
        if (p.uid) usedPieceUidsRef.current.add(p.uid.trim().toUpperCase());
      });
      persistUsedUidsLocally();
    });
  }, [stockPieces]);

  useEffect(() => {
    scheduleLocalCacheWrite(
      RETAINED_RECEIPTS_STORAGE_KEY,
      serializeRetainedReceiptsMap(retainedReceipts, MAX_CACHED_RECEIPTS_IN_MEMORY)
    );
  }, [retainedReceipts]);

  const saveRetainedReceipt = (
    receipt: PopulatedThermalReceiptState
  ): PopulatedThermalReceiptState | null => {
    const normalized = normalizeRetainedReceiptRecord(receipt);
    if (!normalized) return null;

    setRetainedReceipts(prev =>
      trimRetainedReceiptsForCache(
        {
          ...prev,
          [normalized.uniqueBillRecordNo]: normalized,
        },
        MAX_CACHED_RECEIPTS_IN_MEMORY
      )
    );

    const firestoreDoc = buildRetainedReceiptFirestoreDoc(normalized, {
      recorded_by: isOwnerAdminRef.current ? 'Store Owner' : 'Counter Staff',
      recorded_role: isOwnerAdminRef.current ? 'OWNER' : 'STAFF',
      created_at: new Date(normalized.timestampMs || Date.now()).toISOString(),
    });
    if (firestoreDoc) {
      dispatchFirestoreMixedOps([
        {
          kind: 'set',
          col: 'receipts',
          id: firestoreDoc.uniqueBillRecordNo,
          data: firestoreDoc,
        },
      ]);
    }

    return normalized;
  };

  const getOrFetchRetainedReceipt = async (
    receiptNumber: string
  ): Promise<PopulatedThermalReceiptState | null> => {
    const cleanBill = normalizeReceiptCode(receiptNumber);
    if (!cleanBill) return null;

    const inMemory = retainedReceiptsRef.current[cleanBill];
    if (inMemory) {
      const clean = normalizeRetainedReceiptRecord(inMemory);
      if (clean) return clean;
    }

    return null;
  };

  // Derived metrics (blended cleanly with server-side aggregations when paginated)
  const metrics = useMemo(() => {
    const localMetrics = calculateMetrics(products, variants);
    const catalogAgg = serverStats.catalog;
    if (!catalogAgg) return localMetrics;

    return {
      ...localMetrics,
      totalStyles: Math.max(localMetrics.totalStyles, catalogAgg.totalProducts),
      totalPhysicalUnits:
        pagination.variants.hasMore
          ? Math.max(localMetrics.totalPhysicalUnits, catalogAgg.totalStockUnits)
          : localMetrics.totalPhysicalUnits,
    };
  }, [products, variants, serverStats.catalog, pagination.variants.hasMore]);

  const cashDrawerBalance = useMemo(() => {
    const localDrawer = computeCashDrawerBalance({ drawerTransactions });
    const drawerAgg = serverStats.drawer;
    if (!drawerAgg || !pagination.drawer.hasMore) {
      return localDrawer;
    }
    const cumulativeIncomeBDT = Math.max(localDrawer.cumulativeIncomeBDT, drawerAgg.cumulativeIncomeBDT);
    const cumulativeExpenseBDT = Math.max(localDrawer.cumulativeExpenseBDT, drawerAgg.cumulativeExpenseBDT);
    return {
      cumulativeIncomeBDT,
      cumulativeExpenseBDT,
      rawNetBDT: drawerAgg.cashBalanceBDT,
      cashBalanceBDT: Math.max(0, drawerAgg.cashBalanceBDT),
      incomeCount: Math.max(localDrawer.incomeCount, drawerAgg.incomeCount),
      expenseCount: Math.max(localDrawer.expenseCount, drawerAgg.expenseCount),
    };
  }, [drawerTransactions, serverStats.drawer, pagination.drawer.hasMore]);

  // Derived Due / বাকি খাতা Metrics (uses server-side sum/count when paginated)
  const dueMetrics: DueMetrics = useMemo(() => {
    let totalOutstandingBDT = 0;
    let totalCollectedDuesBDT = 0;
    let totalCreditExtendedBDT = 0;
    let activeAccountsCount = 0;
    let settledAccountsCount = 0;

    dues.forEach(d => {
      totalOutstandingBDT += Math.max(0, d.due_amount_bdt || 0);
      totalCreditExtendedBDT += Math.max(0, d.initial_due_bdt || d.due_amount_bdt || 0);
      const collectedFromPayments = Array.isArray(d.payments)
        ? d.payments
            .filter(p => !isReturnCreditPaymentEntry(p))
            .reduce((sum, p) => sum + Math.max(0, p.amount || 0), 0)
        : Math.max(0, (d.initial_due_bdt || 0) - (d.due_amount_bdt || 0));
      totalCollectedDuesBDT += collectedFromPayments;
      if (d.status === 'PAID' || d.due_amount_bdt <= 0) {
        settledAccountsCount += 1;
      } else {
        activeAccountsCount += 1;
      }
    });

    const dueAgg = serverStats.dues;
    if (dueAgg && pagination.dues.hasMore) {
      return {
        totalOutstandingBDT: Math.max(totalOutstandingBDT, dueAgg.totalOutstandingBDT),
        totalCollectedDuesBDT: Math.max(totalCollectedDuesBDT, dueAgg.totalCollectedDuesBDT),
        totalCreditExtendedBDT: Math.max(totalCreditExtendedBDT, dueAgg.totalCreditExtendedBDT),
        activeAccountsCount: Math.max(activeAccountsCount, dueAgg.activeCount),
        settledAccountsCount: Math.max(settledAccountsCount, dueAgg.settledCount),
      };
    }

    return {
      totalOutstandingBDT,
      totalCollectedDuesBDT,
      totalCreditExtendedBDT,
      activeAccountsCount,
      settledAccountsCount,
    };
  }, [dues, serverStats.dues, pagination.dues.hasMore]);

  // Timeframe selection for Business Intelligence ('today' | 'this_week' | 'this_month' | 'this_year' | 'custom')
  const [timeframe, setTimeframe] = useState<TimeframeFilter>('this_month');
  const [customDateRange, setCustomDateRange] = useState<CustomDateRange>(() => {
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    return {
      startDate: formatDateKey(startOfMonth),
      endDate: formatDateKey(now),
    };
  });

  // Derived Business Intelligence and Analytics Summary
  const analyticsSummary = useMemo(() => {
    return calculateAnalytics(
      logs,
      variants,
      products,
      categories,
      timeframe,
      dues,
      undefined,
      customDateRange,
      drawerTransactions,
      specialCustomers
    );
  }, [logs, variants, products, categories, timeframe, dues, customDateRange, drawerTransactions, specialCustomers]);

  // Sync daily analytics snapshot to Firestore /daily_analytics/{dateKey} ONLY when today's summary actually changed
  useEffect(() => {
    if (!isOwnerAdmin || !isInitialSyncDone.current) return;
    if (logs.length === 0 && dues.length === 0 && specialCustomers.length === 0) return;
    try {
      const now = new Date();
      const todayKey = formatDateKey(now);
      const todayAnalytics =
        timeframe === 'today'
          ? analyticsSummary
          : calculateAnalytics(
              logs,
              variants,
              products,
              categories,
              'today',
              dues,
              now,
              undefined,
              drawerTransactions,
              specialCustomers
            );
      const salesRev = todayAnalytics.totalRevenueBDT;
      const salesU = todayAnalytics.totalUnitsSold;
      const restockU = todayAnalytics.totalUnitsRestocked;
      const adjU = todayAnalytics.dailyTrends[0]?.adjustmentUnits ?? 0;

      const sig = `${todayKey}:${salesRev}:${salesU}:${restockU}:${adjU}`;
      if (lastDailyAnalyticsSigRef.current === sig) return;
      lastDailyAnalyticsSigRef.current = sig;

      dispatchFirestoreMixedOps([
        {
          kind: 'set',
          col: 'daily_analytics',
          id: todayKey,
          merge: true,
          data: {
            date: todayKey,
            salesRevenueBDT: salesRev,
            salesUnits: salesU,
            restockUnits: restockU,
            adjustmentUnits: adjU,
            updatedAt: new Date().toISOString(),
          },
        },
      ]);
    } catch (err) {
      console.warn('Daily analytics sync caught error:', err);
    }
  }, [isOwnerAdmin, logs, variants, products, categories, dues, drawerTransactions, specialCustomers]);

  // Add Product (Product Design) with its matrix variants — Owner Admin and Staff
  const addProductWithVariants = (prodInput: AddProductInput, variantsInput: AddVariantInput[]) => {
    if (!isOwnerAdmin && !isStaff) {
      throw new Error('Unauthorized: Authenticated store access required to create new products.');
    }
    const newProductId = `prod-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const baseRetail = Number(prodInput.base_price) || 0;
    const baseWholesale =
      typeof prodInput.wholesale_price === 'number' && prodInput.wholesale_price > 0
        ? Math.round(prodInput.wholesale_price)
        : Math.round(baseRetail * 0.65);

    const existingDesignCodes = products.map(p => p.design_code);
    const existingSkus = variants.map(v => v.sku);
    const uniqueDesignCode = resolveCollisionFreeDesignCode(
      prodInput.design_code.trim() || prodInput.name.trim(),
      [],
      [],
      existingSkus,
      getActiveBranding().skuPrefix,
      existingDesignCodes
    );

    const newProduct: Product = {
      id: newProductId,
      name: prodInput.name.trim(),
      design_code: uniqueDesignCode,
      parent_category: prodInput.parent_category,
      category_id: prodInput.category_id,
      base_price: baseRetail,
      wholesale_price: baseWholesale,
      description: prodInput.description.trim(),
      created_at: new Date().toISOString(),
    };

    const isGauge = isGaugeParentCategory(prodInput.parent_category);
    const stockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const unitBn = getUnitLabel(stockUnit, 'bn');

    const newVariants: Variant[] = variantsInput.map((v, idx) => {
      const unitRetail = Number(v.price) || baseRetail;
      const unitWholesale =
        typeof v.wholesale_price === 'number' && v.wholesale_price > 0
          ? Math.round(v.wholesale_price)
          : baseWholesale || Math.round(unitRetail * 0.65);
      return {
        id: `var-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        product_id: newProductId,
        sku: v.sku.trim().toUpperCase(),
        size: v.size,
        color: v.color,
        price: unitRetail,
        wholesale_price: unitWholesale,
        stock_quantity: Math.max(0, roundStockQuantity(Number(v.stock_quantity) || 0, isGauge)),
        min_stock_alert: Math.max(
          isGauge ? 0.0625 : 1,
          roundStockQuantity(Number(v.min_stock_alert) || 1, isGauge)
        ),
        created_at: new Date().toISOString(),
      };
    });

    const nowIso = new Date().toISOString();
    const initialBatchId = `initial-${Date.now()}`;
    const mintedPieces: StockPiece[] = [];
    const mintedByVariant = new Map<string, StockPiece[]>();

    if (!isGauge) {
      newVariants.forEach(v => {
        if (v.stock_quantity > 0) {
          const piecesForVar = mintStockPieces({
            variantId: v.id,
            productId: newProductId,
            sku: v.sku,
            count: v.stock_quantity,
            source: 'INITIAL',
            usedUids: usedPieceUidsRef.current,
            batchId: initialBatchId,
            createdAt: nowIso,
          });
          mintedPieces.push(...piecesForVar);
          mintedByVariant.set(v.id, piecesForVar);
        }
      });

      if (mintedPieces.length > 0) {
        persistUsedUidsLocally();
      }
    }

    const newLogs: InventoryLog[] = newVariants
      .filter(v => v.stock_quantity > 0)
      .map(v => {
        const pieceUids = !isGauge ? (mintedByVariant.get(v.id) || []).map(p => p.uid) : [];
        const addHeading = isGauge ? 'নতুন কাপড় যোগ (প্রাথমিক স্টক' : 'নতুন পোশাক যোগ (প্রাথমিক স্টক';
        return {
          id: `log-${Date.now()}-${v.id}`,
          variant_id: v.id,
          product_id: newProductId,
          product_name: newProduct.name,
          sku: v.sku,
          size: v.size,
          color: v.color,
          unit: stockUnit,
          change_amount: v.stock_quantity,
          type: 'RESTOCK' as const,
          previous_stock: 0,
          new_stock: v.stock_quantity,
          wholesale_price: v.wholesale_price,
          retail_price: v.price,
          piece_uids: pieceUids,
          notes: isOwnerAdmin
            ? `${addHeading}) · পাইকারি দর: ৳${v.wholesale_price}/${unitBn}`
            : `${addHeading} · স্টাফ এন্ট্রি) · পাইকারি দর: ৳${v.wholesale_price}/${unitBn}`,
          created_at: nowIso,
        };
      });

    // Optimistic local state update + protect new records during initial server sync
    rememberLocalCatalogAdd(newProduct.id, newVariants.map(v => v.id));
    if (mintedPieces.length > 0) {
      rememberLocalMintedPieces(mintedPieces);
    }
    setProducts(prev => [newProduct, ...prev]);
    setVariants(prev => [...newVariants, ...prev]);
    if (mintedPieces.length > 0) {
      setStockPieces(prev => [...mintedPieces, ...prev]);
    }
    if (newLogs.length > 0) {
      setLogs(prev => [...newLogs, ...prev]);
    }

    // Persist atomically to Cloud Firestore (combines product, variants, logs & minted pieces in one batch call)
    dispatchFirestoreMixedOps([
      { kind: 'set', col: 'products', id: newProduct.id, data: newProduct },
      ...newVariants.map(v => ({ kind: 'set' as const, col: 'variants', id: v.id, data: v })),
      ...newLogs.map(l => ({ kind: 'set' as const, col: 'inventory_logs', id: l.id, data: l })),
      ...mintedPieces.map(piece => ({ kind: 'set' as const, col: 'stock_pieces', id: piece.uid, data: piece })),
    ]);

    scheduleStatsRefresh('catalog');
    return { product: newProduct, variants: newVariants, mintedPieces };
  };

  // Stock mutation (Sale, Restock, Adjustment) with 1-to-1 per-piece UID synchronization & Staff RBAC guards
  const updateVariantStock = (
    variantId: string,
    changeAmount: number,
    type: InventoryLogType,
    notes?: string,
    wholesalePrice?: number,
    discountAmount?: number,
    paidFromDrawer?: boolean,
    pieceOptions?: StockUpdatePieceOptions
  ) => {
    const targetVariant = variants.find(v => v.id === variantId);
    if (!targetVariant) {
      return { success: false, message: 'Variant not found' };
    }

    const prod = products.find(p => p.id === targetVariant.product_id);
    const isGauge = isGaugeParentCategory(prod?.parent_category);
    const stockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const cleanChange = roundStockQuantity(changeAmount, isGauge);

    // Staff anti-exploitation guards at the data layer:
    // 1. Staff cannot perform manual stock adjustments (only SALE and RESTOCK/RETURN)
    // 2. Staff cannot pay restocks from Cash Drawer or alter wholesale prices
    if (!isOwnerAdmin) {
      if (type === 'ADJUSTMENT') {
        return { success: false, message: 'Unauthorized: Only Store Owner can perform stock adjustments.' };
      }
      if (paidFromDrawer) {
        return { success: false, message: 'Unauthorized: Staff cannot deduct restock costs from Cash Drawer.' };
      }
    }

    // Clamp sale discount safely between 0 and gross sale value (no 15% staff cap)
    let safeDiscountAmount = discountAmount;
    if (type === 'SALE' && typeof discountAmount === 'number' && discountAmount > 0) {
      const grossSaleBDT = Math.round(targetVariant.price * Math.abs(cleanChange));
      const maxAllowedDiscount = getMaxAllowedDiscountBDT(grossSaleBDT, isOwnerAdmin);
      safeDiscountAmount = Math.min(Math.round(discountAmount), maxAllowedDiscount);
    }

    const safeWholesalePrice = isOwnerAdmin ? wholesalePrice : undefined;
    const safePaidFromDrawer = isOwnerAdmin ? paidFromDrawer : false;

    const { updatedVariant, log } = applyStockChange(
      targetVariant,
      cleanChange,
      type,
      notes,
      safeWholesalePrice,
      safeDiscountAmount,
      isGauge
    );

    if (!updatedVariant || !log) {
      return { success: false, message: 'Failed to update stock' };
    }

    log.unit = stockUnit;
    if (prod) {
      log.product_id = prod.id;
      log.product_name = prod.name;
    }

    // Reconcile per-piece UIDs atomically (skipping UID tracking completely for gauge-based FABRIC items)
    const { nextPieces, addedPieces, removedPieces } = reconcilePiecesOnStockChange({
      variant: updatedVariant,
      newStock: updatedVariant.stock_quantity,
      changeAmount: cleanChange,
      type,
      pieces: stockPieces,
      usedUids: usedPieceUidsRef.current,
      targetPieceUid: pieceOptions?.targetPieceUid,
      receiptNumber: pieceOptions?.receiptNumber,
      source: pieceOptions?.source,
      isGauge,
    });

    const affectedPieceUids =
      addedPieces.length > 0
        ? addedPieces.map(p => p.uid)
        : removedPieces.map(p => p.uid);

    if (affectedPieceUids.length > 0) {
      log.piece_uids = affectedPieceUids;
      persistUsedUidsLocally();
    }

    // Attach structured sale/return metadata so analytics, search, and audit details never rely solely on fragile note regexes
    if (pieceOptions?.receiptNumber) {
      log.receipt_number = normalizeReceiptCode(pieceOptions.receiptNumber);
    }
    if (pieceOptions?.paymentMethod) {
      log.payment_method = pieceOptions.paymentMethod;
    }
    if (typeof pieceOptions?.paidAmountBDT === 'number') {
      log.paid_amount_bdt = Math.max(0, Math.round(pieceOptions.paidAmountBDT));
    }
    if (typeof pieceOptions?.dueAmountBDT === 'number') {
      log.due_amount_bdt = Math.max(0, Math.round(pieceOptions.dueAmountBDT));
    }
    if (pieceOptions?.customerRef && pieceOptions.customerRef.trim()) {
      log.customer_ref = pieceOptions.customerRef.trim();
    }
    if (pieceOptions?.isReturn) {
      log.is_return = true;
    }
    if (typeof pieceOptions?.returnQuantity === 'number' && pieceOptions.returnQuantity > 0) {
      log.return_quantity = roundStockQuantity(pieceOptions.returnQuantity, isGauge);
    }
    if (typeof pieceOptions?.refundAmountBDT === 'number') {
      log.refund_amount_bdt = Math.max(0, Math.round(pieceOptions.refundAmountBDT));
    }
    if (pieceOptions?.isDefected) {
      log.is_defected = true;
    }
    log.recorded_role = isOwnerAdmin ? 'OWNER' : 'STAFF';
    log.recorded_by = isOwnerAdmin ? 'Store Owner' : 'Counter Staff';

    // If restock was paid from Cash Drawer (Owner only), record the batch wholesale cost as a Cash Drawer EXPENSE
    if (isOwnerAdmin && type === 'RESTOCK' && safePaidFromDrawer) {
      const unitsAdded = Math.abs(cleanChange);
      const unitWholesale =
        typeof safeWholesalePrice === 'number' && safeWholesalePrice > 0
          ? safeWholesalePrice
          : updatedVariant.wholesale_price && updatedVariant.wholesale_price > 0
            ? updatedVariant.wholesale_price
            : Math.round((updatedVariant.price || 0) * 0.65);
      const totalRestockCostBDT = Math.max(0, Math.round(unitsAdded * unitWholesale));

      if (totalRestockCostBDT > 0) {
        const itemLabel = prod ? `${prod.name} (${updatedVariant.sku})` : updatedVariant.sku;
        const unitBn = getUnitLabel(stockUnit, 'bn');
        const drawerNote = `ক্যাশ ড্রয়ার থেকে মাল রিসিভ: ${itemLabel} (+${formatStockQuantity(unitsAdded, 'bn', isGauge)} ${unitBn}, প্রতি ${unitBn} ৳${unitWholesale.toLocaleString()})`;
        addDrawerTransaction('EXPENSE', totalRestockCostBDT, drawerNote, 'মাল রিসিভ (ক্যাশ ড্রয়ার)', 'Stock Purchase');
        log.notes = `${log.notes ? `${log.notes} · ` : ''}ক্যাশ ড্রয়ার থেকে পরিশোধ (-৳${totalRestockCostBDT.toLocaleString()})`;
      }
    }

    // Optimistic UI update
    setVariants(prev => prev.map(v => (v.id === variantId ? updatedVariant : v)));
    setStockPieces(nextPieces);
    setLogs(prev => [log, ...prev]);

    // Persist atomically online via transaction or queue FieldValue.increment(delta) / offline outbox during outages
    const signedDelta = roundStockQuantity(cleanChange, isGauge);
    const updatedAtIso = new Date().toISOString();
    dispatchVariantStockDeltas([
      {
        variantId,
        delta: signedDelta,
        updatedAt: updatedAtIso,
        wholesalePrice:
          isOwnerAdmin && typeof safeWholesalePrice === 'number' && safeWholesalePrice > 0
            ? Math.round(safeWholesalePrice)
            : undefined,
      },
    ]);

    dispatchFirestoreMixedOps([{ kind: 'set', col: 'inventory_logs', id: log.id, data: log }]);

    if (addedPieces.length > 0) {
      rememberLocalMintedPieces(addedPieces);
      persistPiecesToFirestore(addedPieces);
    }
    if (removedPieces.length > 0) {
      rememberNonActivePieces(removedPieces);
      persistPieceUpdatesToFirestore(removedPieces);
    }

    scheduleStatsRefresh('catalog');
    return { 
      success: true, 
      message: `Successfully recorded ${type.toLowerCase()} of ${formatUnitQuantity(Math.abs(cleanChange), stockUnit, 'en')}.`, 
      log,
      addedPieces,
      removedPieces,
    };
  };

  // Unified POS Sale Action (used by BOTH ScannerView and InventoryCatalog)
  // Atomically syncs Stock, Piece UIDs, Audit Trail, Due Tracker, Special Customers, and General Customer Sales
  const completePosSale = (params: CompletePosSaleParams) => {
    const targetVariant = variants.find(v => v.id === params.variantId);
    if (!targetVariant) {
      return { success: false, message: 'Variant not found' };
    }

    const prod = products.find(p => p.id === targetVariant.product_id);
    const isGauge = isGaugeParentCategory(prod?.parent_category);
    const stockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const qty = Math.max(isGauge ? 0.01 : 1, roundStockQuantity(Number(params.quantity) || 1, isGauge));
    if (qty > targetVariant.stock_quantity + 0.0001) {
      return {
        success: false,
        message: `Insufficient stock: only ${formatUnitQuantity(targetVariant.stock_quantity, stockUnit, 'en')} available.`,
      };
    }

    const receiptNo = normalizeReceiptCode(params.receiptNumber) || `REC-${Math.floor(100000 + Math.random() * 900000)}`;
    const grossBDT = Math.max(0, Math.round(targetVariant.price * qty));
    const maxDisc = getMaxAllowedDiscountBDT(grossBDT, isOwnerAdmin);
    const safeDiscountBDT = Math.min(Math.max(0, Math.round(params.discountBDT || 0)), maxDisc);
    const netTotalBDT = Math.max(0, grossBDT - safeDiscountBDT);
    const safeDueBDT = Math.min(netTotalBDT, Math.max(0, Math.round(params.dueAmountBDT || 0)));
    const safePaidBDT = Math.max(0, netTotalBDT - safeDueBDT);

    const parsedCust = parseCustomerReference(params.customerRef || '');
    const hasCustomerInput = (params.customerRef || '').trim().length > 0 || Boolean(params.specialCustomerId);

    if (safeDueBDT > 0 && !hasCustomerInput) {
      return { success: false, message: 'Customer name/phone is required for Due sales.' };
    }

    const paymentLabel =
      params.paymentMethod === 'BKASH'
        ? 'বিকাশ/নগদ'
        : params.paymentMethod === 'CARD'
          ? 'কার্ড/অনলাইন'
          : 'নগদ';
    const discountNote = safeDiscountBDT > 0 ? ` · ছাড়: -৳${safeDiscountBDT.toLocaleString()}` : '';
    const dueNote =
      safeDueBDT > 0
        ? ` · জমা: ৳${safePaidBDT.toLocaleString()} · বাকি: ৳${safeDueBDT.toLocaleString()}`
        : '';
    const custNote = hasCustomerInput ? ` · ক্রেতা: ${parsedCust.customerRef}` : '';
    const pieceNote = !isGauge && params.scannedPieceUid ? ` · পিস কোড: ${params.scannedPieceUid}` : '';
    const rawChannel = params.channelLabel || 'POS Sale';
    const channelLabel =
      /scanner/i.test(rawChannel)
        ? 'স্ক্যানার বিক্রয়'
        : /catalog/i.test(rawChannel)
          ? 'ক্যাটালগ বিক্রয়'
          : /pos sale/i.test(rawChannel)
            ? 'বিক্রয়'
            : rawChannel;
    const operatorPart = params.operatorLabel ? ` · এন্ট্রি: ${params.operatorLabel}` : '';
    const saleNotes = `${channelLabel} #${receiptNo} · ${paymentLabel} · নিট বিল: ৳${netTotalBDT.toLocaleString()}${discountNote}${dueNote}${custNote}${pieceNote}${operatorPart}`;

    const stockRes = updateVariantStock(
      params.variantId,
      -qty,
      'SALE',
      saleNotes,
      undefined,
      safeDiscountBDT > 0 ? safeDiscountBDT : undefined,
      false,
      {
        targetPieceUid: isGauge ? undefined : params.scannedPieceUid,
        receiptNumber: receiptNo,
        paymentMethod: params.paymentMethod,
        paidAmountBDT: safePaidBDT,
        dueAmountBDT: safeDueBDT,
        customerRef: hasCustomerInput ? parsedCust.customerRef : undefined,
      }
    );

    if (!stockRes.success) {
      return stockRes;
    }

    const productDisplayName = prod
      ? `${prod.name} (${targetVariant.size}${targetVariant.color ? ` · ${targetVariant.color}` : ''})`
      : targetVariant.sku;

    let createdDue: DueRecord | undefined;
    if (safeDueBDT > 0) {
      createdDue = addDueRecord({
        receipt_number: receiptNo,
        customer_name: parsedCust.customerName,
        customer_phone: parsedCust.customerPhone,
        variant_id: targetVariant.id,
        sku: targetVariant.sku,
        product_name: productDisplayName,
        quantity: qty,
        unit: stockUnit,
        total_bill_bdt: netTotalBDT,
        discount_amount_bdt: safeDiscountBDT,
        paid_amount_bdt: safePaidBDT,
        due_amount_bdt: safeDueBDT,
        payment_method: params.paymentMethod,
        notes: `${channelLabel} বাকি বিল${discountNote}`,
      });
    }

    if (hasCustomerInput) {
      recordCustomerSale({
        receipt_number: receiptNo,
        customer_ref: parsedCust.customerRef,
        customer_name: parsedCust.customerName,
        customer_phone: parsedCust.customerPhone,
        variant_id: targetVariant.id,
        sku: targetVariant.sku,
        product_name: prod ? prod.name : targetVariant.sku,
        size: targetVariant.size,
        color: targetVariant.color,
        quantity: qty,
        unit: stockUnit,
        unit_price_bdt: targetVariant.price,
        discount_amount_bdt: safeDiscountBDT,
        total_bill_bdt: netTotalBDT,
        paid_amount_bdt: safePaidBDT,
        due_amount_bdt: safeDueBDT,
        payment_method: params.paymentMethod,
        specialCustomerId: params.specialCustomerId,
      });
    }

    return {
      success: true,
      message: stockRes.message,
      log: stockRes.log,
      removedPieces: stockRes.removedPieces,
      dueRecord: createdDue,
    };
  };

  // Live-synced POS Cart (keeps stock counts, prices, product names, and active UIDs synced with live Firestore inventory)
  const posCart = useMemo<PosCartItem[]>(() => {
    if (posCartRaw.length === 0) return [];
    const variantMap = new Map(variants.map(v => [v.id, v]));
    const productMap = new Map(products.map(p => [p.id, p]));
    const activePieceSet = new Set(
      stockPieces.filter(p => p.status === 'IN_STOCK').map(p => p.uid.toUpperCase())
    );
    const synced: PosCartItem[] = [];
    for (const line of posCartRaw) {
      const liveVariant = variantMap.get(line.variantId);
      if (!liveVariant || liveVariant.stock_quantity <= 0) continue;
      const liveProduct = productMap.get(liveVariant.product_id);
      const isGauge = isGaugeParentCategory(liveProduct?.parent_category) || line.unit === 'GAUGE';
      const stockUnit = isGauge ? 'GAUGE' : 'PIECE';
      const clampedQty = Math.min(
        Math.max(isGauge ? 0.01 : 1, roundStockQuantity(line.quantity, isGauge)),
        liveVariant.stock_quantity
      );
      const validUids = isGauge
        ? []
        : line.scannedPieceUids
            .filter(u => activePieceSet.has(u.toUpperCase()))
            .slice(0, Math.round(clampedQty));
      synced.push({
        ...line,
        productName: liveProduct?.name || line.productName,
        sku: liveVariant.sku,
        size: liveVariant.size,
        color: liveVariant.color,
        unitPrice: liveVariant.price,
        currentStock: liveVariant.stock_quantity,
        unit: stockUnit,
        quantity: clampedQty,
        scannedPieceUid: validUids[0],
        scannedPieceUids: validUids,
      });
    }
    return synced;
  }, [posCartRaw, variants, products, stockPieces]);

  const posCartTotals = useMemo(() => getPosCartTotals(posCart), [posCart]);
  const posCartRef = useRef<PosCartItem[]>(posCart);
  posCartRef.current = posCart;

  const addToPosCart = (
    item: SaleConfirmationItem,
    qtyToAdd: number = 1,
    options?: AddItemToPosCartOptions
  ): CartAddResult => {
    const liveVariant = variantsRef.current.find(v => v.id === item.variantId);
    const liveProduct = liveVariant
      ? productsRef.current.find(p => p.id === liveVariant.product_id)
      : undefined;
    const stockUnit = resolveStockUnit({ unit: item.unit, parentCategory: liveProduct?.parent_category });
    const enrichedItem: SaleConfirmationItem = liveVariant
      ? {
          ...item,
          productName: liveProduct?.name || item.productName,
          sku: liveVariant.sku,
          size: liveVariant.size,
          color: liveVariant.color,
          unitPrice: liveVariant.price,
          currentStock: liveVariant.stock_quantity,
          unit: stockUnit,
        }
      : { ...item, unit: stockUnit };

    const result = addItemToPosCart(posCartRef.current, enrichedItem, qtyToAdd, options);
    if (result.status === 'ADDED' || result.status === 'INCREMENTED') {
      posCartRef.current = result.cart;
      setPosCartRaw(prev => {
        const next = addItemToPosCart(prev, enrichedItem, qtyToAdd, options);
        return next.status === 'ADDED' || next.status === 'INCREMENTED' ? next.cart : prev;
      });
    }
    return result;
  };

  const updatePosCartQty = (variantId: string, nextQty: number) => {
    const liveVariant = variantsRef.current.find(v => v.id === variantId);
    const updatedRefCart = updatePosCartItemQty(
      posCartRef.current,
      variantId,
      nextQty,
      liveVariant?.stock_quantity
    );
    posCartRef.current = updatedRefCart;
    setPosCartRaw(prev => updatePosCartItemQty(prev, variantId, nextQty, liveVariant?.stock_quantity));
  };

  const removeFromPosCart = (variantId: string) => {
    posCartRef.current = removePosCartItem(posCartRef.current, variantId);
    setPosCartRaw(prev => removePosCartItem(prev, variantId));
  };

  const clearPosCart = () => {
    posCartRef.current = [];
    setPosCartRaw([]);
  };

  // Multi-Item Unified POS Sale Action
  // Atomically validates all items upfront, deducts stock & scanned piece UIDs under ONE shared receipt,
  // allocates bill discount/paid/due with exact Taka preservation across per-variant SALE logs (preserving Analytics & 7-day partial returns),
  // and saves ONE consolidated DueRecord + ONE GeneralCustomerSaleRecord + ONE SpecialCustomerTransaction.
  const completeMultiItemPosSale = (params: CompleteMultiItemPosSaleParams) => {
    if (!Array.isArray(params.items) || params.items.length === 0) {
      return { success: false, message: 'No items in bill to checkout.' };
    }

    // Merge any duplicate variantIds safely
    const mergedMap = new Map<string, { variantId: string; quantity: number; scannedPieceUids: string[] }>();
    for (const rawLine of params.items) {
      const qty = Math.max(0.01, roundStockQuantity(Number(rawLine.quantity) || 1, true));
      const existing = mergedMap.get(rawLine.variantId);
      const incomingUids = (rawLine.scannedPieceUids || [])
        .map(u => u.trim().toUpperCase())
        .filter(Boolean);
      if (existing) {
        existing.quantity = roundStockQuantity(existing.quantity + qty, true);
        for (const u of incomingUids) {
          if (!existing.scannedPieceUids.includes(u)) existing.scannedPieceUids.push(u);
        }
      } else {
        mergedMap.set(rawLine.variantId, {
          variantId: rawLine.variantId,
          quantity: qty,
          scannedPieceUids: [...new Set(incomingUids)],
        });
      }
    }

    // Upfront validation across ALL items before mutating any stock
    const resolvedLines: Array<{
      variant: Variant;
      product?: Product;
      unit: 'PIECE' | 'GAUGE';
      isGauge: boolean;
      quantity: number;
      scannedPieceUids: string[];
    }> = [];

    for (const entry of mergedMap.values()) {
      const targetVariant = variants.find(v => v.id === entry.variantId);
      if (!targetVariant) {
        return { success: false, message: 'One or more products in this bill were not found.' };
      }
      const prod = products.find(p => p.id === targetVariant.product_id);
      const isGauge = isGaugeParentCategory(prod?.parent_category);
      const unit = isGauge ? 'GAUGE' : 'PIECE';
      const finalQty = Math.max(isGauge ? 0.01 : 1, roundStockQuantity(entry.quantity, isGauge));
      if (finalQty > targetVariant.stock_quantity + 0.0001) {
        return {
          success: false,
          message: `Insufficient stock for ${targetVariant.sku}: only ${formatUnitQuantity(targetVariant.stock_quantity, unit, 'en')} available.`,
        };
      }
      resolvedLines.push({
        variant: targetVariant,
        product: prod,
        unit,
        isGauge,
        quantity: finalQty,
        scannedPieceUids: isGauge ? [] : entry.scannedPieceUids,
      });
    }

    const receiptNo =
      normalizeReceiptCode(params.receiptNumber) || `REC-${Math.floor(100000 + Math.random() * 900000)}`;
    const billGrossBDT = resolvedLines.reduce(
      (sum, line) => sum + Math.max(0, Math.round(line.variant.price * line.quantity)),
      0
    );
    const maxDisc = getMaxAllowedDiscountBDT(billGrossBDT, isOwnerAdmin);
    const safeDiscountBDT = Math.min(Math.max(0, Math.round(params.discountBDT || 0)), maxDisc);
    const billNetTotalBDT = Math.max(0, billGrossBDT - safeDiscountBDT);
    const safeDueBDT = Math.min(billNetTotalBDT, Math.max(0, Math.round(params.dueAmountBDT || 0)));
    const safePaidBDT = Math.max(0, billNetTotalBDT - safeDueBDT);

    const parsedCust = parseCustomerReference(params.customerRef || '');
    const hasCustomerInput = (params.customerRef || '').trim().length > 0 || Boolean(params.specialCustomerId);
    if (safeDueBDT > 0 && !hasCustomerInput) {
      return { success: false, message: 'Customer name/phone is required for Due sales.' };
    }

    const allocations = allocateBillAmountsAcrossItems(
      resolvedLines.map(line => ({
        variantId: line.variant.id,
        sku: line.variant.sku,
        quantity: line.quantity,
        unitPrice: line.variant.price,
      })),
      safeDiscountBDT,
      safeDueBDT
    );

    const paymentLabel =
      params.paymentMethod === 'BKASH'
        ? 'বিকাশ/নগদ'
        : params.paymentMethod === 'CARD'
          ? 'কার্ড/অনলাইন'
          : 'নগদ';
    const discountNote = safeDiscountBDT > 0 ? ` · ছাড়: -৳${safeDiscountBDT.toLocaleString()}` : '';
    const dueNote =
      safeDueBDT > 0
        ? ` · জমা: ৳${safePaidBDT.toLocaleString()} · বাকি: ৳${safeDueBDT.toLocaleString()}`
        : '';
    const custNote = hasCustomerInput ? ` · ক্রেতা: ${parsedCust.customerRef}` : '';
    const rawChannel = params.channelLabel || 'POS Sale';
    const channelLabel =
      /scanner/i.test(rawChannel)
        ? 'স্ক্যানার বিক্রয়'
        : /catalog/i.test(rawChannel)
          ? 'ক্যাটালগ বিক্রয়'
          : /pos sale/i.test(rawChannel)
            ? 'বিক্রয়'
            : rawChannel;
    const operatorPart = params.operatorLabel ? ` · এন্ট্রি: ${params.operatorLabel}` : '';
    const multiBillTag = resolvedLines.length > 1 ? ` · মাল্টি-আইটেম (${resolvedLines.length})` : '';

    // Apply all variant stock updates, piece UID reconciliations, and per-line SALE logs together
    const updatedVariantMap = new Map<string, Variant>();
    const createdLogs: InventoryLog[] = [];
    const allRemovedPieces: StockPiece[] = [];
    const lineItemSummaryInputs: Array<{
      variantId: string;
      sku: string;
      productName: string;
      size?: string;
      color?: string;
      quantity: number;
      unitPrice: number;
      unit?: 'PIECE' | 'GAUGE';
      pieceUids?: string[];
    }> = [];

    let workingPieces = stockPieces;
    const nowBaseMs = Date.now();

    for (let i = 0; i < resolvedLines.length; i++) {
      const line = resolvedLines[i];
      const alloc = allocations[i];
      const lineDiscountNote = alloc.discountBDT > 0 ? ` · ছাড়: -৳${alloc.discountBDT.toLocaleString()}` : '';
      const pieceNote =
        !line.isGauge && line.scannedPieceUids.length > 0
          ? ` · পিস: ${line.scannedPieceUids.slice(0, 3).join(',')}`
          : '';
      const rawNote = `${channelLabel} #${receiptNo}${multiBillTag} · ${paymentLabel} · লাইন বিল: ৳${alloc.netTotalBDT.toLocaleString()}${lineDiscountNote}${dueNote}${custNote}${pieceNote}${operatorPart}`;
      const safeNotes = rawNote.length > 580 ? rawNote.slice(0, 580) : rawNote;

      const { updatedVariant, log } = applyStockChange(
        line.variant,
        -line.quantity,
        'SALE',
        safeNotes,
        undefined,
        alloc.discountBDT > 0 ? alloc.discountBDT : undefined,
        line.isGauge
      );

      if (!updatedVariant || !log) {
        return { success: false, message: `Failed to deduct stock for ${line.variant.sku}` };
      }

      // Ensure unique deterministic log IDs across lines in the same millisecond
      log.id = `log-${nowBaseMs}-${i}-${Math.random().toString(36).substring(2, 6)}`;
      log.unit = line.unit;
      if (line.product) {
        log.product_id = line.product.id;
        log.product_name = line.product.name;
      }

      const reconciled = reconcilePiecesOnStockChange({
        variant: updatedVariant,
        newStock: updatedVariant.stock_quantity,
        changeAmount: -line.quantity,
        type: 'SALE',
        pieces: workingPieces,
        usedUids: usedPieceUidsRef.current,
        targetPieceUids: line.scannedPieceUids,
        receiptNumber: receiptNo,
        isGauge: line.isGauge,
      });

      workingPieces = reconciled.nextPieces;
      if (reconciled.removedPieces.length > 0) {
        allRemovedPieces.push(...reconciled.removedPieces);
        log.piece_uids = reconciled.removedPieces.map(p => p.uid);
      }

      log.receipt_number = receiptNo;
      log.payment_method = params.paymentMethod;
      log.paid_amount_bdt = alloc.paidAmountBDT;
      log.due_amount_bdt = alloc.dueAmountBDT;
      if (hasCustomerInput) {
        log.customer_ref = parsedCust.customerRef;
      }
      log.recorded_role = isOwnerAdmin ? 'OWNER' : 'STAFF';
      log.recorded_by = params.operatorLabel?.trim() || (isOwnerAdmin ? 'Store Owner' : 'Counter Staff');

      updatedVariantMap.set(updatedVariant.id, updatedVariant);
      createdLogs.push(log);

      lineItemSummaryInputs.push({
        variantId: line.variant.id,
        sku: line.variant.sku,
        productName: line.product ? line.product.name : line.variant.sku,
        size: line.variant.size,
        color: line.variant.color,
        quantity: line.quantity,
        unitPrice: line.variant.price,
        unit: line.unit,
        pieceUids: log.piece_uids,
      });
    }

    if (allRemovedPieces.length > 0) {
      persistUsedUidsLocally();
    }

    // Optimistic batched state update
    setVariants(prev => prev.map(v => updatedVariantMap.get(v.id) || v));
    setStockPieces(workingPieces);
    setLogs(prev => [...createdLogs, ...prev]);

    // Persist atomically online via transaction or queue FieldValue.increment(delta) / offline outbox during outages
    const updatedAtIso = new Date().toISOString();
    dispatchVariantStockDeltas(
      resolvedLines.map(line => ({
        variantId: line.variant.id,
        delta: -line.quantity,
        updatedAt: updatedAtIso,
      }))
    );

    dispatchFirestoreMixedOps(
      createdLogs.map(l => ({ kind: 'set' as const, col: 'inventory_logs', id: l.id, data: l }))
    );

    if (allRemovedPieces.length > 0) {
      rememberNonActivePieces(allRemovedPieces);
      persistPieceUpdatesToFirestore(allRemovedPieces);
    }

    const totalPieces = roundStockQuantity(
      resolvedLines.reduce((sum, l) => sum + l.quantity, 0),
      true
    );
    const primaryLine = resolvedLines[0];
    const billItemSummaries = buildBillLineItemSummaries(lineItemSummaryInputs).slice(0, 100);
    const consolidatedDisplayName = formatMultiItemSummaryLabel(lineItemSummaryInputs, 'en');
    const consolidatedSku =
      resolvedLines.length === 1
        ? primaryLine.variant.sku
        : `${primaryLine.variant.sku} (+${resolvedLines.length - 1})`;
    const singleLineUnit = resolvedLines.length === 1 ? primaryLine.unit : undefined;

    let createdDue: DueRecord | undefined;
    if (safeDueBDT > 0) {
      createdDue = addDueRecord({
        receipt_number: receiptNo,
        customer_name: parsedCust.customerName,
        customer_phone: parsedCust.customerPhone,
        variant_id: primaryLine.variant.id,
        sku: consolidatedSku,
        product_name: consolidatedDisplayName,
        quantity: totalPieces,
        unit: singleLineUnit,
        total_bill_bdt: billNetTotalBDT,
        discount_amount_bdt: safeDiscountBDT,
        paid_amount_bdt: safePaidBDT,
        due_amount_bdt: safeDueBDT,
        payment_method: params.paymentMethod,
        notes: `${channelLabel} বাকি বিল${multiBillTag}${discountNote}`,
        items: billItemSummaries,
      });
    }

    if (hasCustomerInput) {
      recordCustomerSale({
        receipt_number: receiptNo,
        customer_ref: parsedCust.customerRef,
        customer_name: parsedCust.customerName,
        customer_phone: parsedCust.customerPhone,
        variant_id: primaryLine.variant.id,
        sku: consolidatedSku,
        product_name:
          resolvedLines.length === 1
            ? primaryLine.product
              ? primaryLine.product.name
              : primaryLine.variant.sku
            : consolidatedDisplayName,
        size: resolvedLines.length === 1 ? primaryLine.variant.size : undefined,
        color: resolvedLines.length === 1 ? primaryLine.variant.color : undefined,
        quantity: totalPieces,
        unit: singleLineUnit,
        unit_price_bdt:
          resolvedLines.length === 1
            ? primaryLine.variant.price
            : Math.round(billGrossBDT / Math.max(1, totalPieces)),
        discount_amount_bdt: safeDiscountBDT,
        total_bill_bdt: billNetTotalBDT,
        paid_amount_bdt: safePaidBDT,
        due_amount_bdt: safeDueBDT,
        payment_method: params.paymentMethod,
        items: billItemSummaries,
        specialCustomerId: params.specialCustomerId,
      });
    }

    return {
      success: true,
      message: `Bill #${receiptNo} completed (${resolvedLines.length === 1 ? formatUnitQuantity(totalPieces, primaryLine.unit, 'en') : `${totalPieces} units across ${resolvedLines.length} items`}).`,
      receiptNumber: receiptNo,
      logs: createdLogs,
      removedPieces: allRemovedPieces,
      dueRecord: createdDue,
    };
  };

  // Process Customer Product Return
  // - Resellable returns: restock sellable inventory + mint piece UIDs + log structured return
  // - Defected returns: NEVER leak back into sellable stock or sellable UIDs; log structured 0-delta defected return + DefectedItemRecord
  // - Linked open DueRecord: automatically deducts returned value not refunded in cash from customer's due balance & syncs customer ledgers
  // - Cash Refund: records verified Cash Drawer EXPENSE
  const processProductReturn = ({
    variantId,
    receiptNumber = '',
    returnQuantity,
    refundToCustomer,
    refundAmountBDT,
    isDefected = false,
    optionalNotes = '',
  }: {
    variantId: string;
    receiptNumber?: string;
    returnQuantity: number;
    refundToCustomer: boolean;
    refundAmountBDT: number;
    isDefected?: boolean;
    optionalNotes?: string;
  }) => {
    const targetVariant = variants.find(v => v.id === variantId);
    if (!targetVariant) {
      return { success: false, message: 'Variant not found' };
    }

    const prod = products.find(p => p.id === targetVariant.product_id);
    const isGauge = isGaugeParentCategory(prod?.parent_category);
    const stockUnit = isGauge ? 'GAUGE' : 'PIECE';

    const cleanQty = Math.max(
      isGauge ? 0.01 : 1,
      roundStockQuantity(Number(returnQuantity) || 1, isGauge)
    );
    const cleanRefund = Math.max(0, Math.round(Number(refundAmountBDT) || 0));
    const normalizedBill = normalizeReceiptInput(receiptNumber);
    const cleanOptNotes = optionalNotes.trim();

    // Validate bill (mandatory for all operators: must exist, match selected product, and have returnable qty; Owner allows >7d)
    const billCheck = validateReturnAgainstBill({
      logs,
      variantId,
      sku: targetVariant.sku,
      receiptInput: normalizedBill,
      requestedQuantity: cleanQty,
      fallbackUnitPrice: targetVariant.price,
      allowExpired: isOwnerAdmin,
    });

    if (!billCheck.valid) {
      return {
        success: false,
        message: `Return blocked: valid sales receipt matching this product is required (${billCheck.reason || 'INVALID_BILL'}).`,
      };
    }

    const resolvedUnitBillValue = billCheck.unitPaidBDT ?? targetVariant.price;
    const maxLegitRefund = Math.max(0, Math.round(resolvedUnitBillValue * cleanQty));
    const verifiedRefundCapBDT = Math.min(cleanRefund, maxLegitRefund);

    const cat = prod ? categories.find(c => c.id === prod.category_id) : undefined;
    const itemLabel = prod ? `${prod.name} (${targetVariant.sku})` : targetVariant.sku;

    // Look up any linked DueRecord for this receipt (open or previously settled credit bill)
    const linkedDue = normalizedBill
      ? dues.find(
          d =>
            normalizeReceiptCode(d.receipt_number) === normalizedBill &&
            ((d.due_amount_bdt || 0) > 0 || (d.paid_amount_bdt || 0) > 0)
        )
      : undefined;

    const returnedValueBDT = Math.max(0, Math.round(resolvedUnitBillValue * cleanQty));
    const matchedSaleForReturn = normalizedBill
      ? logs.find(
          l =>
            l.type === 'SALE' &&
            normalizeReceiptCode(l.receipt_number || extractReceiptNumber(l.notes)) === normalizedBill &&
            (l.variant_id === targetVariant.id ||
              (l.sku && l.sku.trim().toUpperCase() === targetVariant.sku.trim().toUpperCase()))
        )
      : undefined;
    const matchedSaleExchangeCreditBDT =
      matchedSaleForReturn?.is_exchange &&
      typeof matchedSaleForReturn.exchange_credit_bdt === 'number' &&
      matchedSaleForReturn.exchange_credit_bdt > 0
        ? Math.round(matchedSaleForReturn.exchange_credit_bdt)
        : 0;

    const refundBounds = computeReturnRefundBounds({
      returnedValueBDT,
      linkedDue,
      exchangeCreditBDT: matchedSaleExchangeCreditBDT,
    });

    // Hard safety cap: on a due bill, NEVER refund more cash than the customer actually paid (+ carried exchange credit)
    const maxSafeCashRefundBDT = linkedDue
      ? Math.min(
          verifiedRefundCapBDT,
          Math.max(0, Math.round(linkedDue.paid_amount_bdt || 0)) + matchedSaleExchangeCreditBDT
        )
      : verifiedRefundCapBDT;
    const actualCashRefundBDT = refundToCustomer
      ? Math.min(maxSafeCashRefundBDT, refundBounds.maxCashRefundBDT)
      : 0;

    let dueCreditAppliedBDT = 0;
    const nowIso = new Date().toISOString();
    const dueAdjustment = linkedDue
      ? computeReturnDueAdjustment({
          dueRecord: linkedDue,
          returnQty: cleanQty,
          unitBillValueBDT: resolvedUnitBillValue,
          cashRefundBDT: actualCashRefundBDT,
          exchangeCreditBDT: matchedSaleExchangeCreditBDT,
          nowIso,
          noteSuffix: isDefected ? 'Defected Return' : 'Resellable Return',
          unit: stockUnit,
        })
      : null;

    if (dueAdjustment) {
      dueCreditAppliedBDT = dueAdjustment.creditAppliedBDT;
    }

    const refundParts: string[] = [];
    if (actualCashRefundBDT > 0) {
      refundParts.push(` · ক্যাশ ড্রয়ার থেকে ফেরত -৳${actualCashRefundBDT.toLocaleString()}`);
    }
    if (dueCreditAppliedBDT > 0) {
      refundParts.push(` · বাকি মওকুফ -৳${dueCreditAppliedBDT.toLocaleString()}`);
    }
    const refundNoteSegment = refundParts.length > 0 ? refundParts.join('') : ' · নগদ ফেরত নেই';
    const defectNoteSegment = isDefected ? ' · ত্রুটিযুক্ত পণ্য (স্টকে যোগ হয়নি)' : '';
    const customNoteSegment = cleanOptNotes ? ` · নোট: ${cleanOptNotes}` : '';
    const billHeader = normalizedBill ? `পণ্য রিটার্ন (বিল #${normalizedBill})` : `পণ্য রিটার্ন (${targetVariant.sku})`;
    const returnNotes = `${billHeader} (+${formatUnitQuantity(cleanQty, stockUnit, 'bn')})${defectNoteSegment}${refundNoteSegment}${customNoteSegment}`;

    const wholesaleVal =
      typeof targetVariant.wholesale_price === 'number' && targetVariant.wholesale_price > 0
        ? targetVariant.wholesale_price
        : prod?.wholesale_price && prod.wholesale_price > 0
          ? prod.wholesale_price
          : Math.round(targetVariant.price * 0.65);

    let resultLog: InventoryLog | undefined;

    if (isDefected) {
      // Defected items MUST NOT be added back to sellable stock_quantity or sellable stockPieces!
      const defectedReturnLog: InventoryLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        variant_id: targetVariant.id,
        product_id: prod?.id,
        product_name: prod?.name,
        sku: targetVariant.sku,
        size: targetVariant.size,
        color: targetVariant.color,
        unit: stockUnit,
        change_amount: 0,
        type: 'RESTOCK',
        previous_stock: targetVariant.stock_quantity,
        new_stock: targetVariant.stock_quantity,
        wholesale_price: wholesaleVal,
        retail_price: resolvedUnitBillValue,
        is_defected: true,
        is_return: true,
        return_quantity: cleanQty,
        refund_amount_bdt: actualCashRefundBDT,
        receipt_number: normalizedBill || undefined,
        notes: returnNotes,
        created_at: nowIso,
      };
      resultLog = defectedReturnLog;
      setLogs(prev => [defectedReturnLog, ...prev]);

      dispatchFirestoreMixedOps([
        { kind: 'set', col: 'inventory_logs', id: defectedReturnLog.id, data: defectedReturnLog },
      ]);

      const newDefectedRecord: DefectedItemRecord = {
        id: `def-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        variant_id: targetVariant.id,
        sku: targetVariant.sku,
        product_name: prod?.name || 'Garment Item',
        category_name: cat?.name || 'General',
        parent_category: (prod?.parent_category || cat?.parent_category || 'MALE') as ParentCategory,
        size: targetVariant.size,
        color: targetVariant.color,
        quantity: cleanQty,
        unit: stockUnit,
        unit_price_bdt: targetVariant.price,
        wholesale_price_bdt: wholesaleVal,
        notes: `${normalizedBill ? `বিল #${normalizedBill} · ` : ''}${cleanOptNotes || 'ত্রুটিযুক্ত পণ্য'}`,
        created_at: nowIso,
      };

      setDefectedItems(prev => [newDefectedRecord, ...prev]);
      dispatchFirestoreMixedOps([
        { kind: 'set', col: 'defected_items', id: newDefectedRecord.id, data: newDefectedRecord },
      ]);
    } else {
      // Resellable return: safely add back to sellable stock & mint fresh return piece UIDs
      const stockRes = updateVariantStock(variantId, cleanQty, 'RESTOCK', returnNotes, undefined, undefined, false, {
        source: 'RETURN',
        receiptNumber: normalizedBill || undefined,
        isReturn: true,
        returnQuantity: cleanQty,
        refundAmountBDT: actualCashRefundBDT,
        isDefected: false,
      });
      if (!stockRes.success) {
        return stockRes;
      }
      resultLog = stockRes.log;
    }

    // Apply Due Record update if a linked due bill was adjusted
    if (dueAdjustment && linkedDue) {
      const { updatedDue } = dueAdjustment;
      setDues(prev => prev.map(d => (d.id === linkedDue.id ? updatedDue : d)));
      dispatchFirestoreMixedOps([
        {
          kind: 'update',
          col: 'due_records',
          id: linkedDue.id,
          data: buildStaffDuePaymentPatch(updatedDue),
        },
      ]);
    }

    // Reconcile Special Customers & General Customer Sales for ANY verified return with a receipt
    // (covers BOTH due/credit sales AND paid-in-full sales so customer lifetime totals never stay inflated)
    if (normalizedBill && (actualCashRefundBDT > 0 || dueCreditAppliedBDT > 0)) {
      const returnLedgerTag = `[Returned ${formatUnitQuantity(cleanQty, stockUnit, 'en')}${actualCashRefundBDT > 0 ? ` · Refund -৳${actualCashRefundBDT}` : ''}${dueCreditAppliedBDT > 0 ? ` · Due Credit -৳${dueCreditAppliedBDT}` : ''}]`;

      const updatedCustomerTxMap = new Map<string, SpecialCustomerTransaction[]>();
      specialCustomers.forEach(sc => {
        if (sc.transactions.some(t => normalizeReceiptCode(t.receipt_number) === normalizedBill)) {
          updatedCustomerTxMap.set(
            sc.id,
            sc.transactions.map(t => {
              if (normalizeReceiptCode(t.receipt_number) !== normalizedBill) return t;
              const nextPaid = dueAdjustment
                ? dueAdjustment.updatedDue.paid_amount_bdt
                : Math.max(0, Math.round((t.paid_amount_bdt || 0) - actualCashRefundBDT));
              const nextDue = dueAdjustment
                ? dueAdjustment.updatedDue.due_amount_bdt
                : Math.max(0, Math.round((t.due_amount_bdt || 0) - dueCreditAppliedBDT));
              const nextBill = dueAdjustment
                ? dueAdjustment.updatedDue.total_bill_bdt
                : Math.max(nextPaid + nextDue, Math.max(0, Math.round((t.total_bill_bdt || 0) - actualCashRefundBDT - dueCreditAppliedBDT)));
              return {
                ...t,
                total_bill_bdt: nextBill,
                paid_amount_bdt: nextPaid,
                due_amount_bdt: nextDue,
                notes: t.notes ? `${t.notes} · ${returnLedgerTag}` : returnLedgerTag,
              };
            })
          );
        }
      });

      if (updatedCustomerTxMap.size > 0) {
        setSpecialCustomers(prev =>
          prev.map(sc => {
            const nextTxs = updatedCustomerTxMap.get(sc.id);
            return nextTxs ? { ...sc, transactions: nextTxs, updated_at: nowIso } : sc;
          })
        );
        dispatchFirestoreMixedOps(
          Array.from(updatedCustomerTxMap.entries()).map(([scId, nextTxs]) => ({
            kind: 'update' as const,
            col: 'special_customers',
            id: scId,
            data: { transactions: nextTxs, updated_at: nowIso },
          }))
        );
      }

      const matchedGeneralSales = generalCustomerSales.filter(
        g => normalizeReceiptCode(g.receipt_number) === normalizedBill
      );
      if (matchedGeneralSales.length > 0) {
        const updatedGeneralMap = new Map<string, { total_bill_bdt: number; paid_amount_bdt: number; due_amount_bdt: number }>();
        matchedGeneralSales.forEach(g => {
          const nextPaid = dueAdjustment
            ? dueAdjustment.updatedDue.paid_amount_bdt
            : Math.max(0, Math.round((g.paid_amount_bdt || 0) - actualCashRefundBDT));
          const nextDue = dueAdjustment
            ? dueAdjustment.updatedDue.due_amount_bdt
            : Math.max(0, Math.round((g.due_amount_bdt || 0) - dueCreditAppliedBDT));
          const nextBill = dueAdjustment
            ? dueAdjustment.updatedDue.total_bill_bdt
            : Math.max(nextPaid + nextDue, Math.max(0, Math.round((g.total_bill_bdt || 0) - actualCashRefundBDT - dueCreditAppliedBDT)));
          updatedGeneralMap.set(g.id, {
            total_bill_bdt: nextBill,
            paid_amount_bdt: nextPaid,
            due_amount_bdt: nextDue,
          });
        });

        setGeneralCustomerSales(prev =>
          prev.map(g => {
            const patch = updatedGeneralMap.get(g.id);
            return patch ? { ...g, ...patch } : g;
          })
        );
        dispatchFirestoreMixedOps(
          Array.from(updatedGeneralMap.entries()).map(([gId, patch]) => ({
            kind: 'update' as const,
            col: 'general_customer_sales',
            id: gId,
            data: { ...patch, updated_at: nowIso },
          }))
        );
      }
    }

    if (actualCashRefundBDT > 0) {
      const drawerNote = `Product Return Refund${normalizedBill ? `: Bill #${normalizedBill}` : ''} · ${itemLabel} (${formatUnitQuantity(cleanQty, stockUnit, 'en')})${isDefected ? ' [Defected]' : ''}${cleanOptNotes ? ` · ${cleanOptNotes}` : ''}`;
      recordVerifiedDrawerTransaction(
        'EXPENSE',
        actualCashRefundBDT,
        drawerNote,
        isOwnerAdmin ? 'Store Owner (Product Return)' : 'Counter Staff (Product Return)',
        'Customer Refund'
      );
    }

    return {
      success: true,
      message: `Returned ${formatUnitQuantity(cleanQty, stockUnit, 'en')}${normalizedBill ? ` for Bill #${normalizedBill}` : ''}${isDefected ? ' (Marked as Defected)' : ''}${dueCreditAppliedBDT > 0 ? ` · Due reduced ৳${dueCreditAppliedBDT.toLocaleString()}` : ''}`,
      log: resultLog,
      dueCreditAppliedBDT,
    };
  };

  // One-Step Bill-Verified Product Exchange
  // Atomically restocks the verified previously-sold garment (+returnQty), deducts the chosen existing-stock
  // replacement garment (-replacementQty), reconciles piece UIDs for both variants, logs rich cross-linked
  // Stock Movement History entries, and syncs Due Tracker, Customer Ledgers, and Cash Drawer cleanly.
  const processProductExchange = ({
    returnedVariantId,
    receiptNumber,
    returnQuantity,
    replacementVariantId,
    replacementQuantity,
    discountBDT = 0,
    dueAmountBDT = 0,
    paymentMethod = 'CASH',
    customerRef = '',
    specialCustomerId,
    refundSurplusFromDrawer = true,
    optionalNotes = '',
    operatorLabel,
  }: {
    returnedVariantId: string;
    receiptNumber: string;
    returnQuantity: number;
    replacementVariantId: string;
    replacementQuantity: number;
    discountBDT: number;
    dueAmountBDT: number;
    paymentMethod: PaymentMethod;
    customerRef?: string;
    specialCustomerId?: string;
    refundSurplusFromDrawer?: boolean;
    optionalNotes?: string;
    operatorLabel?: string;
  }) => {
    const normalizedBill = normalizeReceiptInput(receiptNumber);
    const cleanOptNotes = optionalNotes.trim();

    if (!normalizedBill) {
      return { success: false, message: 'Original receipt number (#REC-XXXXXX) is required for exchange.' };
    }

    const returnedVariant = variants.find(v => v.id === returnedVariantId);
    if (!returnedVariant) {
      return { success: false, message: 'Returned item variant not found.' };
    }

    const replacementVariant = variants.find(v => v.id === replacementVariantId);
    if (!replacementVariant) {
      return { success: false, message: 'Replacement item variant not found.' };
    }

    if (returnedVariant.id === replacementVariant.id) {
      return {
        success: false,
        message: 'Please select a different size, color, or product design for exchange.',
      };
    }

    const returnedProd = products.find(p => p.id === returnedVariant.product_id);
    const replacementProd = products.find(p => p.id === replacementVariant.product_id);
    const returnedIsGauge = isGaugeParentCategory(returnedProd?.parent_category);
    const replacementIsGauge = isGaugeParentCategory(replacementProd?.parent_category);
    const returnedUnit = returnedIsGauge ? 'GAUGE' : 'PIECE';
    const replacementUnit = replacementIsGauge ? 'GAUGE' : 'PIECE';

    const cleanReturnQty = Math.max(
      returnedIsGauge ? 0.01 : 1,
      roundStockQuantity(Number(returnQuantity) || 1, returnedIsGauge)
    );
    const cleanReplaceQty = Math.max(
      replacementIsGauge ? 0.01 : 1,
      roundStockQuantity(Number(replacementQuantity) || 1, replacementIsGauge)
    );

    if (replacementVariant.stock_quantity + 0.0001 < cleanReplaceQty) {
      return {
        success: false,
        message: `Insufficient stock for ${replacementVariant.sku}: only ${formatUnitQuantity(replacementVariant.stock_quantity, replacementUnit, 'en')} available.`,
      };
    }

    // Verify original receipt against sold item (strict 7-day window for Staff; Owner may allow >7d verified bills while still checking existence, SKU match & remaining qty)
    const billCheck = validateReturnAgainstBill({
      logs,
      variantId: returnedVariant.id,
      sku: returnedVariant.sku,
      receiptInput: normalizedBill,
      requestedQuantity: cleanReturnQty,
      fallbackUnitPrice: returnedVariant.price,
      allowExpired: isOwnerAdmin,
    });

    if (!billCheck.valid) {
      return {
        success: false,
        message: `Exchange blocked: valid receipt required (${billCheck.reason || 'INVALID_BILL'}).`,
      };
    }

    const resolvedReturnedUnitCredit = billCheck.unitPaidBDT ?? returnedVariant.price;
    const matchingOrigSaleLogs = logs.filter(
      l =>
        l.type === 'SALE' &&
        normalizeReceiptCode(l.receipt_number || extractReceiptNumber(l.notes)) === normalizedBill &&
        (l.variant_id === returnedVariant.id ||
          (l.sku && l.sku.trim().toUpperCase() === returnedVariant.sku.trim().toUpperCase()))
    );
    const priorExchangeCreditBDT = matchingOrigSaleLogs.reduce((maxCredit, l) => {
      if (l.is_exchange && typeof l.exchange_credit_bdt === 'number' && l.exchange_credit_bdt > 0) {
        return Math.max(maxCredit, Math.round(l.exchange_credit_bdt));
      }
      return maxCredit;
    }, 0);

    // Look up any linked DueRecord on the original bill (used for downgrade surplus due-waiver)
    const linkedOriginalDue = dues.find(
      d =>
        normalizeReceiptCode(d.receipt_number) === normalizedBill &&
        ((d.due_amount_bdt || 0) > 0 || (d.paid_amount_bdt || 0) > 0)
    );

    const financials = calculateExchangeFinancials({
      returnedUnitCreditBDT: resolvedReturnedUnitCredit,
      returnQuantity: cleanReturnQty,
      replacementUnitPriceBDT: replacementVariant.price,
      replacementQuantity: cleanReplaceQty,
      discountInputBDT: discountBDT,
      dueInputBDT: dueAmountBDT,
      refundSurplusFromDrawer,
      isOwnerAdmin,
      linkedDue: linkedOriginalDue,
      priorExchangeCreditBDT,
    });

    const parsedCust = parseCustomerReference(customerRef || '');
    const hasCustomerInput = (customerRef || '').trim().length > 0 || Boolean(specialCustomerId);

    if (financials.safeDueBDT > 0 && !hasCustomerInput) {
      return {
        success: false,
        message: 'Customer name/phone is required when recording Due on an exchange.',
      };
    }

    // Generate a fresh exchange receipt number distinct from the original bill
    let exchangeReceiptNo = `REC-${Math.floor(100000 + Math.random() * 900000)}`;
    if (exchangeReceiptNo === normalizedBill) {
      exchangeReceiptNo = `REC-${Math.floor(100000 + Math.random() * 900000)}`;
    }

    const returnedName = returnedProd?.name || returnedVariant.sku;
    const replacementName = replacementProd?.name || replacementVariant.sku;

    const { restockNote, saleNote } = buildExchangeAuditNotes({
      originalReceiptNo: normalizedBill,
      exchangeReceiptNo,
      returnedProductName: returnedName,
      returnedSize: returnedVariant.size,
      returnedColor: returnedVariant.color,
      returnedSku: returnedVariant.sku,
      replacementProductName: replacementName,
      replacementSize: replacementVariant.size,
      replacementColor: replacementVariant.color,
      replacementSku: replacementVariant.sku,
      returnedUnit,
      replacementUnit,
      financials,
      paymentMethod,
      customerRef: hasCustomerInput ? parsedCust.customerRef : undefined,
      optionalNotes: cleanOptNotes,
      operatorLabel,
    });

    // Step 1: Restock previous sold item (+cleanReturnQty)
    const restockStep = applyStockChange(
      returnedVariant,
      cleanReturnQty,
      'RESTOCK',
      restockNote,
      undefined,
      undefined,
      returnedIsGauge
    );
    if (!restockStep.updatedVariant || !restockStep.log) {
      return { success: false, message: 'Failed to restock returned item.' };
    }

    // Step 2: Deduct replacement item (-cleanReplaceQty)
    const saleStep = applyStockChange(
      replacementVariant,
      -cleanReplaceQty,
      'SALE',
      saleNote,
      undefined,
      financials.safeDiscountBDT > 0 ? financials.safeDiscountBDT : undefined,
      replacementIsGauge
    );
    if (!saleStep.updatedVariant || !saleStep.log) {
      return { success: false, message: 'Failed to deduct replacement stock.' };
    }

    const nowMs = Date.now();
    const restockIso = new Date(nowMs).toISOString();
    const saleIso = new Date(nowMs + 1).toISOString();

    // Reconcile per-piece UIDs sequentially on a shared working array (skipped for FABRIC)
    const restockPieceRec = reconcilePiecesOnStockChange({
      variant: restockStep.updatedVariant,
      newStock: restockStep.updatedVariant.stock_quantity,
      changeAmount: cleanReturnQty,
      type: 'RESTOCK',
      pieces: stockPieces,
      usedUids: usedPieceUidsRef.current,
      receiptNumber: normalizedBill,
      source: 'RETURN',
      isGauge: returnedIsGauge,
    });

    const salePieceRec = reconcilePiecesOnStockChange({
      variant: saleStep.updatedVariant,
      newStock: saleStep.updatedVariant.stock_quantity,
      changeAmount: -cleanReplaceQty,
      type: 'SALE',
      pieces: restockPieceRec.nextPieces,
      usedUids: usedPieceUidsRef.current,
      receiptNumber: exchangeReceiptNo,
      isGauge: replacementIsGauge,
    });

    const returnedWholesaleVal =
      typeof returnedVariant.wholesale_price === 'number' && returnedVariant.wholesale_price > 0
        ? returnedVariant.wholesale_price
        : returnedProd?.wholesale_price && returnedProd.wholesale_price > 0
          ? returnedProd.wholesale_price
          : Math.round(returnedVariant.price * 0.65);

    const replacementWholesaleVal =
      typeof replacementVariant.wholesale_price === 'number' && replacementVariant.wholesale_price > 0
        ? replacementVariant.wholesale_price
        : replacementProd?.wholesale_price && replacementProd.wholesale_price > 0
          ? replacementProd.wholesale_price
          : Math.round(replacementVariant.price * 0.65);

    const restockLog: InventoryLog = {
      ...restockStep.log,
      id: `log-${nowMs}-exin-${Math.random().toString(36).substring(2, 6)}`,
      product_id: returnedProd?.id,
      product_name: returnedName,
      unit: returnedUnit,
      retail_price: resolvedReturnedUnitCredit,
      wholesale_price: returnedWholesaleVal,
      is_return: true,
      is_exchange: true,
      is_defected: false,
      return_quantity: cleanReturnQty,
      refund_amount_bdt: financials.actualCashRefundBDT,
      exchange_credit_bdt: financials.appliedExchangeCreditBDT,
      receipt_number: normalizedBill,
      exchange_ref_receipt: exchangeReceiptNo,
      exchange_counterpart_sku: replacementVariant.sku,
      customer_ref: hasCustomerInput ? parsedCust.customerRef : undefined,
      piece_uids: restockPieceRec.addedPieces.length > 0
        ? restockPieceRec.addedPieces.map(p => p.uid)
        : undefined,
      recorded_role: isOwnerAdmin ? 'OWNER' : 'STAFF',
      recorded_by: isOwnerAdmin ? 'Store Owner' : 'Counter Staff',
      created_at: restockIso,
    };

    const saleLog: InventoryLog = {
      ...saleStep.log,
      id: `log-${nowMs + 1}-exout-${Math.random().toString(36).substring(2, 6)}`,
      product_id: replacementProd?.id,
      product_name: replacementName,
      unit: replacementUnit,
      retail_price: replacementVariant.price,
      wholesale_price: replacementWholesaleVal,
      discount_amount: financials.safeDiscountBDT > 0 ? financials.safeDiscountBDT : undefined,
      is_exchange: true,
      exchange_credit_bdt: financials.appliedExchangeCreditBDT,
      receipt_number: exchangeReceiptNo,
      exchange_ref_receipt: normalizedBill,
      exchange_counterpart_sku: returnedVariant.sku,
      payment_method: paymentMethod,
      paid_amount_bdt: financials.paidNowBDT,
      due_amount_bdt: financials.safeDueBDT,
      customer_ref: hasCustomerInput ? parsedCust.customerRef : undefined,
      piece_uids: salePieceRec.removedPieces.length > 0
        ? salePieceRec.removedPieces.map(p => p.uid)
        : undefined,
      recorded_role: isOwnerAdmin ? 'OWNER' : 'STAFF',
      recorded_by: isOwnerAdmin ? 'Store Owner' : 'Counter Staff',
      created_at: saleIso,
    };

    if (restockPieceRec.addedPieces.length > 0 || salePieceRec.removedPieces.length > 0) {
      persistUsedUidsLocally();
    }

    // Build non-destructive exchange link patches for the original SALE log(s) in Stock Movement History
    const origSalePatchMap = new Map<string, OriginalSaleExchangePatch>();
    matchingOrigSaleLogs.forEach(origLog => {
      origSalePatchMap.set(
        origLog.id,
        buildOriginalSaleExchangePatch({
          existingNotes: origLog.notes,
          exchangeReceiptNo,
          replacementProductName: replacementName,
          replacementSize: replacementVariant.size,
          replacementColor: replacementVariant.color,
          replacementSku: replacementVariant.sku,
          returnQuantity: cleanReturnQty,
          replacementQuantity: cleanReplaceQty,
          returnedUnit,
          replacementUnit,
          exchangedAtIso: saleIso,
        })
      );
    });

    // Atomic optimistic UI updates across variants, stockPieces, and logs
    setVariants(prev =>
      prev.map(v => {
        if (v.id === restockStep.updatedVariant!.id) return restockStep.updatedVariant!;
        if (v.id === saleStep.updatedVariant!.id) return saleStep.updatedVariant!;
        return v;
      })
    );
    setStockPieces(salePieceRec.nextPieces);
    setLogs(prev => [
      saleLog,
      restockLog,
      ...prev.map(existingLog => {
        const patch = origSalePatchMap.get(existingLog.id);
        return patch ? { ...existingLog, ...patch } : existingLog;
      }),
    ]);

    // Persist stock updates, piece UIDs, exchange logs, and original SALE log cross-links (online transaction or offline increment/outbox)
    dispatchVariantStockDeltas([
      { variantId: returnedVariant.id, delta: cleanReturnQty, updatedAt: restockIso },
      { variantId: replacementVariant.id, delta: -cleanReplaceQty, updatedAt: saleIso },
    ]);

    dispatchFirestoreMixedOps([
      { kind: 'set', col: 'inventory_logs', id: restockLog.id, data: restockLog },
      { kind: 'set', col: 'inventory_logs', id: saleLog.id, data: saleLog },
      ...Array.from(origSalePatchMap.entries()).map(([origLogId, patch]) => ({
        kind: 'update' as const,
        col: 'inventory_logs',
        id: origLogId,
        data: patch as unknown as Record<string, unknown>,
      })),
    ]);

    if (restockPieceRec.addedPieces.length > 0) {
      rememberLocalMintedPieces(restockPieceRec.addedPieces);
      persistPiecesToFirestore(restockPieceRec.addedPieces);
    }
    if (salePieceRec.removedPieces.length > 0) {
      rememberNonActivePieces(salePieceRec.removedPieces);
      persistPieceUpdatesToFirestore(salePieceRec.removedPieces);
    }

    // Reconcile Due Tracker if upgrade created a new due balance
    let createdDue: DueRecord | undefined;
    if (financials.safeDueBDT > 0) {
      const replacementDisplayName = replacementProd
        ? `${replacementProd.name} (${replacementVariant.size}${replacementVariant.color ? ` · ${replacementVariant.color}` : ''})`
        : replacementVariant.sku;
      const discountLabel =
        financials.safeDiscountBDT > 0
          ? ` · ছাড়: -৳${financials.safeDiscountBDT.toLocaleString()}`
          : '';
      createdDue = addDueRecord({
        receipt_number: exchangeReceiptNo,
        customer_name: parsedCust.customerName,
        customer_phone: parsedCust.customerPhone,
        variant_id: replacementVariant.id,
        sku: replacementVariant.sku,
        product_name: replacementDisplayName,
        quantity: cleanReplaceQty,
        unit: replacementUnit,
        total_bill_bdt: financials.payableDifferenceBDT,
        discount_amount_bdt: financials.safeDiscountBDT,
        paid_amount_bdt: financials.paidNowBDT,
        due_amount_bdt: financials.safeDueBDT,
        payment_method: paymentMethod,
        notes: `পণ্য এক্সচেঞ্জ বাকি বিল (মূল বিল #${normalizedBill} · ক্রেডিট ৳${financials.appliedExchangeCreditBDT.toLocaleString()})${discountLabel}`,
      });
    }

    // Sync Customer Ledger if customer info was provided (records net payable difference so lifetime spend stays exact)
    if (hasCustomerInput && (financials.payableDifferenceBDT > 0 || Boolean(specialCustomerId))) {
      recordCustomerSale({
        receipt_number: exchangeReceiptNo,
        customer_ref: parsedCust.customerRef,
        customer_name: parsedCust.customerName,
        customer_phone: parsedCust.customerPhone,
        variant_id: replacementVariant.id,
        sku: replacementVariant.sku,
        product_name: `${replacementName} (এক্সচেঞ্জ ← ${returnedVariant.sku})`,
        size: replacementVariant.size,
        color: replacementVariant.color,
        quantity: cleanReplaceQty,
        unit: replacementUnit,
        unit_price_bdt: replacementVariant.price,
        discount_amount_bdt: financials.safeDiscountBDT,
        total_bill_bdt: financials.payableDifferenceBDT,
        paid_amount_bdt: financials.paidNowBDT,
        due_amount_bdt: financials.safeDueBDT,
        payment_method: paymentMethod,
        specialCustomerId,
      });
    }

    // Reconcile original bill's open due and customer ledgers if downgrade produced surplus credit or cash refund
    if (
      financials.outcome === 'DOWNGRADE' &&
      (financials.surplusDueWaivedBDT > 0 || financials.actualCashRefundBDT > 0)
    ) {
      const dueAdjustment = linkedOriginalDue
        ? computeReturnDueAdjustment({
            dueRecord: linkedOriginalDue,
            returnQty: 1,
            unitBillValueBDT: financials.surplusCreditBDT,
            cashRefundBDT: financials.actualCashRefundBDT,
            exchangeCreditBDT: priorExchangeCreditBDT,
            nowIso: saleIso,
            noteSuffix: `Exchange Surplus (#${exchangeReceiptNo})`,
          })
        : null;
      if (dueAdjustment && linkedOriginalDue) {
        const { updatedDue } = dueAdjustment;
        setDues(prev => prev.map(d => (d.id === linkedOriginalDue.id ? updatedDue : d)));
        dispatchFirestoreMixedOps([
          {
            kind: 'update',
            col: 'due_records',
            id: linkedOriginalDue.id,
            data: buildStaffDuePaymentPatch(updatedDue),
          },
        ]);
      }

      const exDowngradeTag = `[Exchanged → #${exchangeReceiptNo}${financials.actualCashRefundBDT > 0 ? ` · Refund -৳${financials.actualCashRefundBDT}` : ''}${financials.surplusDueWaivedBDT > 0 ? ` · Due Credit -৳${financials.surplusDueWaivedBDT}` : ''}]`;

      const updatedCustomerTxMap = new Map<string, SpecialCustomerTransaction[]>();
      specialCustomers.forEach(sc => {
        if (sc.transactions.some(t => normalizeReceiptCode(t.receipt_number) === normalizedBill)) {
          updatedCustomerTxMap.set(
            sc.id,
            sc.transactions.map(t => {
              if (normalizeReceiptCode(t.receipt_number) !== normalizedBill) return t;
              const nextPaid = dueAdjustment
                ? dueAdjustment.updatedDue.paid_amount_bdt
                : Math.max(0, Math.round((t.paid_amount_bdt || 0) - financials.actualCashRefundBDT));
              const nextDue = dueAdjustment
                ? dueAdjustment.updatedDue.due_amount_bdt
                : Math.max(0, Math.round((t.due_amount_bdt || 0) - financials.surplusDueWaivedBDT));
              const nextBill = dueAdjustment
                ? dueAdjustment.updatedDue.total_bill_bdt
                : Math.max(nextPaid + nextDue, Math.max(0, Math.round((t.total_bill_bdt || 0) - financials.actualCashRefundBDT - financials.surplusDueWaivedBDT)));
              return {
                ...t,
                total_bill_bdt: nextBill,
                paid_amount_bdt: nextPaid,
                due_amount_bdt: nextDue,
                notes: t.notes ? `${t.notes} · ${exDowngradeTag}` : exDowngradeTag,
              };
            })
          );
        }
      });

      if (updatedCustomerTxMap.size > 0) {
        setSpecialCustomers(prev =>
          prev.map(sc => {
            const nextTxs = updatedCustomerTxMap.get(sc.id);
            return nextTxs ? { ...sc, transactions: nextTxs, updated_at: saleIso } : sc;
          })
        );
        dispatchFirestoreMixedOps(
          Array.from(updatedCustomerTxMap.entries()).map(([scId, nextTxs]) => ({
            kind: 'update' as const,
            col: 'special_customers',
            id: scId,
            data: { transactions: nextTxs, updated_at: saleIso },
          }))
        );
      }

      const matchedGeneralSales = generalCustomerSales.filter(
        g => normalizeReceiptCode(g.receipt_number) === normalizedBill
      );
      if (matchedGeneralSales.length > 0) {
        const updatedGeneralMap = new Map<string, { total_bill_bdt: number; paid_amount_bdt: number; due_amount_bdt: number }>();
        matchedGeneralSales.forEach(g => {
          const nextPaid = dueAdjustment
            ? dueAdjustment.updatedDue.paid_amount_bdt
            : Math.max(0, Math.round((g.paid_amount_bdt || 0) - financials.actualCashRefundBDT));
          const nextDue = dueAdjustment
            ? dueAdjustment.updatedDue.due_amount_bdt
            : Math.max(0, Math.round((g.due_amount_bdt || 0) - financials.surplusDueWaivedBDT));
          const nextBill = dueAdjustment
            ? dueAdjustment.updatedDue.total_bill_bdt
            : Math.max(nextPaid + nextDue, Math.max(0, Math.round((g.total_bill_bdt || 0) - financials.actualCashRefundBDT - financials.surplusDueWaivedBDT)));
          updatedGeneralMap.set(g.id, {
            total_bill_bdt: nextBill,
            paid_amount_bdt: nextPaid,
            due_amount_bdt: nextDue,
          });
        });

        setGeneralCustomerSales(prev =>
          prev.map(g => {
            const patch = updatedGeneralMap.get(g.id);
            return patch ? { ...g, ...patch } : g;
          })
        );
        dispatchFirestoreMixedOps(
          Array.from(updatedGeneralMap.entries()).map(([gId, patch]) => ({
            kind: 'update' as const,
            col: 'general_customer_sales',
            id: gId,
            data: { ...patch, updated_at: saleIso },
          }))
        );
      }
    }

    // Record Cash Drawer refund expense if downgrade surplus was refunded in cash
    if (financials.actualCashRefundBDT > 0) {
      const drawerNote = `Product Exchange Surplus Refund: Bill #${normalizedBill} → #${exchangeReceiptNo} · ${returnedName} (${returnedVariant.sku}) → ${replacementName} (${replacementVariant.sku})${cleanOptNotes ? ` · ${cleanOptNotes}` : ''}`;
      recordVerifiedDrawerTransaction(
        'EXPENSE',
        financials.actualCashRefundBDT,
        drawerNote.length > 480 ? drawerNote.slice(0, 480) : drawerNote,
        isOwnerAdmin ? 'Store Owner (Product Exchange)' : 'Counter Staff (Product Exchange)',
        'Customer Refund'
      );
    }

    // Retain complete duplicate-ready exchange receipt snapshot keyed by exchangeReceiptNo
    const exchangeLang: ReceiptLanguage =
      typeof window !== 'undefined' && window.localStorage?.getItem('store_pos_lang_pref_v1') === 'bn'
        ? 'bn'
        : 'en';
    const exchangeDailySerial = computeHistoricalDailyInvoiceSerial(
      exchangeReceiptNo,
      saleIso,
      [saleLog, ...logs]
    );
    const retainedExchangeReceipt = buildRetainedReceiptForExchange({
      exchangeReceiptNo,
      originalReceiptNo: normalizedBill,
      returnedVariant,
      replacementVariant,
      replacementProduct: replacementProd,
      replacementQuantity: cleanReplaceQty,
      replacementPieceUids: salePieceRec.removedPieces.map(p => p.uid),
      financials,
      paymentMethod,
      operatorLabel: operatorLabel || (isOwnerAdmin ? 'Owner' : 'Counter Staff'),
      dailyInvoiceSerial: exchangeDailySerial,
      timestampIso: saleIso,
      language: exchangeLang,
    });
    saveRetainedReceipt(retainedExchangeReceipt);

    return {
      success: true,
      message: `Exchanged ${formatUnitQuantity(cleanReturnQty, returnedUnit, 'en')} ${returnedVariant.sku} → ${formatUnitQuantity(cleanReplaceQty, replacementUnit, 'en')} ${replacementVariant.sku} (#${exchangeReceiptNo})`,
      exchangeReceiptNumber: exchangeReceiptNo,
      restockLog,
      saleLog,
      financials,
      dueRecord: createdDue,
    };
  };

  // On-demand asset loader for Owner Void Bill (fetches historical SOLD pieces + receipt logs/ledgers outside live tail)
  const prepareVoidBillAssets = async (
    receiptNumber: string,
    clickedLog?: InventoryLog
  ): Promise<{ extraLogs: InventoryLog[]; extraPieces: StockPiece[] }> => {
    const cleanRec = normalizeReceiptCode(receiptNumber || clickedLog?.receipt_number || extractReceiptNumber(clickedLog?.notes));
    if (!cleanRec) {
      return { extraLogs: clickedLog ? [clickedLog] : [], extraPieces: [] };
    }

    const logMap = new Map<string, InventoryLog>();
    logsRef.current.forEach(l => logMap.set(l.id, l));
    if (clickedLog?.id) logMap.set(clickedLog.id, clickedLog);

    const pieceMap = new Map<string, StockPiece>();
    stockPieces.forEach(p => {
      if (p?.uid) pieceMap.set(p.uid.trim().toUpperCase(), p);
    });
    soldPieceCacheRef.current.forEach((p, uid) => pieceMap.set(uid, p));

    const extraLogs = Array.from(logMap.values()).filter(
      l =>
        normalizeReceiptCode(l.receipt_number || extractReceiptNumber(l.notes)) === cleanRec ||
        normalizeReceiptCode(l.exchanged_to_receipt) === cleanRec ||
        normalizeReceiptCode(l.exchange_ref_receipt) === cleanRec
    );
    const extraPieces = Array.from(pieceMap.values());
    return { extraLogs, extraPieces };
  };

  // Owner-Only Void / Cancel Mistaken Sale Bill
  // Atomically restores sold quantities & exact StockPiece UIDs back to IN_STOCK, removes the mistaken SALE log(s),
  // clears any linked DueRecord, customer ledger rows, drawer due-collection/refund entries, and retained receipt.
  const voidSaleBill = (
    receiptNumber: string,
    options?: { clickedLog?: InventoryLog; extraLogs?: InventoryLog[]; extraPieces?: StockPiece[] }
  ): VoidSaleBillResult => {
    const seenLogIds = new Set<string>();
    const combinedLogs: InventoryLog[] = [];
    for (const entry of [...logs, ...(options?.extraLogs || [])]) {
      if (!entry || !entry.id || seenLogIds.has(entry.id)) continue;
      seenLogIds.add(entry.id);
      combinedLogs.push(entry);
    }

    const combinedPieceMap = new Map<string, StockPiece>();
    stockPieces.forEach(p => {
      if (p?.uid) combinedPieceMap.set(p.uid.trim().toUpperCase(), p);
    });
    soldPieceCacheRef.current.forEach((p, uid) => {
      if (!combinedPieceMap.has(uid)) combinedPieceMap.set(uid, p);
    });
    (options?.extraPieces || []).forEach(p => {
      if (p?.uid) combinedPieceMap.set(p.uid.trim().toUpperCase(), p);
    });

    const plan = planVoidSaleBill({
      receiptNumber,
      clickedLog: options?.clickedLog,
      isOwnerAdmin,
      logs: combinedLogs,
      variants,
      products,
      stockPieces: Array.from(combinedPieceMap.values()),
      dues,
      specialCustomers,
      generalCustomerSales,
      drawerTransactions,
      retainedReceipts,
      usedUids: usedPieceUidsRef.current,
    });

    if (!plan.valid) {
      return {
        success: false,
        message: plan.errorMessageEn || 'Unable to void bill.',
        plan,
      };
    }

    if (plan.addedPieceUids.length > 0) {
      plan.addedPieceUids.forEach(uid => usedPieceUidsRef.current.add(uid.trim().toUpperCase()));
      persistUsedUidsLocally();
    }

    clearRestoredPiecesFromSoldCache(plan.restoredPieces);
    if (plan.removedPieces.length > 0) {
      rememberNonActivePieces(plan.removedPieces);
    }

    // Optimistic state updates across all linked slices (keep active IN_STOCK list clean)
    setVariants(plan.updatedVariants);
    setStockPieces(plan.nextPieces.filter(p => p && p.status === 'IN_STOCK'));

    const removedLogSet = new Set(plan.removedLogIds);
    const updatedOrigMap = new Map(plan.updatedOriginalSaleLogs.map(l => [l.id, l]));
    setLogs(prev =>
      prev
        .filter(l => !removedLogSet.has(l.id))
        .map(l => updatedOrigMap.get(l.id) || l)
    );

    if (plan.removedDueIds.length > 0) {
      const removedDueSet = new Set(plan.removedDueIds);
      setDues(prev => prev.filter(d => !removedDueSet.has(d.id)));
    }

    if (plan.changedSpecialCustomers.length > 0) {
      setSpecialCustomers(plan.updatedSpecialCustomers);
    }

    if (plan.removedGeneralSaleIds.length > 0) {
      const removedGenSet = new Set(plan.removedGeneralSaleIds);
      setGeneralCustomerSales(prev => prev.filter(g => !removedGenSet.has(g.id)));
    }

    if (plan.removedDrawerTransactionIds.length > 0) {
      const removedDrawerSet = new Set(plan.removedDrawerTransactionIds);
      setDrawerTransactions(prev => prev.filter(dt => !removedDrawerSet.has(dt.id)));
    }

    setRetainedReceipts(prev => {
      let changed = false;
      const next = { ...prev };
      Object.keys(next).forEach(k => {
        if (normalizeReceiptCode(k) === plan.receiptNumber) {
          delete next[k];
          changed = true;
        }
      });
      return changed ? next : prev;
    });

    // Persist atomically to Firestore / offline fallback (Owner Admin)
    if (plan.variantDeltas.length > 0) {
      dispatchVariantStockDeltas(
        plan.variantDeltas.map(d => ({
          variantId: d.variantId,
          delta: d.delta,
          updatedAt: d.updatedAt,
        }))
      );
    }

    const piecesToUpdate = [...plan.restoredPieces, ...plan.removedPieces];
    if (piecesToUpdate.length > 0) {
      persistPieceUpdatesToFirestore(piecesToUpdate);
    }
    if (plan.mintedPieces.length > 0) {
      persistPiecesToFirestore(plan.mintedPieces);
    }

    type BatchOp =
      | { kind: 'delete'; col: string; id: string }
      | { kind: 'set'; col: string; id: string; data: unknown }
      | { kind: 'update'; col: string; id: string; data: Record<string, unknown> };

    const ops: BatchOp[] = [];
    plan.removedLogIds.forEach(id => ops.push({ kind: 'delete', col: 'inventory_logs', id }));
    plan.updatedOriginalSaleLogs.forEach(origLog =>
      ops.push({ kind: 'set', col: 'inventory_logs', id: origLog.id, data: origLog })
    );
    plan.removedDueIds.forEach(id => ops.push({ kind: 'delete', col: 'due_records', id }));
    plan.removedGeneralSaleIds.forEach(id =>
      ops.push({ kind: 'delete', col: 'general_customer_sales', id })
    );
    plan.removedDrawerTransactionIds.forEach(id =>
      ops.push({ kind: 'delete', col: 'drawer_transactions', id })
    );
    plan.changedSpecialCustomers.forEach(sc =>
      ops.push({
        kind: 'update',
        col: 'special_customers',
        id: sc.id,
        data: { transactions: sc.transactions, updated_at: sc.updated_at },
      })
    );
    if (plan.receiptNumber) {
      ops.push({ kind: 'delete', col: 'receipts', id: plan.receiptNumber });
    }
    dispatchFirestoreMixedOps(ops);

    const hasSingleUnit = plan.summary.affectedItems.length === 1 ? plan.summary.affectedItems[0].unit : undefined;
    const restoredSummaryText = hasSingleUnit
      ? formatUnitQuantity(plan.summary.restoredUnits, hasSingleUnit, 'en')
      : `${formatStockQuantity(plan.summary.restoredUnits, 'en')} units`;
    return {
      success: true,
      message: `Voided #${plan.receiptNumber}: restored ${restoredSummaryText} and cleared linked records.`,
      plan,
    };
  };

  // Prefetch any off-window StockPiece UIDs, DefectedItemRecords, or Due/Customer records needed to safely undo any stock change log
  const prepareUndoStockLogAssets = async (
    log: InventoryLog
  ): Promise<{
    extraPieces: StockPiece[];
    extraDefectedItems: DefectedItemRecord[];
    extraDues: DueRecord[];
    extraGeneralSales: GeneralCustomerSaleRecord[];
  }> => {
    const pieceMap = new Map<string, StockPiece>();
    stockPieces.forEach(p => {
      if (p?.uid) pieceMap.set(p.uid.trim().toUpperCase(), p);
    });
    soldPieceCacheRef.current.forEach((p, uid) => pieceMap.set(uid, p));

    let extraDefectedItems: DefectedItemRecord[] = [];
    let extraDues: DueRecord[] = [];
    let extraGeneralSales: GeneralCustomerSaleRecord[] = [];

    return {
      extraPieces: Array.from(pieceMap.values()),
      extraDefectedItems,
      extraDues,
      extraGeneralSales,
    };
  };

  // Owner-Only Undo for any non-bill stock change log (Restock, Product Return, Stock Adjustment, Legacy un-receipted Sale)
  const undoStockLog = (
    log: InventoryLog,
    options?: {
      extraPieces?: StockPiece[];
      extraDefectedItems?: DefectedItemRecord[];
      extraDues?: DueRecord[];
      extraGeneralSales?: GeneralCustomerSaleRecord[];
    }
  ): UndoStockLogResult => {
    const combinedPieceMap = new Map<string, StockPiece>();
    stockPieces.forEach(p => {
      if (p?.uid) combinedPieceMap.set(p.uid.trim().toUpperCase(), p);
    });
    soldPieceCacheRef.current.forEach((p, uid) => {
      if (!combinedPieceMap.has(uid)) combinedPieceMap.set(uid, p);
    });
    (options?.extraPieces || []).forEach(p => {
      if (p?.uid) combinedPieceMap.set(p.uid.trim().toUpperCase(), p);
    });

    const mergeById = <T extends { id: string }>(base: T[], extra?: T[]): T[] => {
      if (!extra || extra.length === 0) return base;
      const map = new Map<string, T>();
      base.forEach(item => map.set(item.id, item));
      extra.forEach(item => {
        if (!map.has(item.id)) map.set(item.id, item);
      });
      return Array.from(map.values());
    };

    const plan = planUndoStockLog({
      log,
      isOwnerAdmin,
      variants,
      products,
      stockPieces: Array.from(combinedPieceMap.values()),
      drawerTransactions,
      defectedItems: mergeById(defectedItems, options?.extraDefectedItems),
      dues: mergeById(dues, options?.extraDues),
      specialCustomers,
      generalCustomerSales: mergeById(generalCustomerSales, options?.extraGeneralSales),
      usedUids: usedPieceUidsRef.current,
    });

    if (!plan.valid) {
      return {
        success: false,
        message: plan.errorMessageEn || 'Unable to undo this stock change.',
        plan,
      };
    }

    if (plan.addedPieceUids.length > 0) {
      plan.addedPieceUids.forEach(uid => usedPieceUidsRef.current.add(uid.trim().toUpperCase()));
      persistUsedUidsLocally();
    }

    if (plan.restoredPieces.length > 0) {
      clearRestoredPiecesFromSoldCache(plan.restoredPieces);
    }
    if (plan.removedPieces.length > 0) {
      rememberNonActivePieces(plan.removedPieces);
    }

    // Optimistic state updates across all affected slices
    setVariants(plan.updatedVariants);
    setStockPieces(plan.nextPieces.filter(p => p && p.status === 'IN_STOCK'));

    const removedLogSet = new Set(plan.removedLogIds);
    setLogs(prev => prev.filter(l => !removedLogSet.has(l.id)));

    if (plan.removedDrawerTransactionIds.length > 0) {
      const removedDrawerSet = new Set(plan.removedDrawerTransactionIds);
      setDrawerTransactions(prev => prev.filter(dt => !removedDrawerSet.has(dt.id)));
    }

    if (plan.removedDefectedItemIds.length > 0) {
      const removedDefSet = new Set(plan.removedDefectedItemIds);
      setDefectedItems(prev => prev.filter(d => !removedDefSet.has(d.id)));
    }

    if (plan.updatedDue) {
      const nextDue = plan.updatedDue;
      setDues(prev => prev.map(d => (d.id === nextDue.id ? nextDue : d)));
    }

    if (plan.changedSpecialCustomers.length > 0) {
      setSpecialCustomers(plan.updatedSpecialCustomers);
    }

    if (plan.changedGeneralSales.length > 0) {
      setGeneralCustomerSales(plan.updatedGeneralCustomerSales);
    }

    // Persist atomically to Firestore / offline fallback
    if (plan.variantDelta) {
      dispatchVariantStockDeltas([
        {
          variantId: plan.variantDelta.variantId,
          delta: plan.variantDelta.delta,
          updatedAt: plan.variantDelta.updatedAt,
        },
      ]);
    }

    const piecesToUpdate = [...plan.restoredPieces, ...plan.removedPieces];
    if (piecesToUpdate.length > 0) {
      persistPieceUpdatesToFirestore(piecesToUpdate);
    }
    if (plan.mintedPieces.length > 0) {
      persistPiecesToFirestore(plan.mintedPieces);
    }

    type BatchOp =
      | { kind: 'delete'; col: string; id: string }
      | { kind: 'set'; col: string; id: string; data: unknown }
      | { kind: 'update'; col: string; id: string; data: Record<string, unknown> };

    const ops: BatchOp[] = [];
    plan.removedLogIds.forEach(id => ops.push({ kind: 'delete', col: 'inventory_logs', id }));
    plan.removedDrawerTransactionIds.forEach(id =>
      ops.push({ kind: 'delete', col: 'drawer_transactions', id })
    );
    plan.removedDefectedItemIds.forEach(id =>
      ops.push({ kind: 'delete', col: 'defected_items', id })
    );
    if (plan.updatedDue) {
      ops.push({ kind: 'set', col: 'due_records', id: plan.updatedDue.id, data: plan.updatedDue });
    }
    plan.changedSpecialCustomers.forEach(sc =>
      ops.push({
        kind: 'update',
        col: 'special_customers',
        id: sc.id,
        data: { transactions: sc.transactions, updated_at: sc.updated_at },
      })
    );
    const nowIso = new Date().toISOString();
    plan.changedGeneralSales.forEach(g =>
      ops.push({
        kind: 'update',
        col: 'general_customer_sales',
        id: g.id,
        data: {
          total_bill_bdt: g.total_bill_bdt,
          paid_amount_bdt: g.paid_amount_bdt,
          due_amount_bdt: g.due_amount_bdt,
          updated_at: nowIso,
        },
      })
    );
    dispatchFirestoreMixedOps(ops);

    scheduleStatsRefresh('catalog');
    if (plan.removedDrawerTransactionIds.length > 0) scheduleStatsRefresh('drawer');
    if (plan.removedDefectedItemIds.length > 0) scheduleStatsRefresh('defected');
    if (plan.updatedDue) scheduleStatsRefresh('dues');

    return {
      success: true,
      message: `Undid stock change for ${plan.summary.sku} (${formatStockQuantity(plan.summary.previousStock, 'en', plan.summary.unit === 'GAUGE')} → ${formatUnitQuantity(plan.summary.newStock, plan.summary.unit ?? 'PIECE', 'en')}).`,
      plan,
    };
  };

  const deleteDefectedItem = (id: string) => {
    if (!isOwnerAdmin) return;
    setDefectedItems(prev => prev.filter(item => item.id !== id));
    dispatchFirestoreMixedOps([{ kind: 'delete', col: 'defected_items', id }]);
    scheduleStatsRefresh('defected');
  };

  const updateVariant = (variantId: string, updates: Partial<Variant>) => {
    if (!isOwnerAdmin) return;
    const existing = variants.find(v => v.id === variantId);
    const prodForEdit = existing
      ? productsRef.current.find(p => p.id === existing.product_id) ||
        products.find(p => p.id === existing.product_id)
      : undefined;
    const isGauge = isGaugeParentCategory(prodForEdit?.parent_category);
    const stockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const nowIso = new Date().toISOString();
    const sanitizedUpdates: Partial<Variant> = { ...updates };
    if (typeof sanitizedUpdates.stock_quantity === 'number') {
      sanitizedUpdates.stock_quantity = Math.max(
        0,
        roundStockQuantity(sanitizedUpdates.stock_quantity, isGauge)
      );
    }
    if (typeof sanitizedUpdates.min_stock_alert === 'number') {
      sanitizedUpdates.min_stock_alert = Math.max(
        isGauge ? 0.0625 : 1,
        roundStockQuantity(sanitizedUpdates.min_stock_alert, isGauge)
      );
    }
    if (typeof sanitizedUpdates.price === 'number') {
      sanitizedUpdates.price = Math.max(0, Math.round(sanitizedUpdates.price));
    }
    if (typeof sanitizedUpdates.wholesale_price === 'number') {
      sanitizedUpdates.wholesale_price = Math.max(0, Math.round(sanitizedUpdates.wholesale_price));
    }
    const updatedData = { ...sanitizedUpdates, updated_at: nowIso };
    setVariants(prev => prev.map(v => (v.id === variantId ? { ...v, ...updatedData } : v)));

    // Cascade 1: If Owner changed stock_quantity directly, record an ADJUSTMENT audit log & reconcile Piece UIDs
    if (existing && typeof sanitizedUpdates.stock_quantity === 'number') {
      const cleanNewQty = sanitizedUpdates.stock_quantity;
      const delta = roundStockQuantity(cleanNewQty - existing.stock_quantity, isGauge);
      if (delta !== 0) {
        const updatedVariantObj: Variant = { ...existing, ...updatedData, stock_quantity: cleanNewQty };
        const { nextPieces, addedPieces, removedPieces } = reconcilePiecesOnStockChange({
          variant: updatedVariantObj,
          newStock: cleanNewQty,
          changeAmount: delta,
          type: 'ADJUSTMENT',
          pieces: stockPieces,
          usedUids: usedPieceUidsRef.current,
          source: 'ADJUSTMENT',
          isGauge,
        });
        if (!isGauge) {
          setStockPieces(nextPieces.filter(p => p && p.status === 'IN_STOCK'));
          persistUsedUidsLocally();
          if (removedPieces.length > 0) {
            rememberNonActivePieces(removedPieces);
          }
          if (addedPieces.length > 0) {
            persistPiecesToFirestore(addedPieces);
          }
          if (removedPieces.length > 0) {
            persistPieceUpdatesToFirestore(removedPieces);
          }
        }

        const unitBn = getUnitLabel(stockUnit, 'bn');
        const adjLog: InventoryLog = {
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          variant_id: existing.id,
          product_id: prodForEdit?.id,
          product_name: prodForEdit?.name,
          sku: updatedVariantObj.sku,
          size: updatedVariantObj.size,
          color: updatedVariantObj.color,
          unit: stockUnit,
          change_amount: delta,
          type: 'ADJUSTMENT',
          previous_stock: existing.stock_quantity,
          new_stock: cleanNewQty,
          retail_price: updatedVariantObj.price,
          wholesale_price: updatedVariantObj.wholesale_price,
          piece_uids: !isGauge ? (addedPieces.length > 0 ? addedPieces : removedPieces).map(p => p.uid) : [],
          recorded_role: 'OWNER',
          recorded_by: 'Store Owner',
          notes: `স্টক আপডেট (${formatStockQuantity(existing.stock_quantity, 'bn', isGauge)} → ${formatStockQuantity(cleanNewQty, 'bn', isGauge)} ${unitBn})`,
          created_at: nowIso,
        };
        setLogs(prev => [adjLog, ...prev]);
        dispatchFirestoreMixedOps([{ kind: 'set', col: 'inventory_logs', id: adjLog.id, data: adjLog }]);
        scheduleStatsRefresh('catalog');
      }
    }

    // Cascade 2: If SKU changed, sync active IN_STOCK stockPieces so barcode tags stay aligned
    if (existing && typeof sanitizedUpdates.sku === 'string' && sanitizedUpdates.sku.trim() && sanitizedUpdates.sku.trim().toUpperCase() !== existing.sku.toUpperCase()) {
      const nextSku = sanitizedUpdates.sku.trim().toUpperCase();
      const updatedPieces: StockPiece[] = [];
      setStockPieces(prev =>
        prev.map(p => {
          if (p.variant_id === variantId && p.status === 'IN_STOCK') {
            const nextP = { ...p, sku: nextSku };
            updatedPieces.push(nextP);
            return nextP;
          }
          return p;
        })
      );
      if (updatedPieces.length > 0) {
        persistPieceUpdatesToFirestore(updatedPieces);
      }
    }

    dispatchFirestoreMixedOps([{ kind: 'update', col: 'variants', id: variantId, data: updatedData }]);
  };

  const updateProduct = (productId: string, updates: Partial<Product>) => {
    if (!isOwnerAdmin) return;
    const sanitizedUpdates: Partial<Product> = { ...updates };
    if (typeof sanitizedUpdates.name === 'string') {
      const cleanName = sanitizedUpdates.name.trim().replace(/\s+/g, ' ').slice(0, 160);
      if (!cleanName) {
        delete sanitizedUpdates.name;
      } else {
        sanitizedUpdates.name = cleanName;
      }
    }
    const keysToApply = Object.keys(sanitizedUpdates);
    if (keysToApply.length === 0) return;

    const nowIso = new Date().toISOString();
    const persistedUpdates: Partial<Product> = { ...sanitizedUpdates, updated_at: nowIso };
    const nextProducts = productsRef.current.map(p =>
      p.id === productId ? { ...p, ...persistedUpdates } : p
    );
    productsRef.current = nextProducts;
    setProducts(nextProducts);

    if (sanitizedUpdates.name) {
      const renamedVariantIds = new Set(
        variants.filter(v => v.product_id === productId).map(v => v.id)
      );
      if (renamedVariantIds.size > 0) {
        setPosCartRaw(prev =>
          prev.map(line =>
            renamedVariantIds.has(line.variantId)
              ? { ...line, productName: sanitizedUpdates.name! }
              : line
          )
        );
      }
    }

    dispatchFirestoreMixedOps([{ kind: 'update', col: 'products', id: productId, data: persistedUpdates }]);
  };

  const deleteProduct = (productId: string) => {
    if (!isOwnerAdmin) return;
    const targetProduct = products.find(p => p.id === productId);
    const isGauge = isGaugeParentCategory(targetProduct?.parent_category);
    const stockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const associatedVariants = variants.filter(v => v.product_id === productId);
    const associatedVariantIds = associatedVariants.map(v => v.id);
    const varIdSet = new Set(associatedVariantIds);
    const nowIso = new Date().toISOString();
    const removedPieces: StockPiece[] = [];

    // Record ADJUSTMENT audit logs for any in-stock units removed when deleting the product
    const writeOffLogs: InventoryLog[] = associatedVariants
      .filter(v => v.stock_quantity > 0)
      .map(v => ({
        id: `log-del-${Date.now()}-${v.id.slice(-4)}-${Math.random().toString(36).substring(2, 5)}`,
        variant_id: v.id,
        product_id: productId,
        product_name: targetProduct?.name || v.sku,
        sku: v.sku,
        size: v.size,
        color: v.color,
        unit: stockUnit,
        change_amount: -roundStockQuantity(v.stock_quantity, isGauge),
        type: 'ADJUSTMENT',
        previous_stock: v.stock_quantity,
        new_stock: 0,
        retail_price: v.price,
        wholesale_price: v.wholesale_price,
        notes: `${isGauge ? 'কাপড়' : 'পোশাক'} মুছে ফেলা হয়েছে (${targetProduct?.name || v.sku} · -${formatUnitQuantity(v.stock_quantity, stockUnit, 'bn')} বাদ)`,
        created_at: nowIso,
      }));

    setProducts(prev => prev.filter(p => p.id !== productId));
    setVariants(prev => prev.filter(v => v.product_id !== productId));
    if (writeOffLogs.length > 0) {
      setLogs(prev => [...writeOffLogs, ...prev]);
    }
    setStockPieces(prev =>
      prev.map(p => {
        if ((p.product_id === productId || varIdSet.has(p.variant_id)) && p.status === 'IN_STOCK') {
          const updated: StockPiece = { ...p, status: 'REMOVED', sold_at: nowIso, updated_at: nowIso };
          removedPieces.push(updated);
          return updated;
        }
        return p;
      })
    );

    dispatchFirestoreMixedOps([
      { kind: 'delete', col: 'products', id: productId },
      ...associatedVariantIds.map(vId => ({ kind: 'delete' as const, col: 'variants', id: vId })),
      ...writeOffLogs.map(l => ({ kind: 'set' as const, col: 'inventory_logs', id: l.id, data: l })),
    ]);
    if (removedPieces.length > 0) {
      rememberNonActivePieces(removedPieces);
      persistPieceUpdatesToFirestore(removedPieces);
    }
  };

  const deleteVariant = (variantId: string) => {
    if (!isOwnerAdmin) return;
    const targetVar = variants.find(v => v.id === variantId);
    const targetProd = targetVar ? products.find(p => p.id === targetVar.product_id) : undefined;
    const isGauge = isGaugeParentCategory(targetProd?.parent_category);
    const stockUnit = isGauge ? 'GAUGE' : 'PIECE';
    const nowIso = new Date().toISOString();
    const removedPieces: StockPiece[] = [];

    let writeOffLog: InventoryLog | null = null;
    if (targetVar && targetVar.stock_quantity > 0) {
      writeOffLog = {
        id: `log-del-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        variant_id: targetVar.id,
        product_id: targetVar.product_id,
        product_name: targetProd?.name || targetVar.sku,
        sku: targetVar.sku,
        size: targetVar.size,
        color: targetVar.color,
        unit: stockUnit,
        change_amount: -roundStockQuantity(targetVar.stock_quantity, isGauge),
        type: 'ADJUSTMENT',
        previous_stock: targetVar.stock_quantity,
        new_stock: 0,
        retail_price: targetVar.price,
        wholesale_price: targetVar.wholesale_price,
        notes: `${isGauge ? 'থান/ভ্যারিয়েন্ট' : 'সাইজ/ভ্যারিয়েন্ট'} মুছে ফেলা হয়েছে (${targetVar.sku} · -${formatUnitQuantity(targetVar.stock_quantity, stockUnit, 'bn')} বাদ)`,
        created_at: nowIso,
      };
      setLogs(prev => [writeOffLog!, ...prev]);
    }

    setVariants(prev => prev.filter(v => v.id !== variantId));
    setStockPieces(prev =>
      prev.map(p => {
        if (p.variant_id === variantId && p.status === 'IN_STOCK') {
          const updated: StockPiece = { ...p, status: 'REMOVED', sold_at: nowIso, updated_at: nowIso };
          removedPieces.push(updated);
          return updated;
        }
        return p;
      })
    );
    dispatchFirestoreMixedOps([
      { kind: 'delete', col: 'variants', id: variantId },
      ...(writeOffLog ? [{ kind: 'set' as const, col: 'inventory_logs', id: writeOffLog.id, data: writeOffLog }] : []),
    ]);
    if (removedPieces.length > 0) {
      rememberNonActivePieces(removedPieces);
      persistPieceUpdatesToFirestore(removedPieces);
    }
    scheduleStatsRefresh('catalog');
  };

  const addCategory = (name: string, parentCategory: ParentCategory, description?: string) => {
    if (!isOwnerAdmin && !isStaff) {
      throw new Error('Unauthorized: Authenticated store access required to create categories.');
    }
    const cleanName = name.trim().replace(/\s+/g, ' ');
    const normalized = cleanName.toLowerCase();
    const existingDuplicate = categories.find(
      c => c.parent_category === parentCategory && c.name.trim().replace(/\s+/g, ' ').toLowerCase() === normalized
    );
    if (existingDuplicate) {
      return existingDuplicate;
    }

    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') || 'sub';
    const newCategory: Category = {
      id: `cat-${parentCategory.toLowerCase()}-${slug}-${Date.now().toString(36)}`,
      name: cleanName,
      slug,
      parent_category: parentCategory,
      description: description?.trim() || '',
    };

    setCategories(prev => [...prev, newCategory]);
    dispatchFirestoreMixedOps([{ kind: 'set', col: 'categories', id: newCategory.id, data: newCategory }]);

    return newCategory;
  };

  const updateCategory = (categoryId: string, updates: { name: string; description?: string }) => {
    if (!isOwnerAdmin && !isStaff) return;
    const cleanName = updates.name.trim().replace(/\s+/g, ' ');
    if (!cleanName) return;

    const existing = categories.find(cat => cat.id === categoryId);
    if (!existing) return;

    const normalized = cleanName.toLowerCase();
    const duplicate = categories.find(
      cat =>
        cat.id !== categoryId &&
        cat.parent_category === existing.parent_category &&
        cat.name.trim().replace(/\s+/g, ' ').toLowerCase() === normalized
    );
    if (duplicate) return;

    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') || categoryId;

    const updatedRecord: Category = {
      ...existing,
      id: categoryId,
      name: cleanName,
      slug,
      description: updates.description !== undefined ? updates.description.trim() : (existing.description || ''),
    };

    setCategories(prev => prev.map(cat => (cat.id === categoryId ? updatedRecord : cat)));

    dispatchFirestoreMixedOps([
      { kind: 'set', col: 'categories', id: categoryId, data: updatedRecord, merge: true },
    ]);
  };

  const deleteCategory = (categoryId: string): { success: boolean; reason?: string } => {
    if (!isOwnerAdmin) return { success: false, reason: 'UNAUTHORIZED' };
    // Prevent orphaned products: block deletion while any product still belongs to this sub-category
    const linkedProductsCount = products.filter(p => p.category_id === categoryId).length;
    if (linkedProductsCount > 0) {
      return { success: false, reason: `CATEGORY_IN_USE:${linkedProductsCount}` };
    }
    setCategories(prev => prev.filter(cat => cat.id !== categoryId));
    dispatchFirestoreMixedOps([{ kind: 'delete', col: 'categories', id: categoryId }]);
    return { success: true };
  };

  const matchesNormalizedSku = (candidateSku: string, targetRaw: string): boolean => {
    const cleanTarget = normalizeScannedBarcode(targetRaw);
    if (!cleanTarget) return false;
    const upperCand = normalizeScannedBarcode(candidateSku);
    if (!upperCand) return false;
    if (upperCand === cleanTarget) return true;
    const asciiTarget = sanitizeCode128BarcodeValue(cleanTarget);
    const asciiCand = sanitizeCode128BarcodeValue(upperCand);
    if (asciiTarget && asciiCand && asciiCand === asciiTarget) return true;
    const compactTarget = asciiTarget.replace(/[^A-Z0-9]/g, '');
    const compactCand = asciiCand.replace(/[^A-Z0-9]/g, '');
    return Boolean(compactTarget.length >= 4 && compactCand === compactTarget);
  };

  const variantMatchesScanCode = (v: Variant, cleanSku: string): boolean => {
    if (!v) return false;
    return (
      matchesNormalizedSku(v.sku || '', cleanSku) ||
      (v.barcode_value ? matchesNormalizedSku(v.barcode_value, cleanSku) : false) ||
      computeVariantShortBarcode(v.sku || '') === cleanSku ||
      (v.barcode_value ? computeVariantShortBarcode(v.barcode_value) === cleanSku : false)
    );
  };

  const findVariantBySku = (sku: string) => {
    const cleanSku = normalizeScannedBarcode(sku);
    if (!cleanSku) return null;
    const liveVariants = variantsRef.current;
    const liveProducts = productsRef.current;
    const liveCategories = categoriesRef.current;

    const variant = liveVariants.find(v => variantMatchesScanCode(v, cleanSku));
    if (!variant) return null;

    const product = liveProducts.find(p => p.id === variant.product_id);
    if (!product) return null;

    const category = liveCategories.find(c => c.id === product.category_id);
    return { variant, product, category };
  };

  const findVariantById = (id: string) => {
    const variant = variants.find(v => v.id === id);
    if (!variant) return null;

    const product = products.find(p => p.id === variant.product_id);
    if (!product) return null;

    const category = categories.find(c => c.id === product.category_id);
    return { variant, product, category };
  };

  const getActivePiecesForVariant = (variantId: string): StockPiece[] => {
    return stockPieces
      .filter(p => p.variant_id === variantId && p.status === 'IN_STOCK')
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  };

  const findByBarcodeCode = (rawCode: string): BarcodeLookupResult => {
    const clean = normalizeScannedBarcode(rawCode);
    if (!clean) return { kind: 'NOT_FOUND', code: clean };

    // 1. Detect clearly marked SAMPLE tags
    if (isSampleBarcode(clean)) {
      return { kind: 'SAMPLE', code: clean };
    }

    // 2. Check active pieces + session sold/removed cache
    const piece =
      stockPieces.find(p => normalizeScannedBarcode(p.uid) === clean) ||
      soldPieceCacheRef.current.get(clean);
    if (piece) {
      const variant = variants.find(v => v.id === piece.variant_id);
      const product = variant ? products.find(p => p.id === variant.product_id) : products.find(p => p.id === piece.product_id);

      if (piece.status === 'SOLD') {
        return { kind: 'ALREADY_SOLD', piece, variant, product };
      }
      if (piece.status === 'REMOVED') {
        return { kind: 'REMOVED', piece };
      }
      if (variant && product) {
        const category = categories.find(c => c.id === product.category_id);
        return { kind: 'PIECE_MATCH', piece, variant, product, category };
      }
    }

    // 3. Fallback to legacy SKU match
    const skuMatch = findVariantBySku(clean);
    if (skuMatch) {
      return { kind: 'SKU_MATCH', ...skuMatch };
    }

    return { kind: 'NOT_FOUND', code: clean };
  };

  // On-demand 1-doc / indexed Firestore lookup + server-authoritative anti-double-sale check for active piece UIDs
  const lookupBarcodeCodeAsync = async (
    rawCode: string,
    options?: { verifyOnlinePiece?: boolean }
  ): Promise<BarcodeLookupResult> => {
    const clean = normalizeScannedBarcode(rawCode);
    return findByBarcodeCode(clean);
  };

  // On-demand receipt lookup for 7-day Return & Exchange verification
  const lookupSaleLogsByReceiptAsync = async (receiptNumber: string): Promise<InventoryLog[]> => {
    const cleanRec = normalizeReceiptInput(receiptNumber);
    if (!cleanRec || cleanRec.length < 5) return [];

    return logsRef.current.filter(
      l =>
        l.type === 'SALE' &&
        normalizeReceiptCode(l.receipt_number || extractReceiptNumber(l.notes)) === cleanRec
    );
  };

  const ensureLogsLoadedForRange = async (_startIso: string): Promise<void> => {
    // All logs are stored locally in local template mode
  };
  ensureLogsLoadedForRangeRef.current = ensureLogsLoadedForRange;

  const ensureFullGeneralCustomerSalesLoaded = async (): Promise<void> => {
    // All general customer sales are stored locally in local template mode
  };

  const loadActivePiecesForVariant = async (variantId: string): Promise<StockPiece[]> => {
    const cleanId = variantId.trim();
    if (!cleanId) return [];
    return getActivePiecesForVariant(cleanId);
  };

  // ==========================================
  // CURSOR PAGINATION LOADERS (startAfter + limit(30))
  // ==========================================

  const loadMoreVariants = async (): Promise<number> => {
    if (!hasFirebaseSession || pagination.variants.isLoadingMore || !pagination.variants.hasMore) return 0;
    setCollectionPagination('variants', { isLoadingMore: true });
    try {
      const [varRes, prodRes] = await Promise.all([
        fetchVariantsPage({ pageSize: DEFAULT_PAGE_SIZE, cursor: paginationCursorsRef.current.variants }),
        pagination.products.hasMore
          ? fetchProductsPage({ pageSize: DEFAULT_PAGE_SIZE, cursor: paginationCursorsRef.current.products })
          : Promise.resolve(null),
      ]);
      paginationCursorsRef.current.variants = varRes.lastDoc;
      setCollectionPagination('variants', { hasMore: varRes.hasMore, isLoadingMore: false });
      if (varRes.items.length > 0) {
        setVariants(prev => mergeUniqueById(prev, varRes.items));
      }
      if (prodRes) {
        paginationCursorsRef.current.products = prodRes.lastDoc;
        setCollectionPagination('products', { hasMore: prodRes.hasMore });
        if (prodRes.items.length > 0) {
          setProducts(prev => mergeUniqueById(prev, prodRes.items));
        }
      }
      return varRes.items.length;
    } catch {
      setCollectionPagination('variants', { isLoadingMore: false });
      return 0;
    }
  };

  const loadMoreLogs = async (): Promise<number> => {
    return 0;
  };

  const loadMoreDues = async (): Promise<number> => {
    if (!hasFirebaseSession || pagination.dues.isLoadingMore || !pagination.dues.hasMore) return 0;
    setCollectionPagination('dues', { isLoadingMore: true });
    try {
      const res = await fetchDueRecordsPage({
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: paginationCursorsRef.current.dues,
      });
      paginationCursorsRef.current.dues = res.lastDoc;
      setCollectionPagination('dues', { hasMore: res.hasMore, isLoadingMore: false });
      if (res.items.length > 0) {
        setDues(prev => mergeUniqueById(prev, res.items));
      }
      return res.items.length;
    } catch {
      setCollectionPagination('dues', { isLoadingMore: false });
      return 0;
    }
  };

  const loadMoreDrawerTransactions = async (): Promise<number> => {
    if (!hasFirebaseSession || pagination.drawer.isLoadingMore || !pagination.drawer.hasMore) return 0;
    setCollectionPagination('drawer', { isLoadingMore: true });
    try {
      const res = await fetchDrawerTransactionsPage({
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: paginationCursorsRef.current.drawer,
      });
      paginationCursorsRef.current.drawer = res.lastDoc;
      setCollectionPagination('drawer', { hasMore: res.hasMore, isLoadingMore: false });
      if (res.items.length > 0) {
        setDrawerTransactions(prev => mergeUniqueById(prev, res.items));
      }
      return res.items.length;
    } catch {
      setCollectionPagination('drawer', { isLoadingMore: false });
      return 0;
    }
  };

  const loadMoreSpecialCustomers = async (): Promise<number> => {
    if (!hasFirebaseSession || pagination.specialCustomers.isLoadingMore || !pagination.specialCustomers.hasMore) return 0;
    setCollectionPagination('specialCustomers', { isLoadingMore: true });
    try {
      const res = await fetchSpecialCustomersPage({
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: paginationCursorsRef.current.specialCustomers,
      });
      paginationCursorsRef.current.specialCustomers = res.lastDoc;
      setCollectionPagination('specialCustomers', { hasMore: res.hasMore, isLoadingMore: false });
      if (res.items.length > 0) {
        setSpecialCustomers(prev => mergeUniqueById(prev, res.items));
      }
      return res.items.length;
    } catch {
      setCollectionPagination('specialCustomers', { isLoadingMore: false });
      return 0;
    }
  };

  const loadMoreGeneralSales = async (): Promise<number> => {
    if (!hasFirebaseSession || pagination.generalSales.isLoadingMore || !pagination.generalSales.hasMore) return 0;
    setCollectionPagination('generalSales', { isLoadingMore: true });
    try {
      const res = await fetchGeneralCustomerSalesPage({
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: paginationCursorsRef.current.generalSales,
      });
      paginationCursorsRef.current.generalSales = res.lastDoc;
      setCollectionPagination('generalSales', { hasMore: res.hasMore, isLoadingMore: false });
      generalSalesHydratedRef.current = !res.hasMore;
      if (res.items.length > 0) {
        setGeneralCustomerSales(prev => mergeUniqueById(prev, res.items));
      }
      return res.items.length;
    } catch {
      setCollectionPagination('generalSales', { isLoadingMore: false });
      return 0;
    }
  };

  const loadMoreDefectedItems = async (): Promise<number> => {
    if (!hasFirebaseSession || pagination.defected.isLoadingMore || !pagination.defected.hasMore) return 0;
    setCollectionPagination('defected', { isLoadingMore: true });
    try {
      const res = await fetchDefectedItemsPage({
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: paginationCursorsRef.current.defected,
      });
      paginationCursorsRef.current.defected = res.lastDoc;
      setCollectionPagination('defected', { hasMore: res.hasMore, isLoadingMore: false });
      if (res.items.length > 0) {
        setDefectedItems(prev => mergeUniqueById(prev, res.items));
      }
      return res.items.length;
    } catch {
      setCollectionPagination('defected', { isLoadingMore: false });
      return 0;
    }
  };

  const loadMoreStockPieces = async (): Promise<number> => {
    if (!hasFirebaseSession || pagination.stockPieces.isLoadingMore || !pagination.stockPieces.hasMore) return 0;
    setCollectionPagination('stockPieces', { isLoadingMore: true });
    try {
      const res = await fetchStockPiecesPage({
        pageSize: LIVE_STOCK_LIMIT,
        cursor: paginationCursorsRef.current.stockPieces,
      });
      paginationCursorsRef.current.stockPieces = res.lastDoc;
      setCollectionPagination('stockPieces', { hasMore: res.hasMore, isLoadingMore: false });
      if (res.items.length > 0) {
        res.items.forEach(p => {
          if (p.uid) usedPieceUidsRef.current.add(p.uid.trim().toUpperCase());
        });
        persistUsedUidsLocally();
        setStockPieces(prev => {
          const map = new Map(prev.map(p => [p.uid, p]));
          res.items.forEach(p => map.set(p.uid, p));
          return Array.from(map.values());
        });
      }
      return res.items.length;
    } catch {
      setCollectionPagination('stockPieces', { isLoadingMore: false });
      return 0;
    }
  };

  // ==========================================
  // INDEXED FIRESTORE SEARCH HELPERS (where + limit(20))
  // ==========================================

  const searchCatalogFirestore = async (queryTerm: string) => {
    const clean = queryTerm.trim();
    if (!clean || !hasFirebaseSession) return { products: [], variants: [] };
    const result = await searchCatalogByIndexedFields(clean);
    if (result.products.length > 0) {
      setProducts(prev => mergeUniqueById(prev, result.products));
    }
    if (result.variants.length > 0) {
      setVariants(prev => mergeUniqueById(prev, result.variants));
    }
    return result;
  };

  const searchDuesFirestore = async (queryTerm: string) => {
    const clean = queryTerm.trim();
    if (!clean || !hasFirebaseSession) return [];
    const results = await searchDuesByIndexedFields(clean);
    if (results.length > 0) {
      setDues(prev => mergeUniqueById(prev, results));
    }
    return results;
  };

  const searchCustomersFirestore = async (queryTerm: string) => {
    const clean = queryTerm.trim();
    if (!clean || !hasFirebaseSession) return { specialCustomers: [], generalSales: [] };
    const results = await searchCustomersByIndexedFields(clean);
    if (results.specialCustomers.length > 0) {
      setSpecialCustomers(prev => mergeUniqueById(prev, results.specialCustomers));
    }
    if (results.generalSales.length > 0) {
      setGeneralCustomerSales(prev => mergeUniqueById(prev, results.generalSales));
    }
    return results;
  };

  const searchDrawerFirestore = async (queryTerm: string) => {
    const clean = queryTerm.trim();
    if (!clean || !hasFirebaseSession) return [];
    const results = await searchDrawerByIndexedFields(clean);
    if (results.length > 0) {
      setDrawerTransactions(prev => mergeUniqueById(prev, results));
    }
    return results;
  };

  const searchDefectedFirestore = async (queryTerm: string) => {
    const clean = queryTerm.trim();
    if (!clean || !hasFirebaseSession) return [];
    const results = await searchDefectedByIndexedFields(clean);
    if (results.length > 0) {
      setDefectedItems(prev => mergeUniqueById(prev, results));
    }
    return results;
  };

  const searchLogsFirestore = async (queryTerm: string) => {
    const clean = queryTerm.trim();
    if (!clean || !hasFirebaseSession) return [];
    const results = await searchLogsByIndexedFields(clean);
    if (results.length > 0) {
      setLogs(prev => mergeUniqueById(prev, results));
    }
    return results;
  };

  const searchGlobalFirestore = async (queryTerm: string) => {
    const clean = queryTerm.trim();
    if (!clean || !hasFirebaseSession) {
      return {
        products: [],
        variants: [],
        dues: [],
        logs: [],
        specialCustomers: [],
        generalSales: [],
      };
    }
    const [catalogRes, duesRes, logsRes, customerRes] = await Promise.all([
      searchCatalogFirestore(clean),
      searchDuesFirestore(clean),
      searchLogsFirestore(clean),
      searchCustomersFirestore(clean),
    ]);
    return {
      products: catalogRes.products,
      variants: catalogRes.variants,
      dues: duesRes,
      logs: logsRes,
      specialCustomers: customerRes.specialCustomers,
      generalSales: customerRes.generalSales,
    };
  };

  // Add a Due Record (from POS Sale Popup or Manual বাকি খাতা Entry)
  const addDueRecord = (input: AddDueInput): DueRecord => {
    const nowIso = new Date().toISOString();
    const dueAmt = Math.max(0, Math.round(Number(input.due_amount_bdt) || 0));
    const totalBill = Math.max(dueAmt, Math.round(Number(input.total_bill_bdt) || dueAmt));
    const paidAmt = Math.max(0, totalBill - dueAmt);
    const receiptNo = input.receipt_number?.trim() || `REC-${Math.floor(100000 + Math.random() * 900000)}`;

    const newDue: DueRecord = {
      id: `due-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      receipt_number: receiptNo,
      customer_name: input.customer_name.trim() || 'Walk-in Customer',
      customer_phone: input.customer_phone?.trim() || '',
      variant_id: input.variant_id || '',
      sku: input.sku || '',
      product_name: input.product_name.trim() || 'Boutique Garment',
      quantity: Math.max(0.01, roundStockQuantity(Number(input.quantity) || 1, true)),
      ...(input.unit ? { unit: input.unit } : {}),
      total_bill_bdt: totalBill,
      discount_amount_bdt: Math.max(0, Math.round(Number(input.discount_amount_bdt) || 0)),
      paid_amount_bdt: paidAmt,
      due_amount_bdt: dueAmt,
      initial_due_bdt: dueAmt,
      payment_method: input.payment_method || 'CASH',
      status: dueAmt <= 0 ? 'PAID' : 'PENDING',
      notes: input.notes?.trim() || '',
      ...(input.items && input.items.length > 0 ? { items: input.items.slice(0, 100) } : {}),
      payments: [],
      recorded_role: isOwnerAdmin ? 'OWNER' : 'STAFF',
      recorded_by: isOwnerAdmin ? 'Store Owner' : 'Counter Staff',
      created_at: nowIso,
      updated_at: nowIso,
    };

    setDues(prev => [newDue, ...prev]);

    dispatchFirestoreMixedOps([
      { kind: 'set', col: 'due_records', id: newDue.id, data: newDue },
    ]);

    scheduleStatsRefresh('dues');
    return newDue;
  };

  // Unified Manual Due Entry from Due Tracker (বাকি খাতা)
  // - When a catalog variant is linked: validates stock, deducts stock via SALE log (reconciles piece UIDs, updates Dashboard & Analytics)
  // - Always syncs Customer Ledger (General History + matching Special Customer)
  // - When custom non-stock due has upfront paid amount > 0: logs verified Cash Drawer INCOME so cash isn't lost
  const createDueEntry = (input: AddDueInput): { success: boolean; message: string; due?: DueRecord } => {
    const dueAmt = Math.max(0, Math.round(Number(input.due_amount_bdt) || 0));
    const totalBill = Math.max(dueAmt, Math.round(Number(input.total_bill_bdt) || dueAmt));
    const paidAmt = Math.max(0, totalBill - dueAmt);
    const matchedVar = input.variant_id ? variants.find(v => v.id === input.variant_id) : undefined;
    const matchedProd = matchedVar ? products.find(p => p.id === matchedVar.product_id) : undefined;
    const isGauge = isGaugeParentCategory(matchedProd?.parent_category) || input.unit === 'GAUGE';
    const stockUnit = isGauge ? 'GAUGE' : matchedProd ? 'PIECE' : input.unit;
    const qty = Math.max(
      isGauge ? 0.01 : 1,
      roundStockQuantity(Number(input.quantity) || 1, isGauge)
    );
    const cleanName = input.customer_name.trim();
    const cleanPhone = (input.customer_phone || '').trim();
    if (!cleanName || totalBill <= 0 || dueAmt <= 0) {
      return { success: false, message: 'Customer name, bill total, and due amount are required.' };
    }

    const receiptNo = normalizeReceiptCode(input.receipt_number) || `REC-${Math.floor(100000 + Math.random() * 900000)}`;
    const customerRefStr = cleanPhone ? `${cleanPhone} · ${cleanName}` : cleanName;

    if (matchedVar) {
      if (qty > matchedVar.stock_quantity + 0.0001) {
        return {
          success: false,
          message: `Insufficient stock for ${matchedVar.sku}: only ${formatUnitQuantity(matchedVar.stock_quantity, stockUnit || 'PIECE', 'en')} available.`,
        };
      }
      const catalogGross = Math.round(matchedVar.price * qty);
      const impliedDiscount = Math.max(0, catalogGross - totalBill);
      const maxAllowedDisc = getMaxAllowedDiscountBDT(catalogGross, isOwnerAdmin);
      if (impliedDiscount > maxAllowedDisc) {
        return {
          success: false,
          message: `Discount cannot exceed ৳${maxAllowedDisc.toLocaleString()} catalog bill.`,
        };
      }
      const saleNote = `Due Ledger Sale #${receiptNo} · ${input.payment_method || 'CASH'} · Net: ৳${totalBill.toLocaleString()} · Paid: ৳${paidAmt.toLocaleString()} · Due: ৳${dueAmt.toLocaleString()} · Customer: ${customerRefStr}${input.notes ? ` · ${input.notes.trim()}` : ''}`;

      const stockRes = updateVariantStock(
        matchedVar.id,
        -qty,
        'SALE',
        saleNote,
        undefined,
        impliedDiscount > 0 ? impliedDiscount : undefined,
        false,
        {
          receiptNumber: receiptNo,
          paymentMethod: input.payment_method || 'CASH',
          paidAmountBDT: paidAmt,
          dueAmountBDT: dueAmt,
          customerRef: customerRefStr,
        }
      );
      if (!stockRes.success) {
        return { success: false, message: stockRes.message };
      }
    } else if (paidAmt > 0) {
      // Non-stock manual due with upfront advance payment: log cash received into Cash Drawer so Cash-in-Hand reconciles
      recordVerifiedDrawerTransaction(
        'INCOME',
        paidAmt,
        `Due Advance #${receiptNo} · ${cleanName} (${input.payment_method || 'CASH'})`,
        isOwnerAdmin ? 'Store Owner (Due Entry)' : 'Counter Staff (Due Entry)',
        'Due Advance'
      );
    }

    const createdDue = addDueRecord({
      ...input,
      receipt_number: receiptNo,
      customer_name: cleanName,
      customer_phone: cleanPhone,
      variant_id: matchedVar?.id,
      sku: matchedVar?.sku || input.sku,
      product_name: input.product_name.trim() || (matchedProd ? `${matchedProd.name} (${matchedVar?.size}${matchedVar?.color ? ` · ${matchedVar?.color}` : ''})` : 'Boutique Purchase'),
      quantity: qty,
      unit: stockUnit,
      total_bill_bdt: totalBill,
      paid_amount_bdt: paidAmt,
      due_amount_bdt: dueAmt,
      payment_method: input.payment_method || 'CASH',
    });

    // Keep Customer Ledger (General History + matching Special Customer) in sync
    recordCustomerSale({
      receipt_number: receiptNo,
      customer_ref: customerRefStr,
      customer_name: cleanName,
      customer_phone: cleanPhone,
      variant_id: matchedVar?.id,
      sku: matchedVar?.sku || 'CUSTOM-DUE',
      product_name: matchedProd ? matchedProd.name : createdDue.product_name,
      size: matchedVar?.size,
      color: matchedVar?.color,
      quantity: qty,
      unit: stockUnit,
      unit_price_bdt: matchedVar ? matchedVar.price : Math.round(totalBill / qty),
      discount_amount_bdt: matchedVar ? Math.max(0, Math.round(matchedVar.price * qty) - totalBill) : 0,
      total_bill_bdt: totalBill,
      paid_amount_bdt: paidAmt,
      due_amount_bdt: dueAmt,
      payment_method: input.payment_method || 'CASH',
    });

    return {
      success: true,
      message: `Due entry #${receiptNo} recorded and synced.`,
      due: createdDue,
    };
  };

  // Record a Partial or Full Payment Collection against a Due Record
  // Atomically syncs: Due Tracker + Special Customers + General Customer Sales
  // Note: Collected dues are NOT recorded in Cash Drawer; they add directly to অবশিষ্ট আয় (Remaining Income).
  const recordDuePayment = (
    dueId: string,
    amount: number,
    paymentMethod: PaymentMethod,
    notes?: string
  ): DueRecord | null => {
    const target = dues.find(d => d.id === dueId);
    if (!target || target.due_amount_bdt <= 0) return null;

    const cleanAmt = Math.min(Math.max(1, Math.round(Number(amount) || 0)), target.due_amount_bdt);
    const nowIso = new Date().toISOString();

    const paymentEntry: DuePaymentEntry = {
      id: `pay-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      amount: cleanAmt,
      payment_method: paymentMethod,
      notes: notes?.trim() || '',
      recorded_role: isOwnerAdmin ? 'OWNER' : 'STAFF',
      recorded_by: isOwnerAdmin ? 'Store Owner' : 'Counter Staff',
      paid_at: nowIso,
    };

    const newDueAmount = Math.max(0, target.due_amount_bdt - cleanAmt);
    const newPaidAmount = target.paid_amount_bdt + cleanAmt;
    const newStatus = newDueAmount === 0 ? 'PAID' : 'PARTIAL';

    const updatedDue: DueRecord = {
      ...target,
      paid_amount_bdt: newPaidAmount,
      due_amount_bdt: newDueAmount,
      status: newStatus,
      payments: [...(target.payments || []), paymentEntry],
      updated_at: nowIso,
    };

    setDues(prev => prev.map(d => (d.id === dueId ? updatedDue : d)));

    const targetReceiptNorm = normalizeReceiptCode(target.receipt_number);

    // 2. Keep any matching transaction in specialCustomers synced locally AND in Firestore
    if (targetReceiptNorm) {
      const updatedCustomerTxMap = new Map<string, SpecialCustomerTransaction[]>();
      specialCustomers.forEach(sc => {
        if (sc.transactions.some(t => normalizeReceiptCode(t.receipt_number) === targetReceiptNorm)) {
          updatedCustomerTxMap.set(
            sc.id,
            sc.transactions.map(t =>
              normalizeReceiptCode(t.receipt_number) === targetReceiptNorm
                ? { ...t, paid_amount_bdt: newPaidAmount, due_amount_bdt: newDueAmount }
                : t
            )
          );
        }
      });

      if (updatedCustomerTxMap.size > 0) {
        setSpecialCustomers(prev =>
          prev.map(sc => {
            const nextTxs = updatedCustomerTxMap.get(sc.id);
            if (!nextTxs) return sc;
            return {
              ...sc,
              updated_at: nowIso,
              transactions: nextTxs,
            };
          })
        );

        dispatchFirestoreMixedOps(
          Array.from(updatedCustomerTxMap.entries()).map(([scId, nextTxs]) => ({
            kind: 'update' as const,
            col: 'special_customers',
            id: scId,
            data: {
              transactions: nextTxs,
              updated_at: nowIso,
            },
          }))
        );
      }

      // 3. Keep any matching General Customer Sale record synced locally AND in Firestore
      const matchedGeneralSales = generalCustomerSales.filter(
        g => normalizeReceiptCode(g.receipt_number) === targetReceiptNorm
      );
      if (matchedGeneralSales.length > 0) {
        setGeneralCustomerSales(prev =>
          prev.map(g =>
            normalizeReceiptCode(g.receipt_number) === targetReceiptNorm
              ? { ...g, paid_amount_bdt: newPaidAmount, due_amount_bdt: newDueAmount }
              : g
          )
        );
        dispatchFirestoreMixedOps(
          matchedGeneralSales.map(g => ({
            kind: 'update' as const,
            col: 'general_customer_sales',
            id: g.id,
            data: {
              paid_amount_bdt: newPaidAmount,
              due_amount_bdt: newDueAmount,
              updated_at: nowIso,
            },
          }))
        );
      }
    }

    dispatchFirestoreMixedOps([
      {
        kind: 'update',
        col: 'due_records',
        id: dueId,
        data: buildStaffDuePaymentPatch(updatedDue) as Record<string, unknown>,
      },
    ]);

    scheduleStatsRefresh('dues');
    return updatedDue;
  };

  const deleteDueRecord = (dueId: string) => {
    if (!isOwnerAdmin) return;
    const target = dues.find(d => d.id === dueId);
    const nowIso = new Date().toISOString();
    setDues(prev => prev.filter(d => d.id !== dueId));

    // Reconcile matching customer ledgers AND SALE InventoryLogs so deleted/cleared dues stay coherent with অবশিষ্ট আয় & Audit Trail
    const reconciled = reconcileDueDeletion({
      deletedDue: target,
      logs,
      specialCustomers,
      generalCustomerSales,
      nowIso,
    });

    const deleteOps: Array<
      | { kind: 'update'; col: string; id: string; data: Record<string, unknown> }
      | { kind: 'delete'; col: string; id: string }
    > = [];

    if (reconciled.changedSpecialCustomers.length > 0) {
      setSpecialCustomers(reconciled.updatedSpecialCustomers);
      reconciled.changedSpecialCustomers.forEach(sc => {
        deleteOps.push({
          kind: 'update',
          col: 'special_customers',
          id: sc.id,
          data: {
            transactions: sc.transactions,
            updated_at: nowIso,
          },
        });
      });
    }

    if (reconciled.changedGeneralSales.length > 0) {
      setGeneralCustomerSales(reconciled.updatedGeneralSales);
      reconciled.changedGeneralSales.forEach(g => {
        deleteOps.push({
          kind: 'update',
          col: 'general_customer_sales',
          id: g.id,
          data: {
            paid_amount_bdt: g.paid_amount_bdt,
            due_amount_bdt: g.due_amount_bdt,
            updated_at: nowIso,
          },
        });
      });
    }

    if (reconciled.changedLogs.length > 0) {
      setLogs(reconciled.updatedLogs);
      reconciled.changedLogs.forEach(updatedLog => {
        deleteOps.push({
          kind: 'update',
          col: 'inventory_logs',
          id: updatedLog.id,
          data: {
            paid_amount_bdt: updatedLog.paid_amount_bdt,
            due_amount_bdt: updatedLog.due_amount_bdt,
          },
        });
      });
    }

    deleteOps.push({ kind: 'delete', col: 'due_records', id: dueId });
    dispatchFirestoreMixedOps(deleteOps);
    scheduleStatsRefresh('dues');
  };

  // Owner-only edit of customer name / phone on a Due Record
  const updateDueCustomerInfo = (
    dueId: string,
    updates: { customer_name: string; customer_phone: string }
  ): boolean => {
    const patch = buildDueCustomerContactPatch({
      isOwnerAdmin,
      customerName: updates.customer_name,
      customerPhone: updates.customer_phone,
    });
    if (!patch.allowed) return false;

    const target = dues.find(d => d.id === dueId);
    if (!target) return false;

    setDues(prev =>
      prev.map(d =>
        d.id === dueId
          ? {
              ...d,
              customer_name: patch.customer_name,
              customer_phone: patch.customer_phone,
              updated_at: patch.updated_at,
            }
          : d
      )
    );

    dispatchFirestoreMixedOps([
      {
        kind: 'update',
        col: 'due_records',
        id: dueId,
        data: {
          customer_name: patch.customer_name,
          customer_phone: patch.customer_phone,
          updated_at: patch.updated_at,
        },
      },
    ]);

    return true;
  };

  // Internal helper for verified system drawer entries (e.g. verified 7-day product return refund)
  const recordVerifiedDrawerTransaction = (
    type: DrawerTransactionType,
    amountBdt: number,
    notes?: string,
    recordedBy?: string,
    category?: string
  ): DrawerTransaction => {
    const cleanAmt = Math.max(1, Math.round(Number(amountBdt) || 0));
    const trimmedNotes = notes?.trim() || '';
    const safeNotes =
      trimmedNotes.length > 0
        ? trimmedNotes
        : type === 'EXPENSE'
          ? 'Shop Expense'
          : 'Shop Cash Income';
    const safeCategory =
      category && category.trim().length > 0 ? category.trim() : 'General';
    const newTx: DrawerTransaction = {
      id: `drw-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      type,
      amount_bdt: cleanAmt,
      notes: safeNotes,
      recorded_by: recordedBy?.trim() || (isOwnerAdmin ? 'Store Owner' : 'Counter Staff'),
      recorded_role: isOwnerAdmin ? 'OWNER' : 'STAFF',
      category: safeCategory,
      created_at: new Date().toISOString(),
    };

    setDrawerTransactions(prev => [newTx, ...prev]);

    dispatchFirestoreMixedOps([
      { kind: 'set', col: 'drawer_transactions', id: newTx.id, data: newTx },
    ]);

    scheduleStatsRefresh('drawer');
    return newTx;
  };

  // Add a Shop Cash Drawer Transaction (Expense or Income) with Staff Guard
  const addDrawerTransaction = (
    type: DrawerTransactionType,
    amountBdt: number,
    notes?: string,
    recordedBy?: string,
    category?: string
  ): DrawerTransaction => {
    const check = validateCashDrawerEntry({
      isOwnerAdmin,
      type,
      amountBDT: amountBdt,
      category,
      notes,
    });
    if (!check.valid) {
      throw new Error(`Cash drawer entry blocked: ${check.errorCode}`);
    }
    return recordVerifiedDrawerTransaction(type, amountBdt, notes, recordedBy, category);
  };

  const addDrawerCategory = (name: string) => {
    if (!isOwnerAdmin) return;
    const clean = name.trim();
    if (!clean) return;
    const normalized = clean.replace(/\s+/g, ' ').toLowerCase();
    if (
      normalized === 'due collection' ||
      normalized === 'বাকি আদায়' ||
      normalized === 'বকেয়া আদায়'
    ) {
      return;
    }
    if (drawerCategories.some(c => c.toLowerCase() === clean.toLowerCase())) return;
    const nextCategories = [...drawerCategories, clean];
    setDrawerCategories(nextCategories);
    dispatchFirestoreMixedOps([
      {
        kind: 'set',
        col: 'settings',
        id: 'drawer_categories',
        data: { categories: nextCategories, updated_at: new Date().toISOString() },
        merge: true,
      },
    ]);
  };

  const deleteDrawerCategory = (name: string) => {
    if (!isOwnerAdmin) return;
    const nextCategories = drawerCategories.filter(c => c !== name);
    setDrawerCategories(nextCategories);
    dispatchFirestoreMixedOps([
      {
        kind: 'set',
        col: 'settings',
        id: 'drawer_categories',
        data: { categories: nextCategories, updated_at: new Date().toISOString() },
        merge: true,
      },
    ]);
  };

  const persistAvailableSizes = (nextSizes: string[]) => {
    const bounded = normalizeSizesList(nextSizes).slice(0, 100);
    setAvailableSizes(bounded);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.setItem(STORAGE_KEY_AVAILABLE_SIZES, JSON.stringify(bounded));
      }
    } catch {
      // ignore quota errors
    }
    dispatchFirestoreMixedOps([
      {
        kind: 'set',
        col: 'settings',
        id: 'custom_sizes',
        data: { sizes: bounded, is_full_list: true, updated_at: new Date().toISOString() },
      },
    ]);
  };

  const addCustomSizes = (sizes: string[]) => {
    if (!isOwnerAdmin && !isStaff) return;
    const nextSizes = normalizeSizesList([...availableSizes, ...sizes]).slice(0, 100);
    const unchanged =
      nextSizes.length === availableSizes.length &&
      nextSizes.every((s, idx) => s === availableSizes[idx]);
    if (unchanged) return;
    persistAvailableSizes(nextSizes);
  };

  const renameSize = (
    oldSize: string,
    newSize: string
  ): { success: boolean; reason?: 'empty' | 'too_long' | 'duplicate' | 'not_found'; formatted?: string } => {
    if (!isOwnerAdmin && !isStaff) {
      return { success: false, reason: 'not_found' };
    }
    const result = renameSizeInList(availableSizes, oldSize, newSize);
    if (!result.success) {
      return { success: false, reason: result.reason };
    }
    persistAvailableSizes(result.nextSizes);
    return { success: true, formatted: result.formatted };
  };

  const deleteSize = (size: string) => {
    if (!isOwnerAdmin && !isStaff) return;
    const nextSizes = deleteSizeFromList(availableSizes, size);
    const unchanged =
      nextSizes.length === availableSizes.length &&
      nextSizes.every((s, idx) => s === availableSizes[idx]);
    if (unchanged) return;
    persistAvailableSizes(nextSizes);
  };

  const restoreDefaultSizes = () => {
    if (!isOwnerAdmin && !isStaff) return;
    const nextSizes = mergeAvailableSizes(STANDARD_SIZES, availableSizes).slice(0, 100);
    persistAvailableSizes(nextSizes);
  };

  // Delete a Shop Cash Drawer Transaction — Strictly Owner Admin only
  const deleteDrawerTransaction = (id: string) => {
    if (!isOwnerAdmin) return;
    setDrawerTransactions(prev => prev.filter(tx => tx.id !== id));
    dispatchFirestoreMixedOps([
      { kind: 'delete', col: 'drawer_transactions', id },
    ]);
    scheduleStatsRefresh('drawer');
  };

  // Create a new Special Customer (বিশেষ কাস্টমার) — supports atomic initialTransactions for VIP promotion
  const addSpecialCustomer = (input: {
    name: string;
    phone: string;
    address?: string;
    notes?: string;
    initialTransactions?: SpecialCustomerTransaction[];
  }): SpecialCustomer => {
    const nowIso = new Date().toISOString();
    const newCustomer: SpecialCustomer = {
      id: `sc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: input.name.trim() || 'বিশেষ কাস্টমার',
      phone: input.phone.trim(),
      address: input.address?.trim() || '',
      notes: input.notes?.trim() || '',
      transactions: Array.isArray(input.initialTransactions) ? input.initialTransactions : [],
      created_at: nowIso,
      updated_at: nowIso,
    };

    setSpecialCustomers(prev => [newCustomer, ...prev]);
    dispatchFirestoreMixedOps([
      { kind: 'set', col: 'special_customers', id: newCustomer.id, data: newCustomer },
    ]);
    scheduleStatsRefresh('customers');
    return newCustomer;
  };

  // Update basic info of a Special Customer — Strictly Owner Admin only
  // Also propagates name/phone changes to any linked Due Records so ledgers never drift out of sync
  const updateSpecialCustomer = (id: string, updates: { name?: string; phone?: string; address?: string; notes?: string }) => {
    if (!isOwnerAdmin) return;
    const target = specialCustomers.find(sc => sc.id === id);
    if (!target) return;

    const nowIso = new Date().toISOString();
    const nextName = updates.name !== undefined ? updates.name.trim() || target.name : target.name;
    const nextPhone = updates.phone !== undefined ? updates.phone.trim() : target.phone;
    const nextAddress = updates.address !== undefined ? updates.address.trim() : target.address;
    const nextNotes = updates.notes !== undefined ? updates.notes.trim() : target.notes;

    const updated: SpecialCustomer = {
      ...target,
      name: nextName,
      phone: nextPhone,
      address: nextAddress,
      notes: nextNotes,
      updated_at: nowIso,
    };

    setSpecialCustomers(prev => prev.map(sc => (sc.id === id ? updated : sc)));

    const updateOps: Array<
      | { kind: 'set'; col: string; id: string; data: unknown }
      | { kind: 'update'; col: string; id: string; data: Record<string, unknown> }
    > = [{ kind: 'set', col: 'special_customers', id, data: updated }];

    // Propagate name / phone edits to any linked DueRecords
    if (nextName !== target.name || nextPhone !== target.phone) {
      const oldPhoneNorm = normalizePhoneDigits(target.phone);
      const oldNameNorm = target.name.trim().toLowerCase();
      const targetReceipts = new Set(
        (target.transactions || []).map(t => normalizeReceiptCode(t.receipt_number)).filter(Boolean)
      );

      const matchedDues = dues.filter(d => {
        const dPhoneNorm = normalizePhoneDigits(d.customer_phone);
        const dNameNorm = d.customer_name.trim().toLowerCase();
        const dRecNorm = normalizeReceiptCode(d.receipt_number);
        return (
          (oldPhoneNorm.length >= 10 && dPhoneNorm === oldPhoneNorm) ||
          (oldNameNorm.length > 0 && dNameNorm === oldNameNorm) ||
          (dRecNorm.length > 0 && targetReceipts.has(dRecNorm))
        );
      });

      if (matchedDues.length > 0) {
        const matchedIds = new Set(matchedDues.map(d => d.id));
        setDues(prev =>
          prev.map(d =>
            matchedIds.has(d.id)
              ? { ...d, customer_name: nextName, customer_phone: nextPhone, updated_at: nowIso }
              : d
          )
        );
        matchedDues.forEach(d => {
          updateOps.push({
            kind: 'update',
            col: 'due_records',
            id: d.id,
            data: {
              customer_name: nextName,
              customer_phone: nextPhone,
              updated_at: nowIso,
            },
          });
        });
      }
    }

    dispatchFirestoreMixedOps(updateOps);
  };

  // Delete a Special Customer — Strictly Owner Admin only
  const deleteSpecialCustomer = (id: string) => {
    if (!isOwnerAdmin) return;
    setSpecialCustomers(prev => prev.filter(sc => sc.id !== id));
    dispatchFirestoreMixedOps([
      { kind: 'delete', col: 'special_customers', id },
    ]);
  };

  // Add a transaction directly to a Special Customer
  // When options.syncStockAndCash is true (direct entries from Customer Ledger), also deducts
  // catalog stock + logs SALE + records general sale (if catalog variant linked), or logs Cash Drawer INCOME (if custom non-stock payment)
  const addSpecialCustomerTransaction = (
    customerId: string,
    txInput: Omit<SpecialCustomerTransaction, 'id' | 'created_at'>,
    options?: { syncStockAndCash?: boolean }
  ): SpecialCustomerTransaction | null => {
    const target = specialCustomers.find(sc => sc.id === customerId);
    if (!target) return null;

    const matchedVarForTx = txInput.variant_id
      ? variants.find(v => v.id === txInput.variant_id)
      : undefined;
    const matchedProdForTx = matchedVarForTx
      ? products.find(p => p.id === matchedVarForTx.product_id)
      : undefined;
    const isGauge = isGaugeParentCategory(matchedProdForTx?.parent_category) || txInput.unit === 'GAUGE';
    const stockUnit = isGauge ? 'GAUGE' : matchedProdForTx ? 'PIECE' : txInput.unit;

    const cleanQty = Math.max(
      isGauge ? 0.01 : 1,
      roundStockQuantity(txInput.quantity || 1, isGauge)
    );
    const cleanBill = Math.max(0, Math.round(txInput.total_bill_bdt || 0));
    const cleanPaid = Math.min(cleanBill, Math.max(0, Math.round(txInput.paid_amount_bdt || 0)));
    const cleanDue = Math.max(0, cleanBill - cleanPaid);
    const cleanDiscount = Math.max(0, Math.round(txInput.discount_amount_bdt || 0));
    const nowIso = new Date().toISOString();
    const customerRef = target.phone ? `${target.name} (${target.phone})` : target.name;

    const computedDiscount = matchedVarForTx && options?.syncStockAndCash
      ? Math.max(cleanDiscount, Math.max(0, Math.round(matchedVarForTx.price * cleanQty) - cleanBill))
      : cleanDiscount;

    if (options?.syncStockAndCash) {
      if (txInput.variant_id) {
        const matchedVar = matchedVarForTx;
        if (!matchedVar || matchedVar.stock_quantity + 0.0001 < cleanQty) {
          return null;
        }
        const catalogGross = Math.round(matchedVar.price * cleanQty);
        const maxAllowedDisc = getMaxAllowedDiscountBDT(catalogGross, isOwnerAdmin);
        if (computedDiscount > maxAllowedDisc) {
          return null;
        }
        const matchedProd = matchedProdForTx;
        const methodLabel =
          txInput.payment_method === 'BKASH'
            ? 'bKash/Nagad'
            : txInput.payment_method === 'CARD'
              ? 'Online/Card'
              : 'Cash';
        const saleNote = [
          `VIP Ledger Sale · Receipt #${txInput.receipt_number}`,
          `Payment: ${methodLabel}`,
          `Customer: ${customerRef}`,
          computedDiscount > 0 ? `Discount: -৳${computedDiscount}` : null,
          cleanDue > 0 ? `Paid: ৳${cleanPaid} · Due: ৳${cleanDue}` : null,
          txInput.notes ? txInput.notes : null,
        ]
          .filter(Boolean)
          .join(' · ');

        const stockRes = updateVariantStock(
          matchedVar.id,
          -cleanQty,
          'SALE',
          saleNote,
          undefined,
          computedDiscount > 0 ? computedDiscount : undefined,
          false,
          {
            receiptNumber: txInput.receipt_number,
            paymentMethod: txInput.payment_method,
            paidAmountBDT: cleanPaid,
            dueAmountBDT: cleanDue,
            customerRef,
          }
        );
        if (!stockRes.success) {
          return null;
        }

        // Mirror into General Customer Sales so audit trail & customer history stay unified
        const generalSaleRec: GeneralCustomerSaleRecord = {
          id: `gcs-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          receipt_number: txInput.receipt_number,
          customer_ref: customerRef,
          customer_name: target.name,
          customer_phone: target.phone,
          variant_id: matchedVar.id,
          sku: matchedVar.sku,
          product_name: matchedProd?.name || txInput.product_name,
          size: matchedVar.size,
          color: matchedVar.color,
          quantity: cleanQty,
          ...(stockUnit ? { unit: stockUnit } : {}),
          unit_price_bdt: matchedVar.price,
          discount_amount_bdt: computedDiscount,
          total_bill_bdt: cleanBill,
          paid_amount_bdt: cleanPaid,
          due_amount_bdt: cleanDue,
          payment_method: txInput.payment_method,
          created_at: nowIso,
        };
        setGeneralCustomerSales(prev => [generalSaleRec, ...prev]);
        dispatchFirestoreMixedOps([
          { kind: 'set', col: 'general_customer_sales', id: generalSaleRec.id, data: generalSaleRec },
        ]);
      } else if (cleanPaid > 0) {
        // Custom non-catalog VIP transaction: log received cash into Cash Drawer as verified INCOME
        const methodLabel =
          txInput.payment_method === 'BKASH'
            ? 'bKash/Nagad'
            : txInput.payment_method === 'CARD'
              ? 'Online/Card'
              : 'Cash';
        recordVerifiedDrawerTransaction(
          'INCOME',
          cleanPaid,
          `VIP Sale #${txInput.receipt_number} · ${target.name} · ${txInput.product_name} (${methodLabel})`,
          isOwnerAdmin ? 'Store Owner (Customer Ledger)' : 'Counter Staff (Customer Ledger)',
          'VIP Customer Payment'
        );
      }
    }

    const newTx: SpecialCustomerTransaction = {
      ...txInput,
      quantity: cleanQty,
      ...(stockUnit ? { unit: stockUnit } : {}),
      total_bill_bdt: cleanBill,
      discount_amount_bdt: computedDiscount,
      paid_amount_bdt: cleanPaid,
      due_amount_bdt: cleanDue,
      id: `sctx-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      created_at: nowIso,
    };

    const updatedCustomer: SpecialCustomer = {
      ...target,
      transactions: [newTx, ...(target.transactions || [])],
      updated_at: nowIso,
    };

    setSpecialCustomers(prev => prev.map(sc => (sc.id === customerId ? updatedCustomer : sc)));

    // If this transaction has a due amount > 0, also sync it to বাকি খাতা (dues) if not already there
    const targetRecNorm = normalizeReceiptCode(newTx.receipt_number);
    if (
      newTx.due_amount_bdt > 0 &&
      !dues.some(d => normalizeReceiptCode(d.receipt_number) === targetRecNorm)
    ) {
      addDueRecord({
        receipt_number: newTx.receipt_number,
        customer_name: target.name,
        customer_phone: target.phone,
        variant_id: newTx.variant_id,
        sku: newTx.sku,
        product_name: newTx.product_name,
        quantity: newTx.quantity,
        unit: newTx.unit,
        total_bill_bdt: newTx.total_bill_bdt,
        discount_amount_bdt: newTx.discount_amount_bdt || 0,
        paid_amount_bdt: newTx.paid_amount_bdt,
        due_amount_bdt: newTx.due_amount_bdt,
        payment_method: newTx.payment_method,
        notes: newTx.notes || `Special Customer Ledger Sale (${target.name})`,
      });
    }

    dispatchFirestoreMixedOps([
      {
        kind: 'update',
        col: 'special_customers',
        id: customerId,
        data: {
          transactions: updatedCustomer.transactions,
          updated_at: nowIso,
        },
      },
    ]);

    return newTx;
  };

  // Record a sale from SaleConfirmationModal whenever customerRef has input (or when linked to a Special Customer)
  const recordCustomerSale = (
    params: Omit<GeneralCustomerSaleRecord, 'id' | 'created_at'> & { specialCustomerId?: string }
  ) => {
    const cleanRef = (params.customer_ref || '').trim();
    const nowIso = new Date().toISOString();

    if (cleanRef.length > 0) {
      const phoneMatch = cleanRef.match(/(?:\+?88)?01[3-9]\d{2}[-\s]?\d{6}/);
      const extractedPhone = params.customer_phone || (phoneMatch ? phoneMatch[0] : '');
      const extractedName =
        params.customer_name ||
        cleanRef
          .replace(extractedPhone, '')
          .replace(/^[\s·,()-]+|[\s·,()-]+$/g, '') ||
        cleanRef;

      const newRecord: GeneralCustomerSaleRecord = {
        id: `gcs-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        receipt_number: params.receipt_number,
        customer_ref: cleanRef,
        customer_name: extractedName,
        customer_phone: extractedPhone,
        variant_id: params.variant_id,
        sku: params.sku,
        product_name: params.product_name,
        size: params.size,
        color: params.color,
        quantity: params.quantity,
        ...(params.unit ? { unit: params.unit } : {}),
        unit_price_bdt: params.unit_price_bdt,
        discount_amount_bdt: params.discount_amount_bdt || 0,
        total_bill_bdt: params.total_bill_bdt,
        paid_amount_bdt: params.paid_amount_bdt,
        due_amount_bdt: params.due_amount_bdt,
        payment_method: params.payment_method,
        ...(params.items && params.items.length > 0 ? { items: params.items.slice(0, 100) } : {}),
        created_at: nowIso,
      };

      setGeneralCustomerSales(prev => [newRecord, ...prev]);

      const customerSyncOps: Array<
        | { kind: 'set'; col: string; id: string; data: unknown }
        | { kind: 'update'; col: string; id: string; data: Record<string, unknown> }
      > = [{ kind: 'set', col: 'general_customer_sales', id: newRecord.id, data: newRecord }];

      // Check if this sale matches a Special Customer by ID, phone digits, or name
      // Compute outside setState so Firestore side effects stay pure and never double-fire in StrictMode
      const refDigits = normalizePhoneDigits(extractedPhone || cleanRef);
      const targetRecNorm = normalizeReceiptCode(params.receipt_number);
      const updatedScMap = new Map<string, SpecialCustomer>();

      specialCustomers.forEach(sc => {
        const scDigits = normalizePhoneDigits(sc.phone || '');
        const isIdMatch = Boolean(params.specialCustomerId && sc.id === params.specialCustomerId);
        const isPhoneMatch = refDigits.length >= 10 && scDigits.length >= 10 && refDigits === scDigits;
        const isNameMatch =
          sc.name.trim().toLowerCase() === cleanRef.toLowerCase() ||
          sc.name.trim().toLowerCase() === extractedName.toLowerCase();

        if (!isIdMatch && !isPhoneMatch && !isNameMatch) return;
        if ((sc.transactions || []).some(t => normalizeReceiptCode(t.receipt_number) === targetRecNorm)) return;

        const newTx: SpecialCustomerTransaction = {
          id: `sctx-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          receipt_number: params.receipt_number,
          variant_id: params.variant_id,
          sku: params.sku,
          product_name: `${params.product_name}${params.size || params.color ? ` (${[params.size, params.color].filter(Boolean).join(' · ')})` : ''}`,
          quantity: params.quantity,
          ...(params.unit ? { unit: params.unit } : {}),
          total_bill_bdt: params.total_bill_bdt,
          discount_amount_bdt: params.discount_amount_bdt || 0,
          paid_amount_bdt: params.paid_amount_bdt,
          due_amount_bdt: params.due_amount_bdt,
          payment_method: params.payment_method,
          notes: `POS Sale #${params.receipt_number} (${cleanRef})`,
          ...(params.items && params.items.length > 0 ? { items: params.items.slice(0, 100) } : {}),
          created_at: nowIso,
        };

        updatedScMap.set(sc.id, {
          ...sc,
          transactions: [newTx, ...(sc.transactions || [])],
          updated_at: nowIso,
        });
      });

      if (updatedScMap.size > 0) {
        setSpecialCustomers(prev => prev.map(sc => updatedScMap.get(sc.id) || sc));
        updatedScMap.forEach((updatedSc, scId) => {
          customerSyncOps.push({
            kind: 'update',
            col: 'special_customers',
            id: scId,
            data: {
              transactions: updatedSc.transactions,
              updated_at: nowIso,
            },
          });
        });
      }
      dispatchFirestoreMixedOps(customerSyncOps);
      scheduleStatsRefresh('customers');
    }
  };

  const deleteGeneralCustomerSale = (id: string) => {
    if (!isOwnerAdmin) return;
    setGeneralCustomerSales(prev => prev.filter(r => r.id !== id));
    dispatchFirestoreMixedOps([
      { kind: 'delete', col: 'general_customer_sales', id },
    ]);
    scheduleStatsRefresh('customers');
  };

  // Owner-only edit of customer name / phone on a General Customer Sale record
  const updateGeneralCustomerSaleInfo = (
    saleId: string,
    updates: { customer_name: string; customer_phone: string }
  ): boolean => {
    const patch = buildGeneralSaleCustomerContactPatch({
      isOwnerAdmin,
      customerName: updates.customer_name,
      customerPhone: updates.customer_phone,
    });
    if (!patch.allowed) return false;

    const target = generalCustomerSales.find(s => s.id === saleId);
    if (!target) return false;

    setGeneralCustomerSales(prev =>
      prev.map(s =>
        s.id === saleId
          ? {
              ...s,
              customer_name: patch.customer_name,
              customer_phone: patch.customer_phone,
              customer_ref: patch.customer_ref,
            }
          : s
      )
    );

    dispatchFirestoreMixedOps([
      {
        kind: 'update',
        col: 'general_customer_sales',
        id: saleId,
        data: {
          customer_name: patch.customer_name,
          customer_phone: patch.customer_phone,
          customer_ref: patch.customer_ref,
          updated_at: patch.updated_at,
        },
      },
    ]);

    return true;
  };

  const retainCustomerPhoneNumbers = (
    entries: Array<{
      phone: string;
      dueIds?: string[];
      specialCustomerIds?: string[];
      generalSaleIds?: string[];
    }>
  ): { updatedDueCount: number; updatedSpecialCount: number; updatedGeneralCount: number } => {
    const duePhoneMap = new Map<string, string>();
    const specialPhoneMap = new Map<string, string>();
    const generalPhoneMap = new Map<string, string>();

    for (const entry of entries || []) {
      const cleanPhone = normalizeSmsPhoneInput(entry.phone);
      if (!cleanPhone) continue;
      (entry.dueIds || []).forEach(id => {
        if (id) duePhoneMap.set(id, cleanPhone);
      });
      (entry.specialCustomerIds || []).forEach(id => {
        if (id) specialPhoneMap.set(id, cleanPhone);
      });
      (entry.generalSaleIds || []).forEach(id => {
        if (id) generalPhoneMap.set(id, cleanPhone);
      });
    }

    const nowIso = new Date().toISOString();
    let updatedDueCount = 0;
    let updatedSpecialCount = 0;
    let updatedGeneralCount = 0;

    const phoneOps: Array<{ kind: 'update'; col: string; id: string; data: Record<string, unknown> }> = [];

    if (duePhoneMap.size > 0) {
      setDues(prev =>
        prev.map(d => {
          const nextPhone = duePhoneMap.get(d.id);
          if (!nextPhone) return d;
          return { ...d, customer_phone: nextPhone, updated_at: nowIso };
        })
      );
      duePhoneMap.forEach((nextPhone, dueId) => {
        updatedDueCount += 1;
        phoneOps.push({
          kind: 'update',
          col: 'due_records',
          id: dueId,
          data: buildStaffDuePhonePatch(nextPhone, nowIso) as Record<string, unknown>,
        });
      });
    }

    if (isOwnerAdmin && specialPhoneMap.size > 0) {
      setSpecialCustomers(prev =>
        prev.map(sc => {
          const nextPhone = specialPhoneMap.get(sc.id);
          if (!nextPhone) return sc;
          return { ...sc, phone: nextPhone, updated_at: nowIso };
        })
      );
      specialPhoneMap.forEach((nextPhone, scId) => {
        updatedSpecialCount += 1;
        phoneOps.push({
          kind: 'update',
          col: 'special_customers',
          id: scId,
          data: {
            phone: nextPhone,
            updated_at: nowIso,
          },
        });
      });
    }

    if (isOwnerAdmin && generalPhoneMap.size > 0) {
      const targetSales = generalCustomerSales.filter(gs => generalPhoneMap.has(gs.id));
      const nextRefById = new Map<string, string>();
      targetSales.forEach(gs => {
        const nextPhone = generalPhoneMap.get(gs.id)!;
        const baseName = (gs.customer_name || gs.customer_ref || '').trim();
        const nextRef = baseName ? `${nextPhone} · ${baseName}` : nextPhone;
        nextRefById.set(gs.id, nextRef);
      });

      setGeneralCustomerSales(prev =>
        prev.map(gs => {
          const nextPhone = generalPhoneMap.get(gs.id);
          if (!nextPhone) return gs;
          const nextRef = nextRefById.get(gs.id) || nextPhone;
          return {
            ...gs,
            customer_phone: nextPhone,
            customer_ref: nextRef,
          };
        })
      );

      generalPhoneMap.forEach((nextPhone, gsId) => {
        updatedGeneralCount += 1;
        const nextRef = nextRefById.get(gsId) || nextPhone;
        phoneOps.push({
          kind: 'update',
          col: 'general_customer_sales',
          id: gsId,
          data: {
            customer_phone: nextPhone,
            customer_ref: nextRef,
            updated_at: nowIso,
          },
        });
      });
    }

    if (phoneOps.length > 0) {
      dispatchFirestoreMixedOps(phoneOps);
    }

    return { updatedDueCount, updatedSpecialCount, updatedGeneralCount };
  };

  const clearAllStoreData = async (): Promise<{
    success: boolean;
    deletedDocs: number;
    error?: string;
  }> => {
    if (!isOwnerAdminRef.current) {
      return { success: false, deletedDocs: 0, error: 'Owner authorization required.' };
    }
    try {
      resetInMemoryStoreState({ keepOutbox: false });
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          localStorage.setItem(STORAGE_KEY_FRESH_WIPE_LOCAL, '1');
          localStorage.setItem(STORAGE_KEY_FRESH_WIPE_DB, '1');
        }
      } catch {}
      return { success: true, deletedDocs: 0 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to clear store data.';
      return { success: false, deletedDocs: 0, error: msg };
    }
  };

  const resetToDefaultData = () => {
    if (!isOwnerAdmin) return;
    resetInMemoryStoreState();
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        localStorage.removeItem(STORAGE_KEY_FRESH_WIPE_LOCAL);
        localStorage.removeItem(STORAGE_KEY_FRESH_WIPE_DB);
      }
    } catch {}
    setCategories(INITIAL_CATEGORIES);
    setProducts(INITIAL_PRODUCTS);
    setVariants(INITIAL_VARIANTS);
    setLogs(INITIAL_LOGS);
    setDues(INITIAL_DUES);
    setDrawerTransactions(INITIAL_DRAWER_TRANSACTIONS);
    setSpecialCustomers(INITIAL_SPECIAL_CUSTOMERS);
    setGeneralCustomerSales(INITIAL_GENERAL_CUSTOMER_SALES);
    setDefectedItems(INITIAL_DEFECTED_ITEMS);
    hasHydratedStoreRef.current = true;
  };

  const importDataJson = (jsonString: string): boolean => {
    if (!isOwnerAdmin) return false;
    try {
      const validation = validateAndSanitizeImportPayload(jsonString);
      if (!validation.valid) {
        console.warn('Rejected invalid backup import payload:', validation.error);
        return false;
      }

      const data = validation.data;
      setCategories(data.categories as Category[]);
      setProducts(data.products as Product[]);
      setVariants(data.variants as Variant[]);
      if (data.logs) setLogs(data.logs as InventoryLog[]);
      if (data.stockPieces && data.stockPieces.length > 0) {
        setStockPieces(data.stockPieces as StockPiece[]);
        data.stockPieces.forEach((p) => {
          if (p?.uid) usedPieceUidsRef.current.add(p.uid.toUpperCase());
        });
        persistUsedUidsLocally();
      } else if (data.stockPieces) {
        setStockPieces([]);
      }
      if (data.dues) setDues(data.dues as DueRecord[]);
      if (data.drawerTransactions) setDrawerTransactions(data.drawerTransactions as DrawerTransaction[]);
      if (data.specialCustomers) setSpecialCustomers(data.specialCustomers as SpecialCustomer[]);
      if (data.generalCustomerSales) setGeneralCustomerSales(data.generalCustomerSales as GeneralCustomerSaleRecord[]);
      if (data.defectedItems) setDefectedItems(data.defectedItems as DefectedItemRecord[]);

      const ops: Array<{ col: string; id: string; data: unknown }> = [
        ...data.categories.map(c => ({ col: 'categories', id: c.id, data: c })),
        ...data.products.map(p => ({ col: 'products', id: p.id, data: p })),
        ...data.variants.map(v => ({ col: 'variants', id: v.id, data: v })),
        ...(data.logs ? data.logs.map(l => ({ col: 'inventory_logs', id: l.id, data: l })) : []),
        ...(data.dues ? data.dues.map(d => ({ col: 'due_records', id: d.id, data: d })) : []),
        ...(data.drawerTransactions ? data.drawerTransactions.map(dt => ({ col: 'drawer_transactions', id: dt.id, data: dt })) : []),
        ...(data.specialCustomers ? data.specialCustomers.map(sc => ({ col: 'special_customers', id: sc.id, data: sc })) : []),
        ...(data.generalCustomerSales ? data.generalCustomerSales.map(gs => ({ col: 'general_customer_sales', id: gs.id, data: gs })) : []),
        ...(data.defectedItems ? data.defectedItems.map(di => ({ col: 'defected_items', id: di.id, data: di })) : []),
      ];

      // Chunked batch commits stay safely below Firestore's 500-op batch limit
      commitFirestoreSetOps(ops);
      if (data.stockPieces && data.stockPieces.length > 0) {
        persistPiecesToFirestore(data.stockPieces as StockPiece[]);
      }

      return true;
    } catch (e) {
      console.error('Failed importing json', e);
      return false;
    }
  };

  // Google Sheets Integration State & Automated Synchronization
  const [googleSheetsStatus, setGoogleSheetsStatus] = useState<GoogleSheetsSyncStatus>(getGoogleSheetsStatus);
  const autoSyncTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isInitialMount = useRef(true);

  // Synchronous refs to guarantee auto-sync & barcode lookups always read latest state immediately
  const last8DigitServerRefreshRef = useRef<number>(0);
  const productsRef = useRef(products);
  const variantsRef = useRef(variants);
  const categoriesRef = useRef(categories);
  const logsRef = useRef(logs);
  const duesRef = useRef(dues);
  const drawerRef = useRef(drawerTransactions);
  const defectedRef = useRef(defectedItems);
  const specialCustomersRef = useRef(specialCustomers);

  productsRef.current = products;
  variantsRef.current = variants;
  categoriesRef.current = categories;
  logsRef.current = logs;
  duesRef.current = dues;
  drawerRef.current = drawerTransactions;
  defectedRef.current = defectedItems;
  specialCustomersRef.current = specialCustomers;

  const hasUnsyncedSheetsChangesRef = useRef(false);

  useEffect(() => {
    const unsub = subscribeToGoogleSheetsStatus((next) => {
      setGoogleSheetsStatus(prev => {
        if (
          prev.isConnected === next.isConnected &&
          prev.isSyncing === next.isSyncing &&
          prev.hasActiveToken === next.hasActiveToken &&
          prev.autoSyncEnabled === next.autoSyncEnabled &&
          prev.spreadsheetId === next.spreadsheetId &&
          prev.spreadsheetUrl === next.spreadsheetUrl &&
          prev.lastSyncedAt === next.lastSyncedAt &&
          prev.userEmail === next.userEmail &&
          prev.error === next.error
        ) {
          return prev;
        }
        return next;
      });
    });
    if (isOwnerAdmin) {
      initGoogleSheetsService();
    }
    return () => unsub();
  }, [isOwnerAdmin]);

  const triggerGoogleSheetsAutoSync = (immediate = false, options?: { ignoreCooldown?: boolean }) => {
    if (!isOwnerAdmin) return;
    if (autoSyncTimerRef.current) {
      clearTimeout(autoSyncTimerRef.current);
      autoSyncTimerRef.current = null;
    }

    const doSync = async () => {
      const status = getGoogleSheetsStatus();
      if (!status.autoSyncEnabled || !(status.isConnected || status.spreadsheetId)) return;

      const token = await ensureValidAccessToken({ ignoreCooldown: options?.ignoreCooldown });
      if (!token) return;

      syncDatabaseToGoogleSheets(
        productsRef.current,
        variantsRef.current,
        categoriesRef.current,
        logsRef.current,
        duesRef.current,
        {
          drawerTransactions: drawerRef.current,
          defectedItems: defectedRef.current,
          specialCustomers: specialCustomersRef.current,
          generalCustomerSales: generalCustomerSalesRef.current,
        }
      ).catch(err => {
        console.warn('Background Google Sheets auto-sync caught error:', err);
      });
    };

    if (immediate) {
      void doSync();
    } else {
      autoSyncTimerRef.current = setTimeout(() => {
        void doSync();
      }, 500);
    }
  };

  const connectGoogleSheets = async (): Promise<{ success: boolean; error?: string }> => {
    if (!isOwnerAdmin) return { success: false, error: 'Owner Admin authorization required.' };
    const res = await connectGoogleSheetsService();
    if (res.success) {
      // Immediately enable always-on live sync and run initial incremental sync against the master sheet
      setAutoSyncEnabled(true);
      const syncRes = await syncDatabaseToGoogleSheets(
        productsRef.current,
        variantsRef.current,
        categoriesRef.current,
        logsRef.current,
        duesRef.current,
        {
          forceRefreshFromSheet: true,
          drawerTransactions: drawerRef.current,
          defectedItems: defectedRef.current,
          specialCustomers: specialCustomersRef.current,
          generalCustomerSales: generalCustomerSalesRef.current,
        }
      );
      if (!syncRes.success) {
        return { success: false, error: syncRes.error || 'Connected, but initial sheet sync failed.' };
      }
    }
    return res;
  };

  const syncGoogleSheetsNow = async (): Promise<{ success: boolean; spreadsheetUrl?: string; error?: string }> => {
    if (!isOwnerAdmin) return { success: false, error: 'Owner Admin authorization required.' };
    return syncDatabaseToGoogleSheets(
      productsRef.current,
      variantsRef.current,
      categoriesRef.current,
      logsRef.current,
      duesRef.current,
      {
        forceRefreshFromSheet: true,
        drawerTransactions: drawerRef.current,
        defectedItems: defectedRef.current,
        specialCustomers: specialCustomersRef.current,
        generalCustomerSales: generalCustomerSalesRef.current,
      }
    );
  };

  const setAutoSyncGoogleSheets = (enabled: boolean) => {
    if (!isOwnerAdmin) return;
    setAutoSyncEnabled(enabled);
    if (enabled && (getCachedAccessToken() || googleSheetsStatus.isConnected)) {
      triggerGoogleSheetsAutoSync(true, { ignoreCooldown: true });
    }
  };

  // Immediate catch-up sync whenever silent boot token restoration or reconnect activates a token
  const prevHasActiveTokenRef = useRef<boolean>(googleSheetsStatus.hasActiveToken);
  useEffect(() => {
    const becameActive = !prevHasActiveTokenRef.current && googleSheetsStatus.hasActiveToken;
    prevHasActiveTokenRef.current = googleSheetsStatus.hasActiveToken;
    if (becameActive && isOwnerAdmin && googleSheetsStatus.isConnected && googleSheetsStatus.autoSyncEnabled) {
      triggerGoogleSheetsAutoSync(true);
    }
  }, [googleSheetsStatus.hasActiveToken, googleSheetsStatus.isConnected, googleSheetsStatus.autoSyncEnabled, isOwnerAdmin]);

  // Automated Debounced Cell-Level Sync: Whenever any database collection changes
  useEffect(() => {
    if (!isOwnerAdmin) return;
    if (isInitialMount.current) {
      isInitialMount.current = false;
      const status = getGoogleSheetsStatus();
      if (status.isConnected && status.autoSyncEnabled && getCachedAccessToken()) {
        triggerGoogleSheetsAutoSync(false);
      }
      return;
    }

    hasUnsyncedSheetsChangesRef.current = true;
    triggerGoogleSheetsAutoSync(false);
  }, [variants, products, categories, logs, dues, drawerTransactions, specialCustomers, generalCustomerSales, defectedItems, isOwnerAdmin]);

  // Quiet background catch-up sync: only runs when pending edits exist and network returns
  // (never triggers surprise OAuth refreshes or UI reloads on tab focus/visibility switch)
  useEffect(() => {
    if (!isOwnerAdmin || !googleSheetsStatus.isConnected || !googleSheetsStatus.autoSyncEnabled) return;

    const runQuietCatchUpSync = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!hasUnsyncedSheetsChangesRef.current) return;
      if (!getCachedAccessToken()) return;
      hasUnsyncedSheetsChangesRef.current = false;
      triggerGoogleSheetsAutoSync(false);
    };

    const intervalId = setInterval(runQuietCatchUpSync, 10 * 60 * 1000);
    window.addEventListener('online', runQuietCatchUpSync);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('online', runQuietCatchUpSync);
    };
  }, [isOwnerAdmin, googleSheetsStatus.isConnected, googleSheetsStatus.autoSyncEnabled]);

  const contextValue = useMemo<InventoryContextType>(
    () => ({
      products,
      variants,
      categories,
      logs,
      stockPieces,
      dues,
      dueMetrics,
      metrics,
      analyticsSummary,
      timeframe,
      setTimeframe,
      customDateRange,
      setCustomDateRange,
      isCloudSynced,
      cloudSyncError,
      dismissCloudSyncError,
      addProductWithVariants,
      updateVariantStock,
      completePosSale,
      completeMultiItemPosSale,
      posCart,
      posCartTotals,
      addToPosCart,
      updatePosCartQty,
      removeFromPosCart,
      clearPosCart,
      isCartCheckoutOpen,
      setIsCartCheckoutOpen,
      processProductReturn,
      processProductExchange,
      voidSaleBill,
      prepareVoidBillAssets,
      undoStockLog,
      prepareUndoStockLogAssets,
      defectedItems,
      deleteDefectedItem,
      updateVariant,
      updateProduct,
      deleteProduct,
      deleteVariant,
      addCategory,
      updateCategory,
      deleteCategory,
      addDueRecord,
      createDueEntry,
      recordDuePayment,
      updateDueCustomerInfo,
      deleteDueRecord,
      drawerTransactions,
      drawerCategories,
      addDrawerCategory,
      deleteDrawerCategory,
      availableSizes,
      customSizes,
      addCustomSizes,
      renameSize,
      deleteSize,
      restoreDefaultSizes,
      addDrawerTransaction,
      deleteDrawerTransaction,
      cashDrawerBalance,
      isCashDrawerOpen,
      setIsCashDrawerOpen,
      specialCustomers,
      generalCustomerSales,
      addSpecialCustomer,
      updateSpecialCustomer,
      deleteSpecialCustomer,
      addSpecialCustomerTransaction,
      recordCustomerSale,
      updateGeneralCustomerSaleInfo,
      deleteGeneralCustomerSale,
      retainCustomerPhoneNumbers,
      findVariantBySku,
      findVariantById,
      findByBarcodeCode,
      lookupBarcodeCodeAsync,
      lookupSaleLogsByReceiptAsync,
      ensureLogsLoadedForRange,
      ensureFullGeneralCustomerSalesLoaded,
      loadActivePiecesForVariant,
      getActivePiecesForVariant,
      pagination,
      serverStats,
      loadMoreVariants,
      loadMoreLogs,
      loadMoreDues,
      loadMoreDrawerTransactions,
      loadMoreSpecialCustomers,
      loadMoreGeneralSales,
      loadMoreDefectedItems,
      loadMoreStockPieces,
      searchCatalogFirestore,
      searchDuesFirestore,
      searchCustomersFirestore,
      searchDrawerFirestore,
      searchDefectedFirestore,
      searchLogsFirestore,
      searchGlobalFirestore,
      refreshServerAggregations,
      resetToDefaultData,
      clearAllStoreData,
      importDataJson,
      retainedReceipts,
      saveRetainedReceipt,
      getOrFetchRetainedReceipt,
      googleSheetsStatus,
      connectGoogleSheets,
      disconnectGoogleSheets,
      syncGoogleSheetsNow,
      setAutoSyncGoogleSheets,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      products,
      variants,
      categories,
      logs,
      stockPieces,
      retainedReceipts,
      dues,
      dueMetrics,
      metrics,
      analyticsSummary,
      timeframe,
      setTimeframe,
      customDateRange,
      setCustomDateRange,
      isCloudSynced,
      cloudSyncError,
      posCart,
      posCartTotals,
      isCartCheckoutOpen,
      defectedItems,
      drawerTransactions,
      cashDrawerBalance,
      drawerCategories,
      availableSizes,
      customSizes,
      isCashDrawerOpen,
      specialCustomers,
      generalCustomerSales,
      pagination,
      serverStats,
      googleSheetsStatus,
      isOwnerAdmin,
      isStaff,
    ]
  );

  return (
    <InventoryContext.Provider value={contextValue}>
      {children}
    </InventoryContext.Provider>
  );
};

export const useInventory = () => {
  const context = useContext(InventoryContext);
  if (!context) {
    throw new Error('useInventory must be used within an InventoryProvider');
  }
  return context;
};
