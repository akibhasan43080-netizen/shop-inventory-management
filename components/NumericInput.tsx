import React, { useState, useEffect } from 'react';
import { sanitizeNumericInput } from '../utils/banglaInput';

export interface NumericInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'min' | 'max'> {
  value: number;
  onValueChange: (nextValue: number) => void;
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  allowNegative?: boolean;
  emptyFallback?: number;
}

/**
 * Avro / Bangla-keyboard friendly numeric input.
 * Uses type="text" with inputMode="numeric" / "decimal" because native <input type="number">
 * rejects Bengali numerals (০-৯) at the browser level before onChange fires.
 */
export const NumericInput: React.FC<NumericInputProps> = ({
  value,
  onValueChange,
  min,
  max,
  allowDecimal = false,
  allowNegative = false,
  emptyFallback,
  onFocus,
  onBlur,
  ...rest
}) => {
  const [draft, setDraft] = useState<string>(Number.isFinite(value) ? String(value) : '');
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(Number.isFinite(value) ? String(value) : '');
    }
  }, [value, isFocused]);

  const clampValue = (n: number): number => {
    let out = n;
    if (typeof min === 'number' && out < min) out = min;
    if (typeof max === 'number' && out > max) out = max;
    return out;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const clean = sanitizeNumericInput(e.target.value, { allowDecimal, allowNegative });
    setDraft(clean);

    if (clean === '' || clean === '-' || clean === '.' || clean === '-.') {
      const fallback = emptyFallback !== undefined ? emptyFallback : (typeof min === 'number' ? min : 0);
      onValueChange(clampValue(fallback));
      return;
    }

    const parsed = allowDecimal ? parseFloat(clean) : parseInt(clean, 10);
    if (Number.isFinite(parsed)) {
      onValueChange(clampValue(parsed));
    }
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setIsFocused(true);
    onFocus?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    setIsFocused(false);
    const clean = sanitizeNumericInput(draft, { allowDecimal, allowNegative });
    if (clean === '' || clean === '-' || clean === '.' || clean === '-.') {
      const fallback = emptyFallback !== undefined ? emptyFallback : (typeof min === 'number' ? min : 0);
      const clamped = clampValue(fallback);
      setDraft(String(clamped));
      onValueChange(clamped);
    } else {
      const parsed = allowDecimal ? parseFloat(clean) : parseInt(clean, 10);
      const clamped = Number.isFinite(parsed)
        ? clampValue(parsed)
        : clampValue(emptyFallback ?? min ?? 0);
      setDraft(String(clamped));
      onValueChange(clamped);
    }
    onBlur?.(e);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      value={draft}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
    />
  );
};
