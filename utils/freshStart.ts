/**
 * Pure fresh-start & demo-data detection helpers.
 * Ensures untouched legacy demo records in localStorage or Firestore can be
 * cleanly purged once without ever deleting real user-created or modified data.
 */

export const DEMO_CATEGORY_IDS: readonly string[] = [
  'sub-male-panjabi',
  'sub-male-shirts',
  'sub-female-sharee',
  'sub-female-kurti',
  'sub-boys-shirts',
  'sub-girls-dress',
  'sub-kids-panjabi',
  'sub-kids-frock',
];

export const DEMO_PRODUCT_IDS: readonly string[] = [
  'prod-regular-panjabi',
  'prod-jamdani-panjabi',
  'prod-linen-shirt',
  'prod-muslin-sharee',
  'prod-chikan-kurti',
  'prod-kids-panjabi',
];

export const DEMO_VARIANT_IDS: readonly string[] = [
  'var-reg-navy-m',
  'var-reg-navy-l',
  'var-reg-navy-xl',
  'var-reg-wht-m',
  'var-reg-wht-l',
  'var-reg-mrn-l',
  'var-jam-ivr-m',
  'var-jam-ivr-l',
  'var-jam-ivr-xl',
  'var-jam-nav-m',
  'var-jam-emr-l',
  'var-lin-sky-s',
  'var-lin-sky-m',
  'var-lin-sky-l',
  'var-lin-olv-m',
  'var-mus-mrn-free',
  'var-mus-gld-free',
  'var-mus-rsd-free',
  'var-chk-pnk-s',
  'var-chk-pnk-m',
  'var-chk-pnk-l',
  'var-chk-mnt-m',
  'var-kpnj-ylw-s',
  'var-kpnj-ylw-m',
  'var-kpnj-sky-m',
];

export const DEMO_DUE_IDS: readonly string[] = [
  'due-001',
  'due-002',
  'due-003',
  'due-004',
];

export const DEMO_DRAWER_IDS: readonly string[] = [
  'drw-001',
  'drw-002',
  'drw-003',
  'drw-004',
  'drw-006',
  'drw-007',
  'drw-009',
  'drw-010',
];

export const DEMO_SPECIAL_CUSTOMER_IDS: readonly string[] = [
  'sc-001',
  'sc-002',
  'sc-003',
  'sc-004',
];

export const DEMO_GENERAL_SALE_IDS: readonly string[] = [
  'gcs-001',
  'gcs-002',
  'gcs-003',
];

export const DEMO_DEFECTED_IDS: readonly string[] = [
  'def-001',
  'def-002',
];

export const DEMO_LOG_IDS: readonly string[] = Array.from({ length: 47 }, (_, i) => {
  const num = String(i + 1).padStart(3, '0');
  return `log-${num}`;
});

const DEMO_CATEGORY_SET = new Set(DEMO_CATEGORY_IDS);
const DEMO_PRODUCT_SET = new Set(DEMO_PRODUCT_IDS);
const DEMO_VARIANT_SET = new Set(DEMO_VARIANT_IDS);
const DEMO_DUE_SET = new Set(DEMO_DUE_IDS);
const DEMO_DRAWER_SET = new Set(DEMO_DRAWER_IDS);
const DEMO_SPECIAL_CUSTOMER_SET = new Set(DEMO_SPECIAL_CUSTOMER_IDS);
const DEMO_GENERAL_SALE_SET = new Set(DEMO_GENERAL_SALE_IDS);
const DEMO_DEFECTED_SET = new Set(DEMO_DEFECTED_IDS);

export const isDemoInventoryLogId = (id: unknown): boolean =>
  typeof id === 'string' && /^log-0(0[1-9]|[1-3]\d|4[0-7])$/.test(id);

export const isDemoStockPieceRecord = (piece: {
  source?: unknown;
  variant_id?: unknown;
} | null | undefined): boolean =>
  Boolean(
    piece &&
      piece.source === 'MIGRATION' &&
      typeof piece.variant_id === 'string' &&
      DEMO_VARIANT_SET.has(piece.variant_id)
  );

const allIdsInSet = (items: Array<{ id?: unknown }>, allowed: Set<string>): boolean =>
  items.every(item => typeof item?.id === 'string' && allowed.has(item.id));

