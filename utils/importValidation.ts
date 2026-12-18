import {
  Category,
  DefectedItemRecord,
  DrawerTransaction,
  DueRecord,
  GeneralCustomerSaleRecord,
  InventoryLog,
  ParentCategory,
  PaymentMethod,
  Product,
  SpecialCustomer,
  StockPiece,
  Variant,
} from '../types/inventory';

export const MAX_IMPORT_JSON_BYTES = 5 * 1024 * 1024; // 5 MB cap

const VALID_DOC_ID_RE = /^[a-zA-Z0-9_.\-]{1,128}$/;
const VALID_PARENT_CATEGORIES = new Set<ParentCategory>(['MALE', 'FEMALE', 'BOYS', 'GIRLS', 'KIDS', 'FABRIC']);
const VALID_LOG_TYPES = new Set(['SALE', 'RESTOCK', 'ADJUSTMENT']);
const VALID_PAYMENT_METHODS = new Set<PaymentMethod>(['CASH', 'BKASH', 'CARD']);
const VALID_DUE_STATUSES = new Set(['PENDING', 'PARTIAL', 'PAID']);
const VALID_PIECE_STATUSES = new Set(['IN_STOCK', 'SOLD', 'REMOVED']);
const VALID_PIECE_SOURCES = new Set(['INITIAL', 'RESTOCK', 'RETURN', 'MIGRATION', 'ADJUSTMENT']);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function safeString(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.slice(0, maxLen);
}

function safeNonEmptyString(val: unknown, maxLen: number): string | null {
  const s = safeString(val, maxLen);
  return s && s.length > 0 ? s : null;
}

function safeDocId(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return VALID_DOC_ID_RE.test(trimmed) ? trimmed : null;
}

function safeBoundedNumber(val: unknown, min: number, max: number): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (val < min || val > max) return null;
  return val;
}

function safeBoundedInt(val: unknown, min: number, max: number): number | null {
  const n = safeBoundedNumber(val, min, max);
  if (n === null) return null;
  return Math.round(n);
}

function safeBoundedStockQty(val: unknown, min: number, max: number): number | null {
  const n = safeBoundedNumber(val, min, max);
  if (n === null) return null;
  return Math.round(n * 10000) / 10000;
}

export interface ValidatedImportPayload {
  categories: Category[];
  products: Product[];
  variants: Variant[];
  logs?: InventoryLog[];
  stockPieces?: StockPiece[];
  dues?: DueRecord[];
  drawerTransactions?: DrawerTransaction[];
  specialCustomers?: SpecialCustomer[];
  generalCustomerSales?: GeneralCustomerSaleRecord[];
  defectedItems?: DefectedItemRecord[];
}

export type ImportValidationResult =
  | { valid: true; data: ValidatedImportPayload }
  | { valid: false; error: string };

