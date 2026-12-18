import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useInventory } from '../context/InventoryContext';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useBranding } from '../context/BrandingContext';
import {
  generateVariantMatrix,
  STANDARD_SIZES,
  formatCustomSizeLabel,
} from '../utils/matrix';
import {
  sanitizeDesignCode,
  resolveCollisionFreeDesignCode,
  buildSubCategoryDesignCodeMap,
} from '../utils/sku';
import {
  sanitizeNumericInput,
  calculateRetailFromMarkup,
  calculateMarkupFromRetail,
} from '../utils/banglaInput';
import {
  gaugeGiraToGauge,
  isGaugeParentCategory,
  MIN_GAUGE_GIRA_STEP,
  roundStockQuantity,
  formatUnitQuantity,
  getPerUnitSuffix,
  StockUnit,
} from '../utils/units';
import { NumericInput } from './NumericInput';
import { GaugeGiraInput } from './GaugeGiraInput';
import { BdtPrice } from './BdtPrice';
import AnimatedContent from './AnimatedContent';
import { MatrixRowItem, ParentCategory } from '../types/inventory';
import {
  PARENT_CATEGORY_ORDER,
  getParentCategoryLabel as resolveParentCategoryLabel,
  getSubCategoryLabel as resolveSubCategoryLabel,
} from '../utils/categories';
import { ActiveTab } from './Sidebar';
import { 
  Grid, 
  Check, 
  Plus, 
  Minus,
  Trash2, 
  Save, 
  Lock,
  X,
  Sparkles,
  MoreVertical,
  Pencil,
  RotateCcw
} from 'lucide-react';

interface MatrixCreatorProps {
  setActiveTab: (tab: ActiveTab) => void;
  onProductCreated?: (productId: string) => void;
}

