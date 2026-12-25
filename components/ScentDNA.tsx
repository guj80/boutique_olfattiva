'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { motion, useReducedMotion } from 'framer-motion';
import { Fingerprint, Lightbulb } from 'lucide-react';
import type { Indosso, Profumo } from '@/lib/supabase';
import {
  SCENT_AXES,
  buildScentArchetype,
  computeScentDNA,
  type ScentDNAResult,
} from '@/lib/scent-dna';
import { useAura } from './AuraProvider';

/* ------------------------------------------------------------------ */
/* Geometria del radar                                                 */
/* ------------------------------------------------------------------ */

const VIEW_W = 400;
const VIEW_H = 380;
const CX = 200;
const CY = 188;
const RADIUS = 104;
const LABEL_RADIUS = RADIUS + 18;
const RINGS = [25, 50, 75, 100];

/** Il centro non e' mai vuoto: lo 0 occupa l'8% del raggio, cosi' il poligono resta leggibile. */
function radiusFor(value: number): number {
  return RADIUS * (0.08 + 0.92 * (Math.max(0, Math.min(100, value)) / 100));
}

function angleFor(index: number): number {
  return (Math.PI / 3) * index - Math.PI / 2;
}

function pointAt(index: number, radius: number): [number, number] {
  const a = angleFor(index);
  return [CX + radius * Math.cos(a), CY + radius * Math.sin(a)];
}

function toPath(points: Array<[number, number]>): string {
  return `${points
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ')} Z`;
}

/* ------------------------------------------------------------------ */
/* Componente                                                          */
/* ------------------------------------------------------------------ */

interface ScentDNAProps {
  profumi: Profumo[];
  indossi: Indosso[];
  /** true finche' la pagina sta ancora caricando i dati (evita lo stato vuoto fuorviante) */
  loading?: boolean;
}