export function validateAndSanitizeImportPayload(jsonString: string): ImportValidationResult {
  if (typeof jsonString !== 'string' || jsonString.trim().length === 0) {
    return { valid: false, error: 'Empty import payload.' };
  }

  if (jsonString.length > MAX_IMPORT_JSON_BYTES) {
    return { valid: false, error: 'Import JSON exceeds maximum allowed size (5 MB).' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    return { valid: false, error: 'Malformed JSON format.' };
  }

  if (!isPlainRecord(parsed)) {
    return { valid: false, error: 'Root JSON payload must be a plain object.' };
  }

  // Reject prototype-pollution keys anywhere at top level
  if (
    Object.prototype.hasOwnProperty.call(parsed, '__proto__') ||
    Object.prototype.hasOwnProperty.call(parsed, 'constructor') ||
    Object.prototype.hasOwnProperty.call(parsed, 'prototype')
  ) {
    return { valid: false, error: 'Disallowed object keys detected.' };
  }

  // 1. Validate required core arrays: categories, products, variants
  if (!Array.isArray(parsed.categories) || parsed.categories.length === 0 || parsed.categories.length > 500) {
    return { valid: false, error: 'Invalid or missing categories list.' };
  }
  if (!Array.isArray(parsed.products) || parsed.products.length > 2000) {
    return { valid: false, error: 'Invalid or oversized products list.' };
  }
  if (!Array.isArray(parsed.variants) || parsed.variants.length > 10000) {
    return { valid: false, error: 'Invalid or oversized variants list.' };
  }

  const categories: Category[] = [];
  for (const raw of parsed.categories) {
    if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid category record.' };
    const id = safeDocId(raw.id);
    const name = safeNonEmptyString(raw.name, 80);
    const parent = raw.parent_category as ParentCategory;
    if (!id || !name || !VALID_PARENT_CATEGORIES.has(parent)) {
      return { valid: false, error: 'Category record missing valid id, name, or parent_category.' };
    }
    categories.push({
      id,
      name,
      slug: safeString(raw.slug, 80) || id,
      parent_category: parent,
      ...(typeof raw.description === 'string' ? { description: raw.description.trim().slice(0, 300) } : {}),
    });
  }

  const products: Product[] = [];
  for (const raw of parsed.products) {
    if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid product record.' };
    const id = safeDocId(raw.id);
    const name = safeNonEmptyString(raw.name, 160);
    const designCode = safeNonEmptyString(raw.design_code, 24);
    const parent = raw.parent_category as ParentCategory;
    const categoryId = safeDocId(raw.category_id);
    const basePrice = safeBoundedNumber(raw.base_price, 0, 10_000_000);
    if (!id || !name || !designCode || !VALID_PARENT_CATEGORIES.has(parent) || !categoryId || basePrice === null) {
      return { valid: false, error: 'Product record failed schema validation.' };
    }
    const wholesalePrice =
      raw.wholesale_price !== undefined ? safeBoundedNumber(raw.wholesale_price, 0, 10_000_000) : undefined;
    if (raw.wholesale_price !== undefined && wholesalePrice === null) {
      return { valid: false, error: 'Invalid product wholesale_price.' };
    }
    products.push({
      id,
      name,
      design_code: designCode,
      parent_category: parent,
      category_id: categoryId,
      base_price: basePrice,
      ...(wholesalePrice !== undefined && wholesalePrice !== null ? { wholesale_price: wholesalePrice } : {}),
      description: safeString(raw.description, 1000) || '',
      created_at: safeString(raw.created_at, 64) || new Date().toISOString(),
      ...(typeof raw.updated_at === 'string' ? { updated_at: raw.updated_at.trim().slice(0, 64) } : {}),
    });
  }

  const variants: Variant[] = [];
  for (const raw of parsed.variants) {
    if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid variant record.' };
    const id = safeDocId(raw.id);
    const productId = safeDocId(raw.product_id);
    const sku = safeNonEmptyString(raw.sku, 80);
    const size = safeNonEmptyString(raw.size, 40);
    const color = safeString(raw.color, 60);
    const price = safeBoundedNumber(raw.price, 0, 10_000_000);
    const stockQty = safeBoundedStockQty(raw.stock_quantity, 0, 100_000);
    const minAlert = safeBoundedStockQty(raw.min_stock_alert, 0.01, 10_000);
    if (!id || !productId || !sku || !size || color === null || price === null || stockQty === null || minAlert === null) {
      return { valid: false, error: 'Variant record failed schema validation.' };
    }
    const wholesalePrice =
      raw.wholesale_price !== undefined ? safeBoundedNumber(raw.wholesale_price, 0, 10_000_000) : undefined;
    if (raw.wholesale_price !== undefined && wholesalePrice === null) {
      return { valid: false, error: 'Invalid variant wholesale_price.' };
    }
    variants.push({
      id,
      product_id: productId,
      sku,
      size,
      color,
      price,
      ...(wholesalePrice !== undefined && wholesalePrice !== null ? { wholesale_price: wholesalePrice } : {}),
      stock_quantity: stockQty,
      min_stock_alert: minAlert,
      created_at: safeString(raw.created_at, 64) || new Date().toISOString(),
      ...(typeof raw.updated_at === 'string' ? { updated_at: raw.updated_at.trim().slice(0, 64) } : {}),
    });
  }

  const result: ValidatedImportPayload = { categories, products, variants };

  // 2. Optional logs
  if (parsed.logs !== undefined) {
    if (!Array.isArray(parsed.logs) || parsed.logs.length > 5000) {
      return { valid: false, error: 'Invalid or oversized logs array.' };
    }
    const logs: InventoryLog[] = [];
    for (const raw of parsed.logs) {
      if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid log record.' };
      const id = safeDocId(raw.id);
      const variantId = safeDocId(raw.variant_id);
      const sku = safeNonEmptyString(raw.sku, 80);
      const type = raw.type as InventoryLog['type'];
      const changeAmt = safeBoundedStockQty(raw.change_amount, -10_000, 100_000);
      const prevStock = safeBoundedStockQty(raw.previous_stock, 0, 1_000_000);
      const newStock = safeBoundedStockQty(raw.new_stock, 0, 1_000_000);
      const createdAt = safeNonEmptyString(raw.created_at, 64);
      if (!id || !variantId || !sku || !VALID_LOG_TYPES.has(type) || changeAmt === null || prevStock === null || newStock === null || !createdAt) {
        return { valid: false, error: 'Inventory log failed schema validation.' };
      }
      logs.push({
        id,
        variant_id: variantId,
        sku,
        change_amount: changeAmt,
        type,
        previous_stock: prevStock,
        new_stock: newStock,
        created_at: createdAt,
        ...(safeDocId(raw.product_id) ? { product_id: safeDocId(raw.product_id)! } : {}),
        ...(safeNonEmptyString(raw.product_name, 160) ? { product_name: safeNonEmptyString(raw.product_name, 160)! } : {}),
        ...(safeNonEmptyString(raw.size, 40) ? { size: safeNonEmptyString(raw.size, 40)! } : {}),
        ...(typeof raw.color === 'string' ? { color: raw.color.trim().slice(0, 60) } : {}),
        ...(safeBoundedNumber(raw.wholesale_price, 0, 10_000_000) !== null ? { wholesale_price: Number(raw.wholesale_price) } : {}),
        ...(safeBoundedNumber(raw.retail_price, 0, 10_000_000) !== null ? { retail_price: Number(raw.retail_price) } : {}),
        ...(safeBoundedNumber(raw.discount_amount, 0, 10_000_000) !== null ? { discount_amount: Number(raw.discount_amount) } : {}),
        ...(typeof raw.is_defected === 'boolean' ? { is_defected: raw.is_defected } : {}),
        ...(typeof raw.is_return === 'boolean' ? { is_return: raw.is_return } : {}),
        ...(typeof raw.is_exchange === 'boolean' ? { is_exchange: raw.is_exchange } : {}),
        ...(safeBoundedNumber(raw.return_quantity, 0, 10_000) !== null ? { return_quantity: Number(raw.return_quantity) } : {}),
        ...(safeBoundedNumber(raw.refund_amount_bdt, 0, 10_000_000) !== null ? { refund_amount_bdt: Number(raw.refund_amount_bdt) } : {}),
        ...(safeNonEmptyString(raw.receipt_number, 64) ? { receipt_number: safeNonEmptyString(raw.receipt_number, 64)! } : {}),
        ...(VALID_PAYMENT_METHODS.has(raw.payment_method as PaymentMethod) ? { payment_method: raw.payment_method as PaymentMethod } : {}),
        ...(safeBoundedNumber(raw.paid_amount_bdt, 0, 10_000_000) !== null ? { paid_amount_bdt: Number(raw.paid_amount_bdt) } : {}),
        ...(safeBoundedNumber(raw.due_amount_bdt, 0, 10_000_000) !== null ? { due_amount_bdt: Number(raw.due_amount_bdt) } : {}),
        ...(safeNonEmptyString(raw.customer_ref, 120) ? { customer_ref: safeNonEmptyString(raw.customer_ref, 120)! } : {}),
        ...(typeof raw.notes === 'string' ? { notes: raw.notes.trim().slice(0, 600) } : {}),
      });
    }
    result.logs = logs;
  }

  // 3. Optional stockPieces
  if (parsed.stockPieces !== undefined) {
    if (!Array.isArray(parsed.stockPieces) || parsed.stockPieces.length > 25000) {
      return { valid: false, error: 'Invalid or oversized stockPieces array.' };
    }
    const pieces: StockPiece[] = [];
    for (const raw of parsed.stockPieces) {
      if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid stockPiece record.' };
      const uid = safeDocId(raw.uid);
      const variantId = safeDocId(raw.variant_id);
      const productId = safeDocId(raw.product_id);
      const sku = safeNonEmptyString(raw.sku, 80);
      const status = raw.status as StockPiece['status'];
      const source = raw.source as StockPiece['source'];
      const batchId = safeNonEmptyString(raw.batch_id, 80);
      const createdAt = safeNonEmptyString(raw.created_at, 64);
      if (
        !uid ||
        !variantId ||
        !productId ||
        !sku ||
        !VALID_PIECE_STATUSES.has(status) ||
        !VALID_PIECE_SOURCES.has(source) ||
        !batchId ||
        !createdAt
      ) {
        return { valid: false, error: 'StockPiece failed schema validation.' };
      }
      pieces.push({
        uid,
        variant_id: variantId,
        product_id: productId,
        sku,
        status,
        source,
        batch_id: batchId,
        created_at: createdAt,
        ...(safeNonEmptyString(raw.sold_at, 64) ? { sold_at: safeNonEmptyString(raw.sold_at, 64)! } : {}),
        ...(safeNonEmptyString(raw.receipt_number, 64) ? { receipt_number: safeNonEmptyString(raw.receipt_number, 64)! } : {}),
      });
    }
    result.stockPieces = pieces;
  }

  // 4. Optional dues
  if (parsed.dues !== undefined) {
    if (!Array.isArray(parsed.dues) || parsed.dues.length > 5000) {
      return { valid: false, error: 'Invalid or oversized dues array.' };
    }
    const dues: DueRecord[] = [];
    for (const raw of parsed.dues) {
      if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid due record.' };
      const id = safeDocId(raw.id);
      const customerName = safeNonEmptyString(raw.customer_name, 120);
      const totalBill = safeBoundedNumber(raw.total_bill_bdt, 0, 10_000_000);
      const paidAmt = safeBoundedNumber(raw.paid_amount_bdt, 0, 10_000_000);
      const dueAmt = safeBoundedNumber(raw.due_amount_bdt, 0, 10_000_000);
      const status = raw.status as DueRecord['status'];
      if (!id || !customerName || totalBill === null || paidAmt === null || dueAmt === null || !VALID_DUE_STATUSES.has(status)) {
        return { valid: false, error: 'Due record failed schema validation.' };
      }
      dues.push({
        id,
        receipt_number: safeString(raw.receipt_number, 64) || 'REC-000000',
        customer_name: customerName,
        customer_phone: safeString(raw.customer_phone, 40) || '',
        variant_id: safeString(raw.variant_id, 128) || '',
        sku: safeString(raw.sku, 80) || '',
        product_name: safeString(raw.product_name, 160) || 'Boutique Item',
        quantity: safeBoundedStockQty(raw.quantity, 0.01, 10_000) ?? 1,
        total_bill_bdt: totalBill,
        ...(safeBoundedNumber(raw.discount_amount_bdt, 0, 10_000_000) !== null ? { discount_amount_bdt: Number(raw.discount_amount_bdt) } : {}),
        paid_amount_bdt: paidAmt,
        due_amount_bdt: dueAmt,
        initial_due_bdt: safeBoundedNumber(raw.initial_due_bdt, 0, 10_000_000) ?? dueAmt,
        payment_method: VALID_PAYMENT_METHODS.has(raw.payment_method as PaymentMethod)
          ? (raw.payment_method as PaymentMethod)
          : 'CASH',
        status,
        notes: safeString(raw.notes, 500) || '',
        payments: Array.isArray(raw.payments) ? raw.payments.slice(0, 200) : [],
        created_at: safeString(raw.created_at, 64) || new Date().toISOString(),
        updated_at: safeString(raw.updated_at, 64) || new Date().toISOString(),
      });
    }
    result.dues = dues;
  }

  // 5. Optional drawerTransactions
  if (parsed.drawerTransactions !== undefined) {
    if (!Array.isArray(parsed.drawerTransactions) || parsed.drawerTransactions.length > 5000) {
      return { valid: false, error: 'Invalid or oversized drawerTransactions array.' };
    }
    const txs: DrawerTransaction[] = [];
    for (const raw of parsed.drawerTransactions) {
      if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid drawer transaction.' };
      const id = safeDocId(raw.id);
      const type = raw.type;
      const amt = safeBoundedNumber(raw.amount_bdt, 0.01, 10_000_000);
      const createdAt = safeNonEmptyString(raw.created_at, 64);
      if (!id || (type !== 'INCOME' && type !== 'EXPENSE') || amt === null || !createdAt) {
        return { valid: false, error: 'Drawer transaction failed schema validation.' };
      }
      txs.push({
        id,
        type,
        amount_bdt: amt,
        notes: safeString(raw.notes, 500) || '',
        category: safeString(raw.category, 80) || 'General',
        ...(safeNonEmptyString(raw.recorded_by, 120) ? { recorded_by: safeNonEmptyString(raw.recorded_by, 120)! } : {}),
        ...(raw.recorded_role === 'OWNER' || raw.recorded_role === 'STAFF' ? { recorded_role: raw.recorded_role } : {}),
        created_at: createdAt,
      });
    }
    result.drawerTransactions = txs;
  }

  // 6. Optional specialCustomers
  if (parsed.specialCustomers !== undefined) {
    if (!Array.isArray(parsed.specialCustomers) || parsed.specialCustomers.length > 2000) {
      return { valid: false, error: 'Invalid or oversized specialCustomers array.' };
    }
    const customers: SpecialCustomer[] = [];
    for (const raw of parsed.specialCustomers) {
      if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid special customer record.' };
      const id = safeDocId(raw.id);
      const name = safeNonEmptyString(raw.name, 120);
      if (!id || !name) {
        return { valid: false, error: 'Special customer failed schema validation.' };
      }
      customers.push({
        id,
        name,
        phone: safeString(raw.phone, 40) || '',
        address: safeString(raw.address, 240) || '',
        notes: safeString(raw.notes, 500) || '',
        transactions: Array.isArray(raw.transactions) ? raw.transactions.slice(0, 500) : [],
        created_at: safeString(raw.created_at, 64) || new Date().toISOString(),
        updated_at: safeString(raw.updated_at, 64) || new Date().toISOString(),
      });
    }
    result.specialCustomers = customers;
  }

  // 7. Optional generalCustomerSales
  if (parsed.generalCustomerSales !== undefined) {
    if (!Array.isArray(parsed.generalCustomerSales) || parsed.generalCustomerSales.length > 5000) {
      return { valid: false, error: 'Invalid or oversized generalCustomerSales array.' };
    }
    const sales: GeneralCustomerSaleRecord[] = [];
    for (const raw of parsed.generalCustomerSales) {
      if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid general sale record.' };
      const id = safeDocId(raw.id);
      const receipt = safeNonEmptyString(raw.receipt_number, 64);
      const totalBill = safeBoundedNumber(raw.total_bill_bdt, 0, 10_000_000);
      if (!id || !receipt || totalBill === null) {
        return { valid: false, error: 'General customer sale failed schema validation.' };
      }
      sales.push({
        id,
        receipt_number: receipt,
        customer_ref: safeString(raw.customer_ref, 120) || '',
        ...(safeNonEmptyString(raw.customer_name, 120) ? { customer_name: safeNonEmptyString(raw.customer_name, 120)! } : {}),
        ...(safeNonEmptyString(raw.customer_phone, 40) ? { customer_phone: safeNonEmptyString(raw.customer_phone, 40)! } : {}),
        ...(safeDocId(raw.variant_id) ? { variant_id: safeDocId(raw.variant_id)! } : {}),
        sku: safeString(raw.sku, 80) || '',
        product_name: safeString(raw.product_name, 160) || 'Boutique Item',
        ...(safeNonEmptyString(raw.size, 40) ? { size: safeNonEmptyString(raw.size, 40)! } : {}),
        ...(safeNonEmptyString(raw.color, 60) ? { color: safeNonEmptyString(raw.color, 60)! } : {}),
        quantity: safeBoundedStockQty(raw.quantity, 0.01, 10_000) ?? 1,
        unit_price_bdt: safeBoundedNumber(raw.unit_price_bdt, 0, 10_000_000) ?? totalBill,
        discount_amount_bdt: safeBoundedNumber(raw.discount_amount_bdt, 0, 10_000_000) ?? 0,
        total_bill_bdt: totalBill,
        paid_amount_bdt: safeBoundedNumber(raw.paid_amount_bdt, 0, 10_000_000) ?? 0,
        due_amount_bdt: safeBoundedNumber(raw.due_amount_bdt, 0, 10_000_000) ?? 0,
        payment_method: VALID_PAYMENT_METHODS.has(raw.payment_method as PaymentMethod)
          ? (raw.payment_method as PaymentMethod)
          : 'CASH',
        created_at: safeString(raw.created_at, 64) || new Date().toISOString(),
      });
    }
    result.generalCustomerSales = sales;
  }

  // 8. Optional defectedItems
  if (parsed.defectedItems !== undefined) {
    if (!Array.isArray(parsed.defectedItems) || parsed.defectedItems.length > 2000) {
      return { valid: false, error: 'Invalid or oversized defectedItems array.' };
    }
    const defected: DefectedItemRecord[] = [];
    for (const raw of parsed.defectedItems) {
      if (!isPlainRecord(raw)) return { valid: false, error: 'Invalid defected item record.' };
      const id = safeDocId(raw.id);
      const sku = safeNonEmptyString(raw.sku, 80);
      const qty = safeBoundedStockQty(raw.quantity, 0.01, 10_000);
      if (!id || !sku || qty === null) {
        return { valid: false, error: 'Defected item failed schema validation.' };
      }
      defected.push({
        id,
        variant_id: safeString(raw.variant_id, 128) || '',
        sku,
        product_name: safeString(raw.product_name, 160) || sku,
        category_name: safeString(raw.category_name, 80) || 'General',
        parent_category: VALID_PARENT_CATEGORIES.has(raw.parent_category as ParentCategory)
          ? (raw.parent_category as ParentCategory)
          : 'MALE',
        size: safeString(raw.size, 40) || '',
        color: safeString(raw.color, 60) || '',
        quantity: qty,
        unit_price_bdt: safeBoundedNumber(raw.unit_price_bdt, 0, 10_000_000) ?? 0,
        ...(safeBoundedNumber(raw.wholesale_price_bdt, 0, 10_000_000) !== null ? { wholesale_price_bdt: Number(raw.wholesale_price_bdt) } : {}),
        ...(typeof raw.notes === 'string' ? { notes: raw.notes.trim().slice(0, 500) } : {}),
        created_at: safeString(raw.created_at, 64) || new Date().toISOString(),
      });
    }
    result.defectedItems = defected;
  }

  return { valid: true, data: result };
}
