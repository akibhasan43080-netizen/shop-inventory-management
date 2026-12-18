import {
  Category,
  Product,
  Variant,
  InventoryLog,
  DueRecord,
  DrawerTransaction,
  SpecialCustomer,
  GeneralCustomerSaleRecord,
  DefectedItemRecord,
} from '../types/inventory';

/**
 * Fresh-start empty initial collections.
 * All shop inventory, sales logs, dues, cash drawer entries, and customer
 * records begin clean so the owner builds their live catalog from scratch.
 */
export const INITIAL_CATEGORIES: Category[] = [];

export const INITIAL_PRODUCTS: Product[] = [];

export const INITIAL_VARIANTS: Variant[] = [];

export const INITIAL_LOGS: InventoryLog[] = [];

export const INITIAL_DUES: DueRecord[] = [];

export const SYSTEM_DRAWER_CATEGORIES: readonly string[] = [
  'Customer Refund',
  'Stock Purchase',
];

export const DEFAULT_DRAWER_CATEGORIES: string[] = [
  'Staff 1',
  'Staff 2',
  'দোকান খরচ (Shop Expense)',
  'চা ও নাস্তা (Tea & Snacks)',
  'পরিবহন ও কুরিয়ার (Transport)',
  'প্যাকেজিং (Packaging)',
  'টেইলারিং / সার্ভিস (Tailoring)',
  'মালিক উত্তোলন (Owner Draw)',
];

export const INITIAL_DRAWER_TRANSACTIONS: DrawerTransaction[] = [];

export const INITIAL_SPECIAL_CUSTOMERS: SpecialCustomer[] = [];

export const INITIAL_GENERAL_CUSTOMER_SALES: GeneralCustomerSaleRecord[] = [];

export const INITIAL_DEFECTED_ITEMS: DefectedItemRecord[] = [];
