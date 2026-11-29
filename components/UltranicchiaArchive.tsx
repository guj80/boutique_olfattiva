// components/UltranicchiaArchive.tsx
'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  ChevronRight,
  Database,
  Eye,
  Link2,
  Loader2,
  RefreshCw,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import { supabase, type Profumo } from '@/lib/supabase';
import { normalizeFamily } from '@/lib/families';
import { apiFetch } from '@/lib/api-fetch';
import { useAura } from '@/components/AuraProvider';
import { useToast } from '@/components/Toast';
import { processBottleImage, uploadProcessedBottle } from '@/lib/bottle-pipeline';

interface UltraArchiveRow {
  id: string;
  created_at: string;
  brand: string;
  nome: string;
  concentrazione: string | null;
  famiglia_originale: string | null;
  famiglia_tags: string[] | null;
  naso: string | null;
  note_testa: string | null;
  note_cuore: string | null;
  note_fondo: string | null;
  immagine_url: string | null;
  dati_completi: boolean | null;
}

interface MaisonGroup {
  brand: string;
  items: UltraArchiveRow[];
  bottleCount: number;
  latestAt: number;
  initial: string;
}

interface BatchBottleProgress {
  current: number;
  total: number;
  succeeded: number;
  failed: number;
  activeLabel: string;
  stopping: boolean;
}