export interface UntouchedDemoCheckInput {
  categories?: Array<{ id?: unknown }>;
  products?: Array<{ id?: unknown }>;
  variants?: Array<{ id?: unknown }>;
  logs?: Array<{ id?: unknown }>;
  dues?: Array<{ id?: unknown }>;
  drawerTransactions?: Array<{ id?: unknown }>;
  specialCustomers?: Array<{ id?: unknown }>;
  generalCustomerSales?: Array<{ id?: unknown }>;
  defectedItems?: Array<{ id?: unknown }>;
  stockPieces?: Array<{ source?: unknown; variant_id?: unknown }>;
}

/**
 * Returns true ONLY if:
 * 1. At least one collection has records, AND
 * 2. Every record across all provided collections belongs strictly to the
 *    original built-in demo dataset IDs (and any stock pieces are auto-migrated
 *    from demo variants).
 *
 * If even ONE user-created or modified record (e.g. a real sale log, custom
 * product, category, due, or drawer entry) exists anywhere, returns false.
 */
export const isUntouchedDemoDataset = (input: UntouchedDemoCheckInput): boolean => {
  const categories = input.categories ?? [];
  const products = input.products ?? [];
  const variants = input.variants ?? [];
  const logs = input.logs ?? [];
  const dues = input.dues ?? [];
  const drawerTransactions = input.drawerTransactions ?? [];
  const specialCustomers = input.specialCustomers ?? [];
  const generalCustomerSales = input.generalCustomerSales ?? [];
  const defectedItems = input.defectedItems ?? [];
  const stockPieces = input.stockPieces ?? [];

  const totalCount =
    categories.length +
    products.length +
    variants.length +
    logs.length +
    dues.length +
    drawerTransactions.length +
    specialCustomers.length +
    generalCustomerSales.length +
    defectedItems.length +
    stockPieces.length;

  if (totalCount === 0) return false;

  return (
    allIdsInSet(categories, DEMO_CATEGORY_SET) &&
    allIdsInSet(products, DEMO_PRODUCT_SET) &&
    allIdsInSet(variants, DEMO_VARIANT_SET) &&
    logs.every(log => isDemoInventoryLogId(log?.id)) &&
    allIdsInSet(dues, DEMO_DUE_SET) &&
    allIdsInSet(drawerTransactions, DEMO_DRAWER_SET) &&
    allIdsInSet(specialCustomers, DEMO_SPECIAL_CUSTOMER_SET) &&
    allIdsInSet(generalCustomerSales, DEMO_GENERAL_SALE_SET) &&
    allIdsInSet(defectedItems, DEMO_DEFECTED_SET) &&
    stockPieces.every(piece => isDemoStockPieceRecord(piece))
  );
};

export const DEMO_COLLECTION_DELETE_OPS: ReadonlyArray<{ col: string; id: string }> = [
  ...DEMO_CATEGORY_IDS.map(id => ({ col: 'categories', id })),
  ...DEMO_PRODUCT_IDS.map(id => ({ col: 'products', id })),
  ...DEMO_VARIANT_IDS.map(id => ({ col: 'variants', id })),
  ...DEMO_LOG_IDS.map(id => ({ col: 'inventory_logs', id })),
  ...DEMO_DUE_IDS.map(id => ({ col: 'due_records', id })),
  ...DEMO_DRAWER_IDS.map(id => ({ col: 'drawer_transactions', id })),
  ...DEMO_SPECIAL_CUSTOMER_IDS.map(id => ({ col: 'special_customers', id })),
  ...DEMO_GENERAL_SALE_IDS.map(id => ({ col: 'general_customer_sales', id })),
  ...DEMO_DEFECTED_IDS.map(id => ({ col: 'defected_items', id })),
];

/**
 * All transactional & catalog Firestore collections cleared during a full store reset.
 * Auth/security/integration collections (`owner_accounts`, `users`, `settings/pin_check`,
 * `settings/security`, `settings/google_sheets`) are intentionally excluded so login and
 * configuration remain intact.
 */
export const STORE_DATA_COLLECTIONS: readonly string[] = [
  'categories',
  'products',
  'variants',
  'stock_pieces',
  'inventory_logs',
  'due_records',
  'drawer_transactions',
  'special_customers',
  'general_customer_sales',
  'defected_items',
  'receipts',
  'daily_analytics',
];

export const RESETTABLE_SETTING_DOC_IDS: readonly string[] = [
  'drawer_categories',
  'custom_sizes',
];

