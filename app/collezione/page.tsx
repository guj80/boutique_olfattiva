'use client';

import React, { useEffect, useState, useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  Search,
  SlidersHorizontal,
  Plus,
  Compass,
  Library,
  Sparkles,
  RefreshCw,
  Check,
  Eye,
  FlaskConical,
  Layers,
  CloudUpload,
  ClipboardList,
  Archive,
  History,
} from 'lucide-react';
import {
  supabase,
  Profumo,
  PURE_FAMILIES,
  isCollezioneProfumo,
  isRadarProfumo,
} from '@/lib/supabase';
import { normalizeFamily } from '@/lib/families';
import { searchCollection, noteFacets } from '@/lib/potenziamenti.mjs';
import { suggestNotes } from '@/lib/dictionary';
import { apiFetch } from '@/lib/api-fetch';
import { PageHeader } from '@/components/Logo';
import { BottlePedestal } from '@/components/BottleImage';
import { ProfumoDetailModal } from '@/components/ProfumoDetailModal';
import { resolveAura, useAura, SECTION_THEMES } from '@/components/AuraProvider';
import { useToast } from '@/components/Toast';
import {
  collectProposals,
  ownedListForPrompt,
  makeScoutPairKey,
  type ScoutMode,
  type ScoutProposal,
} from '@/lib/scout-logic';
import UltranicchiaImporter from '@/components/UltranicchiaImporter';
import UltranicchiaDrafts from '@/components/UltranicchiaDrafts';
import UltranicchiaArchive from '@/components/UltranicchiaArchive';

interface ScoutHistoryEntry {
  id: string;
  label: string;
  mode: ScoutMode;
  resolvedFamily: string | null;
  proposals: ScoutProposal[];
}

const SCOUT_HISTORY_KEY = 'atelier_lg_scout_history_v1';
const ROMAN_NUMERALS = ['I', 'II', 'III'];

