'use client';

import React from 'react';

/** Fondo pulito: nessun effetto aura/glow che tinge la schermata. */
export function Aura() {
  return (
    <div
      aria-hidden="true"
      data-clean-background="true"
      className="pointer-events-none fixed inset-0 z-0 bg-[#140D1C]"
    />
  );
}
