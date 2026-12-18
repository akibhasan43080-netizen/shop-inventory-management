/**
 * Data models for Arshod Clothing Inventory Management
 * Implements 5-Tier Product Catalog Structure:
 * Level 1: Category (Demographic: Male, Female, Boys, Girls, Kids)
 * Level 2: Sub-Category (Garment silhouette: Panjabi, Shirts, Sharee, Kurti, etc.)
 * Level 3: Product Design (Artisanal line/model: Regular Panjabi, Jamdani Silk Panjabi, etc.)
 * Level 4: Product Type (Size & Color variant combination: e.g. Regular Panjabi · M · Navy)
 * Level 5: Item Code / SKU (e.g. ARSHOD-REG-NAVY-M tied directly to physical units in stock)
 */

export type ParentCategory = 'MALE' | 'FEMALE' | 'BOYS' | 'GIRLS' | 'KIDS' | 'FABRIC';

export type StockUnit = 'PIECE' | 'GAUGE';

export interface Category {
  id: string; // e.g. 'sub-male-panjabi'
  name: string; // e.g. 'Panjabi'
  slug: string;
  parent_category: ParentCategory; // 'MALE' | 'FEMALE' | 'BOYS' | 'GIRLS' | 'KIDS' | 'FABRIC'
  description?: string;
}

export interface Product {
  id: string;
  name: string; // Product Design name, e.g. 'Regular Panjabi'
  design_code: string; // 3-4 letter uppercase code e.g. 'REG', 'JAM', 'LIN'
  parent_category: ParentCategory; // Level 1
  category_id: string; // Level 2 Sub-Category id
  base_price: number; // Retail Base Price in BDT (৳)
  wholesale_price?: number; // Wholesale / Cost Base Price in BDT (৳)
  description: string;
  created_at: string;
  updated_at?: string;
}

export interface Variant {
  id: string;
  product_id: string; // References Product (Design)
  sku: string; // Level 5 Item Code, strictly e.g. ARSHOD-REG-NAVY-M
  barcode_value?: string; // Optional custom/legacy barcode value if distinct from SKU
  size: string; // S, M, L, XL, XXL, Custom, Free Size, or গজ (Gauge)
  color: string; // Navy, Ivory Cream, Sky Blue, etc.
  price: number; // Retail Selling Price in BDT (৳)
  wholesale_price?: number; // Wholesale / Buying Cost Price in BDT (৳)
  stock_quantity: number; // Physical Units / Pieces (or Gauges for FABRIC) in Stock
  min_stock_alert: number;
  created_at: string;
  updated_at?: string;
}

export type StockPieceStatus = 'IN_STOCK' | 'SOLD' | 'REMOVED';

export type StockPieceSource = 'INITIAL' | 'RESTOCK' | 'RETURN' | 'MIGRATION' | 'ADJUSTMENT';

export interface StockPiece {
  uid: string; // Globally unique short alphanumeric ID, e.g. 'U-7K2M9X'
  variant_id: string;
  product_id: string;
  sku: string; // Snapshot of parent SKU displayed alongside UID
  status: StockPieceStatus;
  source: StockPieceSource;
  batch_id: string;
  created_at: string;
  sold_at?: string;
  receipt_number?: string;
  updated_at?: string;
}

export type PaymentMethod = 'CASH' | 'BKASH' | 'CARD';

export interface SaleConfirmationItem {
  variantId: string;
  sku: string;
  productName: string;
  categoryName: string;
  parentCategory: ParentCategory;
  unit?: StockUnit;
  size: string;
  color: string;
  unitPrice: number;
  currentStock: number;
  scannedPieceUid?: string;
}

export interface PosCartItem extends SaleConfirmationItem {
  quantity: number;
  scannedPieceUids: string[];
}

export interface BillLineItemSummary {
  variant_id: string;
  sku: string;
  product_name: string;
  unit?: StockUnit;
  size?: string;
  color?: string;
  quantity: number;
  unit_price_bdt: number;
  line_total_bdt: number;
  piece_uids?: string[];
}