export default function CollezionePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const vistaParam = searchParams.get('vista');

  const [activeTab, setActiveTab] = useState<'collezione' | 'radar'>(
    vistaParam === 'radar' ? 'radar' : 'collezione'
  );

  const [radarSubTab, setRadarSubTab] = useState<
    'scout' | 'import' | 'bozze' | 'archivio'
  >('scout');

  const [profumi, setProfumi] = useState<Profumo[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFamily, setSelectedFamily] = useState('Tutte');
  const [selectedBrand, setSelectedBrand] = useState('Tutti');
  const [noteLayer, setNoteLayer] = useState<'qualsiasi' | 'testa' | 'cuore' | 'fondo'>('qualsiasi');
  const [noteFilter, setNoteFilter] = useState<Record<string, 1 | 2>>({});
  const [selectedStagione, setSelectedStagione] = useState('');
  const [minStelle, setMinStelle] = useState(0);
  const [soloComplete, setSoloComplete] = useState(false);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  const [scoutMode, setScoutMode] = useState<ScoutMode>('trittico');
  const [scoutFamily, setScoutFamily] = useState('Qualsiasi');
  const [lastResolvedFamily, setLastResolvedFamily] = useState<string | null>(null);
  const [includeNotes, setIncludeNotes] = useState<string[]>([]);
  const [currentIncludeInput, setCurrentIncludeInput] = useState('');
  const [includeFocused, setIncludeFocused] = useState(false);
  const [excludeNotes, setExcludeNotes] = useState<string[]>([]);
  const [currentExcludeInput, setCurrentExcludeInput] = useState('');
  const [excludeFocused, setExcludeFocused] = useState(false);
  const [scoutResults, setScoutResults] = useState<ScoutProposal[]>([]); const [scoutNotice, setScoutNotice] = useState<string | null>(null); const [catalogQuality, setCatalogQuality] = useState<any>(null);
  const [activeScoutIdx, setActiveScoutIdx] = useState<number>(0);
  const [scoutHistory, setScoutHistory] = useState<ScoutHistoryEntry[]>([]);
  const [seenScoutKeys, setSeenScoutKeys] = useState<string[]>([]);
  const [scoutingLoading, setScoutingLoading] = useState(false);
  const [savingScoutKey, setSavingScoutKey] = useState<string | null>(null);

  const [selectedProfumo, setSelectedProfumo] = useState<Profumo | null>(null);

  const { aura, setAuraFromProfumo, setCustomAura } = useAura();
  const { showToast } = useToast();

  const includeSuggestions = useMemo(
    () =>
      suggestNotes(currentIncludeInput).filter(
        (s) => !includeNotes.some((n) => n.toLowerCase() === s.toLowerCase())
      ),
    [currentIncludeInput, includeNotes]
  );

  const excludeSuggestions = useMemo(
    () =>
      suggestNotes(currentExcludeInput).filter(
        (s) => !excludeNotes.some((n) => n.toLowerCase() === s.toLowerCase())
      ),
    [currentExcludeInput, excludeNotes]
  );

  useEffect(() => {
    const isRadar = vistaParam === 'radar';
    setActiveTab(isRadar ? 'radar' : 'collezione');
    setCustomAura(isRadar ? SECTION_THEMES.radar : SECTION_THEMES.collezione);
  }, [vistaParam, setCustomAura]);

  useEffect(() => {
    fetchProfumi(); apiFetch('/api/catalogo/qualita').then((r) => r.json()).then((d) => setCatalogQuality(d.catalogo || null)).catch(() => setCatalogQuality(null));
  }, []);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SCOUT_HISTORY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setScoutHistory(parsed.slice(0, 3));
      }
    } catch {
      // ignora storage non leggibile
    }
  }, []);

  function pushScoutHistory(entry: ScoutHistoryEntry) {
    setScoutHistory((prev) => {
      const next = [entry, ...prev.filter((h) => h.label !== entry.label)].slice(0, 3);
      try {
        window.localStorage.setItem(SCOUT_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // ignora quota storage
      }
      return next;
    });
  }

  async function fetchProfumi() {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('profumi')
        .select('*')
        .order('nome', { ascending: true });
      if (error) throw error;
      setProfumi((data || []) as Profumo[]);
    } catch {
      showToast('Impossibile caricare la collezione.', 'error');
    } finally {
      setLoading(false);
    }
  }

  function addIncludeNote(rawVal: string) {
    const val = rawVal.trim();
    if (!val) return;
    if (!includeNotes.some((n) => n.toLowerCase() === val.toLowerCase())) {
      setIncludeNotes((prev) => [...prev, val]);
    }
    setCurrentIncludeInput('');
  }

  function addExcludeNote(rawVal: string) {
    const val = rawVal.trim();
    if (!val) return;
    if (!excludeNotes.some((n) => n.toLowerCase() === val.toLowerCase())) {
      setExcludeNotes((prev) => [...prev, val]);
    }
    setCurrentExcludeInput('');
  }

  async function handleRunScout() {
    setScoutingLoading(true);
    setScoutResults([]);
    setActiveScoutIdx(0);
    setIncludeFocused(false);
    setExcludeFocused(false);
    try {
      const pendingInclude = currentIncludeInput.trim();
      const effectiveInclude =
        pendingInclude &&
        !includeNotes.some((n) => n.toLowerCase() === pendingInclude.toLowerCase())
          ? [...includeNotes, pendingInclude]
          : includeNotes;
      if (pendingInclude) {
        setIncludeNotes(effectiveInclude);
        setCurrentIncludeInput('');
      }

      const pendingExclude = currentExcludeInput.trim();
      const effectiveExclude =
        pendingExclude &&
        !excludeNotes.some((n) => n.toLowerCase() === pendingExclude.toLowerCase())
          ? [...excludeNotes, pendingExclude]
          : excludeNotes;
      if (pendingExclude) {
        setExcludeNotes(effectiveExclude);
        setCurrentExcludeInput('');
      }

      const ownedKeys = ownedListForPrompt(profumi);
      const response = await collectProposals(
        {
          mode: scoutMode,
          scoutFamily,
          lastFamily: lastResolvedFamily,
          includeNotes: effectiveInclude,
          excludeNotes: effectiveExclude,
        },
        ownedKeys,
        seenScoutKeys
      );

      setScoutResults(response.proposals); setScoutNotice(response.avviso || (response.qualita ? `Schede complete: ${response.qualita.eleggibili}/${response.qualita.candidati} candidati; esclusi incompleti ${response.qualita.esclusi_scheda_incompleta ?? 0}.` : null));
      setActiveScoutIdx(0);
      if (response.resolvedFamily) setLastResolvedFamily(response.resolvedFamily);

      if (response.proposals.length > 0) {
        const newKeys = response.proposals.map((p) => makeScoutPairKey(p.brand, p.nome));
        setSeenScoutKeys((prev) => Array.from(new Set([...prev, ...newKeys])).slice(-60));

        const labelParts = [
          scoutMode === 'ultranicchia' ? 'Ultra-Nicchia' : null,
          response.resolvedFamily || (scoutFamily !== 'Qualsiasi' ? scoutFamily : null),
          effectiveInclude.length > 0 ? effectiveInclude.slice(0, 2).join(', ') : null,
        ].filter(Boolean);

        pushScoutHistory({
          id: `${Date.now()}`,
          label: labelParts.join(' · ') || 'Selezione libera',
          mode: scoutMode,
          resolvedFamily: response.resolvedFamily,
          proposals: response.proposals,
        });
      } else {
        showToast('Nessuna creazione trovata con questi filtri esatti.', 'error');
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Errore durante la ricerca.', 'error');
    } finally {
      setScoutingLoading(false);
    }
  }

  function handleRestoreHistory(entry: ScoutHistoryEntry) {
    setScoutMode(entry.mode);
    setScoutResults(entry.proposals);
    setActiveScoutIdx(0);
    setLastResolvedFamily(entry.resolvedFamily);
  }

  async function handleSaveScoutToRadar(item: ScoutProposal) {
    const pairKey = makeScoutPairKey(item.brand, item.nome);
    if (profumi.some((p) => makeScoutPairKey(p.brand, p.nome) === pairKey)) {
      showToast(`${item.brand} — ${item.nome} è già in archivio.`, 'error');
      return;
    }

    setSavingScoutKey(pairKey);
    try {
      let enriched: Record<string, any> = {};
      if (item.fonte !== 'ultranicchia') {
        try {
          const extractRes = await apiFetch('/api/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              brand: item.brand,
              nome: item.nome,
              concentration: item.concentrazione || '',
              queryName: `${item.brand} ${item.nome}`,
              fromCatalogPick: true,
            }),
          });
          if (extractRes.ok) {
            const extData = await extractRes.json();
            if (extData && !extData.error) enriched = extData;
          }
        } catch {}
      }

      const noteTesta = enriched.note_testa || item.note_testa || null;
      const noteCuore = enriched.note_cuore || item.note_cuore || null;
      const noteFondo = enriched.note_fondo || item.note_fondo || null;
      const unifiedNotes =
        enriched.note_olfattive ||
        [noteTesta, noteCuore, noteFondo].filter(Boolean).join(', ') ||
        null;

      const payload = {
        brand: enriched.brand || item.brand,
        nome: enriched.nome || item.nome,
        concentrazione: enriched.concentrazione || item.concentrazione || null,
        famiglia_olfattiva:
          enriched.famiglia_olfattiva || item.famiglia_olfattiva
            ? normalizeFamily(enriched.famiglia_olfattiva || item.famiglia_olfattiva)
            : null,
        naso: enriched.naso || item.naso || null,
        anno_lancio: enriched.anno_lancio ? Number(enriched.anno_lancio) || null : null,
        note_testa: noteTesta,
        note_cuore: noteCuore,
        note_fondo: noteFondo,
        note_olfattive: unifiedNotes,
        prezzo_stimato_euro: enriched.prezzo_stimato_euro || null,
        formato_ml: enriched.formato_ml ? Number(enriched.formato_ml) || null : null,
        stagione_ideale: null,
        occasione_ideale: null,
        voto_longevita: null,
        voto_scia: null,
        voto_proiezione: null,
        voto_complessita: null,
        valutazione_stelle: null,
        url_foto_vetrina:
          (typeof enriched.url_foto_vetrina === 'string' &&
          enriched.url_foto_vetrina.startsWith('http')
            ? enriched.url_foto_vetrina
            : null) ||
          item.url_foto_vetrina ||
          null,
        stato: 'radar',
      };

      const { data, error } = await supabase
        .from('profumi')
        .insert([payload])
        .select()
        .single();
      if (error) throw error;

      setProfumi((prev) => [...prev, data as Profumo]);
      setScoutResults((prev) => {
        const next = prev.filter((r) => makeScoutPairKey(r.brand, r.nome) !== pairKey);
        setActiveScoutIdx((idx) => Math.min(idx, Math.max(0, next.length - 1)));
        return next;
      });
      showToast(`${payload.nome} importato nel Radar.`);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Errore salvataggio.', 'error');
    } finally {
      setSavingScoutKey(null);
    }
  }

  function handlePreviewScoutItem(item: ScoutProposal) {
    const tempProfumo = {
      id: `preview-${Date.now()}`,
      brand: item.brand || 'Maison',
      nome: item.nome || 'Creazione',
      concentrazione: item.concentrazione || null,
      famiglia_olfattiva: item.famiglia_olfattiva || null,
      naso: item.naso || null,
      note_testa: item.note_testa || null,
      note_cuore: item.note_cuore || null,
      note_fondo: item.note_fondo || null,
      url_foto_vetrina: item.url_foto_vetrina || null,
      stato: 'radar',
    } as unknown as Profumo;
    setSelectedProfumo(tempProfumo);
    setAuraFromProfumo(tempProfumo);
  }

  const brands = useMemo(() => {
    const set = new Set(profumi.map((p) => p.brand).filter(Boolean));
    return ['Tutti', ...Array.from(set)];
  }, [profumi]);

  // Ricerca vera: piramide, accordi, note personali, stagione, occasione
  // (prima solo nome/brand/note_olfattive). Logica pura in lib/potenziamenti.mjs.
  const noteFacetList = useMemo(() => noteFacets(profumi.filter((p) => activeTab === 'radar' ? isRadarProfumo(p) : isCollezioneProfumo(p))).slice(0, 14), [profumi, activeTab]);
  const filteredProfumi = useMemo(() => {
    const inTab = profumi.filter((p) =>
      activeTab === 'radar' ? isRadarProfumo(p) : isCollezioneProfumo(p)
    );
    return searchCollection(inTab, {
      q: searchQuery,
      includeNotes: Object.keys(noteFilter).filter((n) => noteFilter[n] === 1),
      excludeNotes: Object.keys(noteFilter).filter((n) => noteFilter[n] === 2),
      layer: noteLayer,
      stagione: selectedStagione,
      minStelle,
      soloComplete,
      sort: 'originale', // nessun riordino rispetto a oggi senza prova di Luca
    })
      .map((hit) => hit.profumo as Profumo)
      .filter(
        (p) =>
          (selectedFamily === 'Tutte' ||
            normalizeFamily(p.famiglia_olfattiva) === selectedFamily ||
            p.famiglia_olfattiva === selectedFamily) &&
          (selectedBrand === 'Tutti' || p.brand === selectedBrand)
      );
  }, [profumi, activeTab, searchQuery, selectedFamily, selectedBrand, noteFilter, noteLayer, selectedStagione, minStelle, soloComplete]);

  const activeFiltersCount =
    (selectedFamily !== 'Tutte' ? 1 : 0) +
    (selectedBrand !== 'Tutti' ? 1 : 0) +
    Object.keys(noteFilter).length +
    (noteLayer !== 'qualsiasi' ? 1 : 0) +
    (selectedStagione ? 1 : 0) +
    (minStelle ? 1 : 0) +
    (soloComplete ? 1 : 0);
  const pageTitle = activeTab === 'radar' ? 'Testing Radar' : 'La mia Collezione';
  const tabCount = profumi.filter(
    activeTab === 'radar' ? isRadarProfumo : isCollezioneProfumo
  ).length;

  const headerRightActions = (
    <div className="flex items-center gap-2.5">
      <div
        style={{ borderColor: `${aura.primary}40` }}
        className="flex rounded-full bg-[#0E0A16] p-1 border"
      >
        <button
          type="button"
          onClick={() => {
            setActiveTab('collezione');
            setCustomAura(SECTION_THEMES.collezione);
            router.push('/collezione');
          }}
          style={
            activeTab === 'collezione'
              ? { backgroundColor: SECTION_THEMES.collezione.primary }
              : undefined
          }
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            activeTab === 'collezione'
              ? 'text-[#08060C] font-bold'
              : 'text-[#B8A9C9] hover:text-[#F6EFE4]'
          }`}
        >
          <Library className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Collezione</span> (
          {profumi.filter(isCollezioneProfumo).length})
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('radar');
            setCustomAura(SECTION_THEMES.radar);
            router.push('/collezione?vista=radar');
          }}
          style={
            activeTab === 'radar'
              ? { backgroundColor: SECTION_THEMES.radar.primary }
              : undefined
          }
          className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
            activeTab === 'radar'
              ? 'text-[#08060C] font-bold'
              : 'text-[#B8A9C9] hover:text-[#F6EFE4]'
          }`}
        >
          <Compass className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Radar</span> (
          {profumi.filter(isRadarProfumo).length})
        </button>
      </div>
      <Link
        href="/scanner"
        title="Acquisisci"
        style={{ backgroundColor: aura.primary }}
        className="flex h-10 w-10 items-center justify-center rounded-full text-[#08060C] transition hover:opacity-90 shadow-lg"
      >
        <Plus className="h-4 w-4 stroke-[2.5]" />
      </Link>
    </div>
  );

  return (
    <main className="mx-auto w-full max-w-6xl px-4 sm:px-8 py-8 pb-36 space-y-8">
      <PageHeader
        title={pageTitle}
        subtitle={activeTab === 'radar' ? 'Esplorazione' : 'Archivio'}
        variant="compact"
        rightSlot={headerRightActions}
        count={loading ? undefined : tabCount}
      />

      {activeTab === 'radar' && (
        <div className="space-y-6">
          {/* BARRA DI NAVIGAZIONE INTERNA AL RADAR (4 TAB) */}
          <div className="flex justify-center border-b border-white/10 pb-2 mb-4">
            <div
              style={{ borderColor: `${aura.primary}40` }}
              className="grid grid-cols-4 sm:flex rounded-full bg-[#0E0A16] p-1 border shadow-lg w-full sm:w-auto"
            >
              <button
                type="button"
                onClick={() => setRadarSubTab('scout')}
                style={radarSubTab === 'scout' ? { backgroundColor: aura.primary } : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-full px-3 sm:px-5 py-2 text-xs font-semibold transition ${
                  radarSubTab === 'scout'
                    ? 'text-[#08060C] font-bold'
                    : 'text-[#B8A9C9] hover:text-[#F6EFE4]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span>Esplora</span>
              </button>
              <button
                type="button"
                onClick={() => setRadarSubTab('import')}
                style={radarSubTab === 'import' ? { backgroundColor: aura.primary } : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-full px-3 sm:px-5 py-2 text-xs font-semibold transition ${
                  radarSubTab === 'import'
                    ? 'text-[#08060C] font-bold'
                    : 'text-[#B8A9C9] hover:text-[#F6EFE4]'
                }`}
              >
                <CloudUpload className="h-3.5 w-3.5 shrink-0" />
                <span>Importa</span>
              </button>
              <button
                type="button"
                onClick={() => setRadarSubTab('bozze')}
                style={radarSubTab === 'bozze' ? { backgroundColor: aura.primary } : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-full px-3 sm:px-5 py-2 text-xs font-semibold transition ${
                  radarSubTab === 'bozze'
                    ? 'text-[#08060C] font-bold'
                    : 'text-[#B8A9C9] hover:text-[#F6EFE4]'
                }`}
              >
                <ClipboardList className="h-3.5 w-3.5 shrink-0" />
                <span>Bozze</span>
              </button>
              <button
                type="button"
                onClick={() => setRadarSubTab('archivio')}
                style={radarSubTab === 'archivio' ? { backgroundColor: aura.primary } : undefined}
                className={`flex items-center justify-center gap-1.5 rounded-full px-3 sm:px-5 py-2 text-xs font-semibold transition ${
                  radarSubTab === 'archivio'
                    ? 'text-[#08060C] font-bold'
                    : 'text-[#B8A9C9] hover:text-[#F6EFE4]'
                }`}
              >
                <Archive className="h-3.5 w-3.5 shrink-0" />
                <span>Archivio</span>
              </button>
            </div>
          </div>

          {radarSubTab === 'scout' && (
            <section
              style={{ borderColor: `${aura.primary}50` }}
              className="rounded-[28px] border bg-[#0E0A16] p-6 sm:p-7 shadow-2xl space-y-6"
            >
              <div
                style={{ borderColor: `${aura.primary}25` }}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4"
              >
                <div
                  style={{ borderColor: `${aura.primary}55` }}
                  className="inline-flex items-center gap-2 rounded-md bg-[#161024] border px-3 py-1 w-fit"
                >
                  {scoutMode === 'ultranicchia' ? (
                    <FlaskConical style={{ color: aura.primary }} className="h-4 w-4" />
                  ) : (
                    <Sparkles style={{ color: aura.primary }} className="h-4 w-4" />
                  )}
                  <span
                    style={{ color: aura.primary }}
                    className="font-mono text-xs uppercase tracking-[0.2em] font-bold"
                  >
                    {scoutMode === 'ultranicchia' ? 'Ultra-Nicchia' : 'Il Trittico'}
                  </span>
                </div>
                <div
                  style={{ borderColor: `${aura.primary}35` }}
                  className="flex rounded-full bg-[#161024] p-1 border w-fit"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setScoutMode('trittico');
                      setScoutResults([]);
                    }}
                    style={scoutMode === 'trittico' ? { backgroundColor: aura.primary } : undefined}
                    className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-[11px] transition ${
                      scoutMode === 'trittico'
                        ? 'text-[#08060C] font-bold'
                        : 'text-[#B8A9C9] hover:text-white'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>Il Trittico</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScoutMode('ultranicchia');
                      setScoutResults([]);
                    }}
                    style={
                      scoutMode === 'ultranicchia' ? { backgroundColor: aura.primary } : undefined
                    }
                    className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-[11px] transition ${
                      scoutMode === 'ultranicchia'
                        ? 'text-[#08060C] font-bold'
                        : 'text-[#B8A9C9] hover:text-white'
                    }`}
                  >
                    <FlaskConical className="h-3.5 w-3.5" />
                    <span>Ultra-Nicchia</span>
                  </button>
                </div>
              </div>

              <p className="text-xs text-[#B8A9C9]">
                {scoutMode === 'ultranicchia'
                  ? 'Maison radicali e materie prime non convenzionali dal tuo archivio curato.'
                  : 'Tre interpretazioni della stessa direzione olfattiva: Designer · Nicchia · Artistico.'}</p>{scoutNotice && <p className="text-xs text-amber-200/90 mt-2">{scoutNotice}</p>}{catalogQuality && <p className="text-[11px] text-white/50 mt-1">Catalogo {catalogQuality.totale}: senza note {catalogQuality.senza_note}, senza famiglia {catalogQuality.senza_famiglia}, senza accordi {catalogQuality.senza_accordi}, eleggibili {catalogQuality.eleggibili_suggerimenti}, Sangue {catalogQuality.con_nota_sangue}, Neve {catalogQuality.con_nota_neve}.</p>}<p className="hidden">
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block font-mono text-[10px] uppercase text-[#B8A9C9] mb-1.5">
                    Famiglia Olfattiva
                  </label>
                  <select
                    value={scoutFamily}
                    onChange={(e) => setScoutFamily(e.target.value)}
                    style={{ borderColor: `${aura.primary}40` }}
                    className="w-full rounded-[14px] bg-[#161024] border p-3 text-[#F6EFE4] focus:outline-none"
                  >
                    <option value="Qualsiasi">Qualsiasi</option>
                    {PURE_FAMILIES.map((fam) => (
                      <option key={fam} value={fam}>
                        {fam}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative">
                  <label className="block font-mono text-[10px] uppercase text-[#B8A9C9] mb-1.5">
                    Note da Includere
                  </label>
                  <div className="flex gap-2 mb-2">
                    <input
                      type="text"
                      value={currentIncludeInput}
                      onFocus={() => setIncludeFocused(true)}
                      onBlur={() => setTimeout(() => setIncludeFocused(false), 160)}
                      onChange={(e) => {
                        setCurrentIncludeInput(e.target.value);
                        setIncludeFocused(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addIncludeNote(currentIncludeInput);
                        }
                      }}
                      placeholder="Es. Sangue, Neve..."
                      style={{ borderColor: `${aura.primary}40` }}
                      className="min-w-0 flex-1 rounded-[14px] bg-[#161024] border p-2.5 text-[#F6EFE4] placeholder:text-[#B8A9C9]/40 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => addIncludeNote(currentIncludeInput)}
                      style={{ backgroundColor: aura.primary }}
                      className="px-3.5 py-2 rounded-[14px] text-[#08060C] font-bold"
                    >
                      +
                    </button>
                  </div>
                  {includeFocused && includeSuggestions.length > 0 && (
                    <div
                      style={{ borderColor: `${aura.primary}50` }}
                      className="absolute left-0 right-11 top-[66px] z-30 rounded-[14px] border bg-[#0E0A16] py-1.5 shadow-2xl"
                    >
                      {includeSuggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onPointerDown={(e) => {
                            e.preventDefault();
                            addIncludeNote(sug);
                          }}
                          className="block w-full px-3.5 py-1.5 text-left text-xs text-[#F6EFE4] hover:bg-white/10 transition"
                        >
                          {sug}
                        </button>
                      ))}
                    </div>
                  )}
                  {includeNotes.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {includeNotes.map((note, idx) => (
                        <span
                          key={idx}
                          style={{ borderColor: `${aura.primary}40` }}
                          className="inline-flex items-center gap-1 rounded-full bg-[#161024] border px-2.5 py-0.5 font-mono text-[10px] text-emerald-300"
                        >
                          {note}
                          <button
                            type="button"
                            onClick={() =>
                              setIncludeNotes(includeNotes.filter((_, i) => i !== idx))
                            }
                            className="hover:text-white"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="relative">
                  <label className="block font-mono text-[10px] uppercase text-[#B8A9C9] mb-1.5">
                    Note da Escludere
                  </label>
                  <div className="flex gap-2 mb-2">
                    <input
                      type="text"
                      value={currentExcludeInput}
                      onFocus={() => setExcludeFocused(true)}
                      onBlur={() => setTimeout(() => setExcludeFocused(false), 160)}
                      onChange={(e) => {
                        setCurrentExcludeInput(e.target.value);
                        setExcludeFocused(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addExcludeNote(currentExcludeInput);
                        }
                      }}
                      placeholder="Es. Vaniglia..."
                      style={{ borderColor: `${aura.primary}40` }}
                      className="min-w-0 flex-1 rounded-[14px] bg-[#161024] border p-2.5 text-[#F6EFE4] placeholder:text-[#B8A9C9]/40 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => addExcludeNote(currentExcludeInput)}
                      style={{ backgroundColor: aura.primary }}
                      className="px-3.5 py-2 rounded-[14px] text-[#08060C] font-bold"
                    >
                      +
                    </button>
                  </div>
                  {excludeFocused && excludeSuggestions.length > 0 && (
                    <div
                      style={{ borderColor: `${aura.primary}50` }}
                      className="absolute left-0 right-11 top-[66px] z-30 rounded-[14px] border bg-[#0E0A16] py-1.5 shadow-2xl"
                    >
                      {excludeSuggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onPointerDown={(e) => {
                            e.preventDefault();
                            addExcludeNote(sug);
                          }}
                          className="block w-full px-3.5 py-1.5 text-left text-xs text-[#F6EFE4] hover:bg-white/10 transition"
                        >
                          {sug}
                        </button>
                      ))}
                    </div>
                  )}
                  {excludeNotes.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {excludeNotes.map((note, idx) => (
                        <span
                          key={idx}
                          style={{ borderColor: `${aura.primary}40` }}
                          className="inline-flex items-center gap-1 rounded-full bg-[#161024] border px-2.5 py-0.5 font-mono text-[10px] text-red-300"
                        >
                          {note}
                          <button
                            type="button"
                            onClick={() =>
                              setExcludeNotes(excludeNotes.filter((_, i) => i !== idx))
                            }
                            className="hover:text-white"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pb-28 pt-2 sm:pb-2">
                {lastResolvedFamily && scoutFamily === 'Qualsiasi' && scoutResults.length > 0 ? (
                  <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8A9C9]">
                    Direzione: <strong style={{ color: aura.primary }}>{lastResolvedFamily}</strong>
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={handleRunScout}
                  disabled={scoutingLoading}
                  style={{ backgroundColor: aura.primary }}
                  className="flex items-center gap-2 rounded-full px-6 py-3 text-xs font-bold text-[#08060C] transition disabled:opacity-50 shadow-lg"
                >
                  {scoutingLoading ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4 fill-current" />
                  )}
                  <span>
                    {scoutingLoading
                      ? 'Ricerca...'
                      : scoutResults.length > 0
                      ? 'Nuova Selezione'
                      : 'Esplora'}
                  </span>
                </button>
              </div>

              {/* MICRO-STORICO: ULTIME 3 SELEZIONI DI SESSIONE */}
              {scoutHistory.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-[#B8A9C9]/65">
                    <History className="h-3 w-3" />
                    <span>Ultime selezioni:</span>
                  </span>
                  {scoutHistory.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => handleRestoreHistory(h)}
                      className="rounded-full border border-white/10 bg-[#161024] px-3 py-1 font-mono text-[10px] text-[#B8A9C9] transition hover:border-white/30 hover:text-[#F6EFE4]"
                    >
                      {h.label}
                    </button>
                  ))}
                </div>
              )}

              {/* TRITTICO A FISARMONICA ADATTIVO (Orizzontale Desktop / Verticale Mobile) */}
              {scoutResults.length > 0 && (
                <div
                  style={{ borderColor: `${aura.primary}25` }}
                  className="pt-6 border-t"
                >
                  <div className="flex flex-col md:flex-row gap-3">
                    {scoutResults.map((item, idx) => {
                      const isExpanded = activeScoutIdx === idx;
                      const pairKey = makeScoutPairKey(item.brand, item.nome);
                      const isSavingThis = savingScoutKey === pairKey;
                      const itemAura = resolveAura(item.famiglia_olfattiva, item.nome);
                      const roman = ROMAN_NUMERALS[idx] || String(idx + 1);
                      const hasRealPhoto = Boolean(
                        item.url_foto_vetrina && item.url_foto_vetrina.startsWith('http')
                      );

                      return (
                        <div
                          key={`${item.brand}-${item.nome}-${idx}`}
                          onClick={() => {
                            if (!isExpanded) setActiveScoutIdx(idx);
                          }}
                          style={{
                            borderColor: isExpanded
                              ? `${itemAura.primary}75`
                              : 'rgba(255,255,255,0.1)',
                          }}
                          className={`relative overflow-hidden rounded-[24px] border bg-[#161024] transition-all duration-300 ${
                            isExpanded
                              ? 'md:flex-[3] p-5 sm:p-6 shadow-2xl'
                              : 'md:flex-1 p-4 cursor-pointer opacity-80 hover:opacity-100 hover:bg-[#1A132B]'
                          }`}
                        >
                          {/* Bagliore d'Aura sottile sul pannello aperto */}
                          {isExpanded && (
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute -top-20 -right-20 h-48 w-48 rounded-full blur-3xl opacity-20"
                              style={{ backgroundColor: itemAura.primary }}
                            />
                          )}

                          {isExpanded ? (
                            <div className="relative z-10 flex flex-col justify-between h-full space-y-5">
                              <div className="space-y-4">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <span
                                      style={{ color: itemAura.primary }}
                                      className="font-serif italic text-lg leading-none"
                                    >
                                      {roman}
                                    </span>
                                    <span
                                      style={{
                                        borderColor: `${itemAura.primary}40`,
                                        color: itemAura.primary,
                                      }}
                                      className="font-mono text-[9px] font-bold uppercase tracking-widest px-2.5 py-0.5 rounded-full bg-[#0E0A16] border"
                                    >
                                      {item.categoria}
                                    </span>
                                  </div>
                                  {item.famiglia_olfattiva && (
                                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8A9C9]">
                                      {item.famiglia_olfattiva}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-start justify-between gap-4">
                                  <div className="space-y-1 min-w-0">
                                    <p
                                      style={{ color: itemAura.primary }}
                                      className="font-mono text-[11px] uppercase tracking-[0.18em] truncate"
                                    >
                                      {item.brand}
                                    </p>
                                    <h4 className="font-serif text-2xl sm:text-3xl text-[#F6EFE4] leading-tight">
                                      {item.nome}
                                    </h4>
                                    {item.concentrazione && (
                                      <p className="font-mono text-[10px] text-[#B8A9C9]/75">
                                        {item.concentrazione}
                                      </p>
                                    )}
                                  </div>

                                  {hasRealPhoto && (
                                    <img
                                      src={item.url_foto_vetrina!}
                                      alt={item.nome}
                                      className="h-20 w-16 object-contain shrink-0"
                                      style={{
                                        filter: 'drop-shadow(0 12px 16px rgba(0,0,0,0.7))',
                                      }}
                                    />
                                  )}
                                </div>

                                {item.motivo && (
                                  <p className="text-xs sm:text-sm leading-relaxed text-[#F6EFE4]/85 italic border-l-2 pl-3" style={{ borderColor: `${itemAura.primary}60` }}>
                                    {item.motivo}
                                  </p>
                                )}

                                {(item.provenienza || item.contrasto?.motivi?.length) && (
                                  <div className="space-y-1 text-[11px] leading-relaxed text-[#B8A9C9]">
                                    {item.provenienza && (
                                      <p>
                                        <span className="font-mono text-[9px] uppercase tracking-widest text-[#B8A9C9]/70">Provenienza </span>
                                        {item.provenienza.etichetta}
                                        {item.anno ? ` · anno dichiarato ${item.anno}` : ' · anno non dichiarato'}
                                      </p>
                                    )}
                                    {item.contrasto?.motivi?.map((motivo) => (
                                      <p key={motivo}>
                                        <span className="font-mono text-[9px] uppercase tracking-widest text-[#B8A9C9]/70">Contrasto </span>
                                        {motivo}
                                      </p>
                                    ))}
                                  </div>
                                )}

                                {(item.note_testa || item.note_cuore || item.note_fondo) && (
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-[11px]">
                                    {item.note_testa && (
                                      <div className="rounded-xl bg-[#0E0A16]/80 px-3 py-2 border border-white/5">
                                        <span className="block font-mono text-[9px] uppercase text-[#B8A9C9]/70">
                                          Testa
                                        </span>
                                        <span className="text-[#F6EFE4] line-clamp-2">
                                          {item.note_testa}
                                        </span>
                                      </div>
                                    )}
                                    {item.note_cuore && (
                                      <div className="rounded-xl bg-[#0E0A16]/80 px-3 py-2 border border-white/5">
                                        <span className="block font-mono text-[9px] uppercase text-[#B8A9C9]/70">
                                          Cuore
                                        </span>
                                        <span className="text-[#F6EFE4] line-clamp-2">
                                          {item.note_cuore}
                                        </span>
                                      </div>
                                    )}
                                    {item.note_fondo && (
                                      <div className="rounded-xl bg-[#0E0A16]/80 px-3 py-2 border border-white/5">
                                        <span className="block font-mono text-[9px] uppercase text-[#B8A9C9]/70">
                                          Fondo
                                        </span>
                                        <span className="text-[#F6EFE4] line-clamp-2">
                                          {item.note_fondo}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="flex gap-2.5 pt-2">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePreviewScoutItem(item);
                                  }}
                                  style={{ borderColor: `${itemAura.primary}45` }}
                                  className="flex-1 flex items-center justify-center gap-1.5 rounded-full border bg-[#0E0A16] px-4 py-2.5 text-xs font-semibold text-[#F6EFE4] transition hover:bg-white/5"
                                >
                                  <Eye className="h-3.5 w-3.5" />
                                  <span>Scheda</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingThis}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSaveScoutToRadar(item);
                                  }}
                                  style={{ backgroundColor: itemAura.primary }}
                                  className="flex-1 flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-bold text-[#08060C] transition hover:opacity-90 disabled:opacity-50"
                                >
                                  {isSavingThis ? (
                                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Check className="h-3.5 w-3.5" />
                                  )}
                                  <span>Salva nel Radar</span>
                                </button>
                              </div>
                            </div>
                          ) : (
                            /* ANTA SOCCHIUSA (Desktop verticale compatta / Mobile riga compatta) */
                            <div className="relative z-10 flex md:flex-col justify-between items-center md:items-start gap-3 h-full">
                              <div className="flex md:flex-col items-center md:items-start gap-3 md:gap-2 min-w-0">
                                <div className="flex items-center gap-2 shrink-0">
                                  <span
                                    style={{ color: itemAura.primary }}
                                    className="font-serif italic text-base"
                                  >
                                    {roman}
                                  </span>
                                  <span className="font-mono text-[9px] uppercase tracking-wider text-[#B8A9C9]/70">
                                    {item.categoria}
                                  </span>
                                </div>
                                <div className="min-w-0">
                                  <p
                                    style={{ color: itemAura.primary }}
                                    className="font-mono text-[10px] uppercase tracking-wider truncate"
                                  >
                                    {item.brand}
                                  </p>
                                  <h5 className="font-serif text-lg text-[#F6EFE4] leading-snug line-clamp-2">
                                    {item.nome}
                                  </h5>
                                </div>
                              </div>

                              <span className="font-mono text-[9px] uppercase tracking-widest text-[#B8A9C9]/60 shrink-0 md:mt-auto">
                                {item.famiglia_olfattiva || 'Apri'}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}

          {radarSubTab === 'import' && (
            <section
              style={{ borderColor: `${aura.primary}50` }}
              className="rounded-[28px] border bg-[#0E0A16] p-6 sm:p-8 shadow-2xl"
            >
              <div className="mb-6">
                <h3 style={{ color: aura.primary }} className="font-serif text-2xl mb-1">
                  Importa un nuovo Brand
                </h3>
                <p className="text-sm text-[#B8A9C9]">
                  Cerca sul web, seleziona i profumi e lascia che l&apos;AI trovi note e nasi.
                  Finiranno nelle Bozze.
                </p>
              </div>
              <UltranicchiaImporter onImportComplete={() => setRadarSubTab('bozze')} />
            </section>
          )}

          {radarSubTab === 'bozze' && (
            <section
              style={{ borderColor: `${aura.primary}50` }}
              className="rounded-[28px] border bg-[#0E0A16] p-6 sm:p-8 shadow-2xl"
            >
              <div className="mb-6">
                <h3 style={{ color: aura.primary }} className="font-serif text-2xl mb-1">
                  Bozze da Approvare
                </h3>
                <p className="text-sm text-[#B8A9C9]">
                  Controlla i dati estratti e aggiungi il flacone se disponibile. Se approvi, il
                  profumo entra nel DB globale.
                </p>
              </div>
              <UltranicchiaDrafts
                onRefresh={() => {
                  fetchProfumi(); apiFetch('/api/catalogo/qualita').then((r) => r.json()).then((d) => setCatalogQuality(d.catalogo || null)).catch(() => setCatalogQuality(null));
                  showToast('Archivio aggiornato.');
                }}
              />
            </section>
          )}

          {radarSubTab === 'archivio' && (
            <section
              style={{ borderColor: `${aura.primary}50` }}
              className="rounded-[28px] border bg-[#0E0A16] p-6 sm:p-8 shadow-2xl"
            >
              <div className="mb-6">
                <h3 style={{ color: aura.primary }} className="font-serif text-2xl mb-1">
                  Archivio Maison Ultra-Nicchia
                </h3>
                <p className="text-sm text-[#B8A9C9]">
                  Esplora le Maison già approvate, aggiungi i flaconi o invia una creazione al
                  Testing Radar.
                </p>
              </div>
              <UltranicchiaArchive
                onOpenDetail={(previewProfumo) => {
                  setSelectedProfumo(previewProfumo);
                  setAuraFromProfumo(previewProfumo);
                }}
              />
            </section>
          )}
        </div>
      )}

      {/* RICERCA E FILTRI (Visibili in Collezione e in Radar -> Esplora) */}
      {(activeTab === 'collezione' || (activeTab === 'radar' && radarSubTab === 'scout')) && (
        <>
          <section className="flex flex-col sm:flex-row items-center gap-3">
            <div className="relative flex-1 w-full">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-[#B8A9C9]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cerca nota, piramide, tue note, stagione… (prova: sangue, neve)"
                style={{ borderColor: `${aura.primary}35` }}
                className="w-full rounded-[18px] border bg-[#161024]/90 pl-11 pr-4 py-3 text-sm text-[#F6EFE4] placeholder:text-[#B8A9C9]/50 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-xs text-[#B8A9C9] hover:text-white"
                >
                  Cancella
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFilterDrawerOpen(!filterDrawerOpen)}
              style={
                activeFiltersCount > 0
                  ? { borderColor: aura.primary, color: aura.primary }
                  : { borderColor: `${aura.primary}35` }
              }
              className="flex items-center gap-2.5 rounded-[18px] border bg-[#161024]/90 px-5 py-3 text-xs font-semibold text-[#F6EFE4] transition"
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>Filtri {activeFiltersCount > 0 ? `(${activeFiltersCount})` : ''}</span>
            </button>
          </section>

          {filterDrawerOpen && (
            <section
              style={{ borderColor: `${aura.primary}50` }}
              className="rounded-[24px] border bg-[#161024] p-5 space-y-4 shadow-xl"
            >
              <div
                style={{ borderColor: `${aura.primary}25` }}
                className="flex items-center justify-between pb-3 border-b"
              >
                <h3
                  style={{ color: aura.primary }}
                  className="text-xs font-mono uppercase tracking-widest font-bold"
                >
                  Filtra per Maison e Famiglia Olfattiva
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFamily('Tutte');
                    setSelectedBrand('Tutti');
                    setNoteFilter({});
                    setNoteLayer('qualsiasi');
                    setSelectedStagione('');
                    setMinStelle(0);
                    setSoloComplete(false);
                  }}
                  className="text-xs text-[#B8A9C9] hover:text-[#F6EFE4]"
                >
                  Resetta
                </button>
              </div>
              <div className="space-y-3">
                <div>
                  <p className="text-[11px] font-mono uppercase text-[#B8A9C9] mb-2">Maison</p>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto no-scrollbar">
                    {brands.map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setSelectedBrand(b)}
                        style={
                          selectedBrand === b
                            ? { backgroundColor: aura.primary }
                            : { borderColor: `${aura.primary}35` }
                        }
                        className={`rounded-full px-3 py-1.5 min-h-[36px] text-xs transition border ${
                          selectedBrand === b
                            ? 'text-[#08060C] font-bold border-transparent'
                            : 'bg-[#0E0A16] text-[#B8A9C9] hover:text-white'
                        }`}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-mono uppercase text-[#B8A9C9] mb-2">
                    Famiglia Olfattiva
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedFamily('Tutte')}
                      style={
                        selectedFamily === 'Tutte'
                          ? { backgroundColor: aura.primary }
                          : { borderColor: `${aura.primary}35` }
                      }
                      className={`rounded-full px-3 py-1.5 min-h-[36px] text-xs transition border ${
                        selectedFamily === 'Tutte'
                          ? 'text-[#08060C] font-bold border-transparent'
                          : 'bg-[#0E0A16] text-[#B8A9C9] hover:text-white'
                      }`}
                    >
                      Tutte
                    </button>
                    {PURE_FAMILIES.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setSelectedFamily(f)}
                        style={
                          selectedFamily === f
                            ? { backgroundColor: aura.primary }
                            : { borderColor: `${aura.primary}35` }
                        }
                        className={`rounded-full px-3 py-1.5 min-h-[36px] text-xs transition border ${
                          selectedFamily === f
                            ? 'text-[#08060C] font-bold border-transparent'
                            : 'bg-[#0E0A16] text-[#B8A9C9] hover:text-white'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-mono uppercase text-[#B8A9C9] mb-2">
                    Note — tocco: deve averla · secondo tocco: escludila · terzo: via
                  </p>
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {(['qualsiasi', 'testa', 'cuore', 'fondo'] as const).map((l) => (
                      <button key={l} type="button" onClick={() => setNoteLayer(l)}
                        style={noteLayer === l ? { backgroundColor: aura.primary } : { borderColor: `${aura.primary}35` }}
                        className={`rounded-full px-3 py-1.5 min-h-[36px] text-xs transition border ${noteLayer === l ? 'text-[#08060C] font-bold border-transparent' : 'bg-[#0E0A16] text-[#B8A9C9] hover:text-white'}`}>
                        {l === 'qualsiasi' ? 'Qualsiasi livello' : l}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {noteFacetList.map((f) => {
                      const st = noteFilter[f.nota];
                      return (
                        <button key={f.nota} type="button"
                          onClick={() => setNoteFilter((prev) => {
                            const next = { ...prev };
                            if (!st) next[f.nota] = 1; else if (st === 1) next[f.nota] = 2; else delete next[f.nota];
                            return next;
                          })}
                          style={st === 1 ? { backgroundColor: aura.primary } : st === 2 ? { borderColor: '#d97b6c', color: '#d97b6c' } : { borderColor: `${aura.primary}35` }}
                          className={`rounded-full px-3 py-1.5 min-h-[36px] text-xs transition border ${st === 1 ? 'text-[#08060C] font-bold border-transparent' : 'bg-[#0E0A16] text-[#B8A9C9] hover:text-white'}`}>
                          {st === 2 ? '− ' : ''}{f.nota} · {f.n}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {['', 'Primavera', 'Estate', 'Autunno', 'Inverno'].map((st) => (
                    <button key={st || 'tutte'} type="button" onClick={() => setSelectedStagione(st)}
                      style={selectedStagione === st ? { backgroundColor: aura.primary } : { borderColor: `${aura.primary}35` }}
                      className={`rounded-full px-3 py-1.5 min-h-[36px] text-xs transition border ${selectedStagione === st ? 'text-[#08060C] font-bold border-transparent' : 'bg-[#0E0A16] text-[#B8A9C9] hover:text-white'}`}>
                      {st || 'Tutte le stagioni'}
                    </button>
                  ))}
                  {[0, 4, 5].map((n) => (
                    <button key={n} type="button" onClick={() => setMinStelle(n)}
                      style={minStelle === n ? { backgroundColor: aura.primary } : { borderColor: `${aura.primary}35` }}
                      className={`rounded-full px-3 py-1.5 min-h-[36px] text-xs transition border ${minStelle === n ? 'text-[#08060C] font-bold border-transparent' : 'bg-[#0E0A16] text-[#B8A9C9] hover:text-white'}`}>
                      {n === 0 ? 'Tutte le stelle' : `${n}+ stelle`}
                    </button>
                  ))}
                  <button type="button" onClick={() => setSoloComplete(!soloComplete)}
                    style={soloComplete ? { backgroundColor: aura.primary } : { borderColor: `${aura.primary}35` }}
                    className={`rounded-full px-3 py-1.5 min-h-[36px] text-xs transition border ${soloComplete ? 'text-[#08060C] font-bold border-transparent' : 'bg-[#0E0A16] text-[#B8A9C9] hover:text-white'}`}>
                    Solo schede complete
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* GRIGLIA FLACONI */}
          <section>
            {loading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-6">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div key={n} className="h-80 rounded-[24px] aura-skeleton" />
                ))}
              </div>
            ) : filteredProfumi.length === 0 ? (
              <div
                style={{ borderColor: `${aura.primary}35` }}
                className="rounded-[24px] border bg-[#161024]/90 p-16 text-center space-y-3 shadow-xl"
              >
                <Compass style={{ color: aura.primary }} className="h-10 w-10 mx-auto opacity-50" />
                <h2 className="font-serif text-2xl text-[#F6EFE4]">Nessuna creazione trovata</h2>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-6">
                {filteredProfumi.map((p) => {
                  const pAura = resolveAura(p.famiglia_olfattiva, p.nome);
                  const imgUrl = p.url_foto_vetrina || p.immagine_url;
                  return (
                    <div
                      key={p.id}
                      onClick={() => {
                        setSelectedProfumo(p);
                        setAuraFromProfumo(p);
                      }}
                      style={{ borderColor: `${pAura.primary}40` }}
                      className="group relative flex flex-col h-full rounded-[24px] border bg-[#161024]/95 p-6 transition-all duration-300 hover:scale-[1.02] cursor-pointer shadow-xl"
                    >
                      <div className="flex flex-1 items-center justify-center py-2 w-full">
                        <div className="relative w-full">
                          <div
                            className="absolute inset-0 rounded-[26px] blur-2xl opacity-35 transition-opacity group-hover:opacity-75"
                            style={{ backgroundColor: pAura.primary }}
                          />
                          <BottlePedestal
                            src={imgUrl}
                            alt={p.nome}
                            brand={p.brand}
                            famiglia={p.famiglia_olfattiva}
                            concentrazione={p.concentrazione}
                            size="lg"
                            showSigil={false}
                            className="relative z-10 !h-52 w-full"
                          />
                        </div>
                      </div>
                      <div className="mt-4 w-full grid grid-rows-[20px_52px_20px] items-center text-center gap-1.5">
                        <p
                          style={{ color: pAura.primary }}
                          className="font-mono text-[13px] font-medium uppercase tracking-[0.12em] truncate"
                        >
                          {p.brand}
                        </p>
                        <h3 className="font-serif text-[22px] leading-[1.15] text-[#F6EFE4] line-clamp-2 flex items-center justify-center">
                          {p.nome}
                        </h3>
                        <p className="font-mono text-[11px] text-[#B8A9C9] truncate">
                          {p.famiglia_olfattiva}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <ProfumoDetailModal
        profumo={selectedProfumo}
        onClose={() => {
          setSelectedProfumo(null);
          setCustomAura(
            activeTab === 'radar' ? SECTION_THEMES.radar : SECTION_THEMES.collezione
          );
        }}
        onUpdated={(updated: Profumo) => {
          setSelectedProfumo(updated);
          setProfumi((prev) => {
            const exists = prev.some((item) => item.id === updated.id);
            return exists
              ? prev.map((item) => (item.id === updated.id ? updated : item))
              : [...prev, updated];
          });
        }}
        onDeleted={(deletedId: string) => {
          setProfumi((prev) => prev.filter((p) => p.id !== deletedId));
          setSelectedProfumo(null);
        }}
      />
    </main>
  );
}
