import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useInventory } from '../context/InventoryContext';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useBranding } from '../context/BrandingContext';
import { useDebounce, SEARCH_DEBOUNCE_MS } from '../hooks/useDebounce';
import { toBanglaDigits } from '../i18n/translations';
import { formatDateTime } from '../utils/formatters';
import {
  banglaToEnglishDigits,
  parseBanglaNumber,
  sanitizeDigitsOnly,
  sanitizeNumericInput,
} from '../utils/banglaInput';
import { BdtPrice } from './BdtPrice';
import { GaugeGiraInput } from './GaugeGiraInput';
import AnimatedContent from './AnimatedContent';
import {
  SpecialCustomer,
  SpecialCustomerTransaction,
  PaymentMethod,
  StockUnit,
} from '../types/inventory';
import {
  formatDualUnitTotals,
  formatUnitQuantity,
  getUnitForParentCategory,
  getUnitLabel,
  MIN_GAUGE_GIRA_STEP,
  resolveStockUnit,
  roundStockQuantity,
} from '../utils/units';
import {
  Users,
  Crown,
  Search,
  Plus,
  Phone,
  MapPin,
  FileText,
  ArrowLeft,
  Edit3,
  Check,
  X,
  Receipt,
  ShoppingBag,
  Banknote,
  Smartphone,
  CreditCard,
  Trash2,
  UserPlus,
  Clock,
  Sparkles,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Wallet,
  Download,
  MessageSquare,
} from 'lucide-react';
import { SmsSenderModal } from './SmsSenderModal';
import {
  downloadHtmlReport,
  formatReportCurrency,
  formatReportNumber,
} from '../utils/exportHtmlReport';
import {
  computeSpecialCustomerLedger,
  extractEditableCustomerContact,
  normalizePhoneDigits,
  normalizeReceiptCode,
} from '../utils/ledger';

interface CustomerLedgerViewProps {
  onViewCatalog?: (variantId: string) => void;
  onOpenDueRecord?: (dueId: string, searchQuery: string) => void;
  initialSelectedCustomerId?: string | null;
  initialGeneralSearch?: string;
  onClearInitialFocus?: () => void;
}

