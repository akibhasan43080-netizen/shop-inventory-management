/**
 * Pure Cross-App Global Search Engine for Arshod Cloth Store
 * Searches across Products/Variants, Customers, Due Ledger, Transactions/Audit Logs,
 * Cash Drawer entries, and Defected Items with Bangla digit normalization & relevance scoring.
 */

import {
  Category,
  DefectedItemRecord,
  DrawerTransaction,
  DueRecord,
  GeneralCustomerSaleRecord,
  ParentCategory,
  Product,
  SpecialCustomer,
  Variant,
} from '../types/inventory';
import { EnrichedAuditLogData } from '../components/AuditLogDetailModal';
import { resolveWholesalePrice } from './matrix';
import { computeSpecialCustomerLedger, normalizePhoneDigits, normalizeReceiptCode } from './ledger';
import { getParentCategorySearchKeywords, getSubCategoryLabel } from './categories';

export type GlobalSearchCategory =
  | 'products'
  | 'customers'
  | 'dues'
  | 'transactions'
  | 'drawer'
  | 'defected';

export interface ProductSearchHit {
  kind: 'product';
  id: string;
  variantId: string;
  productId: string;
  productName: string;
  designCode: string;
  sku: string;
  size: string;
  color: string;
  categoryName: string;
  parentCategory: ParentCategory;
  stockQuantity: number;
  minStockAlert: number;
  stockStatus: 'IN_STOCK' | 'LOW_STOCK' | 'SOLD_OUT';
  retailPrice: number;
  wholesalePrice: number;
  score: number;
}

export interface CustomerSearchHit {
  kind: 'customer';
  id: string;
  customerType: 'SPECIAL' | 'GENERAL';
  specialCustomerId?: string;
  name: string;
  phone?: string;
  addressOrRef?: string;
  receiptNumber?: string;
  totalBillBDT: number;
  totalPaidBDT: number;
  totalDueBDT: number;
  transactionCount: number;
  notes?: string;
  score: number;
}

export interface DueSearchHit {
  kind: 'due';
  id: string;
  due: DueRecord;
  score: number;
}

export interface TransactionSearchHit {
  kind: 'transaction';
  id: string;
  enriched: EnrichedAuditLogData;
  score: number;
}

export interface DrawerSearchHit {
  kind: 'drawer';
  id: string;
  transaction: DrawerTransaction;
  score: number;
}

export interface DefectedSearchHit {
  kind: 'defected';
  id: string;
  record: DefectedItemRecord;
  score: number;
}

export interface GlobalSearchResults {
  query: string;
  products: ProductSearchHit[];
  customers: CustomerSearchHit[];
  dues: DueSearchHit[];
  transactions: TransactionSearchHit[];
  drawer: DrawerSearchHit[];
  defected: DefectedSearchHit[];
  totalCount: number;
}

export interface GlobalSearchDataset {
  products: Product[];
  variants: Variant[];
  categories: Category[];
  enrichedLogs: EnrichedAuditLogData[];
  dues: DueRecord[];
  specialCustomers: SpecialCustomer[];
  generalCustomerSales: GeneralCustomerSaleRecord[];
  drawerTransactions: DrawerTransaction[];
  defectedItems: DefectedItemRecord[];
  includeCustomers?: boolean;
  includeDrawer?: boolean;
  includeDefected?: boolean;
}

const BN_TO_EN_DIGITS: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

export function normalizeSearchText(input: string): string {
  return input
    .replace(/[০-৯]/g, d => BN_TO_EN_DIGITS[d] || d)
    .toLowerCase()
    .replace(/[৳,]/g, '')
    .trim();
}

function scoreMatch(tokens: string[], primaryFields: string[], secondaryFields: string[]): number {
  const normPrimary = primaryFields.map(normalizeSearchText).filter(Boolean);
  const normSecondary = secondaryFields.map(normalizeSearchText).filter(Boolean);
  const combined = [...normPrimary, ...normSecondary].join(' ');

  if (!combined) return 0;

  // Every search token must match somewhere across primary or secondary fields
  for (const token of tokens) {
    if (!combined.includes(token)) return 0;
  }

  let score = 10;
  const fullQuery = tokens.join(' ');

  for (const field of normPrimary) {
    if (field === fullQuery) score += 100;
    else if (field.startsWith(fullQuery)) score += 50;
    else if (field.includes(fullQuery)) score += 25;
  }

  for (const token of tokens) {
    if (normPrimary.some(f => f === token)) score += 30;
    else if (normPrimary.some(f => f.startsWith(token))) score += 15;
    else if (normPrimary.some(f => f.includes(token))) score += 8;
  }

  return score;
}

