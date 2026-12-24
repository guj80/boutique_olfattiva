// components/UltranicchiaDrafts.tsx
'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  X,
  RefreshCw,
  RotateCw,
  Camera,
  Link2,
  Sliders,
  Loader2,
  Database,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/api-fetch';
import { useAura } from '@/components/AuraProvider';
import { useToast } from '@/components/Toast';
import { BottlePedestal } from '@/components/BottleImage';
import { processBottleImage, uploadProcessedBottle } from '@/lib/bottle-pipeline';

interface Draft {
  id: string;
  brand_canonico: string;
  nome: string;
  concentrazione: string | null;
  naso: string | null;
  famiglia_originale: string | null;
  note_testa: string | null;
  note_cuore: string | null;
  note_fondo: string | null;
  immagine_url: string | null;
  stato: string;
  motivo_review: string[] | null;
  fonte_dettagli?: any[] | null;
}

type PyramidStatus = {
  label: string;
  tone: 'complete' | 'linear' | 'empty';
};

function getPyramidStatus(draft: Draft): PyramidStatus {
  const filled = [draft.note_testa, draft.note_cuore, draft.note_fondo].filter(
    (n) => typeof n === 'string' && n.trim().length > 0
  ).length;

  if (filled === 3) {
    return { label: 'Piramide completa', tone: 'complete' };
  }
  if (filled >= 1) {
    return { label: 'Note lineari / parziali', tone: 'linear' };
  }
  return { label: 'Senza note', tone: 'empty' };
}