export function ScentDNA({ profumi, indossi, loading = false }: ScentDNAProps) {
  const { aura } = useAura();
  const prefersReducedMotion = useReducedMotion();

  const dna: ScentDNAResult = useMemo(
    () => computeScentDNA(profumi, indossi),
    [profumi, indossi]
  );

  // Archetipo deterministico locale: nessun fetch, nessuna cache,
  // nessun pulsante Rigenera (darebbe sempre lo stesso risultato).
  const archetype = useMemo(
    () => (dna.hasSignal ? buildScentArchetype(dna.rawPercent, dna.topNotes) : null),
    [dna.hasSignal, dna.rawPercent, dna.topNotes]
  );

  const polygon = useMemo(
    () => toPath(SCENT_AXES.map((axis, i) => pointAt(i, radiusFor(dna.radar[axis.key])))),
    [dna.radar]
  );

  const ariaSummary = useMemo(
    () =>
      `Radar del profilo olfattivo. ${SCENT_AXES.map(
        (axis) => `${axis.label} ${dna.rawPercent[axis.key]}%`
      ).join(', ')}.`,
    [dna.rawPercent]
  );

  /* ---------------------------- Stati ---------------------------- */

  const cardClass = 'rounded-[26px] border bg-[#0E0A16] p-5 sm:p-6 shadow-2xl';

  if (loading) {
    return (
      <section className="mx-auto w-full max-w-2xl" aria-busy="true">
        <div style={{ borderColor: `${aura.primary}30` }} className={cardClass}>
          <div className="aura-skeleton h-[340px] rounded-[20px]" />
        </div>
      </section>
    );
  }

  const header = (
    <div
      style={{ borderColor: `${aura.primary}25` }}
      className="mb-4 flex items-center justify-between border-b pb-3"
    >
      <div
        style={{ borderColor: `${aura.primary}55` }}
        className="inline-flex items-center gap-2 rounded-md border bg-[#161024] px-2.5 py-1"
      >
        <Fingerprint style={{ color: aura.primary }} className="h-3.5 w-3.5" />
        <span
          style={{ color: aura.primary }}
          className="font-mono text-[10px] font-bold uppercase tracking-[0.2em]"
        >
          Scent DNA
        </span>
      </div>

    </div>
  );

  if (dna.isEmpty) {
    return (
      <section className="mx-auto w-full max-w-2xl">
        <div style={{ borderColor: `${aura.primary}50` }} className={cardClass}>
          {header}
          <div className="space-y-3 py-6 text-center">
            <p className="font-serif text-2xl text-[#F6EFE4]">Il tuo DNA olfattivo ti aspetta</p>
            <p className="mx-auto max-w-sm text-sm leading-relaxed text-[#B8A9C9]">
              Aggiungi qualche profumo alla collezione: il radar prende forma dalle famiglie
              olfattive che indossi davvero.
            </p>
            <Link
              href="/scanner"
              style={{ backgroundColor: aura.primary }}
              className="inline-flex items-center rounded-full px-5 py-2.5 text-xs font-bold text-[#08060C] transition hover:opacity-90"
            >
              Acquisisci un profumo
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (!dna.hasSignal) {
    return (
      <section className="mx-auto w-full max-w-2xl">
        <div style={{ borderColor: `${aura.primary}50` }} className={cardClass}>
          {header}
          <p className="py-6 text-center text-sm leading-relaxed text-[#B8A9C9]">
            Nessuna famiglia olfattiva riconosciuta nelle schede della collezione. Completa il
            campo famiglia per far comparire il tuo radar.
          </p>
        </div>
      </section>
    );
  }

  /* ---------------------------- Radar ---------------------------- */

  const draw = !prefersReducedMotion;

  return (
    <section className="mx-auto w-full max-w-2xl">
      <div style={{ borderColor: `${aura.primary}50` }} className={cardClass}>
        {header}

        <div className="relative mx-auto w-full max-w-[420px]">
          <svg
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
            role="img"
            aria-label={ariaSummary}
            className="h-auto w-full overflow-visible"
          >
            <defs>
              <linearGradient id="scent-dna-fill" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" style={{ stopColor: 'var(--aura-1)', stopOpacity: 0.7 }} />
                <stop offset="100%" style={{ stopColor: 'var(--aura-2)', stopOpacity: 0.55 }} />
              </linearGradient>
            </defs>

            {/* Esagoni concentrici */}
            {RINGS.map((ring) => (
              <path
                key={ring}
                d={toPath(SCENT_AXES.map((_, i) => pointAt(i, radiusFor(ring))))}
                fill="none"
                stroke="rgba(246,239,228,0.10)"
                strokeWidth={ring === 100 ? 1.2 : 1}
              />
            ))}

            {/* Assi */}
            {SCENT_AXES.map((axis, i) => {
              const [x, y] = pointAt(i, RADIUS);
              return (
                <line
                  key={axis.key}
                  x1={CX}
                  y1={CY}
                  x2={x}
                  y2={y}
                  stroke="rgba(246,239,228,0.08)"
                  strokeWidth={1}
                />
              );
            })}

            {/* Area: compare mentre il contorno si disegna */}
            <motion.path
              key={`fill-${polygon}`}
              d={polygon}
              style={{ fill: 'url(#scent-dna-fill)' }}
              initial={draw ? { opacity: 0 } : false}
              animate={{ opacity: 1 }}
              transition={draw ? { duration: 0.5, delay: 0.45, ease: 'easeOut' } : { duration: 0 }}
            />

            {/* Contorno: si disegna progressivamente in 800ms */}
            <motion.path
              key={`line-${polygon}`}
              d={polygon}
              pathLength={1}
              style={{ fill: 'none', stroke: 'var(--aura-1)', strokeDasharray: 1 }}
              strokeWidth={2}
              strokeLinejoin="round"
              initial={draw ? { strokeDashoffset: 1 } : false}
              animate={{ strokeDashoffset: 0 }}
              transition={draw ? { duration: 0.8, ease: 'easeInOut' } : { duration: 0 }}
            />

            {/* Vertici */}
            {SCENT_AXES.map((axis, i) => {
              const [x, y] = pointAt(i, radiusFor(dna.radar[axis.key]));
              return (
                <motion.circle
                  key={`${axis.key}-${polygon}`}
                  cx={x}
                  cy={y}
                  r={3.2}
                  style={{ fill: 'var(--aura-1)' }}
                  initial={draw ? { opacity: 0 } : false}
                  animate={{ opacity: 1 }}
                  transition={draw ? { duration: 0.3, delay: 0.7 } : { duration: 0 }}
                />
              );
            })}

            {/* Etichette */}
            {SCENT_AXES.map((axis, i) => {
              const a = angleFor(i);
              const lx = CX + LABEL_RADIUS * Math.cos(a);
              const ly = CY + LABEL_RADIUS * Math.sin(a);
              const cos = Math.cos(a);
              const sin = Math.sin(a);
              const anchor = cos > 0.3 ? 'start' : cos < -0.3 ? 'end' : 'middle';
              const blockTop = ly - 36 * ((1 - sin) / 2);
              const words = axis.label.split(' ');

              return (
                <text key={axis.key} textAnchor={anchor} className="font-mono">
                  {words.map((word, w) => (
                    <tspan
                      key={word}
                      x={lx}
                      y={blockTop + 10 + w * 12}
                      fill="#B8A9C9"
                      fontSize={10}
                      letterSpacing="0.08em"
                      style={{ textTransform: 'uppercase' }}
                    >
                      {word}
                    </tspan>
                  ))}
                  <tspan
                    x={lx}
                    y={blockTop + 10 + words.length * 12}
                    fontSize={11}
                    fontWeight={700}
                    style={{ fill: 'var(--aura-1)' }}
                  >
                    {dna.rawPercent[axis.key]}%
                  </tspan>
                </text>
              );
            })}
          </svg>

          {/* Archetipo al centro del radar */}
          <div
            style={{ top: `${(CY / VIEW_H) * 100}%`, left: '50%' }}
            className="pointer-events-none absolute w-[36%] -translate-x-1/2 -translate-y-1/2 text-center"
          >
            {archetype ? (
              <h3
                style={{ textShadow: '0 2px 14px rgba(5,3,8,0.95), 0 0 4px rgba(5,3,8,0.9)' }}
                className="font-serif text-lg leading-tight text-[#F6EFE4] sm:text-xl"
              >
                {archetype.archetipo}
              </h3>
            ) : (
              <span
                style={{ textShadow: '0 2px 10px rgba(5,3,8,0.95)' }}
                className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#F6EFE4]/80"
              >
                Profilo
              </span>
            )}
          </div>
        </div>

        {/* Narrazione */}
        <div className="mt-5 space-y-4" aria-live="polite">
          {archetype && (
            <p className="text-center text-[15px] leading-[1.85] text-[#F6EFE4]">
              {archetype.descrizione}
            </p>
          )}


          {archetype && (
            <div className="flex justify-end">
              <div
                style={{ borderColor: `${aura.primary}40` }}
                className="inline-flex max-w-[94%] items-start gap-2 rounded-2xl border bg-[#161024] px-3 py-2"
              >
                <Lightbulb style={{ color: aura.primary }} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="text-[11px] leading-snug text-[#B8A9C9]">{archetype.consiglio}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
