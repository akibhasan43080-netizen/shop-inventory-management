import React from 'react';
import { useLanguage } from '../context/LanguageContext';
import { toBanglaDigits } from '../i18n/translations';

/**
 * Authentic Bengali Taka currency symbol (৳)
 */
export const BdtIcon: React.FC<{ className?: string }> = ({ className = '' }) => {
  return (
    <span
      className={`inline-block font-sans font-bold leading-none select-none ${className}`}
      aria-label="BDT (৳)"
    >
      ৳
    </span>
  );
};

interface BdtPriceProps {
  amount: number;
  className?: string;
  iconClassName?: string;
  animated?: boolean;
  inViewMargin?: string;
}

export const BdtPrice: React.FC<BdtPriceProps> = ({
  amount,
  className = '',
  iconClassName = '',
}) => {
  const { language } = useLanguage();
  const rounded = Math.round(amount);
  const rawFormatted = rounded.toLocaleString('en-US');
  const displayVal = language === 'bn' ? toBanglaDigits(rawFormatted) : rawFormatted;

  return (
    <span
      className={`inline-flex items-baseline gap-0.5 ${
        language === 'bn' ? 'font-bangla-num leading-snug' : 'font-mono-code tabular-nums'
      } ${className}`}
    >
      <BdtIcon className={iconClassName} />
      <span>{displayVal}</span>
    </span>
  );
};