export interface RestockConfirmationItem {
  variantId: string;
  sku: string;
  productName: string;
  categoryName: string;
  parentCategory: ParentCategory;
  unit?: StockUnit;
  size: string;
  color: string;
  currentStock: number;
  unitPrice?: number; // Retail Unit Price
  wholesalePrice?: number; // Wholesale / Buying Unit Price
}

export type InventoryLogType = 'SALE' | 'RESTOCK' | 'ADJUSTMENT';

export interface InventoryLog {
  id: string;
  variant_id: string;
  product_id?: string;
  product_name?: string;
  unit?: StockUnit;
  sku: string;
  size?: string;
  color?: string;
  change_amount: number; // negative for SALE, positive for RESTOCK
  type: InventoryLogType;
  previous_stock: number;
  new_stock: number;
  wholesale_price?: number;
  retail_price?: number;
  discount_amount?: number; // Optional discount applied to sale (৳ BDT)
  is_defected?: boolean; // Whether the returned item was marked as defected
  is_return?: boolean; // True for customer returns (separates returns from supplier restocks)
  is_exchange?: boolean; // True for one-step garment exchange logs (both restock-in and replacement-out)
  exchange_credit_bdt?: number; // Returned garment credit applied toward the replacement item in an exchange
  exchange_ref_receipt?: string; // Cross-linked receipt number (original bill on new sale log, or exchange bill on restock log)
  exchange_counterpart_sku?: string; // Counterpart variant SKU swapped in the same exchange
  exchanged_to_receipt?: string; // New exchange receipt #REC-NEW stamped onto the original sold SALE log
  exchanged_to_sku?: string; // Replacement garment SKU stamped onto the original sold SALE log
  exchanged_to_product_name?: string; // Replacement product name & spec stamped onto the original sold SALE log
  exchanged_at?: string; // ISO timestamp when the originally sold product was exchanged
  return_quantity?: number; // Exact returned unit count (vital when is_defected keeps change_amount === 0)
  refund_amount_bdt?: number; // Cash refunded from drawer on product return
  receipt_number?: string; // Structured bill/receipt reference e.g. REC-123456
  payment_method?: PaymentMethod; // Payment method used at POS
  paid_amount_bdt?: number; // Exact cash/digital amount collected immediately at POS
  due_amount_bdt?: number; // Exact unpaid due portion recorded on this sale
  customer_ref?: string; // Customer name/phone reference
  piece_uids?: string[]; // Exact per-piece UIDs minted (restock) or sold/removed (sale)
  recorded_by?: string; // Operator name/role who recorded this log
  recorded_role?: 'STAFF' | 'OWNER'; // Explicit account role attribution
  notes?: string;
  created_at: string;
}

export interface MatrixRowItem {
  id: string;
  size: string;
  color: string;
  sku: string; // Strictly auto-generated item code
  price: number; // Retail Selling Price
  wholesale_price: number; // Wholesale / Buying Cost Price
  stock_quantity: number;
  min_stock_alert: number;
  selected: boolean;
}

export interface DashboardMetrics {
  totalStyles: number;
  totalPhysicalUnits: number;
  totalPieceUnits?: number;
  totalGaugeUnits?: number;
  lowStockCount: number;
  totalValuationBDT: number; // Total Retail Inventory Valuation (BDT)
  totalWholesaleValuationBDT: number; // Total Wholesale Cost Valuation (BDT)
  projectedGrossMarginBDT: number; // Retail Valuation - Wholesale Valuation (BDT)
  outOfStockCount: number;
}

export type TimeframeFilter = 'today' | 'yesterday' | 'this_week' | '7d' | '14d' | 'this_month' | '30d' | 'last_month' | 'this_year' | 'custom';

export interface CustomDateRange {
  startDate: string; // Local YYYY-MM-DD
  endDate: string;   // Local YYYY-MM-DD
}

export interface DailyMetricPoint {
  date: string; // YYYY-MM-DD
  label: string; // Short localized date, e.g. "24 Oct"
  salesRevenue: number;
  salesUnits: number;
  restockUnits: number;
  returnedUnits?: number;
  adjustmentUnits: number;
  netUnitsDelta: number;
  discountAmount?: number; // Optional discount given on this day
}