export const CustomerLedgerView: React.FC<CustomerLedgerViewProps> = ({
  onViewCatalog,
  onOpenDueRecord,
  initialSelectedCustomerId,
  initialGeneralSearch,
  onClearInitialFocus,
}) => {
  const {
    specialCustomers,
    generalCustomerSales,
    dues,
    variants,
    products,
    addSpecialCustomer,
    updateSpecialCustomer,
    deleteSpecialCustomer,
    addSpecialCustomerTransaction,
    updateGeneralCustomerSaleInfo,
    deleteGeneralCustomerSale,
    recordDuePayment,
    pagination,
    serverStats,
    loadMoreSpecialCustomers,
    loadMoreGeneralSales,
    searchCustomersFirestore,
  } = useInventory();
  const { isOwnerAdmin } = useAuth();
  const { language, t, formatNumber } = useLanguage();
  const { branding } = useBranding();

  // Dedicated specific customer page state
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    initialSelectedCustomerId ?? null
  );

  // Search states (450ms debounced indexed search)
  const [specialSearch, setSpecialSearch] = useState('');
  const [generalSearch, setGeneralSearch] = useState(initialGeneralSearch ?? '');
  const debouncedSpecialSearch = useDebounce(specialSearch, SEARCH_DEBOUNCE_MS);
  const debouncedGeneralSearch = useDebounce(generalSearch, SEARCH_DEBOUNCE_MS);
  const [isSearchingCustomers, setIsSearchingCustomers] = useState(false);

  useEffect(() => {
    const term = debouncedSpecialSearch.trim();
    if (!term) return;
    let cancelled = false;
    setIsSearchingCustomers(true);
    searchCustomersFirestore(term)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsSearchingCustomers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedSpecialSearch, searchCustomersFirestore]);

  useEffect(() => {
    const term = debouncedGeneralSearch.trim();
    if (!term) return;
    let cancelled = false;
    setIsSearchingCustomers(true);
    searchCustomersFirestore(term)
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsSearchingCustomers(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedGeneralSearch, searchCustomersFirestore]);

  useEffect(() => {
    if (initialSelectedCustomerId) {
      setSelectedCustomerId(initialSelectedCustomerId);
      onClearInitialFocus?.();
    } else if (initialGeneralSearch) {
      setSelectedCustomerId(null);
      setGeneralSearch(initialGeneralSearch);
      onClearInitialFocus?.();
    }
  }, [initialSelectedCustomerId, initialGeneralSearch, onClearInitialFocus]);

  // Create New Special Customer Modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newNotes, setNewNotes] = useState('');

  // Simple Confirmation Modal state for deleting special customer cards or general sale history
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'special'; id: string; label: string }
    | { kind: 'general'; id: string; label: string }
    | null
  >(null);

  // Confirmation Modal state before promoting a General Sale record to a Special Customer card
  const [pendingPromoteSale, setPendingPromoteSale] = useState<
    (typeof generalCustomerSales)[0] | null
  >(null);

  // Owner-only Edit Modal state for General Customer History rows (just name + phone)
  const [editingGeneralSale, setEditingGeneralSale] = useState<
    (typeof generalCustomerSales)[0] | null
  >(null);
  const [editGeneralName, setEditGeneralName] = useState('');
  const [editGeneralPhone, setEditGeneralPhone] = useState('');
  const [editGeneralError, setEditGeneralError] = useState<string | null>(null);

  // Inline Edit Basic Info state on Dedicated Customer Page
  const [isEditingInfo, setIsEditingInfo] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Add New Transaction Modal on Dedicated Customer Page
  const [isAddTxModalOpen, setIsAddTxModalOpen] = useState(false);
  const [txVariantId, setTxVariantId] = useState('');
  const [txProductName, setTxProductName] = useState('');
  const [txQuantity, setTxQuantity] = useState('1');
  const [txTotalBill, setTxTotalBill] = useState('');
  const [txPaidAmount, setTxPaidAmount] = useState('');
  const [txPaymentMethod, setTxPaymentMethod] = useState<PaymentMethod>('CASH');
  const [txNotes, setTxNotes] = useState('');
  const [txError, setTxError] = useState<string | null>(null);

  const selectedTxVariant = variants.find(v => v.id === txVariantId);
  const selectedTxProduct = selectedTxVariant ? products.find(p => p.id === selectedTxVariant.product_id) : undefined;
  const selectedTxUnit = resolveStockUnit({ parentCategory: selectedTxProduct?.parent_category });
  const selectedTxIsGauge = selectedTxUnit === 'GAUGE';

  const getRecordUnit = (rec: { unit?: StockUnit; variant_id?: string }): StockUnit => {
    const v = rec.variant_id ? variants.find(item => item.id === rec.variant_id) : undefined;
    const p = v ? products.find(prod => prod.id === v.product_id) : undefined;
    return resolveStockUnit({ unit: rec.unit, parentCategory: p?.parent_category });
  };

  // Settle Due Modal on Dedicated Customer Page
  const [settleDueId, setSettleDueId] = useState<string | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleMethod, setSettleMethod] = useState<PaymentMethod>('CASH');
  const [settleNote, setSettleNote] = useState('');

  // Toast feedback
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const triggerToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  // Send SMS Modal State
  const [isSmsModalOpen, setIsSmsModalOpen] = useState(false);
  const [smsInitialCustomerKey, setSmsInitialCustomerKey] = useState<string | null>(null);
  const openSmsModal = (customerIdOrSaleId?: string | null) => {
    setSmsInitialCustomerKey(customerIdOrSaleId ?? null);
    setIsSmsModalOpen(true);
  };

  // Compute unified transactions, total income (মোট আয়), and total due (মোট বাকি) using the shared pure ledger engine
  const enrichedSpecialCustomers = useMemo(() => {
    return specialCustomers.map(sc => computeSpecialCustomerLedger(sc, dues));
  }, [specialCustomers, dues]);

  // Top 2 KPI Summary Metrics:
  // 1. Total বিশেষ কাস্টমার X জন
  // 2. মোট আয় (from them)
  const summaryMetrics = useMemo(() => {
    const loadedSpecialCount = enrichedSpecialCustomers.length;
    const totalSpecialCount =
      pagination.specialCustomers.hasMore && serverStats.customers
        ? Math.max(loadedSpecialCount, serverStats.customers.specialCount)
        : loadedSpecialCount;
    const totalSpecialIncomeBDT = enrichedSpecialCustomers.reduce(
      (sum, item) => sum + item.totalIncomeBDT,
      0
    );
    const totalSpecialDueBDT = enrichedSpecialCustomers.reduce(
      (sum, item) => sum + item.totalDueBDT,
      0
    );
    return {
      totalSpecialCount,
      totalSpecialIncomeBDT,
      totalSpecialDueBDT,
    };
  }, [enrichedSpecialCustomers, pagination.specialCustomers.hasMore, serverStats.customers]);

  // Filtered Special Customers for the "বিশেষ কাস্টমার গণ" block
  const filteredSpecialCustomers = useMemo(() => {
    const q = banglaToEnglishDigits(specialSearch).trim().toLowerCase();
    if (!q) return enrichedSpecialCustomers;
    return enrichedSpecialCustomers.filter(({ customer }) => {
      return (
        banglaToEnglishDigits(customer.name).toLowerCase().includes(q) ||
        banglaToEnglishDigits(customer.phone).toLowerCase().includes(q) ||
        (customer.address && banglaToEnglishDigits(customer.address).toLowerCase().includes(q)) ||
        (customer.notes && banglaToEnglishDigits(customer.notes).toLowerCase().includes(q))
      );
    });
  }, [enrichedSpecialCustomers, specialSearch]);

  // Live receipt -> DueRecord lookup so General Customer History reflects real-time due payments & return credits
  const dueByReceiptMap = useMemo(() => {
    const map = new Map<string, typeof dues[number]>();
    dues.forEach(d => {
      const code = normalizeReceiptCode(d.receipt_number);
      if (code && !map.has(code)) {
        map.set(code, d);
      }
    });
    return map;
  }, [dues]);

  // Filtered & live-reconciled General Customer History ("সংরক্ষিত সাধারণ কাস্টমার হিস্ট্রি")
  const filteredGeneralSales = useMemo(() => {
    const reconciled = generalCustomerSales.map(sale => {
      const matchedDue = dueByReceiptMap.get(normalizeReceiptCode(sale.receipt_number));
      if (!matchedDue) return sale;
      return {
        ...sale,
        paid_amount_bdt: matchedDue.paid_amount_bdt,
        due_amount_bdt: matchedDue.due_amount_bdt,
      };
    });
    const q = banglaToEnglishDigits(generalSearch).trim().toLowerCase();
    if (!q) return reconciled;
    return reconciled.filter(sale => {
      return (
        banglaToEnglishDigits(sale.customer_ref).toLowerCase().includes(q) ||
        (sale.customer_name && banglaToEnglishDigits(sale.customer_name).toLowerCase().includes(q)) ||
        (sale.customer_phone && banglaToEnglishDigits(sale.customer_phone).toLowerCase().includes(q)) ||
        banglaToEnglishDigits(sale.receipt_number).toLowerCase().includes(q) ||
        banglaToEnglishDigits(sale.product_name).toLowerCase().includes(q) ||
        banglaToEnglishDigits(sale.sku).toLowerCase().includes(q)
      );
    });
  }, [generalCustomerSales, generalSearch, dueByReceiptMap]);

  // Selected Special Customer for Dedicated Page
  const activeCustomerData = useMemo(() => {
    if (!selectedCustomerId) return null;
    return enrichedSpecialCustomers.find(c => c.customer.id === selectedCustomerId) || null;
  }, [enrichedSpecialCustomers, selectedCustomerId]);

  const handleOpenCustomerPage = (sc: SpecialCustomer) => {
    setSelectedCustomerId(sc.id);
    setIsEditingInfo(false);
    setEditName(sc.name);
    setEditPhone(sc.phone);
    setEditAddress(sc.address || '');
    setEditNotes(sc.notes || '');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStartEditInfo = () => {
    if (!isOwnerAdmin || !activeCustomerData) return;
    const { customer } = activeCustomerData;
    setEditName(customer.name);
    setEditPhone(customer.phone);
    setEditAddress(customer.address || '');
    setEditNotes(customer.notes || '');
    setIsEditingInfo(true);
  };

  const handleSaveBasicInfo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwnerAdmin || !activeCustomerData || !editName.trim()) return;
    updateSpecialCustomer(activeCustomerData.customer.id, {
      name: editName.trim(),
      phone: editPhone.trim(),
      address: editAddress.trim(),
      notes: editNotes.trim(),
    });
    setIsEditingInfo(false);
    triggerToast(
      language === 'bn'
        ? 'কাস্টমারের তথ্য সফলভাবে আপডেট করা হয়েছে।'
        : 'Customer information updated successfully.'
    );
  };

  const handleCreateSpecialCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = addSpecialCustomer({
      name: newName.trim(),
      phone: newPhone.trim(),
      address: newAddress.trim(),
      notes: newNotes.trim(),
    });
    setNewName('');
    setNewPhone('');
    setNewAddress('');
    setNewNotes('');
    setIsCreateModalOpen(false);
    triggerToast(
      language === 'bn'
        ? `বিশেষ কাস্টমার "${created.name}" যুক্ত করা হয়েছে।`
        : `Added "${created.name}" to Special Customers.`
    );
  };

  const handleConfirmDelete = () => {
    if (!isOwnerAdmin || !pendingDelete) return;
    if (pendingDelete.kind === 'special') {
      deleteSpecialCustomer(pendingDelete.id);
      if (selectedCustomerId === pendingDelete.id) {
        setSelectedCustomerId(null);
      }
      triggerToast(
        language === 'bn'
          ? `বিশেষ কাস্টমার "${pendingDelete.label}" মুছে ফেলা হয়েছে।`
          : `Deleted special customer "${pendingDelete.label}".`
      );
    } else {
      deleteGeneralCustomerSale(pendingDelete.id);
      triggerToast(
        language === 'bn'
          ? `বিক্রয় ইতিহাস "${pendingDelete.label}" মুছে ফেলা হয়েছে।`
          : `Deleted customer history record "${pendingDelete.label}".`
      );
    }
    setPendingDelete(null);
  };

  const renderDeleteConfirmModal = () => {
    if (!isOwnerAdmin || !pendingDelete || typeof document === 'undefined') return null;
    const isSpecial = pendingDelete.kind === 'special';
    return createPortal(
      <div
        className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 animate-fadeIn"
        onClick={e => {
          if (e.target === e.currentTarget) setPendingDelete(null);
        }}
        role="dialog"
        aria-modal="true"
      >
        <div className="bg-[#FFFFFF] border border-[#DDD3C4] rounded-sm max-w-sm w-full shadow-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#EFEAE1] flex items-center justify-between bg-[#FAF8F5]">
            <h3 className="font-serif-luxury text-base font-bold text-[#1F1914]">
              {isSpecial
                ? language === 'bn' ? 'কাস্টমার কার্ড মুছবেন?' : 'Delete Customer Card?'
                : language === 'bn' ? 'লেনদেন ইতিহাস মুছবেন?' : 'Delete History Record?'}
            </h3>
            <button
              type="button"
              onClick={() => setPendingDelete(null)}
              className="text-[#8C7A6B] hover:text-[#1F1914] p-1 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-4 text-xs text-[#5C4F43] space-y-2">
            <p className="leading-relaxed">
              {isSpecial
                ? language === 'bn'
                  ? `আপনি কি নিশ্চিতভাবে "${pendingDelete.label}"-এর বিশেষ কাস্টমার কার্ডটি মুছে ফেলতে চান? এটি আর ফিরিয়ে আনা যাবে না।`
                  : `Are you sure you want to delete the customer card for "${pendingDelete.label}"? This action cannot be undone.`
                : language === 'bn'
                  ? `আপনি কি নিশ্চিতভাবে "${pendingDelete.label}" রেকর্ডটি কাস্টমার ইতিহাস থেকে মুছে ফেলতে চান?`
                  : `Are you sure you want to permanently remove "${pendingDelete.label}" from customer history?`}
            </p>
          </div>
          <div className="px-4 py-3 bg-[#FAF8F5] border-t border-[#EFEAE1] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingDelete(null)}
              className="px-3.5 py-1.5 text-xs font-semibold text-[#5C4F43] hover:bg-[#EFE9DF] rounded-xs cursor-pointer transition-colors"
            >
              {language === 'bn' ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-xs shadow-xs cursor-pointer transition-colors"
            >
              {language === 'bn' ? 'হ্যাঁ, মুছুন' : 'Yes, Delete'}
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  };

  const handleAddDirectTransaction = (e: React.FormEvent) => {
    e.preventDefault();
    setTxError(null);
    if (!activeCustomerData) return;
    const selectedVar = variants.find(v => v.id === txVariantId);
    const selectedProd = products.find(p => p.id === selectedVar?.product_id);
    const varUnit = selectedVar ? getUnitForParentCategory(selectedProd?.parent_category) : 'PIECE';
    const isGaugeVar = varUnit === 'GAUGE';
    const qty = roundStockQuantity(
      Math.max(isGaugeVar ? MIN_GAUGE_GIRA_STEP : 1, parseBanglaNumber(txQuantity, 1)),
      isGaugeVar
    );
    const total = Math.max(0, Math.round(Number(txTotalBill) || 0));
    const paid = Math.min(total, Math.max(0, Math.round(Number(txPaidAmount) || 0)));
    const due = Math.max(0, total - paid);
    if (total <= 0) return;

    if (selectedVar && qty > selectedVar.stock_quantity + 0.0001) {
      setTxError(
        language === 'bn'
          ? `স্টক পর্যাপ্ত নয়: ${selectedVar.sku}-এ মাত্র ${formatUnitQuantity(selectedVar.stock_quantity, varUnit, 'bn')} মজুত আছে।`
          : `Insufficient stock: only ${formatUnitQuantity(selectedVar.stock_quantity, varUnit, 'en')} available for ${selectedVar.sku}.`
      );
      return;
    }

    const grossCatalogBill = selectedVar ? Math.max(0, Math.round(selectedVar.price * qty)) : total;
    const impliedDiscount = selectedVar ? Math.max(0, grossCatalogBill - total) : 0;

    const resolvedProductTitle =
      txProductName.trim() ||
      (selectedVar && selectedProd
        ? `${selectedProd.name} (${selectedVar.size} · ${selectedVar.color})`
        : 'Boutique Garment Purchase');

    const seed = Math.floor(100000 + Math.random() * 900000);
    const receiptNo = `REC-${seed}`;

    const createdTx = addSpecialCustomerTransaction(
      activeCustomerData.customer.id,
      {
        receipt_number: receiptNo,
        variant_id: selectedVar?.id,
        sku: selectedVar?.sku,
        product_name: resolvedProductTitle,
        unit: selectedVar ? varUnit : undefined,
        quantity: qty,
        total_bill_bdt: total,
        discount_amount_bdt: impliedDiscount,
        paid_amount_bdt: paid,
        due_amount_bdt: due,
        payment_method: txPaymentMethod,
        notes: txNotes.trim() || 'Direct Special Customer Ledger Entry',
      },
      { syncStockAndCash: true }
    );

    if (!createdTx) {
      setTxError(
        language === 'bn'
          ? 'লেনদেন সংরক্ষণ করা যায়নি — স্টক বা পরিমাণ পুনরায় যাচাই করুন।'
          : 'Could not save transaction — please verify available stock and amount.'
      );
      return;
    }

    setTxVariantId('');
    setTxProductName('');
    setTxQuantity('1');
    setTxTotalBill('');
    setTxPaidAmount('');
    setTxNotes('');
    setTxError(null);
    setIsAddTxModalOpen(false);
    triggerToast(
      language === 'bn'
        ? `নতুন লেনদেন (#${receiptNo}) কাস্টমার খাতায় যুক্ত হয়েছে${selectedVar ? ' ও স্টক সমন্বিত হয়েছে' : ''}।`
        : `Recorded transaction #${receiptNo} for ${activeCustomerData.customer.name}${selectedVar ? ' & synced stock' : ''}.`
    );
  };

  const handlePromoteGeneralToSpecial = (sale: typeof generalCustomerSales[0]) => {
    const cleanPhone = sale.customer_phone || '';
    const cleanName = sale.customer_name || sale.customer_ref;

    const initialTx: SpecialCustomerTransaction = {
      id: `sctx-promo-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      receipt_number: sale.receipt_number,
      variant_id: sale.variant_id,
      sku: sale.sku,
      product_name: `${sale.product_name}${sale.size || sale.color ? ` (${[sale.size, sale.color].filter(Boolean).join(' · ')})` : ''}`,
      unit: sale.unit,
      quantity: sale.quantity,
      total_bill_bdt: sale.total_bill_bdt,
      discount_amount_bdt: sale.discount_amount_bdt,
      paid_amount_bdt: sale.paid_amount_bdt,
      due_amount_bdt: sale.due_amount_bdt,
      payment_method: sale.payment_method,
      notes: `Initial recorded sale (${sale.customer_ref})`,
      items: sale.items,
      created_at: sale.created_at || new Date().toISOString(),
    };

    addSpecialCustomer({
      name: cleanName,
      phone: cleanPhone,
      address: '',
      notes: `Promoted from General Sale #${sale.receipt_number}`,
      initialTransactions: [initialTx],
    });

    triggerToast(
      language === 'bn'
        ? `"${cleanName}"-কে বিশেষ কাস্টমার তালিকায় যুক্ত করা হয়েছে!`
        : `Added "${cleanName}" to Special Customers!`
    );
  };

  const openEditGeneralSaleModal = (sale: (typeof generalCustomerSales)[0]) => {
    if (!isOwnerAdmin) return;
    const contact = extractEditableCustomerContact(
      sale.customer_ref,
      sale.customer_name,
      sale.customer_phone
    );
    setEditingGeneralSale(sale);
    setEditGeneralName(contact.name);
    setEditGeneralPhone(contact.phone);
    setEditGeneralError(null);
  };

  const handleSaveGeneralSaleEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwnerAdmin || !editingGeneralSale) return;
    if (!editGeneralName.trim() && !editGeneralPhone.trim()) {
      setEditGeneralError(
        language === 'bn'
          ? 'ক্রেতার নাম অথবা মোবাইল নম্বর অন্তত একটি লিখুন।'
          : 'Please enter at least a customer name or phone number.'
      );
      return;
    }

    const ok = updateGeneralCustomerSaleInfo(editingGeneralSale.id, {
      customer_name: editGeneralName,
      customer_phone: editGeneralPhone,
    });
    if (!ok) {
      setEditGeneralError(
        language === 'bn'
          ? 'শুধুমাত্র মালিক এই তথ্য সম্পাদনা করতে পারবেন।'
          : 'Only the store owner can edit customer details.'
      );
      return;
    }

    setEditingGeneralSale(null);
    setEditGeneralError(null);
    triggerToast(
      language === 'bn'
        ? 'কাস্টমারের নাম ও মোবাইল নম্বর আপডেট হয়েছে।'
        : 'Customer name and phone number updated.'
    );
  };

  const getPaymentBadge = (method: PaymentMethod) => {
    if (method === 'BKASH') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-2xs text-[10px] font-semibold bg-[#FDF2F8] text-[#BE185D] border border-[#FBCFE8]">
          <Smartphone className="w-2.5 h-2.5" />
          <span>{t.paymentMfs}</span>
        </span>
      );
    }
    if (method === 'CARD') {
      return (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-2xs text-[10px] font-semibold bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE]">
          <CreditCard className="w-2.5 h-2.5" />
          <span>{t.paymentCard}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-2xs text-[10px] font-semibold bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]">
        <Banknote className="w-2.5 h-2.5" />
        <span>{t.paymentCash}</span>
      </span>
    );
  };

  // ============================================================================
  // DEDICATED SPECIFIC CUSTOMER PAGE VIEW
  // ============================================================================
  if (activeCustomerData) {
    const { customer, transactions, matchingDues, totalIncomeBDT, totalDueBDT, totalBillBDT } =
      activeCustomerData;

    const handleExportSingleCustomerReport = () => {
      const isBn = language === 'bn';
      const headers = isBn
        ? ['তারিখ', 'রশিদ #', 'পোশাকের বিবরণ', 'পরিমাণ', 'মোট বিল', 'প্রাপ্ত আয়', 'বকেয়া', 'পেমেন্ট মাধ্যম', 'নোট']
        : ['Date', 'Receipt #', 'Product', 'Qty', 'Total Bill', 'Paid Amount', 'Due Balance', 'Payment', 'Notes'];

      let totalPieceQty = 0;
      let totalGaugeQty = 0;
      const rows: (string | number)[][] = transactions.map(tx => {
        let txQtyDisplay = '';
        if (tx.items && tx.items.length > 1) {
          let pQty = 0;
          let gQty = 0;
          tx.items.forEach(li => {
            if (resolveStockUnit({ unit: li.unit }) === 'GAUGE') gQty += li.quantity;
            else pQty += li.quantity;
          });
          totalPieceQty += pQty;
          totalGaugeQty += gQty;
          txQtyDisplay = formatDualUnitTotals(pQty, gQty, language);
        } else {
          const txUnit = getRecordUnit(tx);
          if (txUnit === 'GAUGE') totalGaugeQty += tx.quantity;
          else totalPieceQty += tx.quantity;
          txQtyDisplay = formatUnitQuantity(tx.quantity, txUnit, language);
        }

        return [
          formatDateTime(tx.created_at),
          `#${tx.receipt_number}`,
          tx.product_name,
          txQtyDisplay,
          formatReportCurrency(tx.total_bill_bdt, language),
          formatReportCurrency(tx.paid_amount_bdt, language),
          formatReportCurrency(tx.due_amount_bdt, language),
          tx.payment_method === 'BKASH'
            ? isBn ? 'বিকাশ / নগদ' : 'bKash / Nagad'
            : tx.payment_method === 'CARD'
              ? isBn ? 'অনলাইন' : 'Online'
              : isBn ? 'ক্যাশ' : 'Cash',
          tx.notes || '—',
        ];
      });

      const dualQtySummary = formatDualUnitTotals(totalPieceQty, totalGaugeQty, language);
      const summaryIdx = rows.length;
      rows.push([
        isBn ? 'মোট হিসাব' : 'Total Summary',
        '',
        isBn
          ? `${formatReportNumber(transactions.length, language)} টি লেনদেন`
          : `${transactions.length} transactions`,
        dualQtySummary,
        formatReportCurrency(totalBillBDT, language),
        formatReportCurrency(totalIncomeBDT, language),
        formatReportCurrency(totalDueBDT, language),
        '',
        '',
      ]);

      const metadata = [
        { label: isBn ? 'কাস্টমারের নাম' : 'Customer', value: customer.name },
        ...(customer.phone ? [{ label: isBn ? 'মোবাইল' : 'Phone', value: customer.phone }] : []),
        ...(customer.address ? [{ label: isBn ? 'ঠিকানা' : 'Address', value: customer.address }] : []),
        ...(customer.notes ? [{ label: isBn ? 'নোট' : 'Notes', value: customer.notes }] : []),
      ];

      downloadHtmlReport({
        filenamePrefix: `${branding.slug}-customer-${customer.name.replace(/\s+/g, '-').toLowerCase()}`,
        title: isBn ? `${customer.name} — লেনদেন খাতা` : `${customer.name} — Account Statement`,
        subtitle: isBn
          ? 'বিশেষ কাস্টমারের সম্পূর্ণ ক্রয়, পরিশোধ এবং বকেয়ার বিবরণী।'
          : 'Individual special customer statement of purchases, payments, and outstanding balance.',
        language,
        orientation: 'landscape',
        metadata,
        summaryCards: [
          {
            label: isBn ? 'মোট বিল' : 'Total Billed',
            value: formatReportCurrency(totalBillBDT, language),
            tone: 'dark',
          },
          {
            label: isBn ? 'মোট প্রাপ্ত আয়' : 'Total Paid',
            value: formatReportCurrency(totalIncomeBDT, language),
            tone: 'positive',
          },
          {
            label: isBn ? 'বর্তমান বকেয়া' : 'Current Due',
            value: formatReportCurrency(totalDueBDT, language),
            tone: totalDueBDT > 0 ? 'warning' : 'neutral',
          },
          {
            label: isBn ? 'লেনদেন সংখ্যা' : 'Transactions',
            value: formatReportNumber(transactions.length, language),
            sub: isBn ? `মোট ${dualQtySummary}` : `${dualQtySummary} total`,
            tone: 'neutral',
          },
        ],
        headers,
        rows,
        monoColumns: [1],
        numericColumns: [3, 4, 5, 6],
        summaryRowIndices: [summaryIdx],
      });
      triggerToast(
        isBn
          ? `${customer.name}-এর সম্পূর্ণ লেনদেন খাতা HTML রিপোর্ট ডাউনলোড হয়েছে।`
          : `Exported offline HTML ledger for ${customer.name}.`
      );
    };

    return (
      <div className="space-y-6 animate-fadeIn pb-12">
        {/* Top Back Navigation & Action Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E8E2D9]">
          <button
            type="button"
            onClick={() => setSelectedCustomerId(null)}
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#2C241E] hover:text-[#644A32] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] px-3.5 py-2 rounded-sm shadow-2xs transition-all cursor-pointer w-fit"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>
              {language === 'bn' ? 'কাস্টমার খাতায় ফিরে যান' : 'Back to Customer Ledger'}
            </span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {isOwnerAdmin && (
              <button
                type="button"
                onClick={handleExportSingleCustomerReport}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[42px] sm:min-h-[36px] text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm shadow-2xs transition-colors cursor-pointer"
                title={language === 'bn' ? 'এই কাস্টমারের খাতা HTML রিপোর্ট ডাউনলোড করুন' : 'Download Customer Ledger HTML Report'}
              >
                <Download className="w-3.5 h-3.5 text-[#644A32]" />
                <span>HTML</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openSmsModal(customer.id)}
              data-testid="customer-profile-send-sms-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] sm:min-h-[36px] text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm shadow-2xs transition-colors cursor-pointer"
              title={language === 'bn' ? `${customer.name}-কে এসএমএস পাঠান` : `Send SMS to ${customer.name}`}
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#644A32]" />
              <span>{language === 'bn' ? 'এসএমএস পাঠান' : 'Send SMS'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsAddTxModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] sm:min-h-[36px] text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-sm shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#E2D4C3]" />
              <span>
                {language === 'bn' ? '+ নতুন লেনদেন যোগ করুন' : '+ Record Transaction'}
              </span>
            </button>
            {isOwnerAdmin && (
              <button
                type="button"
                onClick={() =>
                  setPendingDelete({
                    kind: 'special',
                    id: customer.id,
                    label: customer.name,
                  })
                }
                className="p-2 text-[#8C7A6B] hover:text-[#DC2626] bg-white hover:bg-[#FEF2F2] border border-[#E8E2D9] hover:border-[#FECACA] rounded-sm transition-colors cursor-pointer"
                title={language === 'bn' ? 'কাস্টমার মুছুন' : 'Delete Customer'}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {toastMsg && (
          <div className="p-3 rounded-sm bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-xs flex items-center justify-between shadow-xs">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#059669]" />
              <span className="font-medium">{toastMsg}</span>
            </div>
            <button onClick={() => setToastMsg(null)} className="text-xs underline">
              ✕
            </button>
          </div>
        )}

        {/* Customer Profile Card with Editable Basic Info */}
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 sm:p-6 shadow-xs">
          {!isEditingInfo || !isOwnerAdmin ? (
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-sm bg-[#2C241E] text-[#D4AF37] flex items-center justify-center font-serif-luxury font-bold text-base shrink-0 shadow-xs">
                  {customer.name.charAt(0).toUpperCase()}
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="font-serif-luxury text-xl sm:text-2xl font-bold text-[#1F1914]">
                      {customer.name}
                    </h1>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-2xs text-[10px] font-bold uppercase tracking-wider bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]">
                      <Crown className="w-3 h-3 text-[#D97706]" />
                      <span>{language === 'bn' ? 'বিশেষ কাস্টমার' : 'Special Customer'}</span>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#5A4D41] pt-1">
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#1F1914]">
                      <Phone className="w-3.5 h-3.5 text-[#8C7A6B]" />
                      <span>{customer.phone || (language === 'bn' ? 'নম্বর দেওয়া হয়নি' : 'No phone')}</span>
                    </span>
                    {customer.address && (
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#8C7A6B]" />
                        <span>{customer.address}</span>
                      </span>
                    )}
                  </div>

                  {customer.notes && (
                    <p className="text-xs text-[#6B5E52] bg-[#FAF8F5] border border-[#EFE9DF] px-3 py-1.5 rounded-xs mt-2 max-w-2xl">
                      {customer.notes}
                    </p>
                  )}
                </div>
              </div>

              {isOwnerAdmin && (
                <button
                  type="button"
                  onClick={handleStartEditInfo}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#2C241E] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-xs transition-colors cursor-pointer self-start"
                >
                  <Edit3 className="w-3.5 h-3.5 text-[#644A32]" />
                  <span>{language === 'bn' ? 'নাম ও তথ্য পরিবর্তন' : 'Edit Basic Info'}</span>
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={handleSaveBasicInfo} className="space-y-4">
              <div className="flex items-center justify-between border-b border-[#F0EBE1] pb-2.5">
                <h3 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                  {language === 'bn' ? 'কাস্টমারের তথ্য সম্পাদনা করুন' : 'Edit Customer Information'}
                </h3>
                <button
                  type="button"
                  onClick={() => setIsEditingInfo(false)}
                  className="text-[#8C7A6B] hover:text-[#1F1914] p-1 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                <div>
                  <label className="block font-semibold text-[#2C241E] mb-1">
                    {language === 'bn' ? 'কাস্টমারের নাম *' : 'Customer Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={e => setEditName(e.target.value)}
                    className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#2C241E] mb-1">
                    {language === 'bn' ? 'মোবাইল নম্বর' : 'Mobile Number'}
                  </label>
                  <input
                    type="text"
                    value={editPhone}
                    onChange={e => setEditPhone(e.target.value)}
                    className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] font-mono focus:outline-none focus:border-[#2C241E]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#2C241E] mb-1">
                    {language === 'bn' ? 'ঠিকানা' : 'Address / Location'}
                  </label>
                  <input
                    type="text"
                    value={editAddress}
                    onChange={e => setEditAddress(e.target.value)}
                    className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#2C241E] mb-1">
                    {language === 'bn' ? 'নোট / পছন্দ' : 'Notes / Preferences'}
                  </label>
                  <input
                    type="text"
                    value={editNotes}
                    onChange={e => setEditNotes(e.target.value)}
                    className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditingInfo(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs shadow-xs cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 text-[#E2D4C3]" />
                  <span>{language === 'bn' ? 'সংরক্ষণ করুন' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Specific Customer Financial KPI Cards (Income, Due, Total Purchases) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          {/* Card 1: Total Income from this Customer */}
          <div className="bg-[#FFFFFF] border border-[#BBF7D0] rounded-sm p-3.5 sm:p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#15803D]">
                {language === 'bn' ? 'মোট আয় (পরিশোধিত)' : 'Total Income (Paid)'}
              </span>
              <div className="w-7 h-7 rounded-xs bg-[#F0FDF4] border border-[#BBF7D0] flex items-center justify-center text-[#15803D]">
                <Wallet className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="mt-1 font-serif-luxury text-lg sm:text-xl font-bold text-[#15803D] tabular-nums">
              <BdtPrice amount={totalIncomeBDT} />
            </div>
            <p className="text-[10.5px] text-[#6B5E52] mt-1">
              {language === 'bn'
                ? 'এই কাস্টমারের থেকে প্রাপ্ত সর্বমোট ক্যাশ/বিকাশ-নগদ/অনলাইন আয়'
                : 'Total realized revenue collected from this customer'}
            </p>
          </div>

          {/* Card 2: Total Due (বাকি) */}
          <div className="bg-[#FFFFFF] border border-[#FDBA74] rounded-sm p-3.5 sm:p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#C2410C]">
                {language === 'bn' ? 'বর্তমান বাকি (বকেয়া)' : 'Current Due Balance'}
              </span>
              <div className="w-7 h-7 rounded-xs bg-[#FFF7ED] border border-[#FDBA74] flex items-center justify-center text-[#C2410C]">
                <BookOpen className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="mt-1 font-serif-luxury text-lg sm:text-xl font-bold text-[#C2410C] tabular-nums">
              <BdtPrice amount={totalDueBDT} />
            </div>
            <p className="text-[10.5px] text-[#6B5E52] mt-1">
              {totalDueBDT > 0
                ? language === 'bn'
                  ? 'বাকি খাতার সাথে স্বয়ংক্রিয়ভাবে সমন্বিত বকেয়া'
                  : 'Outstanding balance synced with Due Tracker'
                : language === 'bn'
                  ? 'কোনো বকেয়া নেই — সম্পূর্ণ পরিশোধিত'
                  : 'No outstanding due balance'}
            </p>
          </div>

          {/* Card 3: Total Bill & Transactions Count */}
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-3.5 sm:p-4 shadow-2xs">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6B5E52]">
                {language === 'bn' ? 'মোট কেনাকাটা ও বিল' : 'Total Purchases & Bills'}
              </span>
              <div className="w-7 h-7 rounded-xs bg-[#FAF8F5] border border-[#E8E2D9] flex items-center justify-center text-[#2C241E]">
                <ShoppingBag className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="mt-1 font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914] tabular-nums">
              <BdtPrice amount={totalBillBDT} />
            </div>
            <p className="text-[10.5px] text-[#6B5E52] mt-1">
              {language === 'bn'
                ? `মোট ${toBanglaDigits(transactions.length)}টি রেকর্ডকৃত লেনদেন`
                : `Across ${transactions.length} recorded transactions`}
            </p>
          </div>
        </div>

        {/* Active Due Settlement Banner if customer has open DueRecord in বাকি খাতা */}
        {matchingDues.filter(d => d.due_amount_bdt > 0).length > 0 && (
          <div className="bg-[#FFF7ED] border border-[#FDBA74] rounded-sm p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#9A3412] flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-[#C2410C]" />
                <span>
                  {language === 'bn'
                    ? 'বকেয়া বিল পরিশোধ (বাকি খাতা সিঙ্কড)'
                    : 'Active Due Bills (Synced with বাকি খাতা)'}
                </span>
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {matchingDues
                .filter(d => d.due_amount_bdt > 0)
                .map(d => (
                  <div
                    key={d.id}
                    className="bg-white border border-[#FED7AA] rounded-xs p-3 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-[#1F1914] truncate">
                        {onOpenDueRecord ? (
                          <button
                            type="button"
                            onClick={() => onOpenDueRecord(d.id, d.receipt_number)}
                            className="hover:underline text-left cursor-pointer"
                            title={language === 'bn' ? 'বাকি খাতায় বিস্তারিত দেখুন' : 'Inspect in Due Tracker'}
                          >
                            #{d.receipt_number}
                          </button>
                        ) : (
                          `#${d.receipt_number}`
                        )}{' '}
                        · {d.product_name}
                      </div>
                      <div className="text-[11px] text-[#9A3412] font-mono mt-0.5">
                        {language === 'bn' ? 'বাকি:' : 'Due:'} ৳{formatNumber(d.due_amount_bdt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onOpenDueRecord && (
                        <button
                          type="button"
                          onClick={() => onOpenDueRecord(d.id, d.receipt_number)}
                          className="px-2 py-1.5 text-[10.5px] font-semibold bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#9A3412] border border-[#FED7AA] rounded-2xs transition-colors cursor-pointer"
                        >
                          {language === 'bn' ? 'খাতা →' : 'Ledger →'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setSettleDueId(d.id);
                          setSettleAmount(String(d.due_amount_bdt));
                          setSettleNote('');
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-bold bg-[#C2410C] hover:bg-[#9A3412] text-white rounded-2xs transition-colors cursor-pointer"
                      >
                        {language === 'bn' ? 'জমা নিন' : 'Collect Due'}
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Customer Transaction History Table */}
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm overflow-hidden shadow-xs">
          <div className="px-5 py-4 border-b border-[#E8E2D9] flex items-center justify-between bg-[#FAF8F5]">
            <div>
              <h2 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                {language === 'bn'
                  ? 'লেনদেন ও কেনাকাটার সম্পূর্ণ বিবরণী'
                  : 'Complete Transaction & Purchase History'}
              </h2>
              <p className="text-xs text-[#8C7A6B]">
                {language === 'bn'
                  ? `${customer.name}-এর সকল বিল, নগদ আয় এবং বাকির হিসাব`
                  : `All bills, income received, and due records for ${customer.name}`}
              </p>
            </div>
            <span className="text-xs font-mono font-semibold px-2.5 py-1 rounded-xs bg-[#EFE9DF] text-[#2C241E]">
              {formatNumber(transactions.length)}{' '}
              {language === 'bn' ? 'টি লেনদেন' : 'Transactions'}
            </span>
          </div>

          {transactions.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Receipt className="w-8 h-8 text-[#B8A99B] mx-auto stroke-[1.5]" />
              <p className="text-xs font-medium text-[#43372E]">
                {language === 'bn'
                  ? 'এই কাস্টমারের এখনো কোনো লেনদেন রেকর্ড করা হয়নি।'
                  : 'No transactions recorded for this customer yet.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF8F5] text-[10.5px] uppercase tracking-wider text-[#8C7A6B] border-b border-[#E8E2D9]">
                    <th className="py-3 px-4 font-semibold">
                      {language === 'bn' ? 'রসিদ ও তারিখ' : 'Bill # & Date'}
                    </th>
                    <th className="py-3 px-4 font-semibold">
                      {language === 'bn' ? 'পোশাক / আইটেম' : 'Product / Item'}
                    </th>
                    <th className="py-3 px-4 font-semibold text-center">
                      {language === 'bn' ? 'পরিমাণ' : 'Qty'}
                    </th>
                    <th className="py-3 px-4 font-semibold text-right">
                      {language === 'bn' ? 'মোট বিল' : 'Total Bill'}
                    </th>
                    <th className="py-3 px-4 font-semibold text-right">
                      {language === 'bn' ? 'প্রাপ্ত আয়' : 'Income (Paid)'}
                    </th>
                    <th className="py-3 px-4 font-semibold text-right">
                      {language === 'bn' ? 'বাকি' : 'Due'}
                    </th>
                    <th className="py-3 px-4 font-semibold text-center">
                      {language === 'bn' ? 'মাধ্যম' : 'Method'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EBE1]">
                  {transactions.map(tx => (
                    <tr key={tx.id} className="hover:bg-[#FAF8F5]/80 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-bold text-[#1F1914]">
                          #{tx.receipt_number}
                        </div>
                        <div className="text-[10.5px] text-[#8C7A6B] font-mono">
                          {formatDateTime(tx.created_at)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#1F1914]">{tx.product_name}</div>
                        {tx.sku && (
                          <span className="text-[10px] font-mono text-[#6B5E52] bg-[#F5F1EA] px-1.5 py-0.2 rounded-2xs inline-block mt-0.5">
                            {tx.sku}
                          </span>
                        )}
                        {tx.notes && (
                          <div className="text-[10.5px] text-[#8C7A6B] mt-0.5">{tx.notes}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-[#1F1914] whitespace-nowrap">
                        {tx.items && tx.items.length > 1
                          ? (() => {
                              let pQty = 0;
                              let gQty = 0;
                              tx.items.forEach(li => {
                                if (resolveStockUnit({ unit: li.unit }) === 'GAUGE') gQty += li.quantity;
                                else pQty += li.quantity;
                              });
                              return formatDualUnitTotals(pQty, gQty, language);
                            })()
                          : formatUnitQuantity(tx.quantity, getRecordUnit(tx), language)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-[#1F1914]">
                        ৳{formatNumber(tx.total_bill_bdt)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-[#15803D]">
                        ৳{formatNumber(tx.paid_amount_bdt)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold">
                        {tx.due_amount_bdt > 0 ? (() => {
                          const linkedDue = matchingDues.find(
                            d => normalizeReceiptCode(d.receipt_number) === normalizeReceiptCode(tx.receipt_number)
                          );
                          return linkedDue && onOpenDueRecord ? (
                            <button
                              type="button"
                              onClick={() => onOpenDueRecord(linkedDue.id, linkedDue.receipt_number)}
                              className="text-[#C2410C] bg-[#FFF7ED] hover:bg-[#FFEDD5] px-1.5 py-0.5 rounded-2xs border border-[#FDBA74] cursor-pointer transition-colors"
                              title={language === 'bn' ? 'বাকি খাতায় খুলুন' : 'Open in Due Tracker'}
                            >
                              ৳{formatNumber(tx.due_amount_bdt)} →
                            </button>
                          ) : (
                            <span className="text-[#C2410C] bg-[#FFF7ED] px-1.5 py-0.5 rounded-2xs border border-[#FDBA74]">
                              ৳{formatNumber(tx.due_amount_bdt)}
                            </span>
                          );
                        })() : (
                          <span className="text-[#8C7A6B]">৳{formatNumber(0)}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">{getPaymentBadge(tx.payment_method)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Modal: Record Direct Transaction for this Special Customer */}
        {isAddTxModalOpen && typeof document !== 'undefined' && createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn"
            onClick={e => {
              if (e.target === e.currentTarget) setIsAddTxModalOpen(false);
            }}
            role="dialog"
            aria-modal="true"
          >
            <div className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md md:max-w-[800px] w-full max-h-[96dvh] flex flex-col shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#E8E2D9] px-3.5 py-2 md:px-5 md:py-3 bg-white shrink-0">
                <div className="min-w-0">
                  <span className="text-[9.5px] md:text-[10.5px] uppercase tracking-wider font-bold text-[#8C7A6B] block leading-none">
                    {customer.name}
                  </span>
                  <h3 className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight mt-0.5 truncate">
                    {language === 'bn' ? 'নতুন লেনদেন রেকর্ড করুন' : 'Record Customer Transaction'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsAddTxModalOpen(false)}
                  className="text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] p-1.5 rounded-xs cursor-pointer shrink-0"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleAddDirectTransaction} className="flex flex-col min-h-0 flex-1 text-xs md:text-sm">
                <div className="p-2.5 md:p-4 overflow-y-auto flex-1">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-3.5 md:items-stretch">
                    {/* LEFT COLUMN: Catalog Item + Description & Qty + Notes */}
                    <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                      <div>
                        <label className="block text-[11px] md:text-[13px] font-semibold text-[#2C241E] mb-1 md:mb-1.5">
                          {language === 'bn' ? 'স্টক থেকে পোশাক নির্বাচন (ঐচ্ছিক)' : 'Select Catalog Item (Optional)'}
                        </label>
                        <select
                          value={txVariantId}
                          onChange={e => {
                            const vId = e.target.value;
                            setTxVariantId(vId);
                            setTxError(null);
                            const v = variants.find(item => item.id === vId);
                            const p = products.find(prod => prod.id === v?.product_id);
                            if (v && p) {
                              const vUnit = getUnitForParentCategory(p.parent_category);
                              const vIsGauge = vUnit === 'GAUGE';
                              setTxProductName(`${p.name} (${v.size} · ${v.color})`);
                              const rawQ = roundStockQuantity(
                                Math.max(vIsGauge ? MIN_GAUGE_GIRA_STEP : 1, parseBanglaNumber(txQuantity, 1)),
                                vIsGauge
                              );
                              const safeQ =
                                v.stock_quantity > 0
                                  ? roundStockQuantity(Math.min(rawQ, v.stock_quantity), vIsGauge)
                                  : rawQ;
                              setTxQuantity(String(safeQ));
                              const bill = Math.round(v.price * safeQ);
                              setTxTotalBill(String(bill));
                              setTxPaidAmount(String(bill));
                            }
                          }}
                          className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                        >
                          <option value="">
                            {language === 'bn' ? '-- কাস্টম আইটেম বা পোশাক বাছুন --' : '-- Custom or select item --'}
                          </option>
                          {variants.map(v => {
                            const p = products.find(prod => prod.id === v.product_id);
                            const vUnit = getUnitForParentCategory(p?.parent_category);
                            return (
                              <option key={v.id} value={v.id} disabled={v.stock_quantity <= 0}>
                                {p?.name || v.sku} ({v.size} · {v.color}) — ৳{v.price} [{formatUnitQuantity(v.stock_quantity, vUnit, language)} {language === 'bn' ? 'মজুত' : 'left'}]
                              </option>
                            );
                          })}
                        </select>
                        {txError && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-xs bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[11px] font-medium">
                            {txError}
                          </div>
                        )}
                      </div>

                      <div
                        className={`pt-2 md:pt-4 border-t border-[#F2EFE9] ${
                          selectedTxIsGauge ? 'space-y-2 md:space-y-3' : 'grid grid-cols-3 gap-2 md:gap-3'
                        }`}
                      >
                        <div className={selectedTxIsGauge ? 'min-w-0' : 'col-span-2 min-w-0'}>
                          <label className="block text-[11px] md:text-[13px] font-semibold text-[#2C241E] mb-1 md:mb-1.5">
                            {language === 'bn' ? 'পোশাক / বিবরণ *' : 'Product / Description *'}
                          </label>
                          <input
                            type="text"
                            required
                            value={txProductName}
                            onChange={e => setTxProductName(e.target.value)}
                            placeholder={language === 'bn' ? 'যেমন: জামদানি পাঞ্জাবি' : 'e.g. Jamdani Panjabi'}
                            className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-[11px] md:text-[13px] font-semibold text-[#2C241E] mb-1 md:mb-1.5">
                            {selectedTxIsGauge
                              ? language === 'bn'
                                ? 'পরিমাণ (গজ ও গিরা)'
                                : 'Qty (Gauge & Gira)'
                              : txVariantId
                                ? `${language === 'bn' ? 'পরিমাণ' : 'Qty'} (${getUnitLabel(selectedTxUnit, language, true)})`
                                : language === 'bn' ? 'সংখ্যা (পিস)' : 'Qty (pcs)'}
                          </label>
                          {selectedTxIsGauge ? (
                            <GaugeGiraInput
                              size="sm"
                              min={MIN_GAUGE_GIRA_STEP}
                              max={
                                selectedTxVariant && selectedTxVariant.stock_quantity > 0
                                  ? selectedTxVariant.stock_quantity
                                  : 99999
                              }
                              value={roundStockQuantity(
                                Math.max(MIN_GAUGE_GIRA_STEP, parseBanglaNumber(txQuantity, 1)),
                                true
                              )}
                              onChange={val => {
                                const q = roundStockQuantity(
                                  Math.max(MIN_GAUGE_GIRA_STEP, val),
                                  true
                                );
                                setTxQuantity(String(q));
                                if (txVariantId) {
                                  const v = variants.find(item => item.id === txVariantId);
                                  if (v) {
                                    const nextBill = Math.round(v.price * q);
                                    const prevBill = Number(txTotalBill) || 0;
                                    const prevPaid = Number(txPaidAmount) || 0;
                                    setTxTotalBill(String(nextBill));
                                    if (!txPaidAmount || prevPaid === prevBill) {
                                      setTxPaidAmount(String(nextBill));
                                    }
                                  }
                                }
                              }}
                            />
                          ) : (
                            <input
                              type="text"
                              inputMode="numeric"
                              value={txQuantity}
                              onChange={e => {
                                const rawVal = sanitizeNumericInput(e.target.value, {
                                  allowDecimal: false,
                                  allowNegative: false,
                                });
                                setTxQuantity(rawVal);
                                const q = roundStockQuantity(
                                  Math.max(1, parseBanglaNumber(rawVal, 1)),
                                  false
                                );
                                if (txVariantId) {
                                  const v = variants.find(item => item.id === txVariantId);
                                  if (v) {
                                    const nextBill = Math.round(v.price * q);
                                    const prevBill = Number(txTotalBill) || 0;
                                    const prevPaid = Number(txPaidAmount) || 0;
                                    setTxTotalBill(String(nextBill));
                                    if (!txPaidAmount || prevPaid === prevBill) {
                                      setTxPaidAmount(String(nextBill));
                                    }
                                  }
                                }
                              }}
                              className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-base bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] font-mono font-bold focus:outline-none focus:border-[#2C241E]"
                            />
                          )}
                        </div>
                      </div>

                      <div className="pt-2 md:pt-4 border-t border-[#F2EFE9]">
                        <label className="block text-[11px] md:text-[13px] font-semibold text-[#2C241E] mb-1 md:mb-1.5">
                          {language === 'bn' ? 'নোট (ঐচ্ছিক)' : 'Notes (Optional)'}
                        </label>
                        <input
                          type="text"
                          value={txNotes}
                          onChange={e => setTxNotes(e.target.value)}
                          placeholder={language === 'bn' ? 'মেমো বা বিবরণ...' : 'Optional memo note...'}
                          className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                        />
                      </div>
                    </div>

                    {/* RIGHT COLUMN: Total Bill & Paid + Balance Split + Payment Method */}
                    <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                      <div className="grid grid-cols-2 gap-2 md:gap-3.5 items-end">
                        <div className="min-w-0">
                          <label className="block text-[11px] md:text-[13px] font-semibold text-[#2C241E] mb-1 md:mb-1.5 whitespace-nowrap truncate">
                            {language === 'bn' ? 'মোট বিল (৳) *' : 'Total Bill (৳) *'}
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            required
                            value={txTotalBill}
                            onChange={e => {
                              const clean = sanitizeDigitsOnly(e.target.value);
                              setTxTotalBill(clean);
                              if (!txPaidAmount || txPaidAmount === txTotalBill) {
                                setTxPaidAmount(clean);
                              }
                            }}
                            placeholder="0"
                            className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-base bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] font-mono font-bold focus:outline-none focus:border-[#2C241E]"
                          />
                        </div>
                        <div className="min-w-0">
                          <label className="block text-[11px] md:text-[13px] font-semibold text-[#15803D] mb-1 md:mb-1.5 whitespace-nowrap truncate">
                            {language === 'bn' ? 'প্রাপ্ত আয় / জমা (৳) *' : 'Paid / Income (৳) *'}
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            required
                            value={txPaidAmount}
                            onChange={e => setTxPaidAmount(sanitizeDigitsOnly(e.target.value))}
                            placeholder="0"
                            className="w-full px-2.5 md:px-3.5 py-1.5 md:py-2.5 text-xs md:text-base bg-[#F0FDF4] border border-[#86EFAC] rounded-xs text-[#15803D] font-mono font-bold focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* Live Due Auto-Sync Summary */}
                      {(() => {
                        const tVal = Math.max(0, Math.round(Number(txTotalBill) || 0));
                        const pVal = Math.min(tVal, Math.max(0, Math.round(Number(txPaidAmount) || 0)));
                        const dVal = Math.max(0, tVal - pVal);
                        return (
                          <div
                            className={`px-2.5 py-1.5 md:px-4 md:py-3 rounded-xs border flex items-center justify-between text-[10.5px] md:text-xs ${
                              dVal > 0 ? 'bg-[#FFF7ED] border-[#FDBA74]' : 'bg-[#FAF8F5] border-[#EFE9DF]'
                            }`}
                          >
                            <span>
                              <span className="text-[#6B5E52]">{language === 'bn' ? 'জমা:' : 'Paid:'} </span>
                              <strong className="font-mono md:text-sm text-[#15803D]">৳{pVal.toLocaleString()}</strong>
                            </span>
                            <span>
                              <span className={dVal > 0 ? 'text-[#9A3412] font-medium' : 'text-[#8C7A6B]'}>
                                {language === 'bn' ? 'স্বয়ংক্রিয় বাকি:' : 'Auto Due:'}{' '}
                              </span>
                              <strong className={`font-mono md:text-sm ${dVal > 0 ? 'text-[#C2410C]' : 'text-[#6B5E52]'}`}>
                                ৳{dVal.toLocaleString()}
                              </strong>
                            </span>
                          </div>
                        );
                      })()}

                      <div className="pt-2 md:pt-4 border-t border-[#F2EFE9]">
                        <label className="block text-[11px] md:text-[13px] font-semibold text-[#2C241E] mb-1 md:mb-2">
                          {language === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Payment Method'}
                        </label>
                        <div className="grid grid-cols-3 gap-1.5 md:gap-2.5">
                          {(['CASH', 'BKASH', 'CARD'] as PaymentMethod[]).map(m => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => setTxPaymentMethod(m)}
                              className={`min-w-0 py-1.5 md:py-3 px-1.5 md:px-3 rounded-xs border text-[10.5px] md:text-[13px] font-semibold text-center leading-tight whitespace-normal break-words flex items-center justify-center cursor-pointer transition-all ${
                                txPaymentMethod === m
                                  ? 'bg-[#2C241E] text-white border-[#2C241E]'
                                  : 'bg-[#FAF8F5] text-[#43372E] border-[#DDD3C4] hover:bg-[#EFE9DF]'
                              }`}
                            >
                              {m === 'CASH' ? t.paymentCash : m === 'BKASH' ? t.paymentMfs : t.paymentCard}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 md:gap-2.5 px-3.5 py-2 md:px-5 md:py-3 border-t border-[#E8E2D9] bg-white shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsAddTxModalOpen(false)}
                    className="px-3 md:px-4 py-1.5 md:py-2 text-xs md:text-[13px] font-semibold text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer"
                  >
                    {language === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    className="px-4 md:px-5 py-1.5 md:py-2 text-xs md:text-[13px] font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs shadow-xs cursor-pointer"
                  >
                    {language === 'bn' ? 'লেনদেন সংরক্ষণ করুন' : 'Save Transaction'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

        {/* Modal: Settle Due for this Customer (Same 2-Column PC Layout) */}
        {settleDueId && typeof document !== 'undefined' && (() => {
          const activeDueRecord = matchingDues.find(d => d.id === settleDueId) || dues.find(d => d.id === settleDueId) || null;
          const openDueBDT = activeDueRecord ? activeDueRecord.due_amount_bdt : Math.max(0, Math.round(Number(settleAmount) || 0));
          const parsedAmt = Math.min(openDueBDT, Math.max(0, Math.round(Number(settleAmount) || 0)));
          const remainingAfter = Math.max(0, openDueBDT - parsedAmt);

          return createPortal(
            <div
              className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-fadeIn no-print"
              onClick={e => {
                if (e.target === e.currentTarget) setSettleDueId(null);
              }}
              role="dialog"
              aria-modal="true"
            >
              <div
                className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md md:max-w-[800px] w-full max-h-[96dvh] flex flex-col shadow-2xl overflow-hidden"
                onClick={e => e.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-[#E8E2D9] px-3.5 py-2 md:px-5 md:py-3 bg-white shrink-0">
                  <div className="flex items-center gap-2 md:gap-2.5 min-w-0">
                    <div className="w-7 h-7 md:w-8.5 md:h-8.5 rounded-sm bg-[#2C241E] text-[#FAF8F5] flex items-center justify-center shrink-0">
                      <Wallet className="w-3.5 h-3.5 md:w-4 md:h-4 text-[#E2D4C3]" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-serif-luxury text-sm md:text-lg font-bold text-[#1F1914] leading-tight truncate">
                        {language === 'bn' ? 'বকেয়া টাকা জমা নিন' : 'Collect Due Payment'}
                      </h3>
                      <span className="text-[10px] md:text-xs text-[#8C7A6B] font-mono block truncate">
                        {customer.name}
                        {activeDueRecord ? ` · #${activeDueRecord.receipt_number}` : ''}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettleDueId(null)}
                    className="text-[#8C7A6B] hover:text-[#1F1914] hover:bg-[#EFE9DF] p-1.5 rounded-xs cursor-pointer shrink-0"
                    aria-label={language === 'bn' ? 'বাতিল' : 'Cancel'}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <form
                  onSubmit={e => {
                    e.preventDefault();
                    if (parsedAmt <= 0) return;
                    const updated = recordDuePayment(
                      settleDueId,
                      parsedAmt,
                      settleMethod,
                      settleNote.trim() || 'Collected from Customer Ledger'
                    );
                    if (!updated) return;
                    setSettleDueId(null);
                    setSettleNote('');
                    triggerToast(
                      language === 'bn'
                        ? `৳${toBanglaDigits(parsedAmt.toLocaleString())} বকেয়া জমা নেওয়া হয়েছে এবং মোট আয়ে যুক্ত হয়েছে।`
                        : `Collected ৳${parsedAmt.toLocaleString()} due payment.`
                    );
                  }}
                  className="flex flex-col min-h-0 flex-1 text-xs"
                >
                  <div className="p-2.5 md:p-4 overflow-y-auto flex-1">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 md:gap-3.5 md:items-stretch">
                      {/* LEFT COLUMN: Bill & Balance Summary */}
                      <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                        <div className="space-y-1.5 md:space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-[10px] md:text-xs text-[#8C7A6B]">
                            <span className="font-semibold text-[#1F1914] truncate">{customer.name}</span>
                            {activeDueRecord && (
                              <span className="font-mono font-bold text-[#1F1914] bg-[#EFE9DF] px-1.5 py-0.5 rounded-2xs shrink-0">
                                #{activeDueRecord.receipt_number}
                              </span>
                            )}
                          </div>
                          {activeDueRecord && (
                            <div className="pt-1.5 md:pt-2.5 border-t border-[#F2EFE9]">
                              <span className="font-serif-luxury text-sm md:text-base font-bold text-[#1F1914] block truncate leading-tight">
                                {activeDueRecord.product_name}
                              </span>
                              <span className="text-[10px] md:text-xs text-[#6B5E52] font-mono block mt-0.5">
                                {activeDueRecord.sku ? `${activeDueRecord.sku} · ` : ''}
                                {formatUnitQuantity(activeDueRecord.quantity || 1, getRecordUnit(activeDueRecord), language)}
                                {customer.phone ? ` · ${customer.phone}` : ''}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="pt-2 md:pt-3 border-t border-[#F2EFE9] space-y-1.5 md:space-y-2">
                          {activeDueRecord && (
                            <>
                              <div className="flex items-center justify-between text-[11px] md:text-xs">
                                <span className="text-[#6B5E52]">{language === 'bn' ? 'মোট বিল:' : 'Total Bill:'}</span>
                                <span className="font-mono font-semibold text-[#1F1914]">
                                  ৳{formatNumber(activeDueRecord.total_bill_bdt)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] md:text-xs">
                                <span className="text-[#6B5E52]">{language === 'bn' ? 'ইতিমধ্যে পরিশোধিত:' : 'Paid So Far:'}</span>
                                <span className="font-mono font-semibold text-[#15803D]">
                                  ৳{formatNumber(activeDueRecord.paid_amount_bdt)}
                                </span>
                              </div>
                            </>
                          )}
                          <div className="flex items-center justify-between px-2.5 py-1.5 md:px-3 md:py-2 rounded-xs bg-[#FFF7ED] border border-[#FDBA74]">
                            <span className="text-[11px] md:text-xs font-semibold text-[#9A3412]">
                              {language === 'bn' ? 'বর্তমান বকেয়া:' : 'Current Balance Due:'}
                            </span>
                            <strong className="font-mono text-sm md:text-base text-[#C2410C]">
                              ৳{formatNumber(openDueBDT)}
                            </strong>
                          </div>
                        </div>
                      </div>

                      {/* RIGHT COLUMN: Amount, Payment Method & Notes */}
                      <div className="bg-white border border-[#E8E2D9] rounded-xs p-2.5 md:p-4 md:min-h-[290px] flex flex-col justify-between gap-2 md:gap-3.5 shadow-2xs">
                        <div>
                          <div className="flex items-center justify-between mb-1 md:mb-1.5">
                            <label className="text-[11px] md:text-xs font-semibold text-[#2C241E]">
                              {language === 'bn' ? 'জমার পরিমাণ (৳) *' : 'Amount Collected (৳) *'}
                            </label>
                            {activeDueRecord && (
                              <button
                                type="button"
                                onClick={() => setSettleAmount(String(activeDueRecord.due_amount_bdt))}
                                className="px-2 py-0.5 text-[10px] md:text-[11px] font-semibold bg-[#F0FDF4] hover:bg-[#DCFCE7] text-[#15803D] border border-[#BBF7D0] rounded-2xs cursor-pointer transition-colors"
                              >
                                {language === 'bn' ? 'সম্পূর্ণ পরিশোধ' : 'Full Settle'}
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            required
                            value={settleAmount}
                            onChange={e => setSettleAmount(sanitizeDigitsOnly(e.target.value))}
                            className="w-full px-2.5 md:px-3 py-1.5 md:py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs font-mono font-bold text-xs md:text-sm text-[#15803D] focus:outline-none focus:border-[#2C241E]"
                          />
                          <div
                            className={`mt-2 md:mt-3 px-2.5 py-1.5 md:px-4 md:py-3 rounded-xs border flex items-center justify-between text-[10.5px] md:text-xs ${
                              remainingAfter > 0
                                ? 'bg-[#FFF7ED] border-[#FDBA74]'
                                : 'bg-[#FAF8F5] border-[#EFE9DF]'
                            }`}
                          >
                            <span className={remainingAfter > 0 ? 'text-[#9A3412] font-medium' : 'text-[#6B5E52]'}>
                              {language === 'bn' ? 'জমার পর বাকি থাকবে:' : 'Remaining due after payment:'}
                            </span>
                            <strong
                              className={`font-mono md:text-sm ${
                                remainingAfter > 0 ? 'text-[#C2410C]' : 'text-[#15803D]'
                              }`}
                            >
                              ৳{formatNumber(remainingAfter)}
                            </strong>
                          </div>
                        </div>

                        <div className="pt-2 md:pt-3 border-t border-[#F2EFE9]">
                          <label className="text-[11px] md:text-xs font-semibold text-[#2C241E] block mb-1 md:mb-1.5">
                            {language === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Payment Method'}
                          </label>
                          <div className="grid grid-cols-3 gap-1.5 md:gap-2">
                            {(['CASH', 'BKASH', 'CARD'] as PaymentMethod[]).map(m => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => setSettleMethod(m)}
                                className={`min-w-0 min-h-[40px] md:min-h-[38px] py-1.5 md:py-2 px-1.5 md:px-2.5 rounded-xs border text-[10.5px] md:text-xs font-semibold text-center leading-tight whitespace-normal break-words flex items-center justify-center cursor-pointer transition-all ${
                                  settleMethod === m
                                    ? 'bg-[#2C241E] text-white border-[#2C241E]'
                                    : 'bg-[#FAF8F5] text-[#43372E] border-[#DDD3C4] hover:bg-[#EFE9DF]'
                                }`}
                              >
                                {m === 'CASH' ? t.paymentCash : m === 'BKASH' ? t.paymentMfs : t.paymentCard}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="pt-2 md:pt-3 border-t border-[#F2EFE9]">
                          <label className="text-[11px] md:text-xs font-semibold text-[#2C241E] block mb-1 md:mb-1.5">
                            {language === 'bn' ? 'নোট (ঐচ্ছিক)' : 'Notes (Optional)'}
                          </label>
                          <input
                            type="text"
                            value={settleNote}
                            onChange={e => setSettleNote(e.target.value)}
                            placeholder={language === 'bn' ? 'যেমন: ২য় কিস্তি জমা' : 'e.g. Second installment received'}
                            className="w-full px-2.5 md:px-3 py-1.5 md:py-2 text-xs md:text-sm bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-[#E8E2D9] bg-white px-3.5 py-2 md:px-5 md:py-3 flex items-center justify-between gap-2 md:gap-3 shrink-0">
                    <div className="min-w-0">
                      <span className="text-[9px] md:text-[10.5px] uppercase tracking-wider font-semibold text-[#8C7A6B] block leading-none">
                        {language === 'bn' ? 'অবশিষ্ট আয়ে জমা' : 'Adding to Remaining Income'}
                      </span>
                      <div className="font-mono font-bold text-base md:text-xl text-[#15803D] leading-none mt-0.5 md:mt-1">
                        +৳{formatNumber(parsedAmt)}
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-1.5 md:gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSettleDueId(null)}
                        className="px-3 md:px-4 py-1.5 md:py-2 text-xs md:text-[13px] font-semibold text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer"
                      >
                        {language === 'bn' ? 'বাতিল' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        className="px-3.5 md:px-5 py-1.5 md:py-2 text-xs md:text-[13px] font-bold text-white bg-[#15803D] hover:bg-[#166534] rounded-xs shadow-xs cursor-pointer"
                      >
                        {language === 'bn' ? 'জমা নিশ্চিত করুন' : 'Confirm Collection'}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>,
            document.body
          );
        })()}
        {renderDeleteConfirmModal()}
        <SmsSenderModal
          isOpen={isSmsModalOpen}
          onClose={() => setIsSmsModalOpen(false)}
          source="customers"
          initialSelectedKey={smsInitialCustomerKey}
          onPhonesRetained={count =>
            triggerToast(
              language === 'bn'
                ? `${toBanglaDigits(count)} জন কাস্টমারের মোবাইল নম্বর সংরক্ষণ করা হয়েছে।`
                : `Saved ${count} new customer mobile number${count > 1 ? 's' : ''}.`
            )
          }
        />
      </div>
    );
  }

  // ============================================================================
  // MAIN "কাস্টমার খাতা" (CUSTOMER LEDGER) VIEW
  // ============================================================================
  const handleExportCustomerDirectoryReport = () => {
    const isBn = language === 'bn';
    const headers = isBn
      ? ['ধরন', 'কাস্টমারের নাম', 'মোবাইল', 'ঠিকানা / রেফারেন্স', 'মোট বিল', 'মোট প্রাপ্ত আয়', 'বর্তমান বকেয়া', 'লেনদেন / পরিমাণ', 'নোট']
      : ['Type', 'Customer Name', 'Phone', 'Address / Ref', 'Total Bill', 'Total Paid', 'Outstanding Due', 'Txns / Qty', 'Notes'];

    const combinedBill =
      filteredSpecialCustomers.reduce((s, i) => s + i.totalBillBDT, 0) +
      filteredGeneralSales.reduce((s, i) => s + i.total_bill_bdt, 0);
    const combinedPaid =
      filteredSpecialCustomers.reduce((s, i) => s + i.totalIncomeBDT, 0) +
      filteredGeneralSales.reduce((s, i) => s + i.paid_amount_bdt, 0);
    const combinedDue =
      filteredSpecialCustomers.reduce((s, i) => s + i.totalDueBDT, 0) +
      filteredGeneralSales.reduce((s, i) => s + i.due_amount_bdt, 0);

    const rows: (string | number)[][] = [
      ...filteredSpecialCustomers.map(item => [
        isBn ? 'বিশেষ কাস্টমার' : 'Special',
        item.customer.name,
        item.customer.phone || '—',
        item.customer.address || '—',
        formatReportCurrency(item.totalBillBDT, language),
        formatReportCurrency(item.totalIncomeBDT, language),
        formatReportCurrency(item.totalDueBDT, language),
        formatReportNumber(item.transactions.length, language),
        item.customer.notes || '—',
      ]),
      ...filteredGeneralSales.map(sale => {
        let qtyStr = '';
        if (sale.items && sale.items.length > 1) {
          let pQty = 0;
          let gQty = 0;
          sale.items.forEach(li => {
            if (resolveStockUnit({ unit: li.unit }) === 'GAUGE') gQty += li.quantity;
            else pQty += li.quantity;
          });
          qtyStr = formatDualUnitTotals(pQty, gQty, language);
        } else {
          qtyStr = formatUnitQuantity(sale.quantity, getRecordUnit(sale), language);
        }
        return [
          isBn ? 'সাধারণ কাস্টমার' : 'General Sale',
          sale.customer_name || sale.customer_ref,
          sale.customer_phone || '—',
          `#${sale.receipt_number} (${sale.product_name})`,
          formatReportCurrency(sale.total_bill_bdt, language),
          formatReportCurrency(sale.paid_amount_bdt, language),
          formatReportCurrency(sale.due_amount_bdt, language),
          qtyStr,
          formatDateTime(sale.created_at),
        ];
      }),
    ];

    const recordCount = rows.length;
    const summaryIdx = rows.length;
    rows.push([
      isBn ? 'সর্বমোট' : 'Total',
      isBn ? `${formatReportNumber(recordCount, language)} টি রেকর্ড` : `${recordCount} records`,
      '',
      '',
      formatReportCurrency(combinedBill, language),
      formatReportCurrency(combinedPaid, language),
      formatReportCurrency(combinedDue, language),
      '',
      '',
    ]);

    downloadHtmlReport({
      filenamePrefix: `${branding.slug}-customer-ledger`,
      title: isBn ? 'কাস্টমার খাতা ও ডিরেক্টরি রিপোর্ট' : 'Customer Ledger & Directory Report',
      subtitle: isBn
        ? 'বিশেষ কাস্টমার ও সাধারণ বিক্রয় ইতিহাসের সম্মিলিত বিল, আয় এবং বকেয়া বিবরণী।'
        : 'Combined directory of special customer accounts and general customer sales.',
      language,
      orientation: 'landscape',
      summaryCards: [
        {
          label: isBn ? 'বিশেষ কাস্টমার' : 'Special Customers',
          value: formatReportNumber(filteredSpecialCustomers.length, language),
          sub: isBn
            ? `সাধারণ বিক্রয়: ${formatReportNumber(filteredGeneralSales.length, language)}`
            : `General sales: ${filteredGeneralSales.length}`,
          tone: 'neutral',
        },
        {
          label: isBn ? 'সম্মিলিত বিল' : 'Combined Billed',
          value: formatReportCurrency(combinedBill, language),
          tone: 'dark',
        },
        {
          label: isBn ? 'মোট প্রাপ্ত আয়' : 'Combined Paid',
          value: formatReportCurrency(combinedPaid, language),
          tone: 'positive',
        },
        {
          label: isBn ? 'বর্তমান বকেয়া' : 'Outstanding Due',
          value: formatReportCurrency(combinedDue, language),
          tone: combinedDue > 0 ? 'warning' : 'neutral',
        },
      ],
      headers,
      rows,
      monoColumns: [2],
      numericColumns: [4, 5, 6, 7],
      summaryRowIndices: [summaryIdx],
    });
    triggerToast(
      isBn
        ? `কাস্টমার খাতা রিপোর্ট (${toBanglaDigits(recordCount)} টি রেকর্ড) HTML ডাউনলোড হয়েছে।`
        : `Exported ${recordCount} customer ledger records to offline HTML report.`
    );
  };

  return (
    <div className="space-y-8 animate-fadeIn pb-12">
      {/* Page Header */}
      <AnimatedContent distance={20} duration={0.6} ease="power2.out" trigger="mount">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-3 border-b border-[#E8E2D9]">
          <div>
            <span className="text-xs uppercase tracking-widest text-[#8C7A6B] font-semibold">
              {language === 'bn'
                ? 'কাস্টমার লেজার ও লেনদেন ডিরেক্টরি'
                : 'Customer Ledger & Patron Directory'}
            </span>
            <h1 className="font-serif-luxury text-2xl sm:text-3xl font-bold text-[#1F1914] mt-1">
              {language === 'bn' ? 'কাস্টমার খাতা' : 'Customer Ledger (কাস্টমার খাতা)'}
            </h1>
            <p className="text-xs sm:text-sm text-[#8C7A6B] mt-1 max-w-2xl">
              {language === 'bn'
                ? 'বিশেষ কাস্টমারদের প্রোফাইল, মোট আয় ও বাকির হিসাব এবং বিক্রয় পপআপ থেকে স্বয়ংক্রিয়ভাবে সংরক্ষিত সাধারণ কাস্টমার হিস্ট্রি।'
                : 'Special customer profiles with lifetime income & due tracking, plus automated general customer sale history.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {isOwnerAdmin && (
              <button
                type="button"
                onClick={handleExportCustomerDirectoryReport}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm shadow-2xs transition-colors cursor-pointer"
                title={language === 'bn' ? 'কাস্টমার খাতা HTML রিপোর্ট ডাউনলোড করুন' : 'Download Customer Ledger HTML Report'}
              >
                <Download className="w-3.5 h-3.5 text-[#644A32]" />
                <span>HTML</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openSmsModal(null)}
              data-testid="customer-send-sms-btn"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-[#1F1914] bg-[#FFFFFF] hover:bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm shadow-2xs transition-colors cursor-pointer"
              title={language === 'bn' ? 'কাস্টমার খাতার ক্রেতাদের এসএমএস পাঠান' : 'Send SMS to Customer Ledger Contacts'}
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#644A32]" />
              <span>{language === 'bn' ? 'এসএমএস পাঠান' : 'Send SMS'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsCreateModalOpen(true)}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-sm shadow-xs transition-colors cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#E2D4C3]" />
              <span>
                {language === 'bn' ? '+ নতুন বিশেষ কাস্টমার' : '+ New Special Customer'}
              </span>
            </button>
          </div>
        </div>
      </AnimatedContent>

      {toastMsg && (
        <div className="p-3 rounded-sm bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-xs flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#059669]" />
            <span className="font-medium">{toastMsg}</span>
          </div>
          <button onClick={() => setToastMsg(null)} className="text-xs underline">
            ✕
          </button>
        </div>
      )}

      {/* 1. TOP 2 SUMMARY CARDS: Total বিশেষ কাস্টমার X জন & মোট আয় (from them) */}
      <AnimatedContent distance={20} duration={0.6} ease="power2.out">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
          {/* Card 1: Total বিশেষ কাস্টমার X জন */}
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 shadow-xs flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8C7A6B] flex items-center gap-1.5">
                <Crown className="w-3.5 h-3.5 text-[#D97706]" />
                <span>
                  {language === 'bn' ? 'মোট বিশেষ কাস্টমার' : 'Total Special Customers'}
                </span>
              </span>
              <div className="font-mono-code text-lg sm:text-xl font-bold text-[#1F1914] flex items-baseline gap-1.5 tabular-nums">
                <span>{formatNumber(Math.round(summaryMetrics.totalSpecialCount))}</span>
                <span className="text-xs font-normal text-[#8C7A6B]">
                  {language === 'bn' ? 'জন' : 'জন (Patrons)'}
                </span>
              </div>
              <p className="text-[11px] text-[#8C7A6B]">
                {language === 'bn'
                  ? 'নিবন্ধিত নিয়মিত ও ভিআইপি বিশেষ কাস্টমার সংখ্যা'
                  : 'Registered loyal & VIP special customers'}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xs bg-[#FEF3C7] border border-[#FDE68A] flex items-center justify-center text-[#B45309] shrink-0">
              <Users className="w-4 h-4" />
            </div>
          </div>

          {/* Card 2: মোট আয় (from them) */}
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 shadow-xs flex items-center justify-between">
            <div className="space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#15803D] flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-[#15803D]" />
                <span>
                  {language === 'bn'
                    ? 'মোট আয় (বিশেষ কাস্টমার থেকে)'
                    : 'Total Income (From Special Customers)'}
                </span>
              </span>
              <div className="font-serif-luxury text-lg sm:text-xl font-bold text-[#15803D] tabular-nums">
                <BdtPrice amount={summaryMetrics.totalSpecialIncomeBDT} />
              </div>
              <p className="text-[11px] text-[#8C7A6B]">
                {language === 'bn'
                  ? 'বিশেষ কাস্টমারদের কেনাকাটা ও বকেয়া পরিশোধ থেকে প্রাপ্ত মোট আয়'
                  : 'Combined realized income received from all Special Customers'}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xs bg-[#F0FDF4] border border-[#BBF7D0] flex items-center justify-center text-[#15803D] shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
          </div>
        </div>
      </AnimatedContent>

      {/* 2. "বিশেষ কাস্টমার গণ" BLOCK (Dedicated Small Cards + Search + Create New Card) */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out">
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-5 shadow-xs space-y-4">
          {/* Block Header + Search + Create Button */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-[#F0EBE1]">
            <div>
              <div className="flex items-center gap-2">
                <Crown className="w-4 h-4 text-[#D97706]" />
                <h2 className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914]">
                  {language === 'bn' ? 'বিশেষ কাস্টমার গণ' : 'বিশেষ কাস্টমার গণ (Special Customers)'}
                </h2>
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#FEF3C7] text-[#92400E] border border-[#FDE68A]">
                  {formatNumber(filteredSpecialCustomers.length)}{' '}
                  {language === 'bn' ? 'জন' : 'জন'}
                </span>
              </div>
              <p className="text-xs text-[#8C7A6B] mt-0.5">
                {language === 'bn'
                  ? 'যেকোনো কার্ডে ক্লিক করে নির্দিষ্ট কাস্টমারের পূর্ণাঙ্গ পেজ, আয়, বাকি এবং লেনদেন হিস্ট্রি দেখুন'
                  : 'Click any customer card to open their dedicated page with full info, income, due, and transaction history'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              {/* Search Bar */}
              <div className="relative min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-[#8C7A6B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={specialSearch}
                  onChange={e => setSpecialSearch(e.target.value)}
                  placeholder={
                    language === 'bn'
                      ? 'বিশেষ কাস্টমার খুঁজুন...'
                      : 'Search special customer...'
                  }
                  className="w-full pl-8 pr-7 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                />
                {isSearchingCustomers && specialSearch.trim() ? (
                  <div className="w-3.5 h-3.5 rounded-full border-2 border-[#8C7A6B] border-t-transparent animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
                ) : null}
              </div>

              {/* Create New Card Button */}
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs shadow-2xs transition-colors cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5 text-[#E2D4C3]" />
                <span>{language === 'bn' ? 'নতুন কার্ড তৈরি' : 'Create New Card'}</span>
              </button>
            </div>
          </div>

          {/* Small Cards Grid for Each Special Customer */}
          {filteredSpecialCustomers.length === 0 ? (
            <div className="py-10 text-center space-y-2 bg-[#FAF8F5] border border-dashed border-[#DDD3C4] rounded-xs">
              <Users className="w-8 h-8 text-[#B8A99B] mx-auto stroke-[1.5]" />
              <p className="text-xs font-medium text-[#43372E]">
                {language === 'bn'
                  ? 'কোনো বিশেষ কাস্টমার পাওয়া যায়নি।'
                  : 'No matching special customers found.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {filteredSpecialCustomers.map(({ customer, transactions, totalIncomeBDT, totalDueBDT }) => (
                <div
                  key={customer.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenCustomerPage(customer)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleOpenCustomerPage(customer);
                    }
                  }}
                  className="group bg-[#FAF8F5] hover:bg-[#FFFFFF] border border-[#E8E2D9] hover:border-[#2C241E] rounded-sm p-4 transition-all shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xs bg-[#2C241E] text-[#D4AF37] flex items-center justify-center font-serif-luxury font-bold text-sm shrink-0 group-hover:scale-105 transition-transform">
                          {customer.name.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-serif-luxury font-bold text-sm text-[#1F1914] truncate group-hover:text-[#644A32] transition-colors">
                            {customer.name}
                          </h3>
                          <div className="text-[11px] font-mono text-[#6B5E52] flex items-center gap-1 truncate">
                            <Phone className="w-3 h-3 text-[#8C7A6B] shrink-0" />
                            <span>{customer.phone || '—'}</span>
                          </div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#8C7A6B] group-hover:text-[#1F1914] group-hover:translate-x-0.5 transition-all shrink-0" />
                    </div>

                    {customer.address && (
                      <div className="text-[11px] text-[#8C7A6B] flex items-center gap-1 truncate">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span className="truncate">{customer.address}</span>
                      </div>
                    )}
                  </div>

                  {/* Income & Due Footer inside Small Card */}
                  <div className="pt-2.5 border-t border-[#E8E2D9] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#6B5E52]">
                        {language === 'bn' ? 'মোট আয়:' : 'Income:'}
                      </span>
                      <span className="font-mono font-bold text-xs text-[#15803D] tabular-nums">
                        <BdtPrice amount={totalIncomeBDT} />
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[10.5px]">
                      <span className="text-[#8C7A6B]">
                        {formatNumber(transactions.length)}{' '}
                        {language === 'bn' ? 'টি লেনদেন' : 'txns'}
                      </span>
                      {totalDueBDT > 0 ? (
                        <span className="font-mono font-bold text-[#C2410C] bg-[#FFF7ED] px-1.5 py-0.2 rounded-2xs border border-[#FDBA74]">
                          {language === 'bn' ? 'বাকি:' : 'Due:'} ৳{formatNumber(totalDueBDT)}
                        </span>
                      ) : (
                        <span className="text-[#15803D] font-medium">
                          {language === 'bn' ? 'বকেয়া নেই' : 'No Due'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {pagination.specialCustomers.hasMore && (
            <div className="pt-2 border-t border-[#F0EBE1] flex justify-center">
              <button
                type="button"
                onClick={() => void loadMoreSpecialCustomers()}
                disabled={pagination.specialCustomers.isLoadingMore}
                className="px-4 py-2 text-xs font-semibold bg-[#FAF8F5] hover:bg-[#EFE9DF] text-[#2C241E] border border-[#DDD3C4] rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {pagination.specialCustomers.isLoadingMore
                  ? language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                  : language === 'bn' ? 'আরও বিশেষ কাস্টমার লোড করুন' : 'Load More Special Customers'}
              </button>
            </div>
          )}
        </div>
      </AnimatedContent>

      {/* 3. SAVED "সাধারণ কাস্টমার হিস্ট্রি" (GENERAL CUSTOMER HISTORY) BLOCK */}
      <AnimatedContent distance={20} duration={0.7} ease="power2.out">
        <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm overflow-hidden shadow-xs">
          <div className="p-5 border-b border-[#E8E2D9] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FAF8F5]">
            <div>
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#644A32]" />
                <h2 className="font-serif-luxury text-lg sm:text-xl font-bold text-[#1F1914]">
                  {language === 'bn'
                    ? 'সংরক্ষিত সাধারণ কাস্টমার হিস্ট্রি'
                    : 'Saved সাধারণ Customer History'}
                </h2>
                <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#EFE9DF] text-[#2C241E] border border-[#DDD3C4]">
                  {formatNumber(
                    !generalSearch.trim() && pagination.generalSales.hasMore && serverStats.customers
                      ? Math.max(filteredGeneralSales.length, serverStats.customers.generalCount)
                      : filteredGeneralSales.length
                  )}
                </span>
              </div>
              <p className="text-xs text-[#8C7A6B] mt-0.5">
                {language === 'bn'
                  ? 'বিক্রয় পপআপে "ক্রেতার মোবাইল নম্বর বা মেমো নোট (ঐচ্ছিক)" ঘরে ইনপুট দিলেই স্বয়ংক্রিয়ভাবে এখানে বিক্রয়ের পূর্ণ বিবরণী সংরক্ষিত হয়।'
                  : 'Automatically records customer mobile/memo input and sale details whenever filled in the Sale Confirmation popup.'}
              </p>
            </div>

            {/* Search General Customer History */}
            <div className="relative min-w-[240px]">
              <Search className="w-3.5 h-3.5 text-[#8C7A6B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={generalSearch}
                onChange={e => setGeneralSearch(e.target.value)}
                placeholder={
                  language === 'bn'
                    ? 'মোবাইল, নাম, মেমো বা SKU খুঁজুন...'
                    : 'Search mobile, memo, receipt, SKU...'
                }
                className="w-full pl-8 pr-7 py-2 text-xs bg-white border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
              />
              {isSearchingCustomers && generalSearch.trim() ? (
                <div className="w-3.5 h-3.5 rounded-full border-2 border-[#8C7A6B] border-t-transparent animate-spin absolute right-2.5 top-1/2 -translate-y-1/2" />
              ) : null}
            </div>
          </div>

          {filteredGeneralSales.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <FileText className="w-8 h-8 text-[#B8A99B] mx-auto stroke-[1.5]" />
              <p className="text-xs font-medium text-[#43372E]">
                {language === 'bn'
                  ? 'সাধারণ কাস্টমার হিস্ট্রিতে কোনো রেকর্ড পাওয়া যায়নি।'
                  : 'No general customer sale records found.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF8F5] text-[10.5px] uppercase tracking-wider text-[#8C7A6B] border-b border-[#E8E2D9]">
                    <th className="py-3 px-4 font-semibold">
                      {language === 'bn' ? 'রসিদ ও সময়' : 'Receipt & Time'}
                    </th>
                    <th className="py-3 px-4 font-semibold">
                      {language === 'bn'
                        ? 'ক্রেতার মোবাইল নম্বর / মেমো নোট'
                        : 'Customer Mobile / Memo Note'}
                    </th>
                    <th className="py-3 px-4 font-semibold">
                      {language === 'bn' ? 'বিক্রিত পোশাক' : 'Sold Item (SKU)'}
                    </th>
                    <th className="py-3 px-4 font-semibold text-center">
                      {language === 'bn' ? 'পরিমাণ' : 'Qty'}
                    </th>
                    <th className="py-3 px-4 font-semibold text-right">
                      {language === 'bn' ? 'মোট বিল ও পরিশোধ' : 'Bill & Paid'}
                    </th>
                    <th className="py-3 px-4 font-semibold text-right">
                      {language === 'bn' ? 'পদক্ষেপ' : 'Action'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EBE1]">
                  {filteredGeneralSales.map(sale => {
                    const salePhoneNorm = normalizePhoneDigits(sale.customer_phone || sale.customer_ref);
                    const matchedSpecial = specialCustomers.find(sc => {
                      const scPhoneNorm = normalizePhoneDigits(sc.phone);
                      return (
                        (salePhoneNorm.length >= 10 && scPhoneNorm === salePhoneNorm) ||
                        sc.name.trim().toLowerCase() === sale.customer_ref.trim().toLowerCase()
                      );
                    });
                    const alreadySpecial = Boolean(matchedSpecial);
                    const linkedDue = dueByReceiptMap.get(normalizeReceiptCode(sale.receipt_number));

                    return (
                      <tr key={sale.id} className="hover:bg-[#FAF8F5]/80 transition-colors">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="font-mono font-bold text-[#1F1914]">
                            #{sale.receipt_number}
                          </div>
                          <div className="text-[10.5px] text-[#8C7A6B] font-mono flex items-center gap-1 mt-0.5">
                            <Clock className="w-3 h-3" />
                            <span>{formatDateTime(sale.created_at)}</span>
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#1F1914] flex items-center gap-1.5">
                            <Phone className="w-3.5 h-3.5 text-[#644A32] shrink-0" />
                            <span>{sale.customer_ref}</span>
                          </div>
                          <div className="mt-1">{getPaymentBadge(sale.payment_method)}</div>
                        </td>

                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#1F1914]">
                            {sale.product_name}
                            {!(sale.items && sale.items.length > 1) && (sale.size || sale.color) && (
                              <span className="text-[#6B5E52] font-normal">
                                {' '}
                                ({[sale.size, sale.color].filter(Boolean).join(' · ')})
                              </span>
                            )}
                          </div>
                          {sale.items && sale.items.length > 1 ? (
                            <div className="text-[10.5px] text-[#6B5E52] max-w-[280px] leading-snug mt-0.5">
                              {sale.items
                                .map(li => {
                                  const liUnit = resolveStockUnit({ unit: li.unit });
                                  return `${li.product_name} (${formatUnitQuantity(li.quantity, liUnit, language)})`;
                                })
                                .join(' · ')}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => sale.variant_id && onViewCatalog?.(sale.variant_id)}
                              className="text-[10px] font-mono text-[#644A32] hover:underline bg-[#F5F1EA] px-1.5 py-0.2 rounded-2xs mt-0.5 cursor-pointer"
                            >
                              {sale.sku}
                            </button>
                          )}
                        </td>

                        <td className="py-3 px-4 text-center font-mono font-bold text-[#1F1914] whitespace-nowrap">
                          {sale.items && sale.items.length > 1
                            ? (() => {
                                let pQty = 0;
                                let gQty = 0;
                                sale.items.forEach(li => {
                                  if (resolveStockUnit({ unit: li.unit }) === 'GAUGE') gQty += li.quantity;
                                  else pQty += li.quantity;
                                });
                                return formatDualUnitTotals(pQty, gQty, language);
                              })()
                            : formatUnitQuantity(sale.quantity, getRecordUnit(sale), language)}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="font-mono font-bold text-[#15803D]">
                            ৳{formatNumber(sale.paid_amount_bdt)}
                          </div>
                          {sale.due_amount_bdt > 0 ? (
                            linkedDue && onOpenDueRecord ? (
                              <button
                                type="button"
                                onClick={() => onOpenDueRecord(linkedDue.id, linkedDue.receipt_number || linkedDue.customer_name)}
                                className="text-[10px] font-mono font-bold text-[#C2410C] hover:underline cursor-pointer"
                                title={language === 'bn' ? 'বাকি খাতায় দেখুন' : 'Open in Due Tracker'}
                              >
                                {language === 'bn' ? 'বাকি:' : 'Due:'} ৳{formatNumber(sale.due_amount_bdt)} →
                              </button>
                            ) : (
                              <div className="text-[10px] font-mono font-bold text-[#C2410C]">
                                {language === 'bn' ? 'বাকি:' : 'Due:'} ৳
                                {formatNumber(sale.due_amount_bdt)}
                              </div>
                            )
                          ) : (
                            <div className="text-[10px] text-[#8C7A6B] font-mono">
                              {language === 'bn' ? 'মোট বিল:' : 'Bill:'} ৳
                              {formatNumber(sale.total_bill_bdt)}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {!alreadySpecial ? (
                              <button
                                type="button"
                                onClick={() => setPendingPromoteSale(sale)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[10.5px] font-semibold rounded-2xs bg-[#FEF3C7] hover:bg-[#FDE68A] text-[#92400E] border border-[#F59E0B]/40 transition-colors cursor-pointer"
                                title={
                                  language === 'bn'
                                    ? 'বিশেষ কাস্টমার কার্ডে রূপান্তর করুন'
                                    : 'Add to Special Customers'
                                }
                              >
                                <Crown className="w-3 h-3 text-[#D97706]" />
                                <span>
                                  {language === 'bn' ? 'বিশেষ কাস্টমার করুন' : 'Make Special'}
                                </span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => matchedSpecial && handleOpenCustomerPage(matchedSpecial)}
                                className="text-[10px] font-semibold text-[#92400E] bg-[#FEF3C7]/60 hover:bg-[#FEF3C7] px-2 py-0.5 rounded-2xs transition-colors cursor-pointer"
                                title={language === 'bn' ? 'বিশেষ কাস্টমার প্রোফাইল খুলুন' : 'Open Special Customer Profile'}
                              >
                                {language === 'bn' ? 'বিশেষ কাস্টমার →' : 'Special Customer →'}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openSmsModal(matchedSpecial ? matchedSpecial.id : sale.id)}
                              className="p-1.5 text-[#644A32] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-2xs transition-colors cursor-pointer"
                              aria-label={language === 'bn' ? `${sale.customer_name || sale.customer_ref}-কে এসএমএস পাঠান` : `Send SMS to ${sale.customer_name || sale.customer_ref}`}
                              title={language === 'bn' ? 'এসএমএস পাঠান' : 'Send SMS'}
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>

                            {isOwnerAdmin && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditGeneralSaleModal(sale)}
                                  className="p-1.5 text-[#644A32] hover:text-[#1F1914] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-[#DDD3C4] rounded-2xs transition-colors cursor-pointer"
                                  aria-label={
                                    language === 'bn'
                                      ? `${sale.customer_name || sale.customer_ref}-এর নাম ও মোবাইল সম্পাদনা করুন`
                                      : `Edit name and phone for ${sale.customer_name || sale.customer_ref}`
                                  }
                                  title={language === 'bn' ? 'নাম / মোবাইল সম্পাদনা' : 'Edit Name / Phone'}
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPendingDelete({
                                      kind: 'general',
                                      id: sale.id,
                                      label: `${sale.customer_name || sale.customer_ref} (#${sale.receipt_number})`,
                                    })
                                  }
                                  className="p-1 text-[#A89A8D] hover:text-[#DC2626] rounded-2xs transition-colors cursor-pointer"
                                  title={language === 'bn' ? 'রেকর্ড মুছুন' : 'Delete record'}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {pagination.generalSales.hasMore && (
            <div className="px-4 py-3 bg-[#FAF8F5] border-t border-[#E8E2D9] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs">
              <span className="text-[#6B5E52] tabular-nums">
                {language === 'bn'
                  ? `লোড হয়েছে ${formatNumber(generalCustomerSales.length)} টি বিক্রয় রেকর্ড${serverStats.customers ? ` (মোট ${formatNumber(serverStats.customers.generalCount)} টি)` : ''}`
                  : `Showing ${generalCustomerSales.length} loaded records${serverStats.customers ? ` of ${serverStats.customers.generalCount} total` : ''}`}
              </span>
              <button
                type="button"
                onClick={() => void loadMoreGeneralSales()}
                disabled={pagination.generalSales.isLoadingMore}
                className="w-full sm:w-auto px-4 py-1.5 text-xs font-semibold bg-[#2C241E] hover:bg-[#43372E] text-[#FAF8F5] rounded-xs transition-colors disabled:opacity-50 cursor-pointer"
              >
                {pagination.generalSales.isLoadingMore
                  ? language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'
                  : language === 'bn' ? 'আরও বিক্রয় ইতিহাস লোড করুন' : 'Load More Sales History'}
              </button>
            </div>
          )}
        </div>
      </AnimatedContent>

      {/* Modal: Create New Special Customer Card */}
      {isCreateModalOpen && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 animate-fadeIn"
          onClick={e => {
            if (e.target === e.currentTarget) setIsCreateModalOpen(false);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md w-full shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#E8E2D9] px-4 py-2.5 md:py-3 bg-white">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-xs bg-[#2C241E] text-[#D4AF37] flex items-center justify-center">
                  <Crown className="w-3.5 h-3.5" />
                </div>
                <div>
                  <span className="text-[10px] uppercase tracking-wider font-bold text-[#8C7A6B] block">
                    {language === 'bn' ? 'কাস্টমার খাতা' : 'Customer Ledger'}
                  </span>
                  <h3 className="font-serif-luxury text-base font-bold text-[#1F1914] leading-tight">
                    {language === 'bn'
                      ? 'নতুন বিশেষ কাস্টমার কার্ড তৈরি করুন'
                      : 'Create Special Customer Card'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateModalOpen(false)}
                className="text-[#8C7A6B] hover:text-[#1F1914] p-1 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSpecialCustomer} className="px-4 py-3 md:py-4 space-y-2.5 md:space-y-3.5 text-xs">
              <div className="bg-white border border-[#E8E2D9] rounded-xs p-3 md:p-3.5 space-y-2.5 md:space-y-3 shadow-2xs">
                <div>
                  <label className="block font-semibold text-[#2C241E] mb-1">
                    {language === 'bn' ? 'কাস্টমারের নাম *' : 'Customer Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={e => setNewName(e.target.value)}
                    placeholder={language === 'bn' ? 'যেমন: ফারহানা চৌধুরী' : 'e.g. Farhana Chowdhury'}
                    className="w-full px-2.5 py-1.5 md:py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#2C241E] mb-1">
                    {language === 'bn' ? 'মোবাইল নম্বর (ঐচ্ছিক)' : 'Mobile Number (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={e => setNewPhone(e.target.value)}
                    placeholder="017XX-XXXXXX"
                    className="w-full px-2.5 py-1.5 md:py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] font-mono focus:outline-none focus:border-[#2C241E]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#2C241E] mb-1">
                    {language === 'bn' ? 'ঠিকানা (ঐচ্ছিক)' : 'Address / Location (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={newAddress}
                    onChange={e => setNewAddress(e.target.value)}
                    placeholder={language === 'bn' ? 'যেমন: ৪২ স্টেশন রোড' : 'e.g. 42 Station Road, Downtown'}
                    className="w-full px-2.5 py-1.5 md:py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#2C241E] mb-1">
                    {language === 'bn' ? 'নোট বা পছন্দ (ঐচ্ছিক)' : 'Notes / Preferences (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={newNotes}
                    onChange={e => setNewNotes(e.target.value)}
                    placeholder={
                      language === 'bn'
                        ? 'যেমন: নিয়মিত পাঞ্জাবি ও শাড়ি ক্রেতা'
                        : 'e.g. Regular Panjabi & Sharee patron'
                    }
                    className="w-full px-2.5 py-1.5 md:py-2 bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1 md:pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs shadow-xs cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5 text-[#E2D4C3]" />
                  <span>{language === 'bn' ? 'কার্ড তৈরি করুন' : 'Create Card'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal: Confirm Promote General Customer to Special Customer (বিশেষ কাস্টমার করুন) */}
      {pendingPromoteSale && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 animate-fadeIn no-print"
          onClick={e => {
            if (e.target === e.currentTarget) setPendingPromoteSale(null);
          }}
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#FFFFFF] border border-[#DDD3C4] rounded-sm max-w-sm w-full shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#EFEAE1] flex items-center justify-between bg-[#FAF8F5]">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xs bg-[#2C241E] text-[#D4AF37] flex items-center justify-center shrink-0">
                  <Crown className="w-3.5 h-3.5" />
                </div>
                <h3 className="font-serif-luxury text-base font-bold text-[#1F1914] truncate">
                  {language === 'bn'
                    ? 'বিশেষ কাস্টমার করবেন?'
                    : 'Promote to Special Customer?'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingPromoteSale(null)}
                className="text-[#8C7A6B] hover:text-[#1F1914] p-1 cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 text-xs text-[#5C4F43] space-y-3">
              <p className="leading-relaxed">
                {language === 'bn'
                  ? 'আপনি কি এই ক্রেতাকে বিশেষ কাস্টমার তালিকায় যুক্ত করতে চান? তাদের বর্তমান বিক্রয় ও বাকি হিসাব স্বয়ংক্রিয়ভাবে প্রোফাইলে যুক্ত হবে।'
                  : 'Create a Special Customer card for this buyer? Their recorded sale and any linked due balance will automatically sync to their profile.'}
              </p>

              <div className="bg-[#FAF8F5] border border-[#E8E2D9] rounded-xs p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C7A6B]">
                    {language === 'bn' ? 'ক্রেতা:' : 'Customer:'}
                  </span>
                  <span className="font-semibold text-[#1F1914] truncate">
                    {pendingPromoteSale.customer_name || pendingPromoteSale.customer_ref}
                  </span>
                </div>
                {pendingPromoteSale.customer_phone && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#8C7A6B]">
                      {language === 'bn' ? 'মোবাইল:' : 'Phone:'}
                    </span>
                    <span className="font-mono text-[#1F1914]">
                      {pendingPromoteSale.customer_phone}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#8C7A6B]">
                    {language === 'bn' ? 'রসিদ ও পোশাক:' : 'Receipt & Item:'}
                  </span>
                  <span className="font-mono text-[#1F1914] truncate max-w-[190px]">
                    #{pendingPromoteSale.receipt_number} · {pendingPromoteSale.product_name}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#EFE9DF]">
                  <span className="text-[#8C7A6B]">
                    {language === 'bn' ? 'বিল ও জমা:' : 'Bill & Paid:'}
                  </span>
                  <span className="font-mono font-bold text-[#15803D]">
                    ৳{formatNumber(pendingPromoteSale.paid_amount_bdt)} / ৳{formatNumber(pendingPromoteSale.total_bill_bdt)}
                    {pendingPromoteSale.due_amount_bdt > 0 && (
                      <span className="text-[#C2410C] ml-1.5">
                        ({language === 'bn' ? 'বাকি' : 'Due'} ৳{formatNumber(pendingPromoteSale.due_amount_bdt)})
                      </span>
                    )}
                  </span>
                </div>
              </div>
            </div>

            <div className="px-4 py-3 bg-[#FAF8F5] border-t border-[#EFEAE1] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingPromoteSale(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-[#5C4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer transition-colors"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingPromoteSale;
                  setPendingPromoteSale(null);
                  handlePromoteGeneralToSpecial(target);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs shadow-xs cursor-pointer transition-colors"
              >
                <Crown className="w-3.5 h-3.5 text-[#D4AF37]" />
                <span>
                  {language === 'bn' ? 'হ্যাঁ, বিশেষ কাস্টমার করুন' : 'Yes, Make Special'}
                </span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
      {isOwnerAdmin && editingGeneralSale && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-general-sale-modal-title"
        >
          <div className="bg-[#FFFFFF] border border-[#DDD3C4] rounded-sm max-w-sm w-full shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#EFEAE1] flex items-center justify-between bg-[#FAF8F5]">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-xs bg-[#2C241E] text-[#E2D4C3] flex items-center justify-center shrink-0">
                  <Edit3 className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="edit-general-sale-modal-title"
                    className="font-serif-luxury text-base font-bold text-[#1F1914] truncate"
                  >
                    {language === 'bn' ? 'ক্রেতার তথ্য সম্পাদনা' : 'Edit Customer Info'}
                  </h3>
                  <p className="text-[11px] font-mono text-[#8C7A6B] truncate">
                    #{editingGeneralSale.receipt_number}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingGeneralSale(null);
                  setEditGeneralError(null);
                }}
                className="text-[#8C7A6B] hover:text-[#1F1914] p-1 cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveGeneralSaleEdit} className="p-4 space-y-3.5">
              {editGeneralError && (
                <div className="text-[11.5px] text-[#DC2626] bg-[#FEF2F2] border border-[#FECACA] rounded-xs px-3 py-2">
                  {editGeneralError}
                </div>
              )}

              <div>
                <label
                  htmlFor="edit-general-customer-name"
                  className="text-xs font-semibold text-[#2C241E] block mb-1"
                >
                  {language === 'bn' ? 'ক্রেতার নাম' : 'Customer Name'}
                </label>
                <input
                  id="edit-general-customer-name"
                  type="text"
                  autoFocus
                  value={editGeneralName}
                  onChange={e => {
                    setEditGeneralName(e.target.value);
                    if (editGeneralError) setEditGeneralError(null);
                  }}
                  placeholder={language === 'bn' ? 'যেমন: রফিকুল ইসলাম' : 'e.g. Rafiqul Islam'}
                  className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-general-customer-phone"
                  className="text-xs font-semibold text-[#2C241E] block mb-1"
                >
                  {language === 'bn' ? 'মোবাইল নম্বর' : 'Phone Number'}
                </label>
                <input
                  id="edit-general-customer-phone"
                  type="tel"
                  value={editGeneralPhone}
                  onChange={e => {
                    setEditGeneralPhone(e.target.value);
                    if (editGeneralError) setEditGeneralError(null);
                  }}
                  placeholder={language === 'bn' ? 'যেমন: 017XX-XXXXXX' : 'e.g. 017XX-XXXXXX'}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                />
              </div>

              <div className="pt-2 border-t border-[#EFEAE1] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingGeneralSale(null);
                    setEditGeneralError(null);
                  }}
                  className="px-3.5 py-1.5 text-xs font-semibold text-[#5C4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer transition-colors"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-xs shadow-xs cursor-pointer transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'সংরক্ষণ করুন' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
      {renderDeleteConfirmModal()}
      <SmsSenderModal
        isOpen={isSmsModalOpen}
        onClose={() => setIsSmsModalOpen(false)}
        source="customers"
        initialSelectedKey={smsInitialCustomerKey}
        onPhonesRetained={count =>
          triggerToast(
            language === 'bn'
              ? `${toBanglaDigits(count)} জন কাস্টমারের মোবাইল নম্বর সংরক্ষণ করা হয়েছে।`
              : `Saved ${count} new customer mobile number${count > 1 ? 's' : ''}.`
          )
        }
      />
    </div>
  );
};