export function runGlobalSearch(rawQuery: string, data: GlobalSearchDataset): GlobalSearchResults {
  const cleaned = normalizeSearchText(rawQuery);
  if (!cleaned) {
    return {
      query: rawQuery,
      products: [],
      customers: [],
      dues: [],
      transactions: [],
      drawer: [],
      defected: [],
      totalCount: 0,
    };
  }

  const tokens = cleaned.split(/\s+/).filter(Boolean);

  const productMap = new Map<string, Product>();
  data.products.forEach(p => productMap.set(p.id, p));

  const categoryMap = new Map<string, Category>();
  data.categories.forEach(c => categoryMap.set(c.id, c));

  // 1. Products & Variants
  const productHits: ProductSearchHit[] = [];
  for (const v of data.variants) {
    const prod = productMap.get(v.product_id);
    const cat = prod ? categoryMap.get(prod.category_id) : undefined;
    const parentCategory: ParentCategory = prod?.parent_category || cat?.parent_category || 'MALE';
    const wholesale = resolveWholesalePrice(v, prod);
    const stockStatus: ProductSearchHit['stockStatus'] =
      v.stock_quantity <= 0
        ? 'SOLD_OUT'
        : v.stock_quantity <= v.min_stock_alert
          ? 'LOW_STOCK'
          : 'IN_STOCK';

    const statusKeywords =
      stockStatus === 'SOLD_OUT'
        ? 'sold out empty স্টক শেষ'
        : stockStatus === 'LOW_STOCK'
          ? 'low stock স্টক কম'
          : 'in stock পর্যাপ্ত';

    const parentKeywords = getParentCategorySearchKeywords(parentCategory);
    const subCatBn = cat?.name ? getSubCategoryLabel(cat.name, 'bn') : '';

    const score = scoreMatch(
      tokens,
      [v.sku, prod?.name || '', prod?.design_code || ''],
      [
        v.size,
        v.color,
        cat?.name || '',
        subCatBn,
        parentKeywords,
        prod?.description || '',
        String(v.price),
        String(wholesale),
        statusKeywords,
      ]
    );

    if (score > 0) {
      productHits.push({
        kind: 'product',
        id: `prod-${v.id}`,
        variantId: v.id,
        productId: v.product_id,
        productName: prod?.name || v.sku,
        designCode: prod?.design_code || '',
        sku: v.sku,
        size: v.size,
        color: v.color,
        categoryName: cat?.name || '',
        parentCategory,
        stockQuantity: v.stock_quantity,
        minStockAlert: v.min_stock_alert,
        stockStatus,
        retailPrice: v.price,
        wholesalePrice: wholesale,
        score,
      });
    }
  }
  productHits.sort((a, b) => b.score - a.score || b.stockQuantity - a.stockQuantity);

  // 2. Customers (Special Customers + General Customer Sales)
  const customerHits: CustomerSearchHit[] = [];

  if (data.includeCustomers !== false) {
    for (const sc of data.specialCustomers) {
    const scPhone = normalizePhoneDigits(sc.phone);
    const ledger = computeSpecialCustomerLedger(sc, data.dues);

    const score = scoreMatch(
      tokens,
      [sc.name, sc.phone || '', scPhone],
      [
        sc.address || '',
        sc.notes || '',
        'special customer বিশেষ কাস্টমার',
        ...ledger.transactions.map(t => `${t.receipt_number} ${t.product_name}`),
      ]
    );

    if (score > 0) {
      customerHits.push({
        kind: 'customer',
        id: `sc-${sc.id}`,
        customerType: 'SPECIAL',
        specialCustomerId: sc.id,
        name: sc.name,
        phone: sc.phone,
        addressOrRef: sc.address,
        totalBillBDT: ledger.totalBillBDT,
        totalPaidBDT: ledger.totalIncomeBDT,
        totalDueBDT: ledger.totalDueBDT,
        transactionCount: ledger.transactions.length,
        notes: sc.notes,
        score: score + 10, // Slight boost for saved Special Customers
      });
    }
  }

  const dueByReceipt = new Map<string, DueRecord>();
  data.dues.forEach(d => {
    const code = normalizeReceiptCode(d.receipt_number);
    if (code && !dueByReceipt.has(code)) {
      dueByReceipt.set(code, d);
    }
  });

  for (const gs of data.generalCustomerSales) {
    const displayName = gs.customer_name || gs.customer_ref;
    const matchedDue = dueByReceipt.get(normalizeReceiptCode(gs.receipt_number));
    const livePaidBDT = matchedDue ? matchedDue.paid_amount_bdt : gs.paid_amount_bdt;
    const liveDueBDT = matchedDue ? matchedDue.due_amount_bdt : gs.due_amount_bdt;
    const score = scoreMatch(
      tokens,
      [displayName, gs.customer_phone || '', normalizePhoneDigits(gs.customer_phone), gs.receipt_number],
      [gs.customer_ref, gs.product_name, gs.sku || '', 'general walk-in সাধারণ কাস্টমার']
    );

    if (score > 0) {
      customerHits.push({
        kind: 'customer',
        id: `gs-${gs.id}`,
        customerType: 'GENERAL',
        name: displayName,
        phone: gs.customer_phone,
        addressOrRef: gs.product_name,
        receiptNumber: gs.receipt_number,
        totalBillBDT: gs.total_bill_bdt,
        totalPaidBDT: livePaidBDT,
        totalDueBDT: liveDueBDT,
        transactionCount: gs.quantity,
        score,
      });
      }
    }
    customerHits.sort((a, b) => b.score - a.score);
  }

  // 3. Due Ledger (বাকি খাতা)
  const dueHits: DueSearchHit[] = [];
  for (const d of data.dues) {
    const statusKeywords =
      d.status === 'PAID'
        ? 'paid settled পরিশোধিত'
        : d.status === 'PARTIAL'
          ? 'partial আংশিক বাকি'
          : 'unpaid pending due বাকি বকেয়া';

    const score = scoreMatch(
      tokens,
      [d.customer_name, d.customer_phone || '', normalizePhoneDigits(d.customer_phone), d.receipt_number, `#${d.receipt_number}`],
      [d.product_name, d.sku || '', d.notes || '', String(d.due_amount_bdt), String(d.total_bill_bdt), statusKeywords]
    );

    if (score > 0) {
      dueHits.push({
        kind: 'due',
        id: `due-${d.id}`,
        due: d,
        score: score + (d.due_amount_bdt > 0 ? 5 : 0),
      });
    }
  }
  dueHits.sort((a, b) => b.score - a.score || b.due.due_amount_bdt - a.due.due_amount_bdt);

  // 4. Transactions & Audit Logs
  const txHits: TransactionSearchHit[] = [];
  for (const item of data.enrichedLogs) {
    const typeKeywords = item.isReturn
      ? 'return রিটার্ন'
      : item.log.type === 'SALE'
        ? 'sale sold বিক্রয় বিক্রি'
        : item.log.type === 'RESTOCK'
          ? 'restock intake রিস্টক'
          : item.log.type;

    const score = scoreMatch(
      tokens,
      [
        item.receiptNumber || '',
        item.receiptNumber ? `#${item.receiptNumber}` : '',
        item.product?.name || item.log.product_name || '',
        item.variant?.sku || item.log.sku || '',
        item.customerInfo?.name || '',
        item.customerInfo?.phone || '',
      ],
      [
        item.variant?.size || '',
        item.variant?.color || '',
        item.paymentMethod || '',
        item.log.notes || '',
        typeKeywords,
        String(item.financials.netSaleTotal),
      ]
    );

    if (score > 0) {
      txHits.push({
        kind: 'transaction',
        id: `tx-${item.log.id}`,
        enriched: item,
        score,
      });
    }
  }
  txHits.sort(
    (a, b) =>
      b.score - a.score ||
      new Date(b.enriched.log.created_at).getTime() - new Date(a.enriched.log.created_at).getTime()
  );

  // 5. Cash Drawer Entries
  const drawerHits: DrawerSearchHit[] = [];
  if (data.includeDrawer !== false) {
    for (const tx of data.drawerTransactions) {
      const typeKeywords = tx.type === 'INCOME' ? 'income আয় জমা' : 'expense ব্যয় খরচ';
      const score = scoreMatch(
        tokens,
        [tx.category || '', tx.notes || '', String(tx.amount_bdt)],
        [typeKeywords, tx.recorded_by || '', 'cash drawer ক্যাশ ড্রয়ার']
      );

      if (score > 0) {
        drawerHits.push({
          kind: 'drawer',
          id: `drawer-${tx.id}`,
          transaction: tx,
          score,
        });
      }
    }
    drawerHits.sort(
      (a, b) =>
        b.score - a.score ||
        new Date(b.transaction.created_at).getTime() - new Date(a.transaction.created_at).getTime()
    );
  }

  // 6. Defected Items
  const defectedHits: DefectedSearchHit[] = [];
  if (data.includeDefected !== false) {
    for (const rec of data.defectedItems) {
      const score = scoreMatch(
        tokens,
        [rec.product_name, rec.sku, rec.category_name || ''],
        [rec.size, rec.color, rec.notes || '', 'defect defected ত্রুটি নষ্ট']
      );

      if (score > 0) {
        defectedHits.push({
          kind: 'defected',
          id: `def-${rec.id}`,
          record: rec,
          score,
        });
      }
    }
    defectedHits.sort((a, b) => b.score - a.score);
  }

  const totalCount =
    productHits.length +
    customerHits.length +
    dueHits.length +
    txHits.length +
    drawerHits.length +
    defectedHits.length;

  return {
    query: rawQuery,
    products: productHits,
    customers: customerHits,
    dues: dueHits,
    transactions: txHits,
    drawer: drawerHits,
    defected: defectedHits,
    totalCount,
  };
}
