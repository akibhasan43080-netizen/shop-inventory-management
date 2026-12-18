import React, { useEffect, useState } from 'react';
import { useBranding } from '../context/BrandingContext';

interface BrandLogoProps {
  className?: string;
  textClassName?: string;
  logoUrlOverride?: string;
  monogramOverride?: string;
  storeNameOverride?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  className = '',
  textClassName = 'text-xs sm:text-sm',
  logoUrlOverride,
  monogramOverride,
  storeNameOverride,
}) => {
  const { branding } = useBranding();
  const [imgError, setImgError] = useState(false);

  const effectiveLogoUrl = logoUrlOverride !== undefined ? logoUrlOverride.trim() : branding.logoUrl;
  const effectiveStoreName = storeNameOverride || branding.storeName;
  const effectiveMonogram = monogramOverride || branding.monogram;

  useEffect(() => {
    setImgError(false);
  }, [effectiveLogoUrl]);

  if (effectiveLogoUrl && !imgError) {
    return (
      <img
        src={effectiveLogoUrl}
        alt={effectiveStoreName}
        onError={() => setImgError(true)}
        className={`w-full h-full object-contain ${className}`}
      />
    );
  }

  return (
    <div
      className={`w-full h-full bg-[#2C241E] text-[#E2D4C3] flex items-center justify-center font-serif-luxury font-bold tracking-wider select-none ${textClassName} ${className}`}
      aria-label={effectiveStoreName}
    >
      {effectiveMonogram}
    </div>
  );
};
