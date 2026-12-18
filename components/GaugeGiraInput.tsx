import React, { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { sanitizeNumericInput } from '../utils/banglaInput';
import {
  gaugeGiraToGauge,
  GIRA_PER_GAUGE,
  MIN_GAUGE_GIRA_STEP,
  roundStockQuantity,
  splitGaugeToGajAndGira,
} from '../utils/units';

export interface GaugeGiraInputProps {
  /** Canonical quantity in GAUGE units (e.g. 3.125 = 3 গজ 2 গিরা) */
  value: number;
  onChange: (nextGauge: number) => void;
  min?: number;
  max?: number;
  /** 'xs' = compact dual input (no +/- buttons); 'sm' & 'md' include +/- steppers */
  size?: 'xs' | 'sm' | 'md';
  theme?: 'warm' | 'blue';
  disabled?: boolean;
  className?: string;
  'data-testid'?: string;
  ariaLabelPrefix?: string;
}

/**
 * Dual-unit input for Bangladeshi cloth shop measurements: গজ (Gauge) + গিরা (Gira),
 * where 16 গিরা = 1 গজ (1 গিরা = 0.0625 গজ).
 * Binds transparently to a canonical decimal GAUGE value while letting operators enter
 * and step whole গজ and গিরা (0..15) effortlessly in both Bangla and English digits.
 */
export const GaugeGiraInput: React.FC<GaugeGiraInputProps> = ({
  value,
  onChange,
  min = MIN_GAUGE_GIRA_STEP,
  max = 99999,
  size = 'md',
  theme = 'warm',
  disabled = false,
  className = '',
  'data-testid': dataTestId,
  ariaLabelPrefix,
}) => {
  const { language } = useLanguage();
  const decomposed = splitGaugeToGajAndGira(value);

  const [gajDraft, setGajDraft] = useState<string>(String(decomposed.gaj));
  const [giraDraft, setGiraDraft] = useState<string>(String(decomposed.gira));
  const [focusedField, setFocusedField] = useState<'gaj' | 'gira' | null>(null);

  useEffect(() => {
    if (focusedField === null) {
      const next = splitGaugeToGajAndGira(value);
      setGajDraft(String(next.gaj));
      setGiraDraft(String(next.gira));
    }
  }, [value, focusedField]);

  const effectiveMax = Math.max(min, roundStockQuantity(max, true));

  const clampGauge = (rawGauge: number): number => {
    const rounded = roundStockQuantity(rawGauge, true);
    return Math.min(effectiveMax, Math.max(min, rounded));
  };

  const commitComponents = (nextGaj: number, nextGira: number, syncDrafts = false) => {
    const combined = clampGauge(gaugeGiraToGauge(nextGaj, nextGira));
    onChange(combined);
    if (syncDrafts) {
      const normalized = splitGaugeToGajAndGira(combined);
      setGajDraft(String(normalized.gaj));
      setGiraDraft(String(normalized.gira));
    }
  };

  const handleGajChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const clean = sanitizeNumericInput(e.target.value, { allowDecimal: false, allowNegative: false }).slice(0, 5);
    setGajDraft(clean);
    const parsedGaj = clean === '' ? 0 : parseInt(clean, 10) || 0;
    const currentGira = parseInt(sanitizeNumericInput(giraDraft, { allowDecimal: false }) || '0', 10) || 0;
    commitComponents(parsedGaj, currentGira, false);
  };

  const handleGiraChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const clean = sanitizeNumericInput(e.target.value, { allowDecimal: false, allowNegative: false }).slice(0, 3);
    setGiraDraft(clean);
    const parsedGira = clean === '' ? 0 : parseInt(clean, 10) || 0;
    const currentGaj = parseInt(sanitizeNumericInput(gajDraft, { allowDecimal: false }) || '0', 10) || 0;
    commitComponents(currentGaj, parsedGira, false);
  };

  const handleBlur = () => {
    setFocusedField(null);
    const parsedGaj = parseInt(sanitizeNumericInput(gajDraft, { allowDecimal: false }) || '0', 10) || 0;
    const parsedGira = parseInt(sanitizeNumericInput(giraDraft, { allowDecimal: false }) || '0', 10) || 0;
    commitComponents(parsedGaj, parsedGira, true);
  };

  const stepGaugeBy = (deltaGauge: number) => {
    if (disabled) return;
    const next = clampGauge(roundStockQuantity(value + deltaGauge, true));
    onChange(next);
    const split = splitGaugeToGajAndGira(next);
    setGajDraft(String(split.gaj));
    setGiraDraft(String(split.gira));
  };

  const stepGiraBy = (deltaGira: number) => {
    stepGaugeBy(deltaGira / GIRA_PER_GAUGE);
  };

  const gaugeLabel = language === 'bn' ? 'গজ' : 'yd';
  const giraLabel = language === 'bn' ? 'গিরা' : 'gira';
  const prefix = ariaLabelPrefix ? `${ariaLabelPrefix} ` : '';

  const isBlue = theme === 'blue';
  const borderClass = isBlue ? 'border-[#93C5FD]' : 'border-[#DDD3C4]';
  const focusBorderClass = isBlue ? 'focus:border-[#1E3A8A]' : 'focus:border-[#2C241E]';
  const inputBgClass = isBlue ? 'bg-white' : 'bg-[#FAF8F5]';
  const btnHoverClass = isBlue ? 'hover:bg-[#DBEAFE] text-[#1E3A8A]' : 'hover:bg-[#EFE9DF] text-[#1F1914]';
  const labelTextClass = isBlue ? 'text-[#1E3A8A]' : 'text-[#5A4D41]';

  if (size === 'xs') {
    return (
      <div
        data-testid={dataTestId}
        className={`inline-flex items-center gap-1 flex-wrap ${className}`}
      >
        <div className={`inline-flex items-center border ${borderClass} ${inputBgClass} rounded-2xs overflow-hidden`}>
          <input
            type="text"
            inputMode="numeric"
            disabled={disabled}
            value={gajDraft}
            onChange={handleGajChange}
            onFocus={() => setFocusedField('gaj')}
            onBlur={handleBlur}
            aria-label={`${prefix}${language === 'bn' ? 'গজ' : 'Gauge'}`}
            data-testid={dataTestId ? `${dataTestId}-gaj` : undefined}
            className={`w-10 h-7 text-center font-mono font-bold text-xs text-[#1F1914] bg-transparent focus:outline-none ${focusBorderClass}`}
          />
          <span className={`px-1 text-[10px] font-semibold ${labelTextClass} border-l ${borderClass} bg-white/70 h-7 inline-flex items-center`}>
            {gaugeLabel}
          </span>
        </div>

        <div className={`inline-flex items-center border ${borderClass} ${inputBgClass} rounded-2xs overflow-hidden`}>
          <input
            type="text"
            inputMode="numeric"
            disabled={disabled}
            value={giraDraft}
            onChange={handleGiraChange}
            onFocus={() => setFocusedField('gira')}
            onBlur={handleBlur}
            aria-label={`${prefix}${language === 'bn' ? 'গিরা' : 'Gira'}`}
            data-testid={dataTestId ? `${dataTestId}-gira` : undefined}
            className={`w-8 h-7 text-center font-mono font-bold text-xs text-[#1F1914] bg-transparent focus:outline-none ${focusBorderClass}`}
          />
          <span className={`px-1 text-[10px] font-semibold ${labelTextClass} border-l ${borderClass} bg-white/70 h-7 inline-flex items-center`}>
            {giraLabel}
          </span>
        </div>
      </div>
    );
  }

  const hClass = size === 'sm' ? 'h-7' : 'h-8 md:h-9';
  const btnSizeClass = size === 'sm' ? 'w-6 h-7' : 'w-7 h-8 md:w-8 md:h-9';
  const gajWClass = size === 'sm' ? 'w-10' : 'w-11 md:w-12';
  const giraWClass = size === 'sm' ? 'w-8' : 'w-9 md:w-10';
  const fontSizeClass = size === 'sm' ? 'text-xs' : 'text-xs md:text-sm';

  return (
    <div
      data-testid={dataTestId}
      className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}
    >
      {/* Gauge (গজ) stepper */}
      <div className={`inline-flex items-center border ${borderClass} ${inputBgClass} rounded-xs overflow-hidden`}>
        <button
          type="button"
          onClick={() => stepGaugeBy(-1)}
          disabled={disabled || value <= min}
          aria-label={`${prefix}${language === 'bn' ? '১ গজ কমান' : 'Decrease 1 gauge'}`}
          className={`${btnSizeClass} flex items-center justify-center ${btnHoverClass} disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer border-r ${borderClass}`}
        >
          <Minus className="w-3 h-3" />
        </button>
        <input
          type="text"
          inputMode="numeric"
          disabled={disabled}
          value={gajDraft}
          onChange={handleGajChange}
          onFocus={() => setFocusedField('gaj')}
          onBlur={handleBlur}
          aria-label={`${prefix}${language === 'bn' ? 'গজ পরিমাণ' : 'Gauge quantity'}`}
          data-testid={dataTestId ? `${dataTestId}-gaj` : undefined}
          className={`${gajWClass} ${hClass} text-center font-mono font-bold ${fontSizeClass} text-[#1F1914] bg-white focus:outline-none`}
        />
        <span className={`px-1.5 text-[10px] md:text-[11px] font-semibold ${labelTextClass} ${hClass} inline-flex items-center bg-[#F5F1EA]/70 border-l ${borderClass}`}>
          {gaugeLabel}
        </span>
        <button
          type="button"
          onClick={() => stepGaugeBy(1)}
          disabled={disabled || value >= effectiveMax}
          aria-label={`${prefix}${language === 'bn' ? '১ গজ বাড়ান' : 'Increase 1 gauge'}`}
          className={`${btnSizeClass} flex items-center justify-center ${btnHoverClass} disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer border-l ${borderClass}`}
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>

      {/* Gira (গিরা) stepper: 16 গিরা = 1 গজ */}
      <div className={`inline-flex items-center border ${borderClass} ${inputBgClass} rounded-xs overflow-hidden`}>
        <button
          type="button"
          onClick={() => stepGiraBy(-1)}
          disabled={disabled || value <= min}
          aria-label={`${prefix}${language === 'bn' ? '১ গিরা কমান' : 'Decrease 1 gira'}`}
          className={`${btnSizeClass} flex items-center justify-center ${btnHoverClass} disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer border-r ${borderClass}`}
        >
          <Minus className="w-3 h-3" />
        </button>
        <input
          type="text"
          inputMode="numeric"
          disabled={disabled}
          value={giraDraft}
          onChange={handleGiraChange}
          onFocus={() => setFocusedField('gira')}
          onBlur={handleBlur}
          aria-label={`${prefix}${language === 'bn' ? 'গিরা পরিমাণ' : 'Gira quantity'}`}
          data-testid={dataTestId ? `${dataTestId}-gira` : undefined}
          className={`${giraWClass} ${hClass} text-center font-mono font-bold ${fontSizeClass} text-[#1F1914] bg-white focus:outline-none`}
        />
        <span className={`px-1.5 text-[10px] md:text-[11px] font-semibold ${labelTextClass} ${hClass} inline-flex items-center bg-[#F5F1EA]/70 border-l ${borderClass}`}>
          {giraLabel}
        </span>
        <button
          type="button"
          onClick={() => stepGiraBy(1)}
          disabled={disabled || value >= effectiveMax}
          aria-label={`${prefix}${language === 'bn' ? '১ গিরা বাড়ান' : 'Increase 1 gira'}`}
          className={`${btnSizeClass} flex items-center justify-center ${btnHoverClass} disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer border-l ${borderClass}`}
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