interface UltranicchiaArchiveProps {
  onOpenDetail: (profumo: Profumo) => void;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

function foldName(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getInitialLetter(brand: string): string {
  const clean = (brand || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  const ch = clean.charAt(0);
  return /[A-Z]/.test(ch) ? ch : '#';
}

function getPyramidLabel(row: UltraArchiveRow): {
  label: string;
  tone: 'complete' | 'linear' | 'empty';
} {
  const filled = [row.note_testa, row.note_cuore, row.note_fondo].filter(
    (n) => typeof n === 'string' && n.trim().length > 0
  ).length;
  if (filled === 3) return { label: 'Completa', tone: 'complete' };
  if (filled >= 1) return { label: 'Lineare', tone: 'linear' };
  return { label: 'Senza note', tone: 'empty' };
}

export default function UltranicchiaArchive({
  onOpenDetail,
}: UltranicchiaArchiveProps) {
  const { aura } = useAura();
  const { showToast } = useToast();

  const [rows, setRows] = useState<UltraArchiveRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [sortMode, setSortMode] = useState<'az' | 'recent'>('az');
  const [selectedLetter, setSelectedLetter] = useState<string | null>(null);
  const [selectedBrand, setSelectedBrand] = useState<string | null>(null);

  // Batch boccette da pagina brand Parfumo -> scontorno PNG -> Supabase Storage
  const [parfumoBatchOpen, setParfumoBatchOpen] = useState(false);
  const [parfumoBrandUrl, setParfumoBrandUrl] = useState('');
  const [fetchingParfumoList, setFetchingParfumoList] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchBottleProgress | null>(null);
  const stopBatchRef = useRef(false);

  // Studio Flacone inline per singola creazione
  const [bottleRowId, setBottleRowId] = useState<string | null>(null);
  const [rawBottleSource, setRawBottleSource] = useState<File | string | null>(null);
  const [bottleUrlInput, setBottleUrlInput] = useState('');
  const [tolerance, setTolerance] = useState(36);
  const [processedBlob, setProcessedBlob] = useState<Blob | null>(null);
  const [processingBottle, setProcessingBottle] = useState(false);
  const [savingBottle, setSavingBottle] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void fetchArchive();
  }, []);

  useEffect(() => {
    if (!rawBottleSource) return;
    let cancelled = false;

    async function runIsolation() {
      setProcessingBottle(true);
      try {
        const res = await processBottleImage(rawBottleSource!, { tolerance });
        if (!cancelled) {
          setProcessedBlob(res.blob);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          showToast(
            err instanceof Error ? err.message : 'Errore elaborazione flacone.',
            'error'
          );
          setRawBottleSource(null);
        }
      } finally {
        if (!cancelled) setProcessingBottle(false);
      }
    }

    const timer = setTimeout(runIsolation, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [rawBottleSource, tolerance, showToast]);

  // Supporto incolla immagine (Ctrl+V) quando lo Studio Flacone inline è aperto
  useEffect(() => {
    if (!bottleRowId) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            setRawBottleSource(file);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [bottleRowId]);

  async function fetchArchive() {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('ultranicchia_import')
        .select(
          'id, created_at, brand, nome, concentrazione, famiglia_originale, famiglia_tags, naso, note_testa, note_cuore, note_fondo, immagine_url, dati_completi'
        )
        .order('brand', { ascending: true })
        .order('nome', { ascending: true })
        .limit(1000);

      if (error) throw error;
      setRows((data || []) as UltraArchiveRow[]);
    } catch (err: any) {
      showToast(err?.message || 'Errore caricamento archivio Maison.', 'error');
    } finally {
      setLoading(false);
    }
  }

  const maisons = useMemo<MaisonGroup[]>(() => {
    const map = new Map<string, MaisonGroup>();
    for (const r of rows) {
      const b = (r.brand || '').trim();
      if (!b) continue;
      const ts = r.created_at ? Date.parse(r.created_at) || 0 : 0;
      let group = map.get(b);
      if (!group) {
        group = {
          brand: b,
          items: [],
          bottleCount: 0,
          latestAt: ts,
          initial: getInitialLetter(b),
        };
        map.set(b, group);
      }
      group.items.push(r);
      if (r.immagine_url && r.immagine_url.trim()) group.bottleCount += 1;
      if (ts > group.latestAt) group.latestAt = ts;
    }
    return Array.from(map.values());
  }, [rows]);

  const recentThreeMaisons = useMemo(
    () => [...maisons].sort((a, b) => b.latestAt - a.latestAt).slice(0, 3),
    [maisons]
  );

  const availableLetters = useMemo(() => {
    const set = new Set<string>();
    maisons.forEach((m) => set.add(m.initial));
    return set;
  }, [maisons]);

  const visibleMaisons = useMemo(() => {
    const filtered = selectedLetter
      ? maisons.filter((m) => m.initial === selectedLetter)
      : maisons;
    return [...filtered].sort((a, b) =>
      sortMode === 'recent'
        ? b.latestAt - a.latestAt
        : a.brand.localeCompare(b.brand, 'it')
    );
  }, [maisons, selectedLetter, sortMode]);

  const activeGroup = useMemo(
    () => maisons.find((m) => m.brand === selectedBrand) || null,
    [maisons, selectedBrand]
  );

  function closeBottleStudio() {
    setBottleRowId(null);
    setRawBottleSource(null);
    setBottleUrlInput('');
    setProcessedBlob(null);
    setTolerance(36);
  }

  function toggleBottleStudio(rowId: string) {
    if (bottleRowId === rowId) {
      closeBottleStudio();
      return;
    }
    setBottleRowId(rowId);
    setRawBottleSource(null);
    setBottleUrlInput('');
    setProcessedBlob(null);
    setTolerance(36);
  }

  async function persistBottleForRow(row: UltraArchiveRow, blob: Blob): Promise<string> {
    const publicUrl = await uploadProcessedBottle(blob, row.brand, row.nome);

    const { error: ultraErr } = await supabase
      .from('ultranicchia_import')
      .update({ immagine_url: publicUrl })
      .eq('id', row.id);

    if (ultraErr) throw ultraErr;

    // Aggiorna public.profumi solo se la scheda non ha già un flacone personalizzato
    await supabase
      .from('profumi')
      .update({ url_foto_vetrina: publicUrl })
      .ilike('brand', row.brand)
      .ilike('nome', row.nome)
      .is('url_foto_vetrina', null);

    setRows((prev) =>
      prev.map((item) =>
        item.id === row.id ? { ...item, immagine_url: publicUrl } : item
      )
    );

    return publicUrl;
  }

  async function handleSaveBottle(row: UltraArchiveRow) {
    if (!processedBlob) return;
    setSavingBottle(true);
    try {
      const publicUrl = await uploadProcessedBottle(
        processedBlob,
        row.brand,
        row.nome
      );

      const { error: ultraErr } = await supabase
        .from('ultranicchia_import')
        .update({ immagine_url: publicUrl })
        .eq('id', row.id);

      if (ultraErr) throw ultraErr;

      // Salvataggio manuale: aggiorna sempre anche public.profumi
      await supabase
        .from('profumi')
        .update({ url_foto_vetrina: publicUrl })
        .ilike('brand', row.brand)
        .ilike('nome', row.nome);

      setRows((prev) =>
        prev.map((item) =>
          item.id === row.id ? { ...item, immagine_url: publicUrl } : item
        )
      );
      closeBottleStudio();
      showToast(`Flacone salvato per ${row.nome}.`);
    } catch (err: any) {
      showToast(err?.message || 'Errore salvataggio flacone.', 'error');
    } finally {
      setSavingBottle(false);
    }
  }

  function handleStopBatch() {
    stopBatchRef.current = true;
    setBatchProgress((prev) => (prev ? { ...prev, stopping: true } : prev));
  }

  async function handleRunParfumoBatch() {
    if (!activeGroup || fetchingParfumoList || batchProgress) return;

    setFetchingParfumoList(true);
    stopBatchRef.current = false;

    try {
      const res = await apiFetch('/api/ultranicchia/parfumo-bottles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brand: activeGroup.brand,
          url: parfumoBrandUrl.trim() || undefined,
        }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || 'Impossibile leggere le boccette da Parfumo.');
      }

      const candidates: Array<{ name: string; imageUrl: string }> = Array.isArray(
        data?.candidates
      )
        ? data.candidates
        : [];

      // Abbina solo le creazioni della Maison prive di flacone
      const missingBottleRows = activeGroup.items.filter(
        (r) => !r.immagine_url || !r.immagine_url.trim()
      );

      if (missingBottleRows.length === 0) {
        showToast('Tutte le creazioni di questa Maison hanno già un flacone.');
        setParfumoBatchOpen(false);
        return;
      }

      const queue: Array<{ row: UltraArchiveRow; imageUrl: string }> = [];
      for (const row of missingBottleRows) {
        const targetFold = foldName(row.nome);
        if (!targetFold) continue;

        const exact = candidates.find((c) => foldName(c.name) === targetFold);
        const partial =
          exact ||
          candidates.find((c) => {
            const cf = foldName(c.name);
            return cf.length >= 3 && (cf.includes(targetFold) || targetFold.includes(cf));
          });

        if (partial) {
          queue.push({ row, imageUrl: partial.imageUrl });
        }
      }

      if (queue.length === 0) {
        showToast(
          `Trovate ${candidates.length} boccette su Parfumo, ma nessuna corrisponde ai profumi senza flacone.`,
          'error'
        );
        return;
      }

      setBatchProgress({
        current: 0,
        total: queue.length,
        succeeded: 0,
        failed: 0,
        activeLabel: queue[0].row.nome,
        stopping: false,
      });

      let completed = 0;
      let succeeded = 0;
      let failed = 0;

      for (const job of queue) {
        if (stopBatchRef.current) break;

        setBatchProgress((prev) =>
          prev ? { ...prev, activeLabel: job.row.nome } : prev
        );

        try {
          const processed = await processBottleImage(job.imageUrl, { tolerance: 36 });
          await persistBottleForRow(job.row, processed.blob);
          succeeded++;
        } catch {
          failed++;
        } finally {
          completed++;
          setBatchProgress((prev) =>
            prev
              ? {
                  ...prev,
                  current: completed,
                  succeeded,
                  failed,
                }
              : prev
          );
        }
      }

      if (stopBatchRef.current) {
        showToast(
          `Batch interrotto: ${succeeded}/${queue.length} flaconi PNG salvati su Storage.`
        );
      } else {
        showToast(
          `Completato: ${succeeded}/${queue.length} flaconi PNG trasparenti salvati${
            failed > 0 ? ` (${failed} non riusciti)` : ''
          }.`
        );
      }

      setParfumoBrandUrl('');
      setParfumoBatchOpen(false);
    } catch (err: any) {
      showToast(err?.message || 'Errore batch boccette Parfumo.', 'error');
    } finally {
      setFetchingParfumoList(false);
      setBatchProgress(null);
    }
  }

  function handleOpenRowModal(row: UltraArchiveRow) {
    const famRaw = [
      row.famiglia_originale || '',
      ...(Array.isArray(row.famiglia_tags) ? row.famiglia_tags : []),
    ]
      .filter(Boolean)
      .join(', ');

    const previewProfumo = {
      id: `preview-ultra-${row.id}`,
      brand: row.brand,
      nome: row.nome,
      concentrazione: row.concentrazione || 'Extrait de Parfum',
      famiglia_olfattiva: normalizeFamily(famRaw) || 'Legnosa',
      naso: row.naso || null,
      note_testa: row.note_testa || null,
      note_cuore: row.note_cuore || null,
      note_fondo: row.note_fondo || null,
      url_foto_vetrina: row.immagine_url || null,
      stato: 'radar',
    } as unknown as Profumo;

    onOpenDetail(previewProfumo);
  }

  if (loading) {
    return (
      <div className="py-12 text-center text-[#B8A9C9]">
        <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2" />
        <span className="font-mono text-xs">Caricamento archivio Maison...</span>
      </div>
    );
  }

  if (maisons.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-[#B8A9C9]">
        Nessuna Maison approvata nell&apos;archivio Ultra-Nicchia.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Ultime 3 Maison aggiunte */}
      {recentThreeMaisons.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pb-1">
          <span className="font-mono text-[10px] uppercase tracking-widest text-[#B8A9C9]/70">
            Recenti:
          </span>
          {recentThreeMaisons.map((m) => (
            <button
              key={m.brand}
              type="button"
              onClick={() => {
                setSelectedBrand(m.brand);
                setParfumoBatchOpen(false);
                closeBottleStudio();
              }}
              style={
                selectedBrand === m.brand
                  ? { borderColor: aura.primary, color: aura.primary }
                  : { borderColor: 'rgba(255,255,255,0.12)' }
              }
              className="rounded-full border bg-[#161024] px-3 py-1 text-xs text-[#F6EFE4] transition hover:border-white/35"
            >
              {m.brand}
            </button>
          ))}
        </div>
      )}

      {/* Controlli ordine + Indice Alfabetico A–Z */}
      <div className="space-y-3 border-y border-white/10 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-[10px] uppercase tracking-widest text-[#B8A9C9]">
            {maisons.length} Maison · {rows.length} creazioni
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSortMode('az')}
              style={
                sortMode === 'az'
                  ? { backgroundColor: aura.primary, color: '#08060C' }
                  : undefined
              }
              className={`rounded-full px-3 py-1 font-mono text-[10px] font-bold uppercase transition ${
                sortMode === 'az'
                  ? ''
                  : 'border border-white/10 bg-[#161024] text-[#B8A9C9] hover:text-white'
              }`}
            >
              A–Z
            </button>
            <button
              type="button"
              onClick={() => setSortMode('recent')}
              style={
                sortMode === 'recent'
                  ? { backgroundColor: aura.primary, color: '#08060C' }
                  : undefined
              }
              className={`rounded-full px-3 py-1 font-mono text-[10px] font-bold uppercase transition ${
                sortMode === 'recent'
                  ? ''
                  : 'border border-white/10 bg-[#161024] text-[#B8A9C9] hover:text-white'
              }`}
            >
              Recenti
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setSelectedLetter(null)}
            style={
              selectedLetter === null
                ? { borderColor: aura.primary, color: aura.primary }
                : undefined
            }
            className={`rounded-md border px-2 py-0.5 font-mono text-[10px] uppercase transition ${
              selectedLetter === null
                ? 'bg-[#161024] font-bold'
                : 'border-transparent text-[#B8A9C9] hover:text-white'
            }`}
          >
            Tutte
          </button>
          {ALPHABET.map((letter) => {
            const hasItems = availableLetters.has(letter);
            const isSelected = selectedLetter === letter;
            return (
              <button
                key={letter}
                type="button"
                disabled={!hasItems}
                onClick={() => setSelectedLetter(isSelected ? null : letter)}
                style={
                  isSelected
                    ? { borderColor: aura.primary, color: aura.primary }
                    : undefined
                }
                className={`h-6 w-6 rounded-md border font-mono text-[10px] transition ${
                  isSelected
                    ? 'bg-[#161024] font-bold'
                    : hasItems
                    ? 'border-transparent text-[#F6EFE4] hover:bg-white/10'
                    : 'border-transparent text-[#B8A9C9]/20 cursor-default'
                }`}
              >
                {letter}
              </button>
            );
          })}
        </div>
      </div>

      {/* Layout a 2 livelli: affiancato su desktop, sequenziale su mobile */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* VISTA 1: Elenco Maison */}
        <div
          className={`lg:col-span-5 space-y-1.5 ${
            activeGroup ? 'hidden lg:block' : 'block'
          }`}
        >
          {visibleMaisons.map((m) => {
            const isActive = selectedBrand === m.brand;
            return (
              <button
                key={m.brand}
                type="button"
                onClick={() => {
                  setSelectedBrand(m.brand);
                  setParfumoBatchOpen(false);
                  closeBottleStudio();
                }}
                style={
                  isActive
                    ? { borderColor: `${aura.primary}70` }
                    : { borderColor: 'rgba(255,255,255,0.08)' }
                }
                className={`w-full flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition ${
                  isActive
                    ? 'bg-[#161024]'
                    : 'bg-[#161024]/50 hover:bg-[#161024]'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-serif text-lg text-[#F6EFE4] truncate">
                    {m.brand}
                  </p>
                  <p className="font-mono text-[10px] text-[#B8A9C9]">
                    {m.items.length}{' '}
                    {m.items.length === 1 ? 'creazione' : 'creazioni'} ·{' '}
                    {m.bottleCount}/{m.items.length} flaconi
                  </p>
                </div>
                <ChevronRight
                  style={isActive ? { color: aura.primary } : undefined}
                  className="h-4 w-4 shrink-0 text-[#B8A9C9]/60"
                />
              </button>
            );
          })}
        </div>

        {/* VISTA 2: Creazioni della Maison */}
        <div
          className={`lg:col-span-7 ${
            activeGroup ? 'block' : 'hidden lg:block'
          }`}
        >
          {!activeGroup ? (
            <div className="h-full min-h-[220px] flex items-center justify-center rounded-2xl border border-dashed border-white/10 p-8 text-center">
              <p className="font-mono text-xs text-[#B8A9C9]/70">
                Seleziona una Maison per visualizzare le sue creazioni.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBrand(null);
                      setParfumoBatchOpen(false);
                      closeBottleStudio();
                    }}
                    className="lg:hidden flex items-center gap-1 rounded-full border border-white/15 bg-[#161024] px-2.5 py-1 font-mono text-[10px] text-[#B8A9C9]"
                  >
                    <ArrowLeft className="h-3 w-3" />
                    <span>Maison</span>
                  </button>
                  <h4
                    style={{ color: aura.primary }}
                    className="font-serif text-2xl truncate"
                  >
                    {activeGroup.brand}
                  </h4>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="font-mono text-[10px] text-[#B8A9C9]">
                    {activeGroup.bottleCount}/{activeGroup.items.length} flaconi
                  </span>
                  {activeGroup.bottleCount < activeGroup.items.length && (
                    <button
                      type="button"
                      disabled={Boolean(batchProgress)}
                      onClick={() => setParfumoBatchOpen((v) => !v)}
                      style={
                        parfumoBatchOpen
                          ? { borderColor: aura.primary, color: aura.primary }
                          : { borderColor: `${aura.primary}45`, color: aura.primary }
                      }
                      className="inline-flex items-center gap-1.5 rounded-full border bg-[#161024] px-3 py-1 font-mono text-[10px] font-bold transition hover:bg-white/5 disabled:opacity-50"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>Boccette Parfumo</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Pannello Batch Boccette da Parfumo -> PNG trasparente su Storage */}
              {parfumoBatchOpen && (
                <div
                  style={{ borderColor: `${aura.primary}45` }}
                  className="rounded-2xl border bg-[#161024] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      style={{ color: aura.primary }}
                      className="font-mono text-[10px] uppercase tracking-widest font-bold"
                    >
                      Batch PNG Trasparenti da Parfumo
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(batchProgress)}
                      onClick={() => setParfumoBatchOpen(false)}
                      className="font-mono text-[10px] text-[#B8A9C9] hover:text-white disabled:opacity-40"
                    >
                      Chiudi
                    </button>
                  </div>

                  <p className="text-[11px] text-[#B8A9C9]">
                    Incolla la pagina brand di Parfumo (es.{' '}
                    <span className="font-mono text-[#F6EFE4]/80">
                      https://www.parfumo.com/Perfumes/maqueda
                    </span>
                    ) oppure lascia vuoto per la ricerca automatica. Scontorna e salva solo i
                    flaconi mancanti.
                  </p>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      value={parfumoBrandUrl}
                      onChange={(e) => setParfumoBrandUrl(e.target.value)}
                      disabled={fetchingParfumoList || Boolean(batchProgress)}
                      placeholder="https://www.parfumo.com/Perfumes/..."
                      style={{ borderColor: `${aura.primary}40` }}
                      className="flex-1 rounded-xl border bg-[#0E0A16] px-3 py-2 text-xs text-[#F6EFE4] placeholder:text-[#B8A9C9]/45 focus:outline-none disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={fetchingParfumoList || Boolean(batchProgress)}
                      onClick={handleRunParfumoBatch}
                      style={{ backgroundColor: aura.primary }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-[#08060C] transition hover:opacity-90 disabled:opacity-50"
                    >
                      {fetchingParfumoList ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Database className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {fetchingParfumoList ? 'Lettura pagina...' : 'Avvia Batch PNG'}
                      </span>
                    </button>
                  </div>

                  {batchProgress && (
                    <div className="pt-2 border-t border-white/10 space-y-2">
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[#B8A9C9]">
                        <span className="truncate">
                          {batchProgress.stopping
                            ? 'Arresto in corso...'
                            : `Scontorno: ${batchProgress.activeLabel}`}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span>
                            {batchProgress.current}/{batchProgress.total}
                          </span>
                          <button
                            type="button"
                            onClick={handleStopBatch}
                            disabled={batchProgress.stopping}
                            className="inline-flex items-center gap-1 rounded-full border border-red-400/35 px-2.5 py-0.5 text-[10px] text-red-300 hover:bg-red-500/10 disabled:opacity-40"
                          >
                            <X className="h-3 w-3" />
                            <span>Ferma</span>
                          </button>
                        </div>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[#0E0A16] overflow-hidden">
                        <div
                          className="h-full transition-all duration-300"
                          style={{
                            width: `${
                              batchProgress.total > 0
                                ? (batchProgress.current / batchProgress.total) * 100
                                : 0
                            }%`,
                            backgroundColor: aura.primary,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#161024]/70">
                {activeGroup.items.map((row) => {
                  const hasBottle = Boolean(
                    row.immagine_url && row.immagine_url.trim()
                  );
                  const pyramid = getPyramidLabel(row);
                  const isStudioOpen = bottleRowId === row.id;

                  return (
                    <div key={row.id} className="p-3.5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="flex items-center gap-3.5 min-w-0">
                          {hasBottle ? (
                            <div className="h-11 w-8 shrink-0 flex items-center justify-center">
                              <img
                                src={row.immagine_url!}
                                alt={row.nome}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                className="max-h-11 max-w-8 object-contain select-none"
                                style={{
                                  filter: 'drop-shadow(0 6px 10px rgba(0,0,0,0.7))',
                                }}
                              />
                            </div>
                          ) : (
                            <div className="h-11 w-8 shrink-0 flex items-center justify-center">
                              <span
                                title="Flacone mancante"
                                style={{ borderColor: 'rgba(184,169,201,0.45)' }}
                                className="h-2 w-2 rounded-full border bg-transparent"
                              />
                            </div>
                          )}

                          <div className="min-w-0">
                            <p className="font-serif text-base text-[#F6EFE4] truncate">
                              {row.nome}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-[#B8A9C9]">
                              {row.concentrazione && (
                                <span>{row.concentrazione}</span>
                              )}
                              <span>· {pyramid.label}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => toggleBottleStudio(row.id)}
                            style={
                              isStudioOpen
                                ? {
                                    borderColor: aura.primary,
                                    color: aura.primary,
                                  }
                                : undefined
                            }
                            className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#0E0A16] px-3 py-1.5 font-mono text-[10px] font-semibold text-[#B8A9C9] transition hover:text-white"
                          >
                            <Camera className="h-3 w-3" />
                            <span>{hasBottle ? 'Flacone' : '+ Flacone'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenRowModal(row)}
                            style={{
                              borderColor: `${aura.primary}45`,
                              color: aura.primary,
                            }}
                            className="inline-flex items-center gap-1 rounded-full border bg-[#0E0A16] px-3 py-1.5 font-mono text-[10px] font-bold transition hover:bg-white/5"
                          >
                            <Eye className="h-3 w-3" />
                            <span>Scheda</span>
                          </button>
                        </div>
                      </div>

                      {/* Studio Flacone inline */}
                      {isStudioOpen && (
                        <div
                          style={{ borderColor: `${aura.primary}45` }}
                          className="rounded-xl border bg-[#0E0A16] p-3.5 space-y-3"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              ref={fileInputRef}
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) setRawBottleSource(f);
                                e.target.value = '';
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => fileInputRef.current?.click()}
                              style={{ borderColor: `${aura.primary}40` }}
                              className="flex items-center justify-center gap-2 rounded-xl border bg-[#161024] px-3 py-2 text-xs font-semibold text-[#F6EFE4] hover:border-white/40 transition"
                            >
                              <Camera className="h-3.5 w-3.5" />
                              <span>Carica foto o incolla (Ctrl+V)</span>
                            </button>

                            <div className="flex gap-1.5">
                              <div className="relative flex-1">
                                <Link2 className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#B8A9C9]" />
                                <input
                                  type="url"
                                  value={bottleUrlInput}
                                  onChange={(e) =>
                                    setBottleUrlInput(e.target.value)
                                  }
                                  placeholder="Link immagine..."
                                  style={{ borderColor: `${aura.primary}40` }}
                                  className="w-full rounded-xl border bg-[#161024] pl-8 pr-2 py-2 text-xs text-[#F6EFE4] placeholder:text-[#B8A9C9]/45 focus:outline-none"
                                />
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  if (bottleUrlInput.trim()) {
                                    setRawBottleSource(bottleUrlInput.trim());
                                  }
                                }}
                                style={{ backgroundColor: aura.primary }}
                                className="rounded-xl px-3 py-2 text-xs font-bold text-[#08060C]"
                              >
                                Isola
                              </button>
                            </div>
                          </div>

                          {rawBottleSource && (
                            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                              <div className="flex items-center gap-2.5 flex-1 min-w-[180px]">
                                <Sliders className="h-3.5 w-3.5 text-[#B8A9C9]" />
                                <span className="font-mono text-[10px] uppercase text-[#B8A9C9]">
                                  Sfondo: {tolerance}
                                </span>
                                <input
                                  type="range"
                                  min={12}
                                  max={75}
                                  value={tolerance}
                                  onChange={(e) =>
                                    setTolerance(Number(e.target.value))
                                  }
                                  className="flex-1 accent-amber-400"
                                />
                              </div>

                              <div className="flex items-center gap-2">
                                {processingBottle ? (
                                  <span className="inline-flex items-center gap-1.5 text-xs text-[#B8A9C9]">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    Scontorno...
                                  </span>
                                ) : processedBlob ? (
                                  <button
                                    type="button"
                                    disabled={savingBottle}
                                    onClick={() => handleSaveBottle(row)}
                                    style={{ backgroundColor: aura.primary }}
                                    className="inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-bold text-[#08060C] transition hover:opacity-90 disabled:opacity-50"
                                  >
                                    {savingBottle ? (
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                      <Database className="h-3.5 w-3.5" />
                                    )}
                                    <span>Salva Flacone</span>
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