export const MatrixCreator: React.FC<MatrixCreatorProps> = ({ setActiveTab, onProductCreated }) => {
  const {
    categories,
    products,
    variants,
    availableSizes,
    addCustomSizes,
    renameSize,
    deleteSize,
    restoreDefaultSizes,
    addCategory,
    updateCategory,
    deleteCategory,
    addProductWithVariants,
  } = useInventory();
  const { isOwnerAdmin } = useAuth();
  const { language, t, formatNumber } = useLanguage();
  const { branding } = useBranding();

  // Sub-category translation helper
  const getSubCategoryLabel = (name: string) =>
    resolveSubCategoryLabel(name, language);

  // 5-Tier Form State
  const [parentCategory, setParentCategory] = useState<ParentCategory>('MALE');
  const isFabricCategory = isGaugeParentCategory(parentCategory);
  const currentStockUnit: StockUnit = isFabricCategory ? 'GAUGE' : 'PIECE';
  
  // Available sub-categories for active demographic
  const filteredSubCategories = useMemo(() => {
    return categories.filter(c => c.parent_category === parentCategory);
  }, [categories, parentCategory]);

  const [subCategoryId, setSubCategoryId] = useState<string>(() => {
    const initialSub = categories.find(c => c.parent_category === 'MALE');
    return initialSub ? initialSub.id : '';
  });

  // Auto-select first sub-category when parent category changes
  useEffect(() => {
    if (filteredSubCategories.length > 0) {
      if (!filteredSubCategories.some(c => c.id === subCategoryId)) {
        setSubCategoryId(filteredSubCategories[0].id);
      }
    } else {
      setSubCategoryId('');
    }
  }, [parentCategory, filteredSubCategories, subCategoryId]);

  const selectedSubCategory = useMemo(
    () => filteredSubCategories.find(c => c.id === subCategoryId) ?? null,
    [filteredSubCategories, subCategoryId]
  );

  const suggestedSubCategoryName = useMemo(
    () => (selectedSubCategory ? getSubCategoryLabel(selectedSubCategory.name) : ''),
    [selectedSubCategory, language]
  );

  // Product Design Name (mandatory; auto-fills instantly from selected sub-category unless manually edited)
  const [productName, setProductName] = useState<string>(() => {
    const initialSub = categories.find(c => c.parent_category === 'MALE');
    return initialSub ? getSubCategoryLabel(initialSub.name) : '';
  });
  const [isNameManuallyEdited, setIsNameManuallyEdited] = useState(false);

  // Keep Product Design Name synced instantly with selected Sub-Category until manually customized
  useEffect(() => {
    if (!isNameManuallyEdited) {
      setProductName(suggestedSubCategoryName);
    }
  }, [suggestedSubCategoryName, isNameManuallyEdited]);

  // Sizes (for garments) or Gauge rolls (for ছিট কাপড় / Fabric) & inline per-entry quantities
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [sizeQuantities, setSizeQuantities] = useState<Record<string, number>>({});
  const [sizeQuantityInputs, setSizeQuantityInputs] = useState<Record<string, string>>({});
  const [customSizeInput, setCustomSizeInput] = useState('');
  const [gaugeAmountInput, setGaugeAmountInput] = useState('');
  const [gaugeGiraInput, setGaugeGiraInput] = useState('');
  const allAvailableSizes = availableSizes;
  const customSizeInputRef = useRef<HTMLInputElement>(null);
  const gaugeInputRef = useRef<HTMLInputElement>(null);

  // Optional Color Variations (defaults to blank for speed)
  const [colorsInput, setColorsInput] = useState('');
  // Mandatory Low-Stock Alert Threshold (defaults to 1; cannot be cleared or 0 when saving)
  const [defaultMinAlertInput, setDefaultMinAlertInput] = useState<string>('1');
  const defaultMinAlert = useMemo(() => {
    const clean = defaultMinAlertInput.trim();
    if (!clean) return 0;
    const parsed = isFabricCategory ? parseFloat(clean) : parseInt(clean, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return roundStockQuantity(parsed, isFabricCategory);
  }, [defaultMinAlertInput, isFabricCategory]);

  // Parse colors from comma-separated input
  const parsedColors = useMemo(() => {
    return colorsInput
      .split(',')
      .map(c => c.trim())
      .filter(Boolean);
  }, [colorsInput]);

  // Existing SKUs and product design codes in database for strictly unique design-code generation
  const existingSkus = useMemo(() => variants.map(v => v.sku), [variants]);

  // Deterministic unique default design code per sub-category (no two sub-categories share a code)
  const subCategoryDesignCodeMap = useMemo(
    () => buildSubCategoryDesignCodeMap(categories),
    [categories]
  );

  // Reserved design codes = ALL existing products' design codes + ALL OTHER sub-categories' default codes
  const reservedDesignCodes = useMemo(() => {
    const reserved = new Set<string>();
    products.forEach(p => {
      if (p.design_code && p.design_code.trim()) {
        reserved.add(p.design_code.trim().toUpperCase());
      }
    });
    subCategoryDesignCodeMap.forEach((code, catId) => {
      if (catId !== subCategoryId) {
        reserved.add(code);
      }
    });
    return Array.from(reserved);
  }, [products, subCategoryDesignCodeMap, subCategoryId]);

  const baseDesignCode = useMemo(() => {
    const trimmedName = productName.trim();
    if (!trimmedName) return '';
    return sanitizeDesignCode(trimmedName);
  }, [productName]);

  const designCode = useMemo(() => {
    if (!baseDesignCode) return '';
    const probeSizes = selectedSizes.length > 0 ? selectedSizes : [isFabricCategory ? 'Gauge' : 'M'];
    return resolveCollisionFreeDesignCode(
      baseDesignCode,
      parsedColors,
      probeSizes,
      existingSkus,
      branding.skuPrefix,
      reservedDesignCodes
    );
  }, [baseDesignCode, selectedSizes, parsedColors, existingSkus, branding.skuPrefix, reservedDesignCodes, isFabricCategory]);

  const isCodeDisambiguated = Boolean(designCode && baseDesignCode && designCode !== baseDesignCode);

  const [wholesalePrice, setWholesalePrice] = useState<string>('0');
  const [markupPercentage, setMarkupPercentage] = useState<string>('0');
  const [basePrice, setBasePrice] = useState<string>('0');
  const [lastPricingDriver, setLastPricingDriver] = useState<'markup' | 'retail'>('markup');
  const [description, setDescription] = useState('');

  // Calculate suggested retail price whenever both wholesalePrice and markupPercentage have numbers
  const suggestedRetailPrice = useMemo(() => {
    const wTrim = wholesalePrice.trim();
    const mTrim = markupPercentage.trim();
    if (wTrim === '' || mTrim === '' || mTrim === '-') return null;
    const w = parseFloat(wTrim);
    const m = parseFloat(mTrim);
    if (isNaN(w) || isNaN(m) || w < 0) return null;
    return calculateRetailFromMarkup(w, m);
  }, [wholesalePrice, markupPercentage]);

  // Calculate live unit profit (Retail - Wholesale) for clear owner feedback
  const liveProfitBDT = useMemo(() => {
    const w = parseFloat(wholesalePrice.trim());
    const r = parseFloat(basePrice.trim());
    if (isNaN(w) || isNaN(r) || wholesalePrice.trim() === '' || basePrice.trim() === '') return null;
    return Math.round(r - w);
  }, [wholesalePrice, basePrice]);

  // Handler for Wholesale Cost change: recalculates whichever of Retail or Markup was derived
  const handleWholesalePriceChange = (rawVal: string) => {
    const clean = sanitizeNumericInput(rawVal, { allowDecimal: true });
    setWholesalePrice(clean);
    const nextW = parseFloat(clean);
    if (clean === '' || isNaN(nextW) || nextW < 0) return;

    if (lastPricingDriver === 'retail') {
      const currR = parseFloat(basePrice.trim());
      if (basePrice.trim() !== '' && !isNaN(currR) && nextW > 0) {
        const nextMarkup = calculateMarkupFromRetail(nextW, currR);
        if (nextMarkup !== null) setMarkupPercentage(nextMarkup);
      }
    } else {
      const nextM = parseFloat(markupPercentage.trim());
      if (markupPercentage.trim() !== '' && markupPercentage.trim() !== '-' && !isNaN(nextM)) {
        const nextRetail = calculateRetailFromMarkup(nextW, nextM);
        if (nextRetail !== null) setBasePrice(String(nextRetail));
      }
    }
  };

  // Handler for Markup Percentage change: immediately calculates editable Retail Price
  const handleMarkupPercentageChange = (rawVal: string) => {
    const clean = sanitizeNumericInput(rawVal, { allowDecimal: true, allowNegative: true });
    setLastPricingDriver('markup');
    setMarkupPercentage(clean);
    const nextW = parseFloat(wholesalePrice.trim());
    const nextM = parseFloat(clean);
    if (wholesalePrice.trim() !== '' && clean !== '' && clean !== '-' && !isNaN(nextW) && !isNaN(nextM) && nextW >= 0) {
      const nextRetail = calculateRetailFromMarkup(nextW, nextM);
      if (nextRetail !== null) {
        setBasePrice(String(nextRetail));
      }
    }
  };

  // Handler for Retail Price change: immediately calculates editable Markup Percentage
  const handleRetailPriceChange = (rawVal: string) => {
    const clean = sanitizeNumericInput(rawVal, { allowDecimal: true });
    setLastPricingDriver('retail');
    setBasePrice(clean);
    if (clean === '') {
      setMarkupPercentage('');
      return;
    }
    const nextW = parseFloat(wholesalePrice.trim());
    const nextR = parseFloat(clean);
    if (wholesalePrice.trim() !== '' && !isNaN(nextW) && nextW > 0 && !isNaN(nextR) && nextR >= 0) {
      const nextMarkup = calculateMarkupFromRetail(nextW, nextR);
      if (nextMarkup !== null) {
        setMarkupPercentage(nextMarkup);
      }
    }
  };
  
  // Handler for Product Design Name (Design Code updates automatically)
  const handleProductNameChange = (nextName: string) => {
    setIsNameManuallyEdited(true);
    setHasTouchedProductName(true);
    setProductName(nextName);
    if (validationError) setValidationError(null);
  };

  // Manage Sub-Categories modal (edit, delete & add)
  const [showManageCatModal, setShowManageCatModal] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatDesc, setEditCatDesc] = useState('');
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [catModalFeedback, setCatModalFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);

  // Manage Sizes modal (edit & delete sizes)
  const [showManageSizesModal, setShowManageSizesModal] = useState(false);
  const [editingSizeTarget, setEditingSizeTarget] = useState<string | null>(null);
  const [editSizeDraft, setEditSizeDraft] = useState('');
  const [confirmDeleteSizeTarget, setConfirmDeleteSizeTarget] = useState<string | null>(null);
  const [sizeModalFeedback, setSizeModalFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);

  // Generated Matrix Rows
  const [matrixRows, setMatrixRows] = useState<MatrixRowItem[]>([]);
  const [isSavedSuccess, setIsSavedSuccess] = useState(false);
  const [lastSavedProduct, setLastSavedProduct] = useState<{
    id: string;
    name: string;
    count: number;
    units: number;
    unit: StockUnit;
    piecesCount: number;
  } | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [hasTouchedProductName, setHasTouchedProductName] = useState(false);
  const [hasTouchedMinAlert, setHasTouchedMinAlert] = useState(false);

  // Refs to detect which top-level control changed for non-destructive Card 3 sync
  const prevSizeQtyRef = useRef<Record<string, number>>({});
  const prevBasePriceRef = useRef<string>(basePrice);
  const prevWholesaleRef = useRef<string>(wholesalePrice);
  const prevMinAlertRef = useRef<number>(defaultMinAlert);

  // Non-destructive sync between Card 1/2 and Card 3 Matrix Preview
  useEffect(() => {
    if (!productName.trim() || selectedSizes.length === 0) {
      setMatrixRows([]);
      prevSizeQtyRef.current = { ...sizeQuantities };
      prevBasePriceRef.current = basePrice;
      prevWholesaleRef.current = wholesalePrice;
      prevMinAlertRef.current = defaultMinAlert;
      return;
    }

    const generated = generateVariantMatrix({
      productName: productName.trim(),
      designCode: designCode.trim() || sanitizeDesignCode(productName),
      basePrice: Number(basePrice) || 0,
      wholesalePrice: Number(wholesalePrice) || Math.round((Number(basePrice) || 0) * 0.65),
      sizes: selectedSizes,
      colors: parsedColors,
      sizeQuantities,
      defaultStock: isFabricCategory ? 50 : 1,
      defaultMinAlert,
      existingSkus,
      reservedDesignCodes,
      skuPrefix: branding.skuPrefix,
      isGauge: isFabricCategory,
    });

    const basePriceChanged = prevBasePriceRef.current !== basePrice;
    const wholesaleChanged = prevWholesaleRef.current !== wholesalePrice;
    const minAlertChanged = prevMinAlertRef.current !== defaultMinAlert;
    const prevSizeQtys = prevSizeQtyRef.current;

    setMatrixRows(prevRows => {
      const prevMap = new Map<string, MatrixRowItem>();
      prevRows.forEach(r => {
        prevMap.set(`${r.size.toLowerCase()}::${r.color.toLowerCase()}`, r);
      });

      return generated.map(row => {
        const key = `${row.size.toLowerCase()}::${row.color.toLowerCase()}`;
        const existing = prevMap.get(key);
        if (!existing) return row;

        const sizeQtyChanged = prevSizeQtys[row.size] !== sizeQuantities[row.size];
        return {
          ...row,
          selected: existing.selected,
          price: basePriceChanged ? row.price : existing.price,
          wholesale_price: wholesaleChanged ? row.wholesale_price : existing.wholesale_price,
          stock_quantity: sizeQtyChanged ? row.stock_quantity : existing.stock_quantity,
          min_stock_alert: minAlertChanged ? row.min_stock_alert : existing.min_stock_alert,
        };
      });
    });

    prevSizeQtyRef.current = { ...sizeQuantities };
    prevBasePriceRef.current = basePrice;
    prevWholesaleRef.current = wholesalePrice;
    prevMinAlertRef.current = defaultMinAlert;
  }, [
    productName,
    designCode,
    selectedSizes,
    sizeQuantities,
    parsedColors,
    basePrice,
    wholesalePrice,
    defaultMinAlert,
    existingSkus,
    reservedDesignCodes,
    branding.skuPrefix,
    isFabricCategory,
  ]);

  // Size toggle & inline quantity helpers (supports decimal gauge quantities when parentCategory === 'FABRIC')
  const toggleSize = (size: string) => {
    const isAlreadySelected = selectedSizes.includes(size);
    if (isAlreadySelected) {
      setSelectedSizes(prev => prev.filter(s => s !== size));
    } else {
      setSelectedSizes(prev => [...prev, size]);
      setSizeQuantities(prev => {
        const nextQty = prev[size] !== undefined && prev[size] > 0 ? prev[size] : 1;
        setSizeQuantityInputs(drafts => ({ ...drafts, [size]: String(nextQty) }));
        return { ...prev, [size]: nextQty };
      });
    }
  };

  const handleInlineQtyInput = (size: string, rawVal: string) => {
    const clean = sanitizeNumericInput(rawVal, { allowDecimal: isFabricCategory });
    if (clean === '') {
      setSizeQuantityInputs(prev => ({ ...prev, [size]: '' }));
      setSizeQuantities(prev => ({ ...prev, [size]: 0 }));
      return;
    }
    if (isFabricCategory && clean.endsWith('.')) {
      setSizeQuantityInputs(prev => ({ ...prev, [size]: clean }));
      const interim = parseFloat(clean);
      setSizeQuantities(prev => ({
        ...prev,
        [size]: Number.isFinite(interim) ? Math.max(0, roundStockQuantity(interim, true)) : 0,
      }));
      return;
    }
    const parsed = isFabricCategory ? parseFloat(clean) : parseInt(clean, 10);
    const clamped = Number.isFinite(parsed)
      ? Math.max(0, Math.min(99999, roundStockQuantity(parsed, isFabricCategory)))
      : 0;
    setSizeQuantityInputs(prev => ({
      ...prev,
      [size]: isFabricCategory ? clean : String(clamped),
    }));
    setSizeQuantities(prev => ({ ...prev, [size]: clamped }));
  };

  const adjustSizeQty = (size: string, delta: number) => {
    const minQty = isFabricCategory ? MIN_GAUGE_GIRA_STEP : 1;
    setSizeQuantities(prev => {
      const current = prev[size] ?? (isFabricCategory ? 1 : 1);
      const next = roundStockQuantity(
        Math.max(minQty, Math.min(99999, current + delta)),
        isFabricCategory
      );
      setSizeQuantityInputs(drafts => ({ ...drafts, [size]: String(next) }));
      return { ...prev, [size]: next };
    });
  };

  // Fabric (ছিট কাপড়): add one or multiple gauge bolt/roll amounts (e.g. 50, 30)
  const addGaugeRolls = (amounts: number[]) => {
    const validAmounts = amounts
      .map(a => roundStockQuantity(a, true))
      .filter(a => Number.isFinite(a) && a > 0 && a <= 99999);
    if (validAmounts.length === 0) return;

    const existingSet = new Set(selectedSizes.map(s => s.toLowerCase()));
    const nextRollLabels: string[] = [];
    const nextQtyMap: Record<string, number> = { ...sizeQuantities };
    const nextDrafts: Record<string, string> = { ...sizeQuantityInputs };

    let rollIdx = selectedSizes.length + 1;
    for (const amt of validAmounts) {
      let label =
        language === 'bn'
          ? `থান ${formatNumber(rollIdx)} · গজ`
          : `Roll ${rollIdx} · Gauge`;
      while (existingSet.has(label.toLowerCase())) {
        rollIdx++;
        label =
          language === 'bn'
            ? `থান ${formatNumber(rollIdx)} · গজ`
            : `Roll ${rollIdx} · Gauge`;
      }
      existingSet.add(label.toLowerCase());
      nextRollLabels.push(label);
      nextQtyMap[label] = amt;
      nextDrafts[label] = String(amt);
      rollIdx++;
    }

    setSelectedSizes(prev => [...prev, ...nextRollLabels]);
    setSizeQuantities(nextQtyMap);
    setSizeQuantityInputs(nextDrafts);
    if (validationError) setValidationError(null);
  };

  const handleAddGaugeRollInput = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const raw = gaugeAmountInput.trim();
    const rawGira = gaugeGiraInput.trim();
    if (!raw && !rawGira) {
      gaugeInputRef.current?.focus();
      return;
    }
    if (!raw.includes(',') && rawGira !== '') {
      const cleanGaj = sanitizeNumericInput(raw || '0', { allowDecimal: false });
      const cleanGira = sanitizeNumericInput(rawGira, { allowDecimal: false });
      const gajNum = parseInt(cleanGaj || '0', 10) || 0;
      const giraNum = parseInt(cleanGira || '0', 10) || 0;
      const totalGauge = gaugeGiraToGauge(gajNum, giraNum);
      if (totalGauge <= 0) {
        gaugeInputRef.current?.focus();
        return;
      }
      addGaugeRolls([totalGauge]);
      setGaugeAmountInput('');
      setGaugeGiraInput('');
      return;
    }
    const parts = raw
      .split(',')
      .map(p => sanitizeNumericInput(p, { allowDecimal: true }))
      .filter(Boolean);
    const nums = parts.map(p => parseFloat(p)).filter(n => Number.isFinite(n) && n > 0);
    if (nums.length === 0) {
      gaugeInputRef.current?.focus();
      return;
    }
    addGaugeRolls(nums);
    setGaugeAmountInput('');
    setGaugeGiraInput('');
  };

  const removeGaugeRoll = (rollLabel: string) => {
    setSelectedSizes(prev => prev.filter(s => s !== rollLabel));
    setSizeQuantities(prev => {
      const next = { ...prev };
      delete next[rollLabel];
      return next;
    });
    setSizeQuantityInputs(prev => {
      const next = { ...prev };
      delete next[rollLabel];
      return next;
    });
  };

  const duplicateEditSize = useMemo(() => {
    if (!editingSizeTarget) return null;
    const formatted = formatCustomSizeLabel(editSizeDraft);
    if (!formatted) return null;
    return (
      allAvailableSizes.find(
        sz =>
          sz.toLowerCase() !== editingSizeTarget.toLowerCase() &&
          sz.toLowerCase() === formatted.toLowerCase()
      ) ?? null
    );
  }, [editingSizeTarget, editSizeDraft, allAvailableSizes]);

  const hasMissingStandardSizes = useMemo(
    () =>
      STANDARD_SIZES.some(
        std => !allAvailableSizes.some(sz => sz.toLowerCase() === std.toLowerCase())
      ),
    [allAvailableSizes]
  );

  const handleStartEditSize = (sz: string) => {
    setConfirmDeleteSizeTarget(null);
    setSizeModalFeedback(null);
    setEditingSizeTarget(sz);
    setEditSizeDraft(sz);
  };

  const handleSaveEditSize = (oldSize: string) => {
    const formatted = formatCustomSizeLabel(editSizeDraft);
    if (!formatted) {
      setSizeModalFeedback({
        type: 'error',
        message: language === 'bn' ? 'সাইজের নাম খালি রাখা যাবে না।' : 'Size label cannot be empty.',
      });
      return;
    }
    if (formatted.length > 40) {
      setSizeModalFeedback({
        type: 'error',
        message:
          language === 'bn'
            ? 'সাইজের নাম ৪০ অক্ষরের বেশি হতে পারবে না।'
            : 'Size label must be 40 characters or less.',
      });
      return;
    }

    const res = renameSize(oldSize, formatted);
    if (!res.success) {
      setSizeModalFeedback({
        type: 'error',
        message:
          res.reason === 'duplicate'
            ? (language === 'bn'
                ? `"${formatted}" সাইজ ইতিমধ্যেই রয়েছে।`
                : `Size "${formatted}" already exists.`)
            : (language === 'bn' ? 'সাইজ আপডেট করা যায়নি।' : 'Could not update size.'),
      });
      return;
    }

    const resolvedName = res.formatted || formatted;
    setSelectedSizes(prev => prev.map(s => (s === oldSize ? resolvedName : s)));
    if (oldSize !== resolvedName) {
      setSizeQuantities(prev => {
        if (prev[oldSize] === undefined) return prev;
        const next = { ...prev };
        next[resolvedName] = next[oldSize];
        delete next[oldSize];
        return next;
      });
      setSizeQuantityInputs(prev => {
        if (prev[oldSize] === undefined) return prev;
        const next = { ...prev };
        next[resolvedName] = next[oldSize];
        delete next[oldSize];
        return next;
      });
    }

    setEditingSizeTarget(null);
    setEditSizeDraft('');
    setSizeModalFeedback({
      type: 'success',
      message:
        language === 'bn'
          ? `"${oldSize}" পরিবর্তন করে "${resolvedName}" করা হয়েছে।`
          : `Updated size "${oldSize}" to "${resolvedName}".`,
    });
  };

  const handleConfirmDeleteSize = (targetSize: string) => {
    deleteSize(targetSize);
    setSelectedSizes(prev => prev.filter(s => s !== targetSize));
    setSizeQuantities(prev => {
      if (prev[targetSize] === undefined) return prev;
      const next = { ...prev };
      delete next[targetSize];
      return next;
    });
    setSizeQuantityInputs(prev => {
      if (prev[targetSize] === undefined) return prev;
      const next = { ...prev };
      delete next[targetSize];
      return next;
    });
    if (editingSizeTarget === targetSize) {
      setEditingSizeTarget(null);
      setEditSizeDraft('');
    }
    setConfirmDeleteSizeTarget(null);
    setSizeModalFeedback({
      type: 'success',
      message:
        language === 'bn'
          ? `"${targetSize}" সাইজটি মুছে ফেলা হয়েছে।`
          : `Deleted size "${targetSize}".`,
    });
  };

  const handleRestoreDefaultSizes = () => {
    restoreDefaultSizes();
    setConfirmDeleteSizeTarget(null);
    setEditingSizeTarget(null);
    setSizeModalFeedback({
      type: 'success',
      message:
        language === 'bn'
          ? 'ডিফল্ট সাইজসমূহ (S–XXL) ফিরিয়ে আনা হয়েছে।'
          : 'Restored default sizes (S–XXL).',
    });
  };

  const closeManageSizesModal = () => {
    setShowManageSizesModal(false);
    setEditingSizeTarget(null);
    setEditSizeDraft('');
    setConfirmDeleteSizeTarget(null);
    setSizeModalFeedback(null);
  };

  const applyQuickQtyToAllSelectedSizes = (qty: number) => {
    const clamped = Math.max(isFabricCategory ? MIN_GAUGE_GIRA_STEP : 1, roundStockQuantity(qty, isFabricCategory));
    setSizeQuantities(prev => {
      const next = { ...prev };
      const nextDrafts: Record<string, string> = {};
      selectedSizes.forEach(sz => {
        next[sz] = clamped;
        nextDrafts[sz] = String(clamped);
      });
      setSizeQuantityInputs(drafts => ({ ...drafts, ...nextDrafts }));
      return next;
    });
    setMatrixRows(prev => prev.map(r => ({ ...r, stock_quantity: clamped })));
  };

  const handleAddCustomSize = (e?: React.SyntheticEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const raw = customSizeInput.trim();
    if (!raw) {
      customSizeInputRef.current?.focus();
      return;
    }

    // Support adding one or multiple comma-separated sizes at once
    const parts = raw
      .split(',')
      .map(part => part.trim().replace(/\s+/g, ' '))
      .filter(Boolean);

    if (parts.length === 0) {
      customSizeInputRef.current?.focus();
      return;
    }

    const nextAvailable = [...allAvailableSizes];
    const toSelect: string[] = [];
    const newlyCreated: string[] = [];

    for (const part of parts) {
      // Uppercase ASCII letters while preserving Bengali/non-ASCII characters cleanly
      const formatted = formatCustomSizeLabel(part);
      if (!formatted) continue;
      const existing = nextAvailable.find(
        sz => sz.toLowerCase() === formatted.toLowerCase()
      );
      if (existing) {
        toSelect.push(existing);
      } else {
        nextAvailable.push(formatted);
        newlyCreated.push(formatted);
        toSelect.push(formatted);
      }
    }

    if (newlyCreated.length > 0) {
      addCustomSizes(newlyCreated);
    }
    setSelectedSizes(prev => {
      const merged = [...prev];
      for (const sz of toSelect) {
        if (!merged.includes(sz)) merged.push(sz);
      }
      return merged;
    });
    setSizeQuantities(prev => {
      const next = { ...prev };
      const nextDrafts: Record<string, string> = {};
      for (const sz of toSelect) {
        const resolved = next[sz] !== undefined && next[sz] > 0 ? next[sz] : 1;
        next[sz] = resolved;
        nextDrafts[sz] = String(resolved);
      }
      setSizeQuantityInputs(drafts => ({ ...drafts, ...nextDrafts }));
      return next;
    });
    setCustomSizeInput('');
  };

  // Matrix Row Mutators
  const updateRowField = <K extends keyof MatrixRowItem>(id: string, field: K, value: MatrixRowItem[K]) => {
    const targetRow = matrixRows.find(r => r.id === id);
    setMatrixRows(prev =>
      prev.map(row => (row.id === id ? { ...row, [field]: value } : row))
    );
    // Keep Card 2 inline size qty in sync when there is 1 row per size (blank or single color)
    if (field === 'stock_quantity' && targetRow && parsedColors.length <= 1) {
      const numeric = Math.max(0, Number(value) || 0);
      prevSizeQtyRef.current = { ...prevSizeQtyRef.current, [targetRow.size]: numeric };
      setSizeQuantities(prev => ({ ...prev, [targetRow.size]: numeric }));
      setSizeQuantityInputs(drafts => ({ ...drafts, [targetRow.size]: String(numeric) }));
    }
  };

  const removeRow = (id: string) => {
    const targetRow = matrixRows.find(r => r.id === id);
    const nextRows = matrixRows.filter(row => row.id !== id);
    setMatrixRows(nextRows);
    // If no rows remain for that size, deselect it in Card 2 so both cards stay aligned
    if (targetRow && !nextRows.some(r => r.size === targetRow.size)) {
      setSelectedSizes(prev => prev.filter(s => s !== targetRow.size));
    }
  };

  const toggleSelectRow = (id: string) => {
    setMatrixRows(prev =>
      prev.map(row => (row.id === id ? { ...row, selected: !row.selected } : row))
    );
  };

  const toggleSelectAllRows = () => {
    const allSelected = matrixRows.every(r => r.selected);
    setMatrixRows(prev => prev.map(r => ({ ...r, selected: !allSelected })));
  };

  // Bulk Adjustments (Card 3)
  const applyBulkStock = (stock: number) => {
    applyQuickQtyToAllSelectedSizes(stock);
  };

  // Selected summaries & mandatory field checks
  const selectedRows = useMemo(() => matrixRows.filter(r => r.selected), [matrixRows]);
  const isProductNameMissing = productName.trim() === '';
  const isMinAlertMissing =
    defaultMinAlertInput.trim() === '' ||
    (isFabricCategory ? defaultMinAlert <= 0 : defaultMinAlert < 1);
  const hasInvalidStockQty = useMemo(() => {
    if (selectedRows.length === 0) return false;
    return selectedRows.some(r => {
      const numericInvalid = !Number.isFinite(r.stock_quantity) || r.stock_quantity <= 0;
      const blankInline = parsedColors.length <= 1 && (sizeQuantityInputs[r.size] ?? '').trim() === '';
      return numericInvalid || blankInline;
    });
  }, [selectedRows, sizeQuantityInputs, parsedColors.length]);
  const totalPhysicalUnits = useMemo(
    () =>
      roundStockQuantity(
        selectedRows.reduce((sum, r) => sum + r.stock_quantity, 0),
        isFabricCategory
      ),
    [selectedRows, isFabricCategory]
  );
  const totalValuation = useMemo(
    () => selectedRows.reduce((sum, r) => sum + Math.round(r.price * r.stock_quantity), 0),
    [selectedRows]
  );
  const totalWholesaleValuation = useMemo(
    () => selectedRows.reduce((sum, r) => sum + Math.round(r.wholesale_price * r.stock_quantity), 0),
    [selectedRows]
  );

  // Reset every form field to empty cleanly (called immediately after product creation)
  const resetMatrixFormToEmpty = () => {
    setIsNameManuallyEdited(true);
    setProductName('');
    setWholesalePrice('');
    setMarkupPercentage('');
    setBasePrice('');
    setLastPricingDriver('markup');
    setDescription('');
    setColorsInput('');
    setSelectedSizes([]);
    setSizeQuantities({});
    setSizeQuantityInputs({});
    setCustomSizeInput('');
    setGaugeAmountInput('');
    setGaugeGiraInput('');
    setDefaultMinAlertInput('1');
    setMatrixRows([]);
    setValidationError(null);
    setHasAttemptedSubmit(false);
    setHasTouchedProductName(false);
    setHasTouchedMinAlert(false);
    prevSizeQtyRef.current = {};
    prevBasePriceRef.current = '';
    prevWholesaleRef.current = '';
    prevMinAlertRef.current = 1;
  };

  // Handle Save
  const handleSaveMatrix = (e: React.FormEvent) => {
    e.preventDefault();
    setHasAttemptedSubmit(true);
    if (isProductNameMissing) {
      setValidationError(language === 'bn' ? 'অনুগ্রহ করে কাপড় ডিজাইনের নাম লিখুন।' : 'Please enter a product design name.');
      return;
    }
    if (!subCategoryId) {
      setValidationError(language === 'bn' ? 'অনুগ্রহ করে একটি সাব-ক্যাটাগরি নির্বাচন করুন।' : 'Please select or create a sub-category.');
      return;
    }
    if (isMinAlertMissing) {
      setValidationError(
        isFabricCategory
          ? language === 'bn'
            ? 'অনুগ্রহ করে কম স্টকের সতর্কবার্তা সীমা দিন (কমপক্ষে ১ গিরা / ০.০৬২৫ গজ)।'
            : 'Please enter a low-stock alert threshold (at least 1 gira / 0.0625 gauge).'
          : language === 'bn'
            ? 'অনুগ্রহ করে কম স্টকের সতর্কবার্তা সীমা দিন (কমপক্ষে ১ পিস)।'
            : 'Please enter a low-stock alert threshold (at least 1 unit).'
      );
      return;
    }
    if (selectedRows.length === 0) {
      setValidationError(
        isFabricCategory
          ? language === 'bn'
            ? 'সংরক্ষণ করার জন্য অন্তত একটি গজ পরিমাণ / থান যোগ করুন।'
            : 'Please add at least one fabric roll / gauge amount to save.'
          : language === 'bn'
            ? 'সংরক্ষণ করার জন্য অন্তত একটি ভ্যারিয়েন্ট নির্বাচন করুন।'
            : 'Please select at least one variant to save.'
      );
      return;
    }
    if (hasInvalidStockQty) {
      setValidationError(
        isFabricCategory
          ? language === 'bn'
            ? 'প্রতিটি থানে গজের পরিমাণ ০-এর বেশি দিন (খালি বা ০ রাখা যাবে না)।'
            : 'Every fabric entry must have more than 0 gauge in stock.'
          : language === 'bn'
            ? 'প্রতিটি নির্বাচিত সাইজে অন্তত ১ পিস স্টক দিন (খালি বা ০ রাখা যাবে না)।'
            : 'Every selected size must have at least 1 unit in stock (cannot be blank or 0).'
      );
      return;
    }
    setValidationError(null);

    const savedUnitsCount = totalPhysicalUnits;
    const savedUnitType = currentStockUnit;
    const created = addProductWithVariants(
      {
        name: productName.trim(),
        design_code: (designCode || sanitizeDesignCode(productName)).toUpperCase(),
        parent_category: parentCategory,
        category_id: subCategoryId,
        base_price: Number(basePrice) || 0,
        wholesale_price: Number(wholesalePrice) || Math.round((Number(basePrice) || 0) * 0.65),
        description: description.trim(),
      },
      selectedRows.map(r => ({
        size: r.size,
        color: r.color,
        sku: r.sku, // Strictly auto-generated collision-free Item Code
        price: r.price,
        wholesale_price: r.wholesale_price,
        stock_quantity: r.stock_quantity,
        min_stock_alert: r.min_stock_alert,
      }))
    );

    // Clear all form fields immediately after creation to prevent accidental duplicate creation
    resetMatrixFormToEmpty();

    setLastSavedProduct({
      id: created.product.id,
      name: created.product.name,
      count: created.variants.length,
      units: savedUnitsCount,
      unit: savedUnitType,
      piecesCount: created.mintedPieces.length,
    });
    setIsSavedSuccess(true);
    if (onProductCreated) {
      onProductCreated(created.product.id);
    }
  };

  // Normalize sub-category name for duplicate detection (checks both stored name and localized Bangla label)
  const normalizeSubCategoryName = (raw: string) => raw.trim().replace(/\s+/g, ' ').toLowerCase();

  const findDuplicateSubCategory = (candidateName: string, excludeCatId?: string) => {
    const normalized = normalizeSubCategoryName(candidateName);
    if (!normalized) return null;
    return (
      filteredSubCategories.find(cat => {
        if (excludeCatId && cat.id === excludeCatId) return false;
        const rawMatch = normalizeSubCategoryName(cat.name) === normalized;
        const labelMatch = normalizeSubCategoryName(getSubCategoryLabel(cat.name)) === normalized;
        return rawMatch || labelMatch;
      }) ?? null
    );
  };

  const duplicateNewSubCat = useMemo(
    () => findDuplicateSubCategory(newCatName),
    [newCatName, filteredSubCategories, language]
  );

  const duplicateEditSubCat = useMemo(
    () => (editingCatId ? findDuplicateSubCategory(editCatName, editingCatId) : null),
    [editCatName, editingCatId, filteredSubCategories, language]
  );

  // Manage Sub-Category handlers (Add / Edit / Delete)
  const handleCreateNewSubCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newCatName.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;

    const existingDup = findDuplicateSubCategory(cleaned);
    if (existingDup) {
      setCatModalFeedback({
        type: 'error',
        message:
          language === 'bn'
            ? `"${getSubCategoryLabel(existingDup.name)}" সাব-ক্যাটাগরি ইতিমধ্যেই রয়েছে।`
            : `Sub-category "${existingDup.name}" already exists in this category.`,
      });
      return;
    }

    const created = addCategory(cleaned, parentCategory, newCatDesc.trim());
    setSubCategoryId(created.id);
    setIsNameManuallyEdited(false);
    setProductName(getSubCategoryLabel(created.name));
    setNewCatName('');
    setNewCatDesc('');
    setCatModalFeedback({
      type: 'success',
      message:
        language === 'bn'
          ? `"${created.name}" সাব-ক্যাটাগরি যোগ করা হয়েছে।`
          : `Added sub-category "${created.name}".`,
    });
  };

  const handleStartEditSubCategory = (catId: string, name: string, desc?: string) => {
    setConfirmDeleteCatId(null);
    setCatModalFeedback(null);
    setEditingCatId(catId);
    setEditCatName(name);
    setEditCatDesc(desc || '');
  };

  const handleSaveEditSubCategory = (catId: string) => {
    const cleaned = editCatName.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;

    const existingDup = findDuplicateSubCategory(cleaned, catId);
    if (existingDup) {
      setCatModalFeedback({
        type: 'error',
        message:
          language === 'bn'
            ? `"${getSubCategoryLabel(existingDup.name)}" নামে আরেকটি সাব-ক্যাটাগরি ইতিমধ্যেই রয়েছে।`
            : `Another sub-category named "${existingDup.name}" already exists.`,
      });
      return;
    }

    updateCategory(catId, { name: cleaned, description: editCatDesc.trim() });
    setEditingCatId(null);
    setEditCatName('');
    setEditCatDesc('');
    setCatModalFeedback({
      type: 'success',
      message:
        language === 'bn'
          ? `সাব-ক্যাটাগরি "${cleaned}" আপডেট হয়েছে।`
          : `Updated sub-category to "${cleaned}".`,
    });
  };

  const handleConfirmDeleteSubCategory = (catId: string) => {
    const target = filteredSubCategories.find(c => c.id === catId);
    const res = deleteCategory(catId);
    if (!res.success) {
      setConfirmDeleteCatId(null);
      setCatModalFeedback({
        type: 'error',
        message:
          language === 'bn'
            ? `"${target ? getSubCategoryLabel(target.name) : ''}" সাব-ক্যাটাগরি মুছা যাবে না — এতে এখনও পোশাক যুক্ত আছে।`
            : res.reason || `Cannot delete "${target?.name ?? ''}" while products still use it.`,
      });
      return;
    }
    if (editingCatId === catId) {
      setEditingCatId(null);
      setEditCatName('');
      setEditCatDesc('');
    }
    if (subCategoryId === catId) {
      const remaining = filteredSubCategories.filter(c => c.id !== catId);
      setSubCategoryId(remaining[0]?.id ?? '');
    }
    setConfirmDeleteCatId(null);
    setCatModalFeedback({
      type: 'success',
      message:
        language === 'bn'
          ? `"${target ? getSubCategoryLabel(target.name) : ''}" সাব-ক্যাটাগরি মুছে ফেলা হয়েছে।`
          : `Deleted sub-category "${target?.name ?? ''}".`,
    });
  };

  const closeManageCatModal = () => {
    setShowManageCatModal(false);
    setEditingCatId(null);
    setConfirmDeleteCatId(null);
    setEditCatName('');
    setEditCatDesc('');
    setNewCatName('');
    setNewCatDesc('');
    setCatModalFeedback(null);
  };

  return (
    <div className="space-y-8 animate-fadeIn pb-12">
      {/* Editorial Header */}
      <AnimatedContent distance={20} duration={0.65} ease="power2.out" trigger="mount">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-2 border-b border-[#E8E2D9]">
          <div>
            <span className="text-xs uppercase tracking-widest text-[#8C7A6B] font-medium">
              {t.matrixKicker}
            </span>
            <h1 className="font-serif-luxury text-3xl sm:text-4xl font-bold text-[#1F1914] mt-1">
              {t.matrixTitle}
            </h1>
            <p className="text-sm text-[#6B5E52] mt-1 max-w-2xl">
              {t.matrixSubtitle}
            </p>
          </div>
        </div>
      </AnimatedContent>

      <form onSubmit={handleSaveMatrix} className="space-y-8">
        {/* STEP 1: HIERARCHY & PRODUCT DESIGN DEFINITION */}
        <AnimatedContent distance={20} duration={0.65} ease="power2.out">
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 sm:p-6 shadow-2xs space-y-6">
            <div className="flex items-center justify-between border-b border-[#F0EBE1] pb-3">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded-full bg-[#2C241E] text-[#FAF8F5] text-xs font-bold flex items-center justify-center font-mono">
                  1
                </span>
                <h2 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                  {t.parentStyleHeader}
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
              {/* Level 1: Category (Demographic) */}
              <div className="md:col-span-5 space-y-2">
                <label className="block text-xs font-semibold text-[#43372E]">
                  {t.level1Category} *
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1 p-1 bg-[#F5F1EA] rounded-sm border border-[#DDD3C4]">
                  {PARENT_CATEGORY_ORDER.map(catKey => {
                    const active = parentCategory === catKey;
                    const label = resolveParentCategoryLabel(catKey, language);
                    return (
                      <button
                        key={catKey}
                        type="button"
                        data-testid={`matrix-parent-cat-${catKey}`}
                        onClick={() => {
                          const wasFabric = isGaugeParentCategory(parentCategory);
                          const willBeFabric = isGaugeParentCategory(catKey);
                          setParentCategory(catKey);
                          setIsNameManuallyEdited(false);
                          if (wasFabric !== willBeFabric) {
                            setSelectedSizes([]);
                            setSizeQuantities({});
                            setSizeQuantityInputs({});
                            setCustomSizeInput('');
                            setGaugeAmountInput('');
                            setMatrixRows([]);
                            setDefaultMinAlertInput('1');
                            setValidationError(null);
                          }
                        }}
                        className={`py-2 px-1 text-[11px] sm:text-xs font-semibold rounded-xs transition-colors text-center truncate cursor-pointer ${
                          active
                            ? 'bg-[#2C241E] text-[#FAF8F5] shadow-xs'
                            : 'text-[#6B5E52] hover:text-[#1F1914] hover:bg-white/50'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Level 2: Sub-Category */}
              <div className="md:col-span-4 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-[#43372E]">
                    {t.subCategoryLabel}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowManageCatModal(true)}
                    aria-label={language === 'bn' ? 'সাব-ক্যাটাগরি এডিট বা ডিলিট করুন' : 'Edit or delete sub-categories'}
                    title={language === 'bn' ? 'সাব-ক্যাটাগরি এডিট / ডিলিট করুন' : 'Manage Sub-Categories'}
                    className="inline-flex items-center justify-center w-6 h-6 text-[#6B5E52] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                </div>
                {filteredSubCategories.length > 0 ? (
                  <select
                    value={subCategoryId}
                    onChange={e => {
                      const nextId = e.target.value;
                      setSubCategoryId(nextId);
                      const nextSub = filteredSubCategories.find(c => c.id === nextId);
                      if (nextSub) {
                        setIsNameManuallyEdited(false);
                        setProductName(getSubCategoryLabel(nextSub.name));
                        if (validationError) setValidationError(null);
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                    required
                  >
                    {filteredSubCategories.map(cat => (
                      <option key={cat.id} value={cat.id}>
                        {getSubCategoryLabel(cat.name)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowManageCatModal(true)}
                    className="w-full px-3 py-2 text-xs font-semibold text-[#644A32] bg-[#FAF8F5] hover:bg-[#EFE9DF] border border-dashed border-[#C5B8A5] rounded-sm text-center cursor-pointer transition-colors"
                  >
                    {t.newSubCategoryBtn}
                  </button>
                )}
              </div>

              {/* Level 3: Design Code (Auto-generated & locked) */}
              <div className="md:col-span-3 space-y-2">
                <div className="flex items-center justify-between gap-1">
                  <label className="block text-xs font-semibold text-[#43372E]">
                    {t.designCodeLabel}
                  </label>
                  <span className="inline-flex items-center gap-1 text-[10px] text-[#8C7A6B] font-medium">
                    <Lock className="w-2.5 h-2.5" />
                    <span>
                      {isCodeDisambiguated
                        ? (language === 'bn' ? 'অটো (ইউনিক কোড)' : 'Auto (Unique)')
                        : (language === 'bn' ? 'স্বয়ংক্রিয়' : 'Auto')}
                    </span>
                  </span>
                </div>
                <input
                  type="text"
                  value={designCode}
                  readOnly
                  tabIndex={-1}
                  aria-readonly="true"
                  placeholder={t.designCodePlaceholder}
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-[#F2ECE2] border border-[#DDD3C4] rounded-sm text-[#5C4F43] cursor-not-allowed select-none focus:outline-none"
                />
              </div>

              {/* Level 3: Product Design Name (mandatory; auto-fills from sub-category) */}
              <div className="md:col-span-12 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label htmlFor="matrix-product-name" className="block text-xs font-semibold text-[#43372E]">
                    {t.productTitleLabel}
                  </label>
                  {isNameManuallyEdited && suggestedSubCategoryName && productName.trim() !== suggestedSubCategoryName && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsNameManuallyEdited(false);
                        setProductName(suggestedSubCategoryName);
                        if (validationError) setValidationError(null);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8C7A6B] hover:text-[#2C241E] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>
                        {language === 'bn'
                          ? `সাব-ক্যাটাগরি নাম বসান (${suggestedSubCategoryName})`
                          : `Use sub-category (${suggestedSubCategoryName})`}
                      </span>
                    </button>
                  )}
                </div>
                <input
                  id="matrix-product-name"
                  type="text"
                  value={productName}
                  onChange={e => handleProductNameChange(e.target.value)}
                  placeholder={t.productTitlePlaceholder}
                  className={`w-full px-3.5 py-2 text-sm border rounded-sm text-[#1F1914] placeholder-[#A89A8D] focus:outline-none ${
                    isProductNameMissing && (hasAttemptedSubmit || hasTouchedProductName)
                      ? 'bg-[#FEF2F2] border-[#DC2626]'
                      : 'bg-[#FAF8F5] border-[#DDD3C4] focus:border-[#2C241E]'
                  }`}
                  required
                />
                {isProductNameMissing && (hasAttemptedSubmit || hasTouchedProductName) && (
                  <p className="text-[11px] font-medium text-[#B91C1C]">
                    {language === 'bn'
                      ? 'কাপড় ডিজাইনের নাম আবশ্যক।'
                      : 'Product design name is required.'}
                  </p>
                )}
              </div>

              {/* 1. LEFTMOST: Base Wholesale Cost */}
              <div className="md:col-span-4 space-y-2">
                <label className="block text-xs font-semibold text-[#92400E]">
                  {isFabricCategory
                    ? language === 'bn'
                      ? 'প্রতি গজ পাইকারি মূল্য (৳) *'
                      : 'Wholesale Price per Gauge (৳ BDT) *'
                    : t.baseWholesalePriceLabel}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={wholesalePrice}
                  onChange={e => handleWholesalePriceChange(e.target.value)}
                  placeholder={isFabricCategory ? (language === 'bn' ? 'যেমন: ১৮০' : 'e.g. 180') : 'e.g. 2000'}
                  className="w-full px-3 py-2 text-xs font-mono bg-[#FFFBEB] border border-[#F59E0B] rounded-sm text-[#1F1914] focus:outline-none focus:border-[#B45309]"
                  required
                />
              </div>

              {/* 2. MIDDLE: Markup Pricing (%) */}
              <div className="md:col-span-4 space-y-2">
                <div className="flex items-center justify-between gap-1">
                  <label className="block text-xs font-semibold text-[#43372E]">
                    {language === 'bn' ? 'মার্কআপ প্রাইসিং (%)' : 'Markup Pricing (%)'}
                  </label>
                  {liveProfitBDT !== null && (
                    <span
                      className={`text-[10.5px] font-mono font-semibold ${
                        liveProfitBDT >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'
                      }`}
                    >
                      {liveProfitBDT >= 0 ? '+' : '-'}৳{formatNumber(Math.abs(liveProfitBDT))}
                      {getPerUnitSuffix(currentStockUnit, language)}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={markupPercentage}
                    onChange={e => handleMarkupPercentageChange(e.target.value)}
                    placeholder={language === 'bn' ? 'যেমন: ৫০' : 'e.g. 50'}
                    className="w-full pl-3 pr-8 py-2 text-xs font-mono bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono font-bold text-[#8C7A6B] pointer-events-none">
                    %
                  </span>
                </div>
              </div>

              {/* 3. RIGHTMOST: Base Retail Price — Bidirectional with Markup % */}
              <div className="md:col-span-4 space-y-2">
                <div className="flex items-center justify-between gap-1">
                  <label className="block text-xs font-semibold text-[#43372E]">
                    {isFabricCategory
                      ? language === 'bn'
                        ? 'প্রতি গজ খুচরা মূল্য (৳) *'
                        : 'Retail Price per Gauge (৳ BDT) *'
                      : t.basePriceLabel}
                  </label>
                  {suggestedRetailPrice !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setLastPricingDriver('markup');
                        setBasePrice(String(suggestedRetailPrice));
                      }}
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded-2xs transition-colors cursor-pointer ${
                        Number(basePrice) === suggestedRetailPrice
                          ? 'bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]'
                          : 'bg-[#FAF3E0] text-[#92400E] border border-[#FDE68A] hover:bg-[#FDE68A]/50'
                      }`}
                      title={
                        language === 'bn'
                          ? 'পাইকারি + মার্কআপ অনুযায়ী প্রস্তাবিত খুচরা মূল্য প্রয়োগ করুন'
                          : 'Apply calculated retail price from Wholesale + Markup %'
                      }
                    >
                      {language === 'bn' ? 'হিসাব:' : 'Calc:'} ৳{formatNumber(suggestedRetailPrice)}
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  value={basePrice}
                  onChange={e => handleRetailPriceChange(e.target.value)}
                  placeholder={
                    isFabricCategory
                      ? language === 'bn' ? 'যেমন: ২৫০' : 'e.g. 250'
                      : language === 'bn' ? 'যেমন: ৩২০০' : 'e.g. 3200'
                  }
                  className="w-full px-3 py-2 text-xs font-mono font-bold bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  required
                />
              </div>

              {/* Craftsmanship Notes */}
              <div className="md:col-span-12 space-y-2">
                <label className="block text-xs font-semibold text-[#43372E]">
                  {t.descLabel}
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder={t.descPlaceholder}
                  className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm text-[#1F1914] placeholder-[#A89A8D] focus:outline-none focus:border-[#2C241E]"
                />
              </div>
            </div>
          </div>
        </AnimatedContent>

        {/* STEP 2: SIZES & COLORS (AXES) */}
        <AnimatedContent distance={20} duration={0.65} ease="power2.out">
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 sm:p-6 shadow-2xs space-y-6">
          <div className="flex items-center justify-between border-b border-[#F0EBE1] pb-3">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-[#2C241E] text-[#FAF8F5] text-xs font-bold flex items-center justify-center font-mono">
                2
              </span>
              <h2 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                {isFabricCategory
                  ? language === 'bn'
                    ? 'গজের পরিমাণ ও রঙ (থান / রোল)'
                    : 'Gauge Amounts & Colors (Fabric Rolls)'
                  : t.matrixAxesHeader}
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
            {/* Sizes Selection OR Fabric Gauge Amounts Builder */}
            {isFabricCategory ? (
              <div className="md:col-span-7 space-y-3" data-testid="fabric-gauge-builder">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <label className="text-xs font-semibold text-[#43372E] block">
                      {language === 'bn'
                        ? `গজের পরিমাণ যোগ করুন (${formatNumber(selectedSizes.length)} টি থান)`
                        : `Gauge Amounts (${selectedSizes.length} active rolls)`}
                    </label>
                    <span className="text-[11px] text-[#8C7A6B]">
                      {language === 'bn'
                        ? 'প্রতিটি থানে গজ ও গিরা দিন (১৬ গিরা = ১ গজ) — অথবা কমা দিয়ে একাধিক গজ লিখুন (যেমন: ৫০, ৩০)'
                        : 'Enter Gauge & Gira per roll (16 gira = 1 gauge) — or comma-separated gauges (e.g. 50, 30)'}
                    </span>
                  </div>
                </div>

                {/* Quick Gauge Presets */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-[#8C7A6B] mr-1">
                    {language === 'bn' ? 'দ্রুত যোগ:' : 'Quick add:'}
                  </span>
                  {[10, 20, 30, 50, 100].map(preset => (
                    <button
                      key={preset}
                      type="button"
                      data-testid={`gauge-preset-${preset}`}
                      onClick={() => addGaugeRolls([preset])}
                      className="min-h-[36px] px-2.5 py-1 text-xs font-mono font-semibold rounded-xs border bg-[#FAF8F5] text-[#2C241E] border-[#DDD3C4] hover:bg-[#EFE9DF] hover:border-[#B8A99B] transition-colors cursor-pointer inline-flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3 text-[#644A32]" />
                      <span>
                        {formatNumber(preset)} {language === 'bn' ? 'গজ' : 'gauge'}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Added Gauge Rolls List with Inline Editable Gauge + Gira Quantities */}
                {selectedSizes.length === 0 ? (
                  <div className="w-full py-3.5 px-3 text-xs text-[#8C7A6B] bg-[#FAF8F5] border border-dashed border-[#DDD3C4] rounded-xs">
                    {language === 'bn'
                      ? 'এখনো কোনো গজ পরিমাণ যোগ করা হয়নি। নিচের ঘরে গজ ও গিরা লিখুন (যেমন: ৫০, ৩০ বা ৩ গজ ২ গিরা) অথবা উপরের দ্রুত বাটনে চাপ দিন।'
                      : 'No gauge amounts added yet. Type below (e.g. 50, 30 or 3 yd 2 gira) or tap a quick preset above.'}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {selectedSizes.map(rollLabel => {
                      const qty = sizeQuantities[rollLabel] ?? 0;
                      const isZeroOrBlank = qty <= 0;
                      return (
                        <div
                          key={rollLabel}
                          data-testid={`gauge-tile-${rollLabel}`}
                          className={`inline-flex items-center flex-wrap bg-[#FAF8F5] border-2 rounded-xs overflow-hidden shadow-2xs min-h-[42px] ${
                            isZeroOrBlank ? 'border-[#DC2626]' : 'border-[#2C241E]'
                          }`}
                        >
                          <div
                            className={`h-full px-2.5 py-2 text-[#FAF8F5] inline-flex items-center gap-1 text-xs font-semibold ${
                              isZeroOrBlank ? 'bg-[#B91C1C]' : 'bg-[#2C241E]'
                            }`}
                          >
                            <span>{rollLabel}</span>
                          </div>

                          <div className="inline-flex items-center px-1.5 py-1 gap-1.5 bg-white">
                            <GaugeGiraInput
                              size="sm"
                              min={0}
                              value={qty}
                              onChange={val => {
                                const rounded = roundStockQuantity(val, true);
                                setSizeQuantities(prev => ({ ...prev, [rollLabel]: rounded }));
                                setSizeQuantityInputs(drafts => ({ ...drafts, [rollLabel]: String(rounded) }));
                              }}
                              ariaLabelPrefix={rollLabel}
                            />
                            <button
                              type="button"
                              onClick={() => removeGaugeRoll(rollLabel)}
                              aria-label={language === 'bn' ? `${rollLabel} বাদ দিন` : `Remove ${rollLabel}`}
                              className="w-7 h-7 rounded-xs text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Add Gauge (+ optional Gira) Input (supports 50, 30 OR 3 গজ 2 গিরা) */}
                <div className="flex items-center gap-2 flex-wrap pt-1">
                  <input
                    ref={gaugeInputRef}
                    data-testid="gauge-amount-input"
                    type="text"
                    inputMode="decimal"
                    value={gaugeAmountInput}
                    onChange={e => setGaugeAmountInput(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        handleAddGaugeRollInput();
                      }
                    }}
                    placeholder={
                      language === 'bn'
                        ? 'গজ (যেমন: ৫০ অথবা ৫০, ৩০)'
                        : 'Gauge (e.g. 50 or 50, 30)'
                    }
                    className="flex-1 min-w-[160px] max-w-[220px] px-2.5 py-1.5 text-xs font-mono bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                  />
                  {!gaugeAmountInput.includes(',') && (
                    <div className="inline-flex items-center border border-[#DDD3C4] bg-[#FAF8F5] rounded-sm overflow-hidden">
                      <input
                        data-testid="gauge-gira-input"
                        type="text"
                        inputMode="numeric"
                        value={gaugeGiraInput}
                        onChange={e =>
                          setGaugeGiraInput(
                            sanitizeNumericInput(e.target.value, { allowDecimal: false }).slice(0, 2)
                          )
                        }
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            handleAddGaugeRollInput();
                          }
                        }}
                        placeholder="0"
                        aria-label={language === 'bn' ? 'গিরা' : 'Gira'}
                        className="w-11 px-1.5 py-1.5 text-xs font-mono text-center bg-transparent text-[#1F1914] focus:outline-none"
                      />
                      <span className="px-2 py-1.5 text-[11px] font-semibold text-[#5A4D41] border-l border-[#DDD3C4] bg-white/70">
                        {language === 'bn' ? 'গিরা' : 'gira'}
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    data-testid="add-gauge-roll-btn"
                    onClick={handleAddGaugeRollInput}
                    className="px-3 py-1.5 text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] active:scale-[0.98] rounded-xs border border-[#2C241E] transition-all cursor-pointer shrink-0"
                  >
                    {language === 'bn' ? '+ থান যোগ করুন' : '+ Add Roll'}
                  </button>
                </div>
              </div>
            ) : (
            <div className="md:col-span-7 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <label className="text-xs font-semibold text-[#43372E] block">
                    {t.selectSizesLabel(selectedSizes.length)}
                  </label>
                  <span className="text-[11px] text-[#8C7A6B]">
                    {language === 'bn'
                      ? 'সাইজে ট্যাপ করুন এবং সাথে সাথে − / + দিয়ে পিস সংখ্যা দিন'
                      : 'Tap a size, then set its stock count inline with − / +'}
                  </span>
                </div>
                <div className="flex items-center">
                  <button
                    type="button"
                    onClick={() => setShowManageSizesModal(true)}
                    data-testid="manage-sizes-btn"
                    aria-label={language === 'bn' ? 'সাইজ এডিট বা ডিলিট করুন' : 'Edit or delete sizes'}
                    title={language === 'bn' ? 'সাইজ ম্যানেজ করুন' : 'Manage Sizes'}
                    className="inline-flex items-center justify-center w-6 h-6 text-[#6B5E52] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Size Tiles with Inline - / qty / + Controls when Selected */}
              <div className="flex flex-wrap gap-2">
                {allAvailableSizes.length === 0 && (
                  <div className="w-full py-3 px-3 text-xs text-[#8C7A6B] bg-[#FAF8F5] border border-dashed border-[#DDD3C4] rounded-xs">
                    {language === 'bn'
                      ? 'কোনো সাইজ নেই। নিচে নতুন সাইজ যোগ করুন অথবা ⋮ থেকে ডিফল্ট ফিরিয়ে আনুন।'
                      : 'No sizes listed. Add a size below or click ⋮ to restore defaults.'}
                  </div>
                )}
                {allAvailableSizes.map(sz => {
                  const active = selectedSizes.includes(sz);
                  const qty = sizeQuantities[sz] ?? 1;
                  const qtyDraft = sizeQuantityInputs[sz] !== undefined ? sizeQuantityInputs[sz] : String(qty);
                  const isZeroOrBlank = qtyDraft.trim() === '' || qty <= 0;

                  if (!active) {
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => toggleSize(sz)}
                        aria-label={language === 'bn' ? `সাইজ ${sz} যোগ করুন` : `Select size ${sz}`}
                        className="min-h-[42px] px-3.5 py-2 text-xs font-mono font-semibold rounded-xs border bg-[#FAF8F5] text-[#5A4D41] border-[#DDD3C4] hover:bg-[#EFE9DF] hover:border-[#B8A99B] transition-colors cursor-pointer inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5 text-[#8C7A6B]" />
                        <span>{sz}</span>
                      </button>
                    );
                  }

                  return (
                    <div
                      key={sz}
                      data-testid={`size-tile-${sz}`}
                      className={`inline-flex items-center bg-[#FAF8F5] border-2 rounded-xs overflow-hidden shadow-2xs min-h-[42px] ${
                        isZeroOrBlank ? 'border-[#DC2626]' : 'border-[#2C241E]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSize(sz)}
                        title={language === 'bn' ? `${sz} বাদ দিন` : `Remove size ${sz}`}
                        aria-label={language === 'bn' ? `সাইজ ${sz} বাদ দিন` : `Deselect size ${sz}`}
                        className={`h-full px-2.5 py-2 text-[#FAF8F5] transition-colors cursor-pointer inline-flex items-center gap-1 text-xs font-mono font-bold ${
                          isZeroOrBlank ? 'bg-[#B91C1C] hover:bg-[#991B1B]' : 'bg-[#2C241E] hover:bg-[#43372E]'
                        }`}
                      >
                        <Check className="w-3 h-3 text-[#E2D4C3]" />
                        <span>{sz}</span>
                      </button>

                      <div className="inline-flex items-center px-1 gap-0.5 bg-white">
                        <button
                          type="button"
                          onClick={() => adjustSizeQty(sz, -1)}
                          disabled={qty <= 1}
                          aria-label={language === 'bn' ? `${sz} সাইজের সংখ্যা কমান` : `Decrease quantity for size ${sz}`}
                          className="w-8 h-8 rounded-xs text-[#2C241E] hover:bg-[#EFE9DF] active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>

                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={language === 'bn' ? `${sz} সাইজের স্টক সংখ্যা` : `Stock quantity for size ${sz}`}
                          value={qtyDraft}
                          onChange={e => handleInlineQtyInput(sz, e.target.value)}
                          placeholder="0"
                          className={`w-11 h-8 text-center text-xs font-mono font-bold rounded-2xs focus:outline-none border ${
                            isZeroOrBlank
                              ? 'text-[#B91C1C] bg-[#FEF2F2] border-[#FCA5A5] focus:border-[#DC2626]'
                              : 'text-[#1F1914] bg-[#FAF8F5] border-[#E8E2D9] focus:border-[#2C241E]'
                          }`}
                        />

                        <button
                          type="button"
                          onClick={() => adjustSizeQty(sz, 1)}
                          aria-label={language === 'bn' ? `${sz} সাইজের সংখ্যা বাড়ান` : `Increase quantity for size ${sz}`}
                          className="w-8 h-8 rounded-xs text-[#2C241E] hover:bg-[#EFE9DF] active:scale-95 flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add Custom Size */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  ref={customSizeInputRef}
                  type="text"
                  value={customSizeInput}
                  onChange={e => setCustomSizeInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.stopPropagation();
                      handleAddCustomSize();
                    }
                  }}
                  placeholder={t.addCustomSizePlaceholder}
                  className="flex-1 max-w-[240px] px-2.5 py-1.5 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                />
                <button
                  type="button"
                  onClick={handleAddCustomSize}
                  className="px-3 py-1.5 text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] active:scale-[0.98] rounded-xs border border-[#2C241E] transition-all cursor-pointer shrink-0"
                >
                  {t.addSizeBtn}
                </button>
              </div>
            </div>
            )}

            {/* Optional Colors Input & Quick Chips */}
            <div className="md:col-span-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="matrix-colors-input" className="text-xs font-semibold text-[#43372E]">
                  {language === 'bn' ? 'রঙের তালিকা (ঐচ্ছিক)' : 'Color Variations (Optional)'}
                </label>
                {colorsInput.trim() && (
                  <button
                    type="button"
                    onClick={() => setColorsInput('')}
                    className="text-[11px] text-[#8C7A6B] hover:text-[#DC2626] inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>{language === 'bn' ? 'মুছুন' : 'Clear'}</span>
                  </button>
                )}
              </div>

              <input
                id="matrix-colors-input"
                type="text"
                value={colorsInput}
                onChange={e => setColorsInput(e.target.value)}
                placeholder={
                  language === 'bn'
                    ? 'রঙ না থাকলে খালি রাখুন · অথবা লিখুন: Navy, White'
                    : 'Leave blank if no color · or type: Navy, White'
                }
                className="w-full px-3 py-2 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm text-[#1F1914] placeholder-[#A89A8D] focus:outline-none focus:border-[#2C241E]"
              />

              {/* Low Stock Alert Threshold (Mandatory) */}
              <div className="pt-1">
                <label htmlFor="matrix-min-alert" className="block text-[11px] font-semibold text-[#43372E] mb-1">
                  {isFabricCategory
                    ? language === 'bn'
                      ? 'কম স্টক অ্যালার্ট সীমা (গজ ও গিরা)'
                      : 'Low-Stock Alert Threshold (Gauge & Gira)'
                    : t.defaultMinAlertLabel}{' '}
                  <span className="text-[#DC2626]">*</span>
                </label>
                {isFabricCategory ? (
                  <div className="space-y-1">
                    <GaugeGiraInput
                      size="sm"
                      min={MIN_GAUGE_GIRA_STEP}
                      value={defaultMinAlert > 0 ? defaultMinAlert : MIN_GAUGE_GIRA_STEP}
                      onChange={val => {
                        setHasTouchedMinAlert(true);
                        setDefaultMinAlertInput(String(val));
                        if (validationError) setValidationError(null);
                      }}
                      data-testid="matrix-min-alert-gauge-gira"
                    />
                    <span className="text-[10px] text-[#8C7A6B] block">{t.giraConversionHint}</span>
                  </div>
                ) : (
                  <input
                    id="matrix-min-alert"
                    type="text"
                    inputMode="numeric"
                    required
                    value={defaultMinAlertInput}
                    onChange={e => {
                      setHasTouchedMinAlert(true);
                      setDefaultMinAlertInput(
                        sanitizeNumericInput(e.target.value, { allowDecimal: false }).slice(0, 6)
                      );
                      if (validationError) setValidationError(null);
                    }}
                    placeholder={language === 'bn' ? 'যেমন: ১' : 'e.g. 1'}
                    className={`w-32 px-2.5 py-1.5 text-xs font-mono rounded-sm text-[#1F1914] placeholder-[#A89A8D] focus:outline-none border ${
                      isMinAlertMissing && (hasAttemptedSubmit || hasTouchedMinAlert)
                        ? 'bg-[#FEF2F2] border-[#DC2626]'
                        : 'bg-[#FAF8F5] border-[#DDD3C4] focus:border-[#2C241E]'
                    }`}
                  />
                )}
                {isMinAlertMissing && (hasAttemptedSubmit || hasTouchedMinAlert) && (
                  <p className="text-[11px] font-medium text-[#B91C1C] mt-1">
                    {isFabricCategory
                      ? language === 'bn'
                        ? 'কম স্টকের সতর্কবার্তা সীমা আবশ্যক (কমপক্ষে ১ গিরা)।'
                        : 'Low-stock alert threshold is required (at least 1 gira).'
                      : language === 'bn'
                        ? 'কম স্টকের সতর্কবার্তা সীমা আবশ্যক (কমপক্ষে ১)।'
                        : 'Low-stock alert threshold is required (at least 1).'}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </AnimatedContent>

        {/* STEP 3: VARIANT MATRIX PREVIEW & STRICT ITEM CODES */}
        <AnimatedContent distance={20} duration={0.65} ease="power2.out" trigger="mount">
          <div className="bg-[#FFFFFF] border border-[#E8E2D9] rounded-sm p-4 sm:p-6 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#F0EBE1] pb-3">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-[#2C241E] text-[#FAF8F5] text-xs font-bold flex items-center justify-center font-mono">
                3
              </span>
              <div>
                <h2 className="font-serif-luxury text-lg font-bold text-[#1F1914]">
                  {t.matrixPreviewHeader(matrixRows.length)}
                </h2>
                <div className="flex items-center gap-1.5 text-xs text-[#8C7A6B]">
                  <Lock className="w-3 h-3 text-[#059669]" />
                  <span className="font-medium text-[#059669]">
                    {language === 'bn'
                      ? `স্বয়ংক্রিয় আইটেম কোড: ${branding.skuPrefix}-[DESIGN]-[COLOR]-[SIZE]`
                      : `Strict Auto-Generated Item Code (${branding.skuPrefix}-[DESIGN]-[COLOR]-[SIZE])`}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Bulk Buttons */}
            {matrixRows.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={toggleSelectAllRows}
                  className="px-2 py-1 text-xs rounded-xs bg-[#F2EFE9] text-[#5A4D41] hover:bg-[#E8E2D9]"
                >
                  {t.toggleAll}
                </button>
                <button
                  type="button"
                  onClick={() => applyBulkStock(isFabricCategory ? 50 : 10)}
                  className="px-2 py-1 text-xs rounded-xs bg-[#F2EFE9] text-[#5A4D41] hover:bg-[#E8E2D9]"
                >
                  {isFabricCategory
                    ? language === 'bn'
                      ? 'সবগুলো = ৫০ গজ'
                      : 'Set All Stock = 50 gauge'
                    : t.setAllStockTen}
                </button>
              </div>
            )}
          </div>

          {matrixRows.length === 0 ? (
            <div className="py-12 text-center text-[#8C7A6B] text-xs border border-dashed border-[#DDD3C4] rounded-sm">
              <Grid className="w-8 h-8 mx-auto text-[#B8A99B] mb-2 stroke-[1.5]" />
              <p className="max-w-md mx-auto">
                {isFabricCategory
                  ? language === 'bn'
                    ? 'ছিট কাপড় বিভাগ ও সাব-ক্যাটাগরি নির্বাচন করে গজের পরিমাণ (যেমন: ৫০, ৩০) যোগ করুন।'
                    : 'Choose a fabric sub-category, enter a product name, and add gauge amounts (e.g. 50, 30) to generate variants.'
                  : t.matrixEmptyPrompt}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border border-[#E8E2D9] rounded-sm">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF8F5] text-[11px] uppercase tracking-wider text-[#8C7A6B] border-b border-[#E8E2D9]">
                    <th className="py-2.5 px-3 w-8 text-center">
                      <input
                        type="checkbox"
                        checked={matrixRows.length > 0 && matrixRows.every(r => r.selected)}
                        onChange={toggleSelectAllRows}
                        className="rounded-2xs"
                      />
                    </th>
                    <th className="py-2.5 px-3 font-semibold">
                      {isFabricCategory
                        ? language === 'bn'
                          ? 'থান / ধরন ও রঙ'
                          : 'Roll / Color'
                        : t.level4ProductType}
                    </th>
                    <th className="py-2.5 px-3 font-semibold">{t.thSku}</th>
                    <th className="py-2.5 px-3 font-semibold text-right text-[#92400E]">
                      {t.thWholesalePrice}
                      {getPerUnitSuffix(currentStockUnit, language)}
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-right">
                      {t.thPrice}
                      {getPerUnitSuffix(currentStockUnit, language)}
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-center">
                      {isFabricCategory
                        ? language === 'bn'
                          ? 'স্টক (গজ)'
                          : 'Stock (Gauge)'
                        : t.thStockQty}
                    </th>
                    <th className="py-2.5 px-3 font-semibold text-center">{t.thMinAlert}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{t.thAction}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F0EBE1]">
                  {matrixRows.map(row => (
                    <tr
                      key={row.id}
                      className={`hover:bg-[#FAF8F5]/80 transition-colors ${
                        !row.selected ? 'opacity-40 bg-gray-50' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={() => toggleSelectRow(row.id)}
                          className="rounded-2xs"
                        />
                      </td>

                      {/* Level 4: Product Type (Size/Roll · Optional Color) */}
                      <td className="py-2.5 px-3 font-medium text-[#1F1914] whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono bg-[#FAF8F5] border border-[#DDD3C4] px-1.5 py-0.5 rounded-xs font-bold">
                            {row.size}
                          </span>
                          {row.color.trim() && (
                            <>
                              <span className="text-[#8C7A6B]">·</span>
                              <span>{row.color}</span>
                            </>
                          )}
                        </div>
                      </td>

                      {/* Level 5: Item Code (Strictly auto-generated, read-only) */}
                      <td className="py-2.5 px-3 font-mono font-medium text-[#2C241E] whitespace-nowrap">
                        <div className="inline-flex items-center gap-1 bg-[#F5F1EA] px-2 py-0.5 rounded-xs border border-[#E5DDCF]">
                          <Lock className="w-2.5 h-2.5 text-[#059669]" />
                          <span>{row.sku}</span>
                        </div>
                      </td>

                      {/* Wholesale Price (Left) */}
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <NumericInput
                          allowDecimal
                          min={0}
                          value={row.wholesale_price}
                          onValueChange={val => updateRowField(row.id, 'wholesale_price', val)}
                          className="w-20 px-2 py-1 text-right text-xs bg-[#FFFBEB] border border-[#F59E0B] rounded-sm font-mono text-[#92400E]"
                        />
                      </td>

                      {/* Retail Price (Right) */}
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <NumericInput
                          allowDecimal
                          min={0}
                          value={row.price}
                          onValueChange={val => updateRowField(row.id, 'price', val)}
                          className="w-20 px-2 py-1 text-right text-xs bg-white border border-[#DDD3C4] rounded-sm font-mono"
                        />
                      </td>

                      {/* Stock Quantity (Physical units/gauge in stock) */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {isFabricCategory ? (
                          <GaugeGiraInput
                            size="xs"
                            min={0}
                            value={row.stock_quantity}
                            onChange={val =>
                              updateRowField(
                                row.id,
                                'stock_quantity',
                                Math.max(0, roundStockQuantity(val, true))
                              )
                            }
                            ariaLabelPrefix={row.size}
                          />
                        ) : (
                          <NumericInput
                            allowDecimal={false}
                            min={0}
                            value={row.stock_quantity}
                            onValueChange={val =>
                              updateRowField(
                                row.id,
                                'stock_quantity',
                                Math.max(0, roundStockQuantity(val, false))
                              )
                            }
                            className="w-16 px-2 py-1 text-center text-xs bg-white border border-[#DDD3C4] rounded-sm font-mono font-bold text-[#1F1914]"
                          />
                        )}
                      </td>

                      {/* Min Alert */}
                      <td className="py-2.5 px-3 text-center whitespace-nowrap">
                        {isFabricCategory ? (
                          <GaugeGiraInput
                            size="xs"
                            min={MIN_GAUGE_GIRA_STEP}
                            value={row.min_stock_alert}
                            onChange={val =>
                              updateRowField(
                                row.id,
                                'min_stock_alert',
                                Math.max(MIN_GAUGE_GIRA_STEP, roundStockQuantity(val, true))
                              )
                            }
                            ariaLabelPrefix={`${row.size} alert`}
                          />
                        ) : (
                          <NumericInput
                            allowDecimal={false}
                            min={0}
                            value={row.min_stock_alert}
                            onValueChange={val =>
                              updateRowField(
                                row.id,
                                'min_stock_alert',
                                Math.max(0, roundStockQuantity(val, false))
                              )
                            }
                            className="w-14 px-2 py-1 text-center text-xs bg-white border border-[#DDD3C4] rounded-sm font-mono text-[#8C7A6B]"
                          />
                        )}
                      </td>

                      {/* Remove row */}
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => removeRow(row.id)}
                          className="text-[#8C7A6B] hover:text-[#DC2626] p-1 transition-colors"
                          title="Remove variant"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Bottom Summary Bar */}
          {matrixRows.length > 0 && (
            <div className="bg-[#FAF8F5] border border-[#DDD3C4] p-4 rounded-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-xs text-[#1F1914]">
                  {language === 'bn'
                    ? `নির্বাচিত: ${formatNumber(selectedRows.length)} টি ধরন · মোট মজুত: ${formatUnitQuantity(totalPhysicalUnits, currentStockUnit, language)}`
                    : `Selected: ${selectedRows.length} Variant${selectedRows.length > 1 ? 's' : ''} · Total Stock: ${formatUnitQuantity(totalPhysicalUnits, currentStockUnit, language)}`}
                </span>
                <span className="text-[#DDD3C4]">|</span>
                <span className="text-xs text-[#92400E]">
                  {t.wholesalePriceShort}: <span className="font-mono font-bold text-[#B45309]"><BdtPrice amount={totalWholesaleValuation} /></span>
                </span>
                <span className="text-[#DDD3C4]">|</span>
                <span className="text-xs text-[#8C7A6B]">
                  {t.retailPriceShort}: <span className="font-mono font-bold text-[#1F1914]"><BdtPrice amount={totalValuation} /></span>
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t border-[#F0EBE1]">
                {validationError && (
                  <div className="w-full p-2.5 bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] rounded-xs text-xs font-medium flex items-center justify-between animate-fadeIn">
                    <span>{validationError}</span>
                    <button type="button" onClick={() => setValidationError(null)} className="text-[#B91C1C] hover:opacity-75 text-xs font-bold px-1">&times;</button>
                  </div>
                )}
                {!validationError && hasInvalidStockQty && (
                  <div className="text-[11px] font-medium text-[#B91C1C]">
                    {isFabricCategory
                      ? language === 'bn'
                        ? 'প্রতিটি থানে গজের পরিমাণ ০-এর বেশি দিন।'
                        : 'Enter more than 0 gauge for every selected roll.'
                      : language === 'bn'
                        ? 'প্রতিটি নির্বাচিত সাইজে অন্তত ১ পিস সংখ্যা দিন।'
                        : 'Enter at least 1 unit for every selected size to enable saving.'}
                  </div>
                )}
                {!validationError && !hasInvalidStockQty && isMinAlertMissing && (
                  <div className="text-[11px] font-medium text-[#B91C1C]">
                    {isFabricCategory
                      ? language === 'bn'
                        ? 'সংরক্ষণ করতে কম স্টকের সতর্কবার্তা সীমা দিন (০-এর বেশি গজ)।'
                        : 'Enter a low-stock alert threshold (> 0 gauge) to enable saving.'
                      : language === 'bn'
                        ? 'সংরক্ষণ করতে কম স্টকের সতর্কবার্তা সীমা দিন (কমপক্ষে ১)।'
                        : 'Enter a low-stock alert threshold (at least 1) to enable saving.'}
                  </div>
                )}
                <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto sm:ml-auto">
                  <button
                    type="button"
                    onClick={() => setActiveTab('inventory')}
                    className="w-full sm:w-auto px-4 py-2.5 sm:py-2 text-xs font-medium text-[#5A4D41] hover:bg-[#EFE9DF] rounded-sm transition-colors cursor-pointer text-center"
                  >
                    {t.cancelBtn}
                  </button>
                  <button
                    type="submit"
                    disabled={selectedRows.length === 0 || hasInvalidStockQty || isProductNameMissing || isMinAlertMissing}
                    className="w-full sm:w-auto flex items-center justify-center gap-1.5 px-5 py-3 sm:py-2 text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] disabled:opacity-40 disabled:cursor-not-allowed rounded-sm transition-all active:scale-[0.98] cursor-pointer shadow-xs min-h-[44px] sm:min-h-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{t.saveStyleBtn(selectedRows.length)}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
        </AnimatedContent>
      </form>

      {/* MANAGE SUB-CATEGORIES MODAL (EDIT / DELETE / ADD) */}
      {showManageCatModal && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          onClick={e => {
            if (e.target === e.currentTarget) closeManageCatModal();
          }}
        >
          <div className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md w-full p-5 sm:p-6 shadow-xl space-y-5 max-h-[88vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-[#E8E2D9] pb-3">
              <div>
                <h3 className="font-serif-luxury text-xl font-bold text-[#1F1914]">
                  {language === 'bn' ? 'সাব-ক্যাটাগরি ম্যানেজ করুন' : 'Manage Sub-Categories'}
                </h3>
                <p className="text-xs text-[#6B5E52] mt-0.5">
                  {language === 'bn' ? 'বিভাগ:' : 'Category:'}{' '}
                  <span className="font-bold text-[#2C241E]">
                    {resolveParentCategoryLabel(parentCategory, language)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={closeManageCatModal}
                aria-label={language === 'bn' ? 'বন্ধ করুন' : 'Close'}
                className="p-1 text-[#6B5E52] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Feedback Banner */}
            {catModalFeedback && (
              <div
                className={`px-3 py-2 rounded-xs text-xs font-medium flex items-center justify-between gap-2 border ${
                  catModalFeedback.type === 'error'
                    ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#B91C1C]'
                    : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                }`}
              >
                <span>{catModalFeedback.message}</span>
                <button
                  type="button"
                  onClick={() => setCatModalFeedback(null)}
                  className="text-xs opacity-70 hover:opacity-100 cursor-pointer px-1"
                  aria-label="Dismiss"
                >
                  ×
                </button>
              </div>
            )}

            {/* Existing Sub-Categories List with Edit & Delete */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8C7A6B]">
                {language === 'bn'
                  ? `বিদ্যমান সাব-ক্যাটাগরি (${formatNumber(filteredSubCategories.length)})`
                  : `Existing Sub-Categories (${filteredSubCategories.length})`}
              </div>

              {filteredSubCategories.length === 0 ? (
                <div className="py-5 text-center text-xs text-[#8C7A6B] border border-dashed border-[#DDD3C4] rounded-sm bg-white/50">
                  {language === 'bn'
                    ? 'এই বিভাগে এখনো কোনো সাব-ক্যাটাগরি নেই।'
                    : 'No sub-categories yet under this category.'}
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                  {filteredSubCategories.map(cat => {
                    const isEditing = editingCatId === cat.id;
                    const isConfirmingDelete = confirmDeleteCatId === cat.id;
                    const linkedProductsCount = products.filter(p => p.category_id === cat.id).length;

                    return (
                      <div
                        key={cat.id}
                        className="bg-white border border-[#E8E2D9] rounded-sm p-2.5 space-y-2"
                      >
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editCatName}
                              onChange={e => {
                                setEditCatName(e.target.value);
                                setCatModalFeedback(null);
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (editCatName.trim() && !duplicateEditSubCat) {
                                    handleSaveEditSubCategory(cat.id);
                                  }
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingCatId(null);
                                }
                              }}
                              placeholder={t.catNamePlaceholder}
                              className={`w-full px-2.5 py-1.5 text-xs bg-[#FAF8F5] border rounded-xs text-[#1F1914] focus:outline-none ${
                                duplicateEditSubCat ? 'border-[#DC2626]' : 'border-[#2C241E]'
                              }`}
                              autoFocus
                            />
                            {duplicateEditSubCat && (
                              <p className="text-[11px] font-medium text-[#B91C1C]">
                                {language === 'bn'
                                  ? `"${getSubCategoryLabel(duplicateEditSubCat.name)}" নামে সাব-ক্যাটাগরি ইতিমধ্যেই রয়েছে।`
                                  : `Sub-category "${duplicateEditSubCat.name}" already exists.`}
                              </p>
                            )}
                            <input
                              type="text"
                              value={editCatDesc}
                              onChange={e => setEditCatDesc(e.target.value)}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (editCatName.trim() && !duplicateEditSubCat) {
                                    handleSaveEditSubCategory(cat.id);
                                  }
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingCatId(null);
                                }
                              }}
                              placeholder={t.catDescPlaceholder}
                              className="w-full px-2.5 py-1.5 text-xs bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingCatId(null)}
                                className="px-2.5 py-1 text-[11px] text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer"
                              >
                                {t.cancelBtn}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveEditSubCategory(cat.id)}
                                disabled={!editCatName.trim() || Boolean(duplicateEditSubCat)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] disabled:opacity-40 disabled:cursor-not-allowed rounded-xs cursor-pointer inline-flex items-center gap-1"
                              >
                                <Check className="w-3 h-3" />
                                <span>{language === 'bn' ? 'সংরক্ষণ' : 'Save'}</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#1F1914] truncate">
                                {getSubCategoryLabel(cat.name)}
                                {language === 'bn' && getSubCategoryLabel(cat.name) !== cat.name && (
                                  <span className="ml-1.5 text-[10px] font-normal text-[#8C7A6B]">({cat.name})</span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#8C7A6B] truncate">
                                {linkedProductsCount > 0
                                  ? (language === 'bn'
                                      ? `${formatNumber(linkedProductsCount)}টি প্রোডাক্ট যুক্ত`
                                      : `${linkedProductsCount} linked product${linkedProductsCount > 1 ? 's' : ''}`)
                                  : (cat.description || (language === 'bn' ? 'কোনো প্রোডাক্ট নেই' : 'No products'))}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleStartEditSubCategory(cat.id, cat.name, cat.description)}
                                aria-label={language === 'bn' ? `${cat.name} এডিট করুন` : `Edit ${cat.name}`}
                                title={language === 'bn' ? 'এডিট করুন' : 'Edit'}
                                className="p-1.5 text-[#5A4D41] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {isOwnerAdmin && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCatId(null);
                                    setCatModalFeedback(null);
                                    setConfirmDeleteCatId(isConfirmingDelete ? null : cat.id);
                                  }}
                                  aria-label={language === 'bn' ? `${cat.name} ডিলিট করুন` : `Delete ${cat.name}`}
                                  title={language === 'bn' ? 'ডিলিট করুন' : 'Delete'}
                                  className="p-1.5 text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-xs transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {isOwnerAdmin && isConfirmingDelete && !isEditing && (
                          <div className="pt-2 border-t border-[#F0EBE1] flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#FEF2F2] -mx-2.5 -mb-2.5 px-2.5 py-2 rounded-b-sm">
                            <span className="text-[11px] text-[#B91C1C] font-medium">
                              {linkedProductsCount > 0
                                ? (language === 'bn'
                                    ? `${formatNumber(linkedProductsCount)}টি প্রোডাক্ট আছে — তবুও মুছবেন?`
                                    : `${linkedProductsCount} product(s) linked — delete anyway?`)
                                : (language === 'bn'
                                    ? 'এই সাব-ক্যাটাগরিটি মুছে ফেলবেন?'
                                    : 'Delete this sub-category?')}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteCatId(null)}
                                className="px-2 py-1 text-[11px] text-[#5A4D41] bg-white border border-[#DDD3C4] hover:bg-[#F5F1EA] rounded-xs cursor-pointer"
                              >
                                {t.cancelBtn}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleConfirmDeleteSubCategory(cat.id)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-xs cursor-pointer"
                              >
                                {language === 'bn' ? 'হ্যাঁ, মুছুন' : 'Delete'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Add New Sub-Category Section */}
            <form onSubmit={handleCreateNewSubCategory} className="space-y-3 pt-3 border-t border-[#E8E2D9]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8C7A6B]">
                {language === 'bn' ? '+ নতুন সাব-ক্যাটাগরি যোগ করুন' : '+ Add New Sub-Category'}
              </div>
              <div className="space-y-2">
                <input
                  type="text"
                  value={newCatName}
                  onChange={e => {
                    setNewCatName(e.target.value);
                    setCatModalFeedback(null);
                  }}
                  placeholder={t.catNamePlaceholder}
                  className={`w-full px-3 py-2 text-xs bg-white border rounded-sm text-[#1F1914] focus:outline-none ${
                    duplicateNewSubCat
                      ? 'border-[#DC2626] focus:border-[#DC2626]'
                      : 'border-[#DDD3C4] focus:border-[#2C241E]'
                  }`}
                  required
                />
                {duplicateNewSubCat && (
                  <p className="text-[11px] font-medium text-[#B91C1C]">
                    {language === 'bn'
                      ? `"${getSubCategoryLabel(duplicateNewSubCat.name)}" সাব-ক্যাটাগরি এই বিভাগে ইতিমধ্যেই রয়েছে।`
                      : `Sub-category "${duplicateNewSubCat.name}" already exists in this category.`}
                  </p>
                )}
                <input
                  type="text"
                  value={newCatDesc}
                  onChange={e => setNewCatDesc(e.target.value)}
                  placeholder={t.catDescPlaceholder}
                  className="w-full px-3 py-2 text-xs bg-white border border-[#DDD3C4] rounded-sm text-[#1F1914] focus:outline-none focus:border-[#2C241E]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeManageCatModal}
                  className="px-3 py-1.5 text-xs text-[#5A4D41] hover:bg-[#EFE9DF] rounded-sm cursor-pointer"
                >
                  {language === 'bn' ? 'বন্ধ করুন' : 'Close'}
                </button>
                <button
                  type="submit"
                  disabled={!newCatName.trim() || Boolean(duplicateNewSubCat)}
                  className="px-3.5 py-1.5 text-xs font-medium text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] disabled:opacity-40 disabled:cursor-not-allowed rounded-sm cursor-pointer inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t.createCatBtn}</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* MANAGE SIZES MODAL (EDIT / DELETE) */}
      {showManageSizesModal && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[9999] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          onClick={e => {
            if (e.target === e.currentTarget) closeManageSizesModal();
          }}
        >
          <div
            data-testid="manage-sizes-modal"
            className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md w-full p-5 sm:p-6 shadow-xl space-y-5 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#E8E2D9] pb-3">
              <div>
                <h3 className="font-serif-luxury text-xl font-bold text-[#1F1914]">
                  {language === 'bn' ? 'সাইজ ম্যানেজ করুন' : 'Manage Sizes'}
                </h3>
                <p className="text-xs text-[#6B5E52] mt-0.5">
                  {language === 'bn'
                    ? 'বিদ্যমান সাইজ এডিট অথবা ডিলিট করুন'
                    : 'Edit or delete available garment sizes'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeManageSizesModal}
                aria-label={language === 'bn' ? 'বন্ধ করুন' : 'Close'}
                className="p-1 text-[#6B5E52] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Feedback Banner */}
            {sizeModalFeedback && (
              <div
                className={`px-3 py-2 rounded-xs text-xs font-medium flex items-center justify-between gap-2 border ${
                  sizeModalFeedback.type === 'error'
                    ? 'bg-[#FEF2F2] border-[#FCA5A5] text-[#B91C1C]'
                    : 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                }`}
              >
                <span>{sizeModalFeedback.message}</span>
                <button
                  type="button"
                  onClick={() => setSizeModalFeedback(null)}
                  className="text-xs opacity-70 hover:opacity-100 cursor-pointer px-1"
                  aria-label="Dismiss"
                >
                  ×
                </button>
              </div>
            )}

            {/* Sizes List with Edit & Delete */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8C7A6B]">
                {language === 'bn'
                  ? `বিদ্যমান সাইজ (${formatNumber(allAvailableSizes.length)})`
                  : `Available Sizes (${allAvailableSizes.length})`}
              </div>

              {allAvailableSizes.length === 0 ? (
                <div className="py-5 text-center text-xs text-[#8C7A6B] border border-dashed border-[#DDD3C4] rounded-sm bg-white/50">
                  {language === 'bn'
                    ? 'কোনো সাইজ সংরক্ষিত নেই।'
                    : 'No sizes saved yet.'}
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                  {allAvailableSizes.map(sz => {
                    const isEditing = editingSizeTarget === sz;
                    const isConfirmingDelete = confirmDeleteSizeTarget === sz;
                    const isCurrentlySelected = selectedSizes.includes(sz);

                    return (
                      <div
                        key={sz}
                        data-testid={`manage-size-row-${sz}`}
                        className="bg-white border border-[#E8E2D9] rounded-sm p-2.5 space-y-2"
                      >
                        {isEditing ? (
                          <div className="space-y-2">
                            <input
                              type="text"
                              value={editSizeDraft}
                              onChange={e => {
                                setEditSizeDraft(e.target.value);
                                setSizeModalFeedback(null);
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  if (editSizeDraft.trim() && !duplicateEditSize) {
                                    handleSaveEditSize(sz);
                                  }
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingSizeTarget(null);
                                  setEditSizeDraft('');
                                }
                              }}
                              placeholder={t.addCustomSizePlaceholder}
                              className={`w-full px-2.5 py-1.5 text-xs font-mono bg-[#FAF8F5] border rounded-xs text-[#1F1914] focus:outline-none ${
                                duplicateEditSize ? 'border-[#DC2626]' : 'border-[#2C241E]'
                              }`}
                              autoFocus
                            />
                            {duplicateEditSize && (
                              <p className="text-[11px] font-medium text-[#B91C1C]">
                                {language === 'bn'
                                  ? `"${duplicateEditSize}" সাইজ ইতিমধ্যেই রয়েছে।`
                                  : `Size "${duplicateEditSize}" already exists.`}
                              </p>
                            )}
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSizeTarget(null);
                                  setEditSizeDraft('');
                                }}
                                className="px-2.5 py-1 text-[11px] text-[#5A4D41] hover:bg-[#EFE9DF] rounded-xs cursor-pointer"
                              >
                                {t.cancelBtn}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveEditSize(sz)}
                                disabled={!editSizeDraft.trim() || Boolean(duplicateEditSize)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] disabled:opacity-40 disabled:cursor-not-allowed rounded-xs cursor-pointer inline-flex items-center gap-1"
                              >
                                <Check className="w-3 h-3" />
                                <span>{language === 'bn' ? 'সংরক্ষণ' : 'Save'}</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-2 py-0.5 text-xs font-mono font-bold bg-[#FAF8F5] border border-[#DDD3C4] rounded-xs text-[#1F1914] truncate">
                                {sz}
                              </span>
                              {isCurrentlySelected && (
                                <span className="text-[10px] font-medium text-[#15803D]">
                                  {language === 'bn' ? 'নির্বাচিত' : 'Selected'}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleStartEditSize(sz)}
                                aria-label={language === 'bn' ? `${sz} এডিট করুন` : `Edit ${sz}`}
                                title={language === 'bn' ? 'এডিট করুন' : 'Edit'}
                                className="p-1.5 text-[#5A4D41] hover:text-[#1F1914] hover:bg-[#EFE9DF] rounded-xs transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSizeTarget(null);
                                  setSizeModalFeedback(null);
                                  setConfirmDeleteSizeTarget(isConfirmingDelete ? null : sz);
                                }}
                                aria-label={language === 'bn' ? `${sz} ডিলিট করুন` : `Delete ${sz}`}
                                title={language === 'bn' ? 'ডিলিট করুন' : 'Delete'}
                                className="p-1.5 text-[#8C7A6B] hover:text-[#DC2626] hover:bg-[#FEF2F2] rounded-xs transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}

                        {isConfirmingDelete && !isEditing && (
                          <div className="pt-2 border-t border-[#F0EBE1] flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-[#FEF2F2] -mx-2.5 -mb-2.5 px-2.5 py-2 rounded-b-sm">
                            <span className="text-[11px] text-[#B91C1C] font-medium">
                              {language === 'bn'
                                ? `"${sz}" সাইজটি মুছে ফেলবেন?`
                                : `Delete size "${sz}"?`}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSizeTarget(null)}
                                className="px-2 py-1 text-[11px] text-[#5A4D41] bg-white border border-[#DDD3C4] hover:bg-[#F5F1EA] rounded-xs cursor-pointer"
                              >
                                {t.cancelBtn}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleConfirmDeleteSize(sz)}
                                className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#DC2626] hover:bg-[#B91C1C] rounded-xs cursor-pointer"
                              >
                                {language === 'bn' ? 'হ্যাঁ, মুছুন' : 'Delete'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#E8E2D9]">
              {hasMissingStandardSizes ? (
                <button
                  type="button"
                  onClick={handleRestoreDefaultSizes}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#644A32] hover:bg-[#EFE9DF] rounded-sm cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{language === 'bn' ? 'ডিফল্ট সাইজ ফিরিয়ে আনুন' : 'Restore Defaults'}</span>
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={closeManageSizesModal}
                className="px-3.5 py-1.5 text-xs font-medium text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-sm cursor-pointer"
              >
                {language === 'bn' ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* SUCCESS CONFIRMATION MODAL */}
      {isSavedSuccess && lastSavedProduct && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-[#FAF8F5] border border-[#DDD3C4] rounded-sm max-w-md w-full p-6 shadow-xl space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-[#15803D]/10 text-[#15803D] flex items-center justify-center mx-auto">
              <Check className="w-6 h-6 stroke-[2.5]" />
            </div>

            <h3 className="font-serif-luxury text-2xl font-bold text-[#1F1914]">
              {t.matrixSuccessTitle}
            </h3>

            <p className="text-xs text-[#6B5E52] leading-relaxed">
              {lastSavedProduct.unit === 'GAUGE'
                ? language === 'bn'
                  ? `"${lastSavedProduct.name}"-এর ${formatNumber(lastSavedProduct.count)}টি ভ্যারিয়েন্ট (${formatUnitQuantity(lastSavedProduct.units, 'GAUGE', 'bn')}) লাইভ ডাটাবেসে যুক্ত হয়েছে।`
                  : `"${lastSavedProduct.name}" with ${lastSavedProduct.count} fabric roll${lastSavedProduct.count > 1 ? 's' : ''} (${formatUnitQuantity(lastSavedProduct.units, 'GAUGE', 'en')}) has been recorded into the live database.`
                : t.matrixSuccessSub(lastSavedProduct.name, lastSavedProduct.count, lastSavedProduct.units)}
            </p>

            {lastSavedProduct.piecesCount > 0 ? (
              <div className="p-2.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xs text-[11px] font-medium text-[#065F46] flex items-center justify-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                <span>
                  {language === 'bn'
                    ? `${formatNumber(lastSavedProduct.piecesCount)}টি পিসের জন্য আলাদা ইউনিক UID ও বারকোড তৈরি হয়েছে।`
                    : `${formatNumber(lastSavedProduct.piecesCount)} unique Piece UIDs & barcodes auto-assigned.`}
                </span>
              </div>
            ) : lastSavedProduct.unit === 'GAUGE' ? (
              <div className="p-2.5 bg-[#EFF6FF] border border-[#BFDBFE] rounded-xs text-[11px] font-medium text-[#1E40AF] flex items-center justify-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                <span>
                  {language === 'bn'
                    ? 'ছিট কাপড় গজ ইউনিটে সংরক্ষিত হয়েছে — রোল SKU বারকোড প্রিন্টের জন্য প্রস্তুত।'
                    : 'Saved in gauge units — roll SKU barcode tags are ready to print.'}
                </span>
              </div>
            ) : null}

            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('inventory')}
                className="w-full py-2.5 text-xs font-semibold text-[#FAF8F5] bg-[#2C241E] hover:bg-[#43372E] rounded-sm transition-colors shadow-xs cursor-pointer"
              >
                {t.viewInCatalogBtn}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('tags')}
                className="w-full py-2 text-xs font-medium text-[#2C241E] bg-[#EFE9DF] hover:bg-[#E5DDCF] rounded-sm border border-[#DDD3C4] transition-colors cursor-pointer"
              >
                {t.printBarcodeTagsBtn}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsSavedSuccess(false);
                  resetMatrixFormToEmpty();
                }}
                className="w-full py-1.5 text-xs text-[#8C7A6B] hover:text-[#1F1914] cursor-pointer"
              >
                {t.createAnotherStyleBtn}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