export interface ProductVelocityItem {
  variantId: string;
  productId?: string;
  parentCategory?: ParentCategory;
  unit?: StockUnit;
  sku: string;
  productName: string;
  size?: string;
  color?: string;
  price: number;
  wholesalePrice?: number;
  unitsSold: number;
  revenueBDT: number;
  currentStock: number;
  minStockAlert: number;
  turnoverRatio: number; // units sold / current stock
  daysOfStockRemaining: number | null; // e.g. 5 days before stockout
  velocityTier: 'fast_mover' | 'steady' | 'slow_mover' | 'stagnant';
}

export interface CategoryBIStats {
  id: string;
  name: string;
  parentCategory: ParentCategory;
  unit?: StockUnit;
  unitsSold: number;
  salesRevenueBDT: number;
  currentUnits: number;
  currentValuationBDT: number; // Retail Valuation
  currentWholesaleValuationBDT: number; // Wholesale Valuation
  inventorySharePct: number;
  salesSharePct: number;
}

export interface Analytics30DaySummary {
  timeframe: TimeframeFilter;
  totalRevenueBDT: number; // Total sales revenue after discounts (before returns & dues)
  netSalesAfterReturnsBDT: number; // Sales revenue after both discounts & customer returns
  posImmediatePaidBDT: number; // Internal cash/digital paid at POS (excludes unpaid due credit)
  saleTimeDueIssuedBDT: number; // Unpaid credit/due created at POS on period sales
  samePeriodDueCollectedBDT?: number; // Portion of saleTimeDueIssuedBDT already collected via Due/Customer Ledger in the same period
  samePeriodReturnDueWaivedBDT?: number; // Portion of saleTimeDueIssuedBDT forgiven/waived via product returns in the same period
  periodUnpaidDueBDT?: number; // Remaining open/unpaid portion of period sales (৳0 when all dues are settled)
  totalDiscountGivenBDT: number; // Total promotional/customer discounts given in selected timespan
  grossUnitsSold: number; // Gross units sold before returns
  totalUnitsSold: number;
  totalPieceUnitsSold?: number;
  totalGaugeUnitsSold?: number;
  totalUnitsReturned: number; // Customer returned garment units (never miscounted as supplier restocks)
  totalPieceUnitsReturned?: number;
  totalGaugeUnitsReturned?: number;
  totalReturnedValueBDT: number; // Retail bill value of returned garments in period
  totalReturnRefundedBDT?: number; // Actual cash/money refunded to customers for returned clothes in period
  totalUnitsRestocked: number;
  totalPieceUnitsRestocked?: number;
  totalGaugeUnitsRestocked?: number;
  totalPieceStockUnits?: number;
  totalGaugeStockUnits?: number;
  netVolumeDelta: number;
  averageDailySalesBDT: number;
  averageOrderSize: number;
  activeVariantCount: number;
  atRiskValuationBDT: number;
  totalRetailValuationBDT: number;
  totalWholesaleValuationBDT: number;
  soldWholesaleValuationBDT: number;
  projectedGrossMarginBDT: number;
  averageMarkupPct: number;
  restockWholesaleSpendBDT: number;
  averageRetailPriceBDT: number;
  averageWholesalePriceBDT: number;
  topFastMovers: ProductVelocityItem[];
  slowMovers: ProductVelocityItem[];
  criticalStockouts: Array<{
    variantId: string;
    parentCategory?: ParentCategory;
    unit?: StockUnit;
    sku: string;
    productName: string;
    currentStock: number;
    minStockAlert: number;
    daysOfStockRemaining: number | null;
  }>;
  dailyTrends: DailyMetricPoint[];
  categoryBreakdown: CategoryBIStats[];
  nonCatalogUpfrontReceipts?: string[];
  dueAnalytics?: {
    totalOutstandingDueBDT: number;
    totalInitialCreditBDT: number;
    totalCollectedFromDuesBDT: number;
    totalReturnDueWaivedBDT?: number;
    activeDueAccountsCount: number;
    settledDueAccountsCount: number;
  };
}

