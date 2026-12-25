// components/UltranicchiaImporter.tsx
'use client';

import React, { useRef, useState } from 'react';
import { Search, RefreshCw, Square, SquareCheck, Layers, X } from 'lucide-react';
import { apiFetch } from '@/lib/api-fetch';
import { useAura } from '@/components/AuraProvider';
import { useToast } from '@/components/Toast';

type BrandCandidate = { nome: string; concentrazione: string | null; selected: boolean; fonte_url?: string | null; officialHost?: string | null; sourceHost?: string | null; sourceType?: string; sourceLabel?: string; fonti?: Array<{url:string;host?:string;tipo?:string;label?:string}>; conflitti?: string[]; evidenza?: string; identityOnly?: boolean; note?: string | null; note_testa?: string | null; note_cuore?: string | null; note_fondo?: string | null; note_originali?: {testa:string|null;cuore:string|null;fondo:string|null;lineari:string|null}; noteStato?: string; perfumes_id?: number };

type SavedRecord = {
  id: string;
  nome: string;
};

type ImportProgress = {
  current: number;
  total: number;
  succeeded: number;
  failed: number;
  activeLabel: string;
  stopping: boolean;
};

const CONCURRENCY = 2;
const PER_ITEM_TIMEOUT_MS = 25000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timeout richiesta')), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function parseJsonSafe(res: Response) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    if (res.status === 504) {
      throw new Error('Il server ha impiegato troppo tempo (Timeout). Riprova tra poco.');
    }
    throw new Error(`Errore del server (HTTP ${res.status}). Verifica la rotta API.`);
  }
}