export default function UltranicchiaDrafts({ onRefresh }: { onRefresh: () => void }) {
  const { aura } = useAura();
  const { showToast } = useToast();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(true);
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  // Stato Studio Flacone (aperto su una bozza alla volta)
  const [bottleDraftId, setBottleDraftId] = useState<string | null>(null);
  const [rawBottleSource, setRawBottleSource] = useState<File | string | null>(null);
  const [bottleUrlInput, setBottleUrlInput] = useState('');
  const [tolerance, setTolerance] = useState(36);
  const [processedPreview, setProcessedPreview] = useState<string | null>(null);
  const [processedBlob, setProcessedBlob] = useState<Blob | null>(null);
  const [processingBottle, setProcessingBottle] = useState(false);
  const [savingBottle, setSavingBottle] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetchDrafts();
  }, []);

  useEffect(() => {
    if (!rawBottleSource) return;
    let cancelled = false;

    async function runIsolation() {
      setProcessingBottle(true);
      try {
        const res = await processBottleImage(rawBottleSource!, { tolerance });
        if (!cancelled) {
          setProcessedPreview(res.previewDataUrl);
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

  function openBottleStudio(draftId: string) {
    if (bottleDraftId === draftId) {
      closeBottleStudio();
      return;
    }
    setBottleDraftId(draftId);
    setRawBottleSource(null);
    setBottleUrlInput('');
    setTolerance(36);
    setProcessedPreview(null);
    setProcessedBlob(null);
  }

  function closeBottleStudio() {
    setBottleDraftId(null);
    setRawBottleSource(null);
    setBottleUrlInput('');
    setProcessedPreview(null);
    setProcessedBlob(null);
  }

  async function fetchDrafts() {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('profumi_staging')
        .select('*')
        .in('stato', ['pending', 'ready', 'needs_review', 'approved'])
        .order('created_at', { ascending: false });

      if (error) throw error;
      setDrafts((data || []) as Draft[]);
    } catch (err: any) {
      showToast('Errore caricamento bozze: ' + err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveBottleToDraft(draft: Draft) {
    if (!processedBlob) return;
    setSavingBottle(true);
    try {
      const publicUrl = await uploadProcessedBottle(
        processedBlob,
        draft.brand_canonico,
        draft.nome
      );

      const { error: stageErr } = await supabase
        .from('profumi_staging')
        .update({ immagine_url: publicUrl })
        .eq('id', draft.id);

      if (stageErr) throw stageErr;

      // Sincronizza anche se già presente in ultranicchia_import
      await supabase
        .from('ultranicchia_import')
        .update({ immagine_url: publicUrl })
        .ilike('brand', draft.brand_canonico.replace(/[%_\\]/g, '\\$&'))
        .ilike('nome', draft.nome.replace(/[%_\\]/g, '\\$&'));

      setDrafts((prev) =>
        prev.map((d) => (d.id === draft.id ? { ...d, immagine_url: publicUrl } : d))
      );
      closeBottleStudio();
      showToast('Flacone salvato nella bozza e pronto per la pubblicazione.');
    } catch (err: any) {
      showToast(err?.message || 'Errore salvataggio flacone.', 'error');
    } finally {
      setSavingBottle(false);
    }
  }

  async function handleApprove(id: string) {
    setActioningId(id);
    try {
      const { error: publishErr } = await supabase.rpc('pubblica_profumo', {
        p_staging_id: id,
      });

      if (publishErr) throw publishErr;

      if (bottleDraftId === id) closeBottleStudio();
      showToast('Profumo approvato e aggiunto al DB globale!');
      setDrafts((prev) => prev.filter((d) => d.id !== id));
      onRefresh();
    } catch (err: any) {
      showToast(err?.message || 'Errore durante la pubblicazione.', 'error');
    } finally {
      setActioningId(null);
    }
  }

  async function handleReject(id: string) {
    setActioningId(id);
    try {
      const { error } = await supabase
        .from('profumi_staging')
        .delete()
        .eq('id', id);

      if (error) throw error;
      if (bottleDraftId === id) closeBottleStudio();
      setDrafts((prev) => prev.filter((d) => d.id !== id));
      showToast('Bozza eliminata.');
    } catch (err: any) {
      showToast(err?.message || 'Errore durante lo scarto.', 'error');
    } finally {
      setActioningId(null);
    }
  }

  async function handleRetryEnrich(id: string) {
    setRetryingId(id);
    try {
      const res = await apiFetch('/api/ultranicchia/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stagingId: id }),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok || data?.updated === false) {
        throw new Error(data?.error || 'Nessun dato aggiuntivo trovato.');
      }

      showToast('Dati aggiornati dalla fonte web.');
      await fetchDrafts();
    } catch (err: any) {
      showToast(err?.message || 'Errore durante il nuovo tentativo.', 'error');
    } finally {
      setRetryingId(null);
    }
  }

  if (loading) {
    return (
      <div className="text-center py-10 text-[#B8A9C9]">
        <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2" />
        Caricamento bozze...
      </div>
    );
  }

  if (drafts.length === 0) {
    return (
      <div className="text-center py-10 text-[#B8A9C9] text-sm">
        Nessuna bozza in attesa. Importa un nuovo brand!
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {drafts.map((draft) => {
        const isBusy = actioningId === draft.id || retryingId === draft.id;
        const isStudioOpen = bottleDraftId === draft.id;
        const status = getPyramidStatus(draft);
        const previewSrc =
          isStudioOpen && processedPreview ? processedPreview : draft.immagine_url;

        const badgeClass =
          status.tone === 'complete'
            ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
            : status.tone === 'linear'
            ? 'border-amber-400/30 bg-amber-500/10 text-amber-200'
            : 'border-white/15 bg-white/5 text-[#B8A9C9]';

        return (
          <div
            key={draft.id}
            style={{ borderColor: `${aura.primary}30` }}
            className="rounded-[20px] border bg-[#161024] p-4 space-y-4"
          >
            <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
              <div className="flex items-start gap-3.5 flex-1 min-w-0">
                <div className="h-16 w-12 shrink-0 flex items-center justify-center rounded-xl border border-white/10 bg-[#0E0A16] p-1">
                  <BottlePedestal
                    src={previewSrc}
                    alt={draft.nome}
                    brand={draft.brand_canonico}
                    famiglia={draft.famiglia_originale}
                    concentrazione={draft.concentrazione}
                    size="sm"
                    bare={true}
                    className="h-full w-full"
                  />
                </div>

                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8A9C9]">
                      {draft.brand_canonico}
                    </span>
                    {draft.famiglia_originale && (
                      <span className="font-mono text-[9px] uppercase tracking-wider text-[#B8A9C9]/70">
                        · {draft.famiglia_originale}
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider ${badgeClass}`}
                    >
                      {status.label}
                    </span>
                  </div>

                  <h4 className="font-serif text-lg text-[#F6EFE4]">
                    {draft.nome}{' '}
                    {draft.concentrazione && (
                      <span className="text-sm font-sans text-[#B8A9C9]">
                        ({draft.concentrazione})
                      </span>
                    )}
                  </h4>

                  {draft.naso && (
                    <p className="font-mono text-[10px] text-[#B8A9C9]/80">
                      Naso: {draft.naso}
                    </p>
                  )}

                  <div className="text-xs text-[#B8A9C9] space-y-0.5 pt-0.5">
                    {draft.note_testa && (
                      <p className="line-clamp-1">
                        <span className="font-mono text-[10px] uppercase text-[#F6EFE4]/70">
                          Testa:{' '}
                        </span>
                        {draft.note_testa}
                      </p>
                    )}
                    {draft.note_cuore && (
                      <p className="line-clamp-1">
                        <span className="font-mono text-[10px] uppercase text-[#F6EFE4]/70">
                          Cuore:{' '}
                        </span>
                        {draft.note_cuore}
                      </p>
                    )}
                    {draft.note_fondo && (
                      <p className="line-clamp-1">
                        <span className="font-mono text-[10px] uppercase text-[#F6EFE4]/70">
                          Fondo:{' '}
                        </span>
                        {draft.note_fondo}
                      </p>
                    )}
                    {(draft.motivo_review?.length || draft.fonte_dettagli?.length) ? (
                      <p className="text-[11px] text-amber-200/90">
                        {draft.stato}{draft.motivo_review?.length ? ` · ${draft.motivo_review.join(', ')}` : ''}
                        {draft.fonte_dettagli?.[0]?.url ? ` · fonte: ${draft.fonte_dettagli[0].url}` : ' · fonte non dichiarata'}
                        {draft.fonte_dettagli?.some((d:any)=>d.promuovibile===false) ? ' · non promuovibile' : ''}
                      </p>
                    ) : null}
                    {status.tone === 'empty' && (
                      <p className="text-[#B8A9C9]/60">
                        Nessuna nota rilevata: usa Riprova. Approvazione bloccata finche' piramide completa e fonte verificata.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => openBottleStudio(draft.id)}
                  disabled={isBusy}
                  title="Aggiungi o sostituisci flacone"
                  style={
                    isStudioOpen
                      ? { borderColor: aura.primary, color: aura.primary }
                      : undefined
                  }
                  className="flex items-center justify-center gap-1.5 rounded-full border border-white/10 bg-[#0E0A16] px-3 py-2 text-xs font-semibold text-[#B8A9C9] transition hover:text-[#F6EFE4] hover:bg-white/5 disabled:opacity-50"
                >
                  <Camera className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {draft.immagine_url ? 'Flacone' : '+ Flacone'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRetryEnrich(draft.id)}
                  disabled={isBusy}
                  title="Riprova arricchimento web"
                  className="flex items-center justify-center gap-1.5 rounded-full border border-white/10 bg-[#0E0A16] px-3 py-2 text-xs font-semibold text-[#B8A9C9] transition hover:text-[#F6EFE4] hover:bg-white/5 disabled:opacity-50"
                >
                  <RotateCw
                    className={`h-3.5 w-3.5 ${
                      retryingId === draft.id ? 'animate-spin' : ''
                    }`}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => handleReject(draft.id)}
                  disabled={isBusy}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 rounded-full border border-white/10 bg-[#0E0A16] px-4 py-2 text-xs font-semibold text-red-300 transition hover:bg-white/5 disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" /> Scarta
                </button>

                <button
                  type="button"
                  onClick={() => handleApprove(draft.id)}
                  disabled={isBusy || status.tone !== 'complete' || draft.fonte_dettagli?.some((d:any)=>d.promuovibile===false)}
                  title={status.tone !== 'complete' ? 'Approvazione bloccata: piramide non completa' : 'Approva'}
                  style={{ backgroundColor: aura.primary }}
                  className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 rounded-full px-5 py-2 text-xs font-bold text-[#08060C] transition hover:opacity-90 disabled:opacity-50"
                >
                  {actioningId === draft.id ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  Approva
                </button>
              </div>
            </div>

            {isStudioOpen && (
              <div
                style={{ borderColor: `${aura.primary}45` }}
                className="rounded-2xl border bg-[#0E0A16] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span
                    style={{ color: aura.primary }}
                    className="font-mono text-[10px] uppercase tracking-widest font-bold"
                  >
                    Studio Flacone — {draft.nome}
                  </span>
                  <button
                    type="button"
                    onClick={closeBottleStudio}
                    className="font-mono text-[10px] text-[#B8A9C9] hover:text-white"
                  >
                    Chiudi
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    className="flex items-center justify-center gap-2 rounded-xl border bg-[#161024] px-3.5 py-2.5 text-xs font-semibold text-[#F6EFE4] hover:border-white/40 transition"
                  >
                    <Camera className="h-4 w-4" />
                    <span>Carica foto flacone</span>
                  </button>

                  <div className="flex gap-1.5">
                    <div className="relative flex-1">
                      <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#B8A9C9]" />
                      <input
                        type="url"
                        value={bottleUrlInput}
                        onChange={(e) => setBottleUrlInput(e.target.value)}
                        placeholder="Incolla link immagine..."
                        style={{ borderColor: `${aura.primary}40` }}
                        className="w-full rounded-xl border bg-[#161024] pl-8 pr-2.5 py-2 text-xs text-[#F6EFE4] placeholder:text-[#B8A9C9]/45 focus:outline-none"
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
                    <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                      <Sliders className="h-3.5 w-3.5 text-[#B8A9C9]" />
                      <span className="font-mono text-[10px] uppercase text-[#B8A9C9]">
                        Sensibilità sfondo: {tolerance}
                      </span>
                      <input
                        type="range"
                        min={12}
                        max={75}
                        value={tolerance}
                        onChange={(e) => setTolerance(Number(e.target.value))}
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
                          onClick={() => handleSaveBottleToDraft(draft)}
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
  );
}