export interface DailyAnalyticsSnapshot {
  date: string; // YYYY-MM-DD
  salesRevenueBDT: number;
  salesUnits: number;
  restockUnits: number;
  adjustmentUnits: number;
  updatedAt: string;
}

export type DueStatus = 'PENDING' | 'PARTIAL' | 'PAID';

export interface DuePaymentEntry {
  id: string;
  amount: number;
  payment_method: PaymentMethod;
  notes?: string;
  recorded_by?: string;
  recorded_role?: 'STAFF' | 'OWNER';
  paid_at: string;
}

export interface DueRecord {
  id: string;
  receipt_number: string;
  customer_name: string;
  customer_phone?: string;
  variant_id?: string;
  sku?: string;
  product_name: string;
  unit?: StockUnit;
  quantity: number;
  total_bill_bdt: number;
  discount_amount_bdt?: number; // Optional discount applied on this bill
  paid_amount_bdt: number;
  due_amount_bdt: number;
  initial_due_bdt: number;
  payment_method: PaymentMethod;
  status: DueStatus;
  notes?: string;
  items?: BillLineItemSummary[];
  payments: DuePaymentEntry[];
  recorded_by?: string;
  recorded_role?: 'STAFF' | 'OWNER';
  created_at: string;
  updated_at: string;
}

export interface DueMetrics {
  totalOutstandingBDT: number;
  totalCollectedDuesBDT: number;
  totalCreditExtendedBDT: number;
  activeAccountsCount: number;
  settledAccountsCount: number;
}

export type DrawerTransactionType = 'EXPENSE' | 'INCOME';

export interface DrawerTransaction {
  id: string;
  type: DrawerTransactionType; // 'EXPENSE' | 'INCOME'
  amount_bdt: number; // Amount in BDT (৳)
  notes?: string; // Optional notes
  category?: string; // Level 2 Account Head / Tag (e.g. 'Staff 1', 'Staff 2', 'Shop Utility')
  recorded_by?: string; // Staff or Owner name/role
  recorded_role?: 'STAFF' | 'OWNER'; // Explicit account role attribution
  created_at: string; // ISO timestamp
}


export interface SpecialCustomerTransaction {
  id: string;
  receipt_number: string;
  variant_id?: string;
  sku?: string;
  product_name: string;
  unit?: StockUnit;
  quantity: number;
  total_bill_bdt: number;
  discount_amount_bdt?: number;
  paid_amount_bdt: number; // Income received from this customer (BDT)
  due_amount_bdt: number; // Any remaining due on this transaction (BDT)
  payment_method: PaymentMethod;
  notes?: string;
  items?: BillLineItemSummary[];
  created_at: string;
}

export interface SpecialCustomer {
  id: string;
  name: string;
  phone: string;
  address?: string;
  notes?: string;
  transactions: SpecialCustomerTransaction[];
  created_at: string;
  updated_at: string;
}

export interface GeneralCustomerSaleRecord {
  id: string;
  receipt_number: string;
  customer_ref: string; // Exact input from ক্রেতার মোবাইল নম্বর বা মেমো নোট (ঐচ্ছিক)
  customer_name?: string;
  customer_phone?: string;
  variant_id?: string;
  sku: string;
  product_name: string;
  size?: string;
  color?: string;
  unit?: StockUnit;
  quantity: number;
  unit_price_bdt: number;
  discount_amount_bdt: number;
  total_bill_bdt: number;
  paid_amount_bdt: number;
  due_amount_bdt: number;
  payment_method: PaymentMethod;
  items?: BillLineItemSummary[];
  created_at: string;
  updated_at?: string;
}

export interface DefectedItemRecord {
  id: string;
  variant_id: string;
  sku: string;
  product_name: string;
  category_name: string;
  parent_category: ParentCategory;
  unit?: StockUnit;
  size: string;
  color: string;
  quantity: number;
  unit_price_bdt: number;
  wholesale_price_bdt?: number;
  notes?: string;
  created_at: string;
}

