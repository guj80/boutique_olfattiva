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

function AuraSilhouetteSvg({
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

  const uid = `aura-flacon-${reactId}`;

  return (
    <svg
      viewBox="0 0 160 200"
      className="h-full w-full select-none transition-transform duration-500 group-hover:scale-105"
      style={{
        filter: `drop-shadow(0 18px 24px rgba(5, 3, 8, 0.85))`,
      }}
      aria-label={alt}
    >
      <defs>
        {/* Bagliore diffuso d'Aura dietro al vetro */}
        <radialGradient id={`${uid}-halo`} cx="50%" cy="62%" r="48%">
          <stop offset="0%" stopColor={palette.primary} stopOpacity="0.42" />
          <stop offset="55%" stopColor={palette.secondary} stopOpacity="0.18" />
          <stop offset="100%" stopColor="#050308" stopOpacity="0" />
        </radialGradient>

        {/* Corpo in vetro scuro con luminescenza interna */}
        <linearGradient id={`${uid}-body`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#161024" stopOpacity="0.92" />
          <stop offset="48%" stopColor="#0E0A16" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#050308" stopOpacity="0.98" />
        </linearGradient>

        {/* Essenza d'Aura che risale dal fondo del flacone */}
        <linearGradient id={`${uid}-essence`} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor={palette.primary} stopOpacity="0.06" />
          <stop offset="38%" stopColor={palette.primary} stopOpacity="0.34" />
          <stop offset="82%" stopColor={palette.primary} stopOpacity="0.58" />
          <stop offset="100%" stopColor={palette.secondary} stopOpacity="0.82" />
        </linearGradient>

        {/* Riflesso verticale sul bordo del vetro */}
        <linearGradient id={`${uid}-edge`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#F6EFE4" stopOpacity="0.32" />
          <stop offset="50%" stopColor={palette.primary} stopOpacity="0.18" />
          <stop offset="100%" stopColor="#F6EFE4" stopOpacity="0.05" />
        </linearGradient>

        {/* Tappo architettonico in ossidiana */}
        <linearGradient id={`${uid}-cap`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#1A1429" />
          <stop offset="32%" stopColor="#2B2240" />
          <stop offset="100%" stopColor="#0B0812" />
        </linearGradient>

        {/* Filetto perimetrale del vetro */}
        <linearGradient id={`${uid}-stroke`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F6EFE4" stopOpacity="0.34" />
          <stop offset="50%" stopColor={palette.primary} stopOpacity="0.48" />
          <stop offset="100%" stopColor={palette.primary} stopOpacity="0.18" />
        </linearGradient>
      </defs>

      {/* Halo d'Aura morbido */}
      <ellipse cx="80" cy="122" rx="60" ry="62" fill={`url(#${uid}-halo)`} />

      {/* Tappo geometrico */}
      <rect
        x="57"
        y="24"
        width="46"
        height="28"
        rx="4"
        fill={`url(#${uid}-cap)`}
        stroke="rgba(246, 239, 228, 0.2)"
        strokeWidth="1"
      />

      {/* Collo / ghiera sottile */}
      <rect
        x="68"
        y="52"
        width="24"
        height="10"
        rx="1.5"
        fill="#140E21"
        stroke={palette.primary}
        strokeOpacity="0.35"
        strokeWidth="0.9"
      />

      {/* Silhouette corpo flacone */}
      <rect
        x="38"
        y="62"
        width="84"
        height="118"
        rx="10"
        fill={`url(#${uid}-body)`}
        stroke={`url(#${uid}-stroke)`}
        strokeWidth="1.25"
      />

      {/* Luminescenza interna dell'essenza */}
      <rect
        x="43"
        y="70"
        width="74"
        height="100"
        rx="6"
        fill={`url(#${uid}-essence)`}
      />

      {/* Sottile riflesso verticale sul vetro sinistro */}
      <rect
        x="46"
        y="72"
        width="2.5"
        height="96"
        rx="1.25"
        fill={`url(#${uid}-edge)`}
      />

      {/* Spessore vetro sul fondo */}
      <rect
        x="43"
        y="168"
        width="74"
        height="6"
        rx="3"
        fill={palette.primary}
        fillOpacity="0.22"
      />
      <line
        x1="48"
        y1="171"
        x2="112"
        y2="171"
        stroke="#F6EFE4"
        strokeOpacity="0.16"
        strokeWidth="0.8"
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
        <AuraSilhouetteSvg alt={alt} famiglia={famiglia} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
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