export default function UltranicchiaImporter({
  onImportComplete,
}: {
  onImportComplete: () => void;
}) {
  const { aura } = useAura();
  const { showToast } = useToast();

  const [brandQuery, setBrandQuery] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [officialHost, setOfficialHost] = useState('');
  const [limits, setLimits] = useState<string[]>([]);
  const [excludedCount, setExcludedCount] = useState(0);
  const [resolvedBrand, setResolvedBrand] = useState('');
  const [brandCandidates, setBrandCandidates] = useState<BrandCandidate[]>([]);
  const [searchingBrand, setSearchingBrand] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const stopRequestedRef = useRef(false);

  async function handleSearchBrand() {
    if (!brandQuery.trim() && !sourceUrl.trim()) return;
    setSearchingBrand(true);
    setBrandCandidates([]);
    setResolvedBrand('');

    try {
      const res = await apiFetch('/api/ultranicchia/import-brand', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand: brandQuery.trim() || sourceUrl.trim(), sourceUrl: sourceUrl.trim() }),
      });

      const data = await parseJsonSafe(res);
      if (!res.ok) throw new Error(data?.error || 'Errore durante la ricerca.');

      const mapped = (data.candidates || []).map((c: any) => ({ ...c, selected: true }));
      setResolvedBrand(data.brand || brandQuery.trim());
      setOfficialHost(data.officialHost || data.candidates?.[0]?.officialHost || '');
      setLimits(Array.isArray(data.limits) ? data.limits.slice(0, 2) : []);
      setExcludedCount(Array.isArray(data.excluded) ? data.excluded.length : 0);
      setBrandCandidates(mapped);

      if (mapped.length === 0) showToast('Nessun profumo trovato online.', 'error');
    } catch (err: any) {
      showToast(err.message || 'Errore durante la ricerca.', 'error');
    } finally {
      setSearchingBrand(false);
    }
  }

  function handleStopImport() {
    stopRequestedRef.current = true;
    setImportProgress((prev) => (prev ? { ...prev, stopping: true } : prev));
  }

  async function handleImportBrand() {
    const selected = brandCandidates.filter((c) => c.selected);
    if (selected.length === 0) return showToast('Seleziona almeno un profumo.', 'error');

    const brandToSave = resolvedBrand || brandQuery.trim();
    stopRequestedRef.current = false;
    setImportProgress({
      current: 0,
      total: selected.length,
      succeeded: 0,
      failed: 0,
      activeLabel: 'Salvataggio bozze...',
      stopping: false,
    });

    try {
      const saveRes = await apiFetch('/api/ultranicchia/save-candidates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand: brandToSave, officialHost, candidates: selected.map((c) => ({ ...c, redirectVerificato: true })) }),
      });

      const saveData = await parseJsonSafe(saveRes);
      if (!saveRes.ok) throw new Error(saveData?.error || (Array.isArray(saveData?.skipped) && saveData.skipped.length ? `Nessuna scheda salvata: ${saveData.skipped.map((s:any)=>`${s.nome}: ${s.motivo}`).join('; ')}` : 'Errore durante il salvataggio.'));

      const records: SavedRecord[] = Array.isArray(saveData.records)
        ? saveData.records.filter((r: any) => r && typeof r.id === 'string')
        : [];

      if (records.length === 0) {
        showToast(
          saveData.message || 'Tutte le fragranze selezionate sono già presenti in archivio.'
        );
        setImportProgress(null);
        return;
      }

      setImportProgress({
        current: 0,
        total: records.length,
        succeeded: 0,
        failed: 0,
        activeLabel: records[0].nome,
        stopping: false,
      });

      let nextIndex = 0;
      let completed = 0;
      let succeeded = 0;
      let failed = 0;

      const workerCount = Math.min(CONCURRENCY, records.length);

      const runWorker = async () => {
        while (!stopRequestedRef.current) {
          const currentIdx = nextIndex++;
          if (currentIdx >= records.length) break;

          const rec = records[currentIdx];
          setImportProgress((prev) => (prev ? { ...prev, activeLabel: rec.nome } : prev));

          try {
            const enrichRes = await withTimeout(
              apiFetch('/api/ultranicchia/enrich', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stagingId: rec.id }),
              }),
              PER_ITEM_TIMEOUT_MS
            );

            const enrichData = await parseJsonSafe(enrichRes);
            if (enrichRes.ok && enrichData?.updated !== false) {
              succeeded++;
            } else {
              failed++;
            }
          } catch {
            failed++;
          } finally {
            completed++;
            setImportProgress((prev) =>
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

          if (!stopRequestedRef.current && nextIndex < records.length) {
            await new Promise((r) => setTimeout(r, 250));
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

      const skippedNote =
        Array.isArray(saveData.skipped) && saveData.skipped.length ? ` · ${saveData.skipped.length} saltati (${saveData.skipped.map((s:any)=>s.motivo).join('; ')})` : '';
      const failedNote = failed > 0 ? ` · ${failed} da completare nelle Bozze` : '';

      if (stopRequestedRef.current) {
        showToast(
          `Importazione interrotta: ${completed}/${records.length} elaborati (${succeeded} ok${failedNote}).`
        );
      } else {
        showToast(
          `Importazione completata: ${succeeded}/${records.length} arricchiti${failedNote}${skippedNote}.`
        );
      }

      setBrandQuery('');
      setSourceUrl('');
      setOfficialHost('');
      setExcludedCount(0);
      setResolvedBrand('');
      setBrandCandidates([]);
      setImportProgress(null);
      onImportComplete();
    } catch (err: any) {
      showToast(err.message || 'Errore durante importazione.', 'error');
      setImportProgress(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row gap-3">
        <input
          type="text"
          value={brandQuery}
          onChange={(e) => setBrandQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !searchingBrand && !importProgress) {
              e.preventDefault();
              void handleSearchBrand();
            }
          }}
          placeholder="Nome brand"
          className="flex-1 rounded-[16px] border border-white/10 bg-[#0E0A16] px-4 py-3 text-sm text-[#F6EFE4] focus:outline-none"
          disabled={!!importProgress}
        />
        <input
          type="url"
          value={sourceUrl}
          onChange={(e) => setSourceUrl(e.target.value)}
          placeholder="Link casa, negozio o collezione (facoltativo)"
          className="flex-1 rounded-[16px] border border-white/10 bg-[#0E0A16] px-4 py-3 text-sm text-[#F6EFE4] focus:outline-none"
          disabled={!!importProgress}
        />
        <button
          type="button"
          onClick={handleSearchBrand}
          disabled={searchingBrand || (!brandQuery.trim() && !sourceUrl.trim()) || !!importProgress}
          style={{ backgroundColor: aura.primary }}
          className="flex items-center justify-center gap-2 rounded-[16px] px-6 py-3 text-xs font-bold text-[#08060C] transition disabled:opacity-40"
        >
          {searchingBrand ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <Search className="h-4 w-4" />
          )}
          <span>{searchingBrand ? 'Ricerca...' : 'Cerca Brand'}</span>
        </button>
      </div>

      {brandCandidates.length > 0 && (
        <div className="rounded-[20px] border border-white/10 bg-[#0E0A16] p-4 space-y-3 mt-4">
          <div className="flex items-center justify-between pb-2 border-b border-white/10">
            <span className="text-xs font-semibold text-[#F6EFE4]">
              {resolvedBrand ? `${resolvedBrand} · ` : ''}{brandCandidates.length} profumi{excludedCount ? ` · ${excludedCount} esclusi` : ''}
            </span>
            <button
              type="button"
              disabled={!!importProgress}
              onClick={() =>
                setBrandCandidates((prev) => {
                  const allSelected = prev.every((x) => x.selected);
                  return prev.map((c) => ({ ...c, selected: !allSelected }));
                })
              }
              className="text-[10px] text-[#B8A9C9] hover:text-white disabled:opacity-40"
            >
              {brandCandidates.every((x) => x.selected) ? 'Deseleziona tutti' : 'Seleziona tutti'}
            </button>
          </div>
          {limits.length > 0 && <p className="text-[11px] text-[#B8A9C9]">Fonte parziale: alcuni profumi potrebbero mancare.</p>}

          <ul className="max-h-60 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
            {brandCandidates.map((c, idx) => (
              <li key={`${c.nome}-${idx}`}>
                <label className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={c.selected}
                    disabled={!!importProgress}
                    onChange={() =>
                      setBrandCandidates((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, selected: !item.selected } : item
                        )
                      )
                    }
                    className="hidden"
                  />
                  {c.selected ? (
                    <SquareCheck
                      style={{ color: aura.primary }}
                      className="h-5 w-5 shrink-0"
                    />
                  ) : (
                    <Square className="h-5 w-5 shrink-0 text-[#B8A9C9]" />
                  )}
                  <span className="flex-1">
                    <span className="block text-sm text-[#F6EFE4]">{c.nome}</span>
                    {(c.note_testa||c.note_cuore||c.note_fondo||c.note) ? (
                      <span className="block text-[12px] leading-relaxed text-[#F6EFE4]">
                        {c.note_testa&&<span className="block">Testa: {c.note_testa}</span>}
                        {c.note_cuore&&<span className="block">Cuore: {c.note_cuore}</span>}
                        {c.note_fondo&&<span className="block">Fondo: {c.note_fondo}</span>}
                        {c.note&&<span className="block">Note: {c.note}</span>}
                        {(c.note_originali?.testa||c.note_originali?.cuore||c.note_originali?.fondo||c.note_originali?.lineari)&&(
                          <span className="block text-[11px] text-[#B8A9C9]/80">Originale: {[c.note_originali?.testa,c.note_originali?.cuore,c.note_originali?.fondo,c.note_originali?.lineari].filter(Boolean).join(' · ')}</span>
                        )}
                      </span>
                    ) : (
                      <span className="block text-[12px] font-semibold text-amber-200">Note mancanti — da verificare</span>
                    )}
                    <span className="block text-[11px] text-[#B8A9C9]">{c.identityOnly ? 'Da completare' : 'Note dichiarate'} · {c.sourceType === 'casa' ? 'Casa' : c.sourceType === 'rivenditore' ? 'Negozio' : c.sourceType === 'riferimento' ? 'Riferimento' : 'Fonte da verificare'}{c.sourceHost || c.officialHost ? ` · ${c.sourceHost || c.officialHost}` : ''}{c.fonti && c.fonti.length > 1 ? ` · ${c.fonti.length} fonti` : ''}{c.conflitti?.length ? ' · Da confermare' : ''}</span>
                  </span>
                  {c.concentrazione && (
                    <span className="shrink-0 text-right font-mono text-[10px] text-[#B8A9C9]">
                      {c.concentrazione}
                    </span>
                  )}
                </label>
              </li>
            ))}
          </ul>

          {importProgress && (
            <div className="pt-3 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-[#B8A9C9] font-mono">
                <span className="truncate">
                  {importProgress.stopping
                    ? 'Arresto in corso...'
                    : `Elaborazione: ${importProgress.activeLabel}`}
                </span>
                <span className="shrink-0">
                  {importProgress.current} / {importProgress.total}
                  {importProgress.failed > 0 ? ` (${importProgress.failed} da rivedere)` : ''}
                </span>
              </div>
              <div className="h-2 w-full bg-[#1E1428] rounded-full overflow-hidden">
                <div
                  className="h-full transition-all duration-300"
                  style={{
                    width: `${
                      importProgress.total > 0
                        ? (importProgress.current / importProgress.total) * 100
                        : 0
                    }%`,
                    backgroundColor: aura.primary,
                  }}
                />
              </div>
            </div>
          )}

          <div className="flex gap-2 mt-2">
            <button
              type="button"
              onClick={handleImportBrand}
              disabled={!!importProgress || !brandCandidates.some((c) => c.selected)}
              style={{ backgroundColor: aura.primary }}
              className="flex-1 flex items-center justify-center gap-2 rounded-[16px] py-3 text-xs font-bold text-[#08060C] transition disabled:opacity-40"
            >
              <Layers className="h-4 w-4" />
              <span>
                {importProgress
                  ? `Importazione (${importProgress.current}/${importProgress.total})...`
                  : `Importa ${brandCandidates.filter((c) => c.selected).length} profumi`}
              </span>
            </button>

            {importProgress && (
              <button
                type="button"
                onClick={handleStopImport}
                disabled={importProgress.stopping}
                className="flex items-center justify-center gap-1.5 rounded-[16px] border border-red-400/30 bg-[#161024] px-4 py-3 text-xs font-semibold text-red-300 transition hover:bg-red-500/10 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
                <span>Ferma</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
