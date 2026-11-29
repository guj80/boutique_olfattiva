'use client';

import React, { useState, useEffect, useId, useMemo } from 'react';
import { normalizeFamily, getAuraForFamily } from '@/lib/families';

interface BottleImageProps {
  src?: string | null;
  alt: string;
  brand?: string | null;
  famiglia?: string | null;
  concentrazione?: string | null;
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

function AuraPanelPlaceholder({
  alt,
  famiglia,
}: {
  alt: string;
  famiglia?: string | null;
}) {
  const reactId = useId().replace(/:/g, '');
  const palette = useMemo(() => {
    const canonicalFam = normalizeFamily(famiglia) || 'Ambrata';
    return getAuraForFamily(canonicalFam);
  }, [famiglia]);

  const uid = `aura-panel-${reactId}`;

  return (
    <svg
      viewBox="0 0 160 200"
      className="h-full w-full select-none transition-transform duration-500 group-hover:scale-[1.03]"
      style={{
        filter: 'drop-shadow(0 16px 24px rgba(5, 3, 8, 0.8))',
      }}
      aria-label={alt}
    >
      <defs>
        <linearGradient id={`${uid}-bg`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#161024" stopOpacity="0.96" />
          <stop offset="55%" stopColor="#0E0A16" stopOpacity="0.98" />
          <stop offset="100%" stopColor="#050308" stopOpacity="1" />
        </linearGradient>

        <radialGradient id={`${uid}-glow`} cx="50%" cy="54%" r="52%">
          <stop offset="0%" stopColor={palette.primary} stopOpacity="0.34" />
          <stop offset="55%" stopColor={palette.secondary} stopOpacity="0.16" />
          <stop offset="100%" stopColor="#050308" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={`${uid}-thread`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={palette.primary} stopOpacity="0" />
          <stop offset="30%" stopColor={palette.primary} stopOpacity="0.45" />
          <stop offset="50%" stopColor="#F6EFE4" stopOpacity="0.65" />
          <stop offset="70%" stopColor={palette.primary} stopOpacity="0.45" />
          <stop offset="100%" stopColor={palette.primary} stopOpacity="0" />
        </linearGradient>

        <linearGradient id={`${uid}-border`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F6EFE4" stopOpacity="0.22" />
          <stop offset="50%" stopColor={palette.primary} stopOpacity="0.38" />
          <stop offset="100%" stopColor={palette.primary} stopOpacity="0.12" />
        </linearGradient>
      </defs>

      {/* Teca verticale in vetro ossidiana */}
      <rect
        x="26"
        y="16"
        width="108"
        height="168"
        rx="16"
        fill={`url(#${uid}-bg)`}
        stroke={`url(#${uid}-border)`}
        strokeWidth="1.1"
      />

      {/* Luminescenza morbida della famiglia olfattiva */}
      <rect
        x="27"
        y="17"
        width="106"
        height="166"
        rx="15"
        fill={`url(#${uid}-glow)`}
      />

      {/* Sottile cornice interna */}
      <rect
        x="34"
        y="24"
        width="92"
        height="152"
        rx="10"
        fill="none"
        stroke={palette.primary}
        strokeOpacity="0.16"
        strokeWidth="0.75"
      />

      {/* Filo di luce verticale centrale */}
      <rect
        x="79.25"
        y="46"
        width="1.5"
        height="108"
        rx="0.75"
        fill={`url(#${uid}-thread)`}
      />

      {/* Punto luminoso discreto al centro */}
      <circle
        cx="80"
        cy="100"
        r="2.2"
        fill="#F6EFE4"
        fillOpacity="0.55"
      />
    </svg>
  );
}

export function BottleImage({
  src,
  alt,
  famiglia,
  className = '',
  size = 'md',
}: BottleImageProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [src]);

  const sizeClasses = {
    sm: 'h-16 w-12',
    md: 'h-32 w-24',
    lg: 'h-48 w-36',
    xl: 'h-72 w-52',
  };

  if (!src || hasError) {
    return (
      <div
        className={`relative flex items-center justify-center ${sizeClasses[size]} ${className}`}
      >
        <AuraPanelPlaceholder alt={alt} famiglia={famiglia} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={`object-contain select-none transition-transform duration-500 group-hover:scale-105 ${sizeClasses[size]} ${className}`}
      style={{
        filter: 'drop-shadow(0 18px 24px rgba(0, 0, 0, 0.78))',
      }}
      loading="lazy"
    />
  );
}

interface BottlePedestalProps {
  src?: string | null;
  alt: string;
  brand?: string | null;
  famiglia?: string | null;
  concentrazione?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showSigil?: boolean;
  bare?: boolean;
  className?: string;
}

export function BottlePedestal({
  src,
  alt,
  brand,
  famiglia,
  concentrazione,
  size = 'lg',
  bare = false,
  className = '',
}: BottlePedestalProps) {
  if (bare) {
    return (
      <div
        className={`relative flex items-center justify-center overflow-hidden ${className}`}
      >
        <BottleImage
          src={src}
          alt={alt}
          brand={brand}
          famiglia={famiglia}
          concentrazione={concentrazione}
          size={size}
          className="h-full w-full"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden rounded-3xl p-2 ${className}`}
    >
      <BottleImage
        src={src}
        alt={alt}
        brand={brand}
        famiglia={famiglia}
        concentrazione={concentrazione}
        size={size}
        className="relative z-10 h-full w-full"
      />
    </div>
  );
}
