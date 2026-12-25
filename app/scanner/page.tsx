'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Link2,
  Camera,
  Sparkles,
  RefreshCw,
  Image as ImageIcon,
  Search,
  UserCheck,
  Library,
  Compass,
  Sliders,
  Check,
  Loader2,
  ExternalLink,
  Database,
  History,
} from 'lucide-react';
import { supabase, Profumo } from '@/lib/supabase';
import { apiFetch } from '@/lib/api-fetch';
import { PageHeader } from '@/components/Logo';
import { BottlePedestal } from '@/components/BottleImage';
import { useAura, resolveAura } from '@/components/AuraProvider';
import { useToast } from '@/components/Toast';
import { motion, useReducedMotion } from 'framer-motion';
import { processBottleImage, uploadProcessedBottle } from '@/lib/bottle-pipeline';
import { SegnalazioneErrore, ContestoSegnalazione } from '@/components/SegnalazioneErrore';

type CatalogHit = {
  id: string | number;
  name: string;
  brand: string;
  release_year?: number | string | null;
  concentration?: string | null;
  source?: 'ultranicchia' | 'catalogo';
};

type RecentScannerItem = {
  brand: string;
  nome: string;
  concentration: string;
};

// Candidato catalogo proposto dopo la lettura foto: la scheda si compila
// solo dopo la conferma umana di uno di questi. Mai auto-add.
type PhotoCandidate = {
  id: string;
  source: 'ultranicchia' | 'catalogo' | 'collezione' | 'web';
  sourceType?: 'casa' | 'rivenditore' | 'riferimento-personale';
  url?: string;
  host?: string;
  brand: string;
  nome: string;
  concentrazione: string | null;
  anno: number | null;
  score: number;
  motivo: string;
  differenze?: string[];
  note_testa?: string | null;
  note_cuore?: string | null;
  note_fondo?: string | null;
  note?: string | null;
  note_originali?: { testa: string | null; cuore: string | null; fondo: string | null; lineari: string | null };
  noteStato?: 'verificate' | 'mancanti';
  noteFonte?: { host: string; tipo: string };
  foto?: { url: string; fonte: string; fonteUrl: string; host: string; diritto: string; registrata_il: string } | null;
  brandDalCatalogo?: boolean;
  conflittoConcentrazione?: boolean;
};

type PhotoIdentity = {
  brand_leggibile: string | null;
  nome_leggibile: string | null;
  concentrazione_leggibile: string | null;
  formato_ml_leggibile: number | null;
  testo_letto?: string;
} | null;

// Assente resta assente: nessun default inventato in UI o in salvataggio.
function numOrNull(v: unknown): number | null {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) || n === 0
    ? null
    : n;
}
function textOrNull(v: unknown): string | null {
  const t = typeof v === 'string' ? v.trim() : '';
  return t ? t : null;
}

const SCANNER_HISTORY_KEY = 'atelier_lg_scanner_history_v1';
const SCANNER_CACHE_KEY = 'boutique_candidati_cache_v1';

const PURE_FAMILIES = [
  'Agrumata',
  'Aromatica',
  'Marina',
  'Floreale',
  'Fruttata',
  'Verde',
  'Speziata',
  'Legnosa',
  'Ambrata',
  'Gourmand',
  'Cuoiata',
  'Muschiata',
] as const;

function normPair(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function slugifyFilePart(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

// Fragrantica/Parfumo non sono fonti ufficiali ammesse per la verifica
// (lib/source-policy.ts li blocca): restano solo riferimenti personali
// dichiarati. Il messaggio lo dice sotto il campo, senza toast coprente.
function declaredSourceLabel(rawUrl: string): string | null {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'fragrantica.com' || host.endsWith('.fragrantica.com')) return 'Fragrantica';
    if (host === 'parfumo.com' || host.endsWith('.parfumo.com')) return 'Parfumo';
  } catch {
    return null;
  }
  return null;
}

function linkErrorMessage(rawUrl: string, serverMessage?: string): string {
  return (
    serverMessage?.trim() ||
    'Link non verificato: serve https casa, rivenditore, Fragrantica o Parfumo.'
  );
}

async function lookupExistingBottleUrl(brand: string, nome: string): Promise<string | null> {
  if (!brand.trim() || !nome.trim()) return null;
  try {
    const brandFolder = slugifyFilePart(brand);
    const nomePrefix = `${slugifyFilePart(nome)}-`;
    if (brandFolder && nomePrefix.length > 1) {
      const { data: files } = await supabase.storage.from('flaconi').list(brandFolder, {
        limit: 5,
        search: slugifyFilePart(nome),
        sortBy: { column: 'created_at', order: 'desc' },
      });
      const match = (files || []).find((f) => f.name.startsWith(nomePrefix));
      if (match) {
        const { data: pub } = supabase.storage
          .from('flaconi')
          .getPublicUrl(`${brandFolder}/${match.name}`);
        if (pub?.publicUrl) return pub.publicUrl;
      }
    }

  } catch {
    // fallback silenzioso
  }
  return null;
}

export default function ScannerPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'name' | 'photo' | 'url'>('name');

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const bottleFileInputRef = useRef<HTMLInputElement | null>(null);

  const [inputUrl, setInputUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [inputName, setInputName] = useState('');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageMime, setImageMime] = useState<string>('image/jpeg');

  const [extracting, setExtracting] = useState(false);
  const [savingTarget, setSavingTarget] = useState<'collezione' | 'radar' | null>(null);
  const [syncingBottleDb, setSyncingBottleDb] = useState(false);

  const [draft, setDraft] = useState<Partial<Profumo> | null>(null);
  const [photoIdentity, setPhotoIdentity] = useState<PhotoIdentity>(null);
  const [photoCandidates, setPhotoCandidates] = useState<PhotoCandidate[] | null>(null);
  const [identityState, setIdentityState] = useState<'forte'|'plausibile'|'nessuno'|'sconosciuto'|null>(null);
  const [segnalazione, setSegnalazione] = useState<ContestoSegnalazione | null>(null);
  const [identityReason, setIdentityReason] = useState('');
  const [identitySource, setIdentitySource] = useState('');
  const [identityMode, setIdentityMode] = useState<'name'|'photo'|'url'>('name');
  const [confirmingCandidateId, setConfirmingCandidateId] = useState<string | null>(null);
  const [enriching, setEnriching] = useState(false);
  const [detectedVariants, setDetectedVariants] = useState<string[]>([]);
  const [modelSource, setModelSource] = useState<string>('');
  const [sourceLinks, setSourceLinks] = useState<{
    official: string | null;
    parfumo: string | null;
    fragrantica: string | null;
  }>({ official: null, parfumo: null, fragrantica: null });

  const [suggestions, setSuggestions] = useState<CatalogHit[]>([]);
  const [showSuggest, setShowSuggest] = useState(false);
  const [recentSearches, setRecentSearches] = useState<RecentScannerItem[]>([]);

  const [bottleStudioOpen, setBottleStudioOpen] = useState(false);
  const [rawBottleSource, setRawBottleSource] = useState<File | string | null>(null);
  const [bottleUrlInput, setBottleUrlInput] = useState('');
  const [tolerance, setTolerance] = useState(36);
  const [processedPreview, setProcessedPreview] = useState<string | null>(null);
  const [processedBlob, setProcessedBlob] = useState<Blob | null>(null);
  const [processingBottle, setProcessingBottle] = useState(false);

  const { aura, setCustomAura } = useAura();
  const { showToast } = useToast();
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(SCANNER_HISTORY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setRecentSearches(
          parsed
            .filter(
              (x: any) =>
                x &&
                typeof x.brand === 'string' &&
                typeof x.nome === 'string' &&
                x.brand.trim() &&
                x.nome.trim()
            )
            .slice(0, 3)
        );
      }
    } catch {
      // ignora storage non leggibile
    }
  }, []);

  function pushRecentSearch(brand: string, nome: string, concentration = '') {
    const cleanBrand = brand.trim();
    const cleanNome = nome.trim();
    if (!cleanBrand || !cleanNome) return;

    const targetKey = `${normPair(cleanBrand)}::${normPair(cleanNome)}`;
    setRecentSearches((prev) => {
      const next: RecentScannerItem[] = [
        { brand: cleanBrand, nome: cleanNome, concentration: concentration.trim() },
        ...prev.filter(
          (item) => `${normPair(item.brand)}::${normPair(item.nome)}` !== targetKey
        ),
      ].slice(0, 3);
      try {
        window.localStorage.setItem(SCANNER_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // ignora quota storage
      }
      return next;
    });
  }

  useEffect(() => {
    const q = inputName.trim();
    if (mode !== 'name' || q.length < 2) {
      setSuggestions([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/catalogo?q=${encodeURIComponent(q)}`, {
          signal: ctrl.signal,
        });
        if (!res.ok) return;
        const data = await res.json();
        setSuggestions(Array.isArray(data.results) ? data.results : []);
      } catch {
        // richiesta annullata
      }
    }, 220);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [inputName, mode]);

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
          const msg = err instanceof Error ? err.message : 'Errore elaborazione flacone.';
          showToast(msg, 'error');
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

  useEffect(() => {
    if (!draft || !bottleStudioOpen) return;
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
  }, [draft, bottleStudioOpen]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxDim = 768;
        let w = img.width;
        let h = img.height;

        if (w > h && w > maxDim) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else if (h >= w && h > maxDim) {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }

        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.72);
          setImagePreview(compressedDataUrl);
          setImageMime('image/jpeg');
        }
      };
      if (typeof ev.target?.result === 'string') {
        img.src = ev.target.result;
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  // Draft diretto dal candidato confermato: identita' e note verificate
  // in pagina non si perdono se extract torna vuoto o fallisce.
  function candidateDraft(candidate: PhotoCandidate): Partial<Profumo> {
    return {brand:candidate.brand,nome:candidate.nome,concentrazione:candidate.concentrazione||null,formato_ml:null,famiglia_olfattiva:null,naso:null,
      note_testa:textOrNull(candidate.note_testa),note_cuore:textOrNull(candidate.note_cuore),note_fondo:textOrNull(candidate.note_fondo),
      note_olfattive:textOrNull(candidate.note)||[candidate.note_testa,candidate.note_cuore,candidate.note_fondo].filter(Boolean).join(', ')||null,
      descrizione_ai:'',prezzo_stimato_euro:null,stagione_ideale:null,occasione_ideale:null,voto_longevita:null,voto_scia:null,voto_proiezione:null,voto_complessita:null,url_foto_vetrina:candidate.foto?.url||null,note_mouche:'',note_pelle:''};
  }
  function candidateHasNotes(candidate?: PhotoCandidate | null): boolean {
    return Boolean(candidate && (candidate.note_testa || candidate.note_cuore || candidate.note_fondo || candidate.note));
  }

  async function runExtraction(
    overridePayload?: Record<string, any>,
    opts?: { keepPhotoCandidates?: boolean; candidate?: PhotoCandidate }
  ) {
    if (!overridePayload) {
      if (mode === 'url' && !inputUrl.trim()) {
        setLinkError('Incolla link https casa, rivenditore, Fragrantica o Parfumo.');
        return;
      }
      if (mode === 'name' && !inputName.trim()) {
        showToast('Inserisci Maison e Nome della creazione.', 'error');
        return;
      }
      if (mode === 'photo' && !imagePreview) {
        showToast("Scatta una foto o seleziona un'immagine.", 'error');
        return;
      }
    }

    setExtracting(true);
    setDraft(null);
    if (!opts?.keepPhotoCandidates) {
      setPhotoIdentity(null);
      setPhotoCandidates(null);
      setIdentityState(null);
    }
    setDetectedVariants([]);
    setSourceLinks({ official: null, parfumo: null, fragrantica: null });
    setBottleStudioOpen(false);
    setRawBottleSource(null);
    setProcessedPreview(null);
    setProcessedBlob(null);

    try {
      let payload: Record<string, any> = {};
      if (overridePayload) {
        payload = overridePayload;
      } else if (mode === 'url') {
        payload.url = inputUrl.trim();
      } else if (mode === 'name') {
        payload.queryName = inputName.trim();
      } else if (mode === 'photo' && imagePreview) {
        payload.imageBase64 = imagePreview;
        payload.mimeType = imageMime;
      }

      const res = await apiFetch('/api/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        // Anche in errore il server puo' restituire identita' e candidati:
        // si mostrano per la scelta umana, nessuna scheda viene creata.
        if (Array.isArray(data.candidati) || data.identita) {
          setPhotoIdentity(data.identita || null);
          setPhotoCandidates(Array.isArray(data.candidati) ? data.candidati : []);
        }
        throw new Error(data.error || "Errore durante l'estrazione dei dati.");
      }

      // Conferma umana richiesta (foto): candidati visibili, scheda solo
      // dopo la scelta. Mai draft automatico da questa risposta.
      const pendingCandidates = data._candidati || data.candidati;
      if (data._richiedeConferma || data.richiedeConferma || Array.isArray(pendingCandidates)) {
        setPhotoIdentity(data._identitaFoto || data.identita || null);
        setPhotoCandidates(Array.isArray(pendingCandidates) ? pendingCandidates : []);
        showToast('Scegli il candidato corretto: nessuna scheda creata finora.');
        return;
      }

      const extractedBrand = String(data.brand || '').trim();
      const extractedName = String(data.nome || '').trim();

      if (!extractedBrand && !extractedName) {
        if (candidateHasNotes(opts?.candidate)) {
          setDraft(candidateDraft(opts!.candidate!));
          setPhotoCandidates(null); setPhotoIdentity(null); setIdentityState(null);
          setModelSource('note verificate dal candidato · extract vuoto');
          showToast('Scheda dalle note verificate del candidato: extract vuoto, niente perso.');
          return;
        }
        throw new Error(
          'Creazione non trovata con certezza. Prova a selezionarla dai suggerimenti o incolla il link ufficiale.'
        );
      }

      if (mode === 'photo' && !overridePayload) {
        setImagePreview(null);
      }

      const storedBottle = await lookupExistingBottleUrl(extractedBrand, extractedName);

      // Mai immagini altrui da link o catalogo: solo flacone proprio gia in archivio.

      // Concentrazione del candidato confermato resta distinta (EDP ≠
      // Extrait); note del candidato riempiono extract vuoto.
      const extractedConc = textOrNull(opts?.candidate?.concentrazione) || textOrNull(data.concentrazione);
      const extractNotesEmpty = !textOrNull(data.note_testa) && !textOrNull(data.note_cuore)
        && !textOrNull(data.note_fondo) && !textOrNull(data.note_olfattive) && !textOrNull(data.note_lineari);
      const cand = extractNotesEmpty && candidateHasNotes(opts?.candidate) ? opts!.candidate! : null;
      const extractedDraft: Partial<Profumo> = {
        nome: extractedName || opts?.candidate?.nome || '',
        brand: extractedBrand || opts?.candidate?.brand || '',
        concentrazione: extractedConc,
        famiglia_olfattiva: textOrNull(data.famiglia_olfattiva),
        naso: textOrNull(data.naso),
        note_testa: textOrNull(data.note_testa) || textOrNull(cand?.note_testa),
        note_cuore: textOrNull(data.note_cuore) || textOrNull(cand?.note_cuore),
        note_fondo: textOrNull(data.note_fondo) || textOrNull(cand?.note_fondo),
        note_olfattive: textOrNull(data.note_olfattive) || textOrNull(data.note_lineari) || textOrNull(cand?.note)
          || [cand?.note_testa, cand?.note_cuore, cand?.note_fondo].filter(Boolean).join(', ') || null,
        descrizione_ai: '',
        prezzo_stimato_euro: textOrNull(data.prezzo_stimato_euro),
        formato_ml: numOrNull(data.formato_ml),
        stagione_ideale: null,
        occasione_ideale: null,
        voto_longevita: null,
        voto_scia: null,
        voto_proiezione: null,
        voto_complessita: null,
        url_foto_vetrina: storedBottle || null,
        note_mouche: '',
        note_pelle: '',
      };

      pushRecentSearch(extractedBrand, extractedName, extractedConc || '');
      setDetectedVariants(
        Array.isArray(data.varianti_rilevate) ? data.varianti_rilevate.map(String) : []
      );
      setModelSource(data._modelUsed || 'verified-engine');
      setSourceLinks({
        official: typeof data.url_sito_ufficiale === 'string' ? data.url_sito_ufficiale : null,
        parfumo: typeof data.url_parfumo === 'string' ? data.url_parfumo : null,
        fragrantica: typeof data.url_fragrantica === 'string' ? data.url_fragrantica : null,
      });
      setPhotoIdentity(null);
      setPhotoCandidates(null);
      setIdentityState(null);
      setDraft(extractedDraft);
      setCustomAura(resolveAura(extractedDraft.famiglia_olfattiva, extractedDraft.nome));
      showToast(
        data._affidabilita === 'bassa'
          ? 'Scheda acquisita con dati parziali: verifica i campi prima di salvare.'
          : 'Scheda tecnica acquisita.'
      );
    } catch (err: any) {
      if (candidateHasNotes(opts?.candidate)) {
        setDraft(candidateDraft(opts!.candidate!));
        setPhotoCandidates(null); setPhotoIdentity(null); setIdentityState(null);
        setModelSource('note verificate dal candidato · extract non riuscito');
        showToast('Scheda dalle note verificate del candidato: niente perso.');
      } else if (mode === 'url' && !overridePayload) {
        setLinkError(linkErrorMessage(inputUrl, err?.message));
      } else {
        showToast(err?.message || "Impossibile completare l'estrazione.", 'error');
      }
    } finally {
      setExtracting(false);
    }
  }

  // Una sola prova d'identita, discreta: foto, link e ricerca a mano.
  // Ricerca e link zero IA; foto una chiamata, arbitro solo se serve.
  async function runIdentity(payload: Record<string, any>, sourceMode: 'name'|'photo'|'url') {
    setExtracting(true); setDraft(null); setPhotoIdentity(null); setPhotoCandidates(null); setIdentityState(null);
    if (sourceMode === 'url') setLinkError(null);
    setIdentityMode(sourceMode);
    const applyData=(data:any,finale=true)=>{
      setPhotoIdentity(data.identita || null);
      setPhotoCandidates(Array.isArray(data.candidati) ? data.candidati.slice(0,6) : []);
      setIdentityState(data.stato || 'nessuno');
      if (finale && ((data.stato || 'nessuno') === 'nessuno' || data.stato === 'sconosciuto')) {
        setSegnalazione({ tipo: 'nessun_candidato', azione: sourceMode, query: [data.identita?.brand_leggibile, data.identita?.nome_leggibile].filter(Boolean).join(' ') || String(payload.queryName || payload.query || ''), errore: data.motivoStato || '', candidati: [] });
      } else if (finale) setSegnalazione(null);
      setIdentityReason(data.motivoStato || '');
      setIdentitySource(data.source?.label || '');
    };
    try {
      // Manuale progressivo automatico: catalogo subito, poi note/foto
      // Fragrantica/Parfumo senza secondo passaggio per l'utente.
      if (sourceMode==='name') {
        const cacheKey=String(payload.queryName||`${payload.brand||''} ${payload.nome||''}`).trim().toLowerCase();
        try{
          const cache=JSON.parse(window.localStorage.getItem(SCANNER_CACHE_KEY)||'{}');
          const hit=cache[cacheKey];
          if(hit&&Date.now()-hit.at<24*60*60*1000&&Array.isArray(hit.data?.candidati)){
            applyData({...hit.data,motivoStato:'Anteprima da cache locale; aggiorno in automatico.'},false);
          }
        }catch{}
        const firstRes=await apiFetch('/api/identity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,phase:'catalog'})});
        const first=await firstRes.json().catch(()=>null);
        if(!firstRes.ok) throw new Error(first?.error||'Prova non riuscita.');
        applyData(first,false); setExtracting(false); setEnriching(true);
        try{
          const res=await apiFetch('/api/identity',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
          const data=await res.json().catch(()=>null);
          if(!res.ok) throw new Error(data?.error||'Arricchimento non riuscito.');
          applyData(data,true);
          try{
            const cache=JSON.parse(window.localStorage.getItem(SCANNER_CACHE_KEY)||'{}');
            cache[cacheKey]={at:Date.now(),data};
            const entries=Object.entries(cache).sort((a:any,b:any)=>b[1].at-a[1].at).slice(0,20);
            window.localStorage.setItem(SCANNER_CACHE_KEY,JSON.stringify(Object.fromEntries(entries)));
          }catch{}
        }catch(enrichErr:any){
          setIdentityReason('Catalogo pronto. Note/foto non arrivate entro timeout: puoi confermare o segnalare.');
          if(!first.candidati?.length) setSegnalazione({tipo:'nessun_candidato',azione:sourceMode,query:String(payload.queryName||''),errore:enrichErr?.message||'',candidati:[]});
        }finally{setEnriching(false);}
        return;
      }
      const res = await apiFetch('/api/identity', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
      const data = await res.json().catch(()=>null);
      if (!res.ok) throw new Error(data?.error || 'Prova non riuscita.');
      applyData(data,true);
    } catch(err:any){
      if (sourceMode === 'url') {
        setLinkError(linkErrorMessage(String(payload.url || ''), err?.message));
        setSegnalazione({ tipo: 'link_rifiutato', azione: 'url', query: String(payload.url || ''), errore: err?.message || '' });
      } else {
        showToast(err?.message || 'Prova non riuscita.','error');
        setSegnalazione({ tipo: 'errore_app', azione: sourceMode, errore: err?.message || '' });
      }
    }
    finally{ setExtracting(false); }
  }
  async function confirmCandidate(candidate: PhotoCandidate) {
    setConfirmingCandidateId(candidate.id);
    try {
      if (candidate.source==='web'&&candidate.url&&(candidate.sourceType==='casa'||candidate.sourceType==='rivenditore')) {
        // Fuori catalogo da fonte ammessa: scheda dalla pagina, gate esistente.
        await runExtraction({url:candidate.url,confermaCandidato:true},{keepPhotoCandidates:true,candidate});
      } else if (candidate.source==='web' && candidate.sourceType==='riferimento-personale' && candidate.url && identityMode==='url') {
        const res=await apiFetch('/api/import-link',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:candidate.url,conferma:true})});
        const data=await res.json().catch(()=>null);
        if(!res.ok && res.status!==409) throw new Error(data?.error||'Salvataggio bozza non riuscito.');
        setDraft(candidateDraft(candidate));
        setSourceLinks({official:null,parfumo:candidate.host?.includes('parfumo')?candidate.url:null,fragrantica:candidate.host?.includes('fragrantica')?candidate.url:null});
        setPhotoCandidates(null); setPhotoIdentity(null); setIdentityState(null);
        setModelSource('bozza da verificare salvata · riferimento personale');
        showToast(res.status===409?'Già presente: nessun duplicato. Scheda pronta da verificare.':'Bozza salvata da verificare, con note/foto e provenienza.');
      } else if (candidate.source==='web') {
        // Riferimento personale: anteprima già completa note/foto, bozza
        // da verificare, diritti uso personale/quarantena multiutente.
        setDraft(candidateDraft(candidate));
        setSourceLinks({official:null,parfumo:candidate.host?.includes('parfumo')?candidate.url||null:null,fragrantica:candidate.host?.includes('fragrantica')?candidate.url||null:null});
        setPhotoCandidates(null); setPhotoIdentity(null); setIdentityState(null);
        setModelSource('bozza da verificare · riferimento personale dichiarato');
        showToast('Bozza pronta: note e foto con provenienza, verifica prima di salvare.');
      } else if (candidateHasNotes(candidate) || candidate.foto) {
        setDraft(candidateDraft(candidate));
        setSourceLinks({official:null,parfumo:candidate.host?.includes('parfumo')?candidate.url||null:null,fragrantica:candidate.host?.includes('fragrantica')?candidate.url||null:null});
        setPhotoCandidates(null); setPhotoIdentity(null); setIdentityState(null);
        setModelSource('catalogo + note/foto parallele con provenienza');
        showToast('Scheda pronta in un unico passaggio: verifica e salva.');
      } else {
        await runExtraction({brand:candidate.brand,nome:candidate.nome,concentration:candidate.concentrazione||'',fromCatalogPick:true,confermaCandidato:true},{keepPhotoCandidates:true,candidate});
      }
    } finally { setConfirmingCandidateId(null); }
  }
  function createManualDraft() {
    const brand=photoIdentity?.brand_leggibile||'';
    const nome=photoIdentity?.nome_leggibile||'';
    setDraft({brand,nome,concentrazione:photoIdentity?.concentrazione_leggibile||null,formato_ml:photoIdentity?.formato_ml_leggibile||null,famiglia_olfattiva:null,naso:null,note_testa:null,note_cuore:null,note_fondo:null,note_olfattive:null,descrizione_ai:'',prezzo_stimato_euro:null,stagione_ideale:null,occasione_ideale:null,voto_longevita:null,voto_scia:null,voto_proiezione:null,voto_complessita:null,url_foto_vetrina:null,note_mouche:'',note_pelle:''});
    setPhotoCandidates(null); setPhotoIdentity(null); setIdentityState(null); setModelSource('scheda manuale');
    showToast('Scheda manuale: solo dati letti o scritti da te.');
  }
  function handleExtract(e?: React.FormEvent) {
    if(e) e.preventDefault();
    if(mode==='photo'){
      if(!imagePreview){showToast("Scatta una foto o seleziona un'immagine.",'error');return;}
      void runIdentity({mode:'photo',imageBase64:imagePreview,mimeType:imageMime},'photo'); return;
    }
    if(mode==='url'){
      const rawUrl = inputUrl.trim();
      if(!rawUrl){setLinkError('Incolla link https casa, rivenditore, Fragrantica o Parfumo.');return;}
      let parsed: URL | null = null;
      try { parsed = new URL(rawUrl); } catch { parsed = null; }
      if(!parsed || parsed.protocol !== 'https:'){
        setLinkError(linkErrorMessage(rawUrl, 'Link non valido: serve un indirizzo https completo.'));
        return;
      }
      void runIdentity({mode:'url',url:inputUrl.trim()},'url'); return;
    }
    if(!inputName.trim()){showToast('Scrivi maison e nome, o almeno il nome.','error');return;}
    void runIdentity({mode:'manual',queryName:inputName.trim()},'name');
  }
  function handleSelectCatalogHit(hit: CatalogHit) {
    setInputName(`${hit.brand} ${hit.name}`); setSuggestions([]); setShowSuggest(false);
    void runIdentity({mode:'manual',brand:hit.brand,nome:hit.name,concentration:hit.concentration||''},'name');
  }
  function handleSelectRecent(item: RecentScannerItem) {
    setMode('name'); setInputName(`${item.brand} ${item.nome}`); setShowSuggest(false);
    void runIdentity({mode:'manual',brand:item.brand,nome:item.nome,concentration:item.concentration||''},'name');
  }

  function handleSwitchVariant(variantLabel: string) {
    if (!draft?.brand || !draft?.nome) return;
    const isConcOnly = /^(eau de |extrait|parfum|elixir|intense)/i.test(variantLabel.trim());
    void runExtraction(
      isConcOnly
        ? {
            brand: draft.brand,
            nome: draft.nome,
            concentration: variantLabel,
          }
        : {
            queryName: `${draft.brand} ${variantLabel}`,
          }
    );
  }

  async function handleSyncBottleToGlobalDb() {
    if (!draft?.brand?.trim() || !draft?.nome?.trim() || !processedBlob) return;
    setSyncingBottleDb(true);
    try {
      const cleanBrand = draft.brand.trim();
      const cleanNome = draft.nome.trim();
      const publicUrl = await uploadProcessedBottle(processedBlob, cleanBrand, cleanNome);

      await Promise.all([
        supabase
          .from('ultranicchia_import')
          .update({ immagine_url: publicUrl })
          .ilike('brand', cleanBrand.replace(/[%_\\]/g, '\\$&'))
          .ilike('nome', cleanNome.replace(/[%_\\]/g, '\\$&')),
        supabase
          .from('profumi')
          .update({ url_foto_vetrina: publicUrl })
          .ilike('brand', cleanBrand.replace(/[%_\\]/g, '\\$&'))
          .ilike('nome', cleanNome.replace(/[%_\\]/g, '\\$&')),
      ]);

      setDraft((prev) => (prev ? { ...prev, url_foto_vetrina: publicUrl } : prev));
      setProcessedBlob(null);
      showToast('Flacone aggiornato nel DB globale e in archivio.');
    } catch (err: any) {
      showToast(err?.message || 'Errore aggiornamento flacone nel DB.', 'error');
    } finally {
      setSyncingBottleDb(false);
    }
  }

  async function saveWithDestination(destination: 'collezione' | 'radar') {
    if (!draft || !draft.nome?.trim() || !draft.brand?.trim()) {
      showToast('Assicurati che Maison e Nome siano compilati.', 'error');
      return;
    }

    setSavingTarget(destination);
    try {
      const cleanBrand = draft.brand.trim();
      const cleanNome = draft.nome.trim();
      let finalBottleUrl = draft.url_foto_vetrina || null;

      if (processedBlob) {
        finalBottleUrl = await uploadProcessedBottle(processedBlob, cleanBrand, cleanNome);
        await supabase
          .from('ultranicchia_import')
          .update({ immagine_url: finalBottleUrl })
          .ilike('brand', cleanBrand.replace(/[%_\\]/g, '\\$&'))
          .ilike('nome', cleanNome.replace(/[%_\\]/g, '\\$&'));
      }

      const unifiedNotes =
        draft.note_olfattive ||
        [draft.note_testa, draft.note_cuore, draft.note_fondo]
          .filter(Boolean)
          .join(', ');

      const fullPayload: Record<string, any> = {
        nome: cleanNome,
        brand: cleanBrand,
        // Null espliciti: l'assente resta assente anche contro i DEFAULT
        // di colonna nel database (formato/concentrazione/voti).
        concentrazione: textOrNull(draft.concentrazione),
        famiglia_olfattiva: textOrNull(draft.famiglia_olfattiva),
        naso: textOrNull(draft.naso),
        note_testa: textOrNull(draft.note_testa),
        note_cuore: textOrNull(draft.note_cuore),
        note_fondo: textOrNull(draft.note_fondo),
        note_olfattive: textOrNull(unifiedNotes),
        descrizione_ai: '',
        prezzo_stimato_euro: textOrNull(draft.prezzo_stimato_euro),
        formato_ml: numOrNull(draft.formato_ml),
        stagione_ideale: textOrNull(draft.stagione_ideale),
        occasione_ideale: textOrNull(draft.occasione_ideale),
        voto_longevita: numOrNull(draft.voto_longevita),
        voto_scia: numOrNull(draft.voto_scia),
        voto_proiezione: numOrNull(draft.voto_proiezione),
        voto_complessita: numOrNull(draft.voto_complessita),
        url_foto_vetrina: finalBottleUrl,
        stato: destination,
        note_mouche: draft.note_mouche || null,
        note_pelle: draft.note_pelle || null,
      };

      const linksPayload: Record<string, string> = {};
      if (sourceLinks.official) linksPayload.url_sito_ufficiale = sourceLinks.official;
      if (sourceLinks.parfumo) linksPayload.url_parfumo = sourceLinks.parfumo;
      if (sourceLinks.fragrantica) linksPayload.url_fragrantica = sourceLinks.fragrantica;

      // BLOCCO ANTI-DUPLICATO: verifica se brand + nome esiste già in public.profumi
      const { data: existingRows } = await supabase
        .from('profumi')
        .select('id, brand, nome, concentrazione, url_foto_vetrina')
        .ilike('brand', cleanBrand.replace(/[%_\\]/g, '\\$&'))
        .ilike('nome', cleanNome.replace(/[%_\\]/g, '\\$&'))
        .limit(10);

      const concKey=(v:any)=>normPair(String(v||'')).replace(/eau de /g,'').replace(/extrait de /g,'extrait ');
      const samePair=(existingRows||[]).filter((r:any)=>normPair(r.brand)===normPair(cleanBrand)&&normPair(r.nome)===normPair(cleanNome));
      let existingMatch=samePair.find((r:any)=>concKey(r.concentrazione)===concKey(draft.concentrazione))||null;
      if(!existingMatch&&samePair.length>0){
        const merge=window.confirm('Esiste gia una scheda con concentrazione diversa. OK: aggiorna quella. Annulla: crea voce distinta.');
        if(merge) existingMatch=samePair[0];
      }

      if (existingMatch) {
        // Update parziale: vuoto non cancella pieno; note personali e voti intatti.
        const updateData: Record<string, any> = { stato: destination };
        for(const [k,v] of Object.entries(fullPayload)){
          if(['stato','note_mouche','note_pelle','voto_longevita','voto_scia','voto_proiezione','voto_complessita','descrizione_ai'].includes(k)) continue;
          if(v!==null&&v!==undefined&&v!=='') updateData[k]=v;
        }
        if(finalBottleUrl) updateData.url_foto_vetrina=finalBottleUrl;

        let { error: updateErr } = await supabase
          .from('profumi')
          .update({ ...updateData, ...linksPayload })
          .eq('id', existingMatch.id);

        if (updateErr && Object.keys(linksPayload).length > 0) {
          ({ error: updateErr } = await supabase
            .from('profumi')
            .update(updateData)
            .eq('id', existingMatch.id));
        }

        if (updateErr) throw updateErr;

        showToast(
          destination === 'radar'
            ? 'Scheda già presente: aggiornata nel Testing Radar (nessun duplicato).'
            : 'Scheda già presente: aggiornata nella Collezione (nessun duplicato).'
        );
        router.push(destination === 'radar' ? '/collezione?vista=radar' : '/collezione');
        return;
      }

      let { error } = await supabase
        .from('profumi')
        .insert([{ ...fullPayload, valutazione_stelle: null, ...linksPayload }]);

      if (error && Object.keys(linksPayload).length > 0) {
        ({ error } = await supabase.from('profumi').insert([{ ...fullPayload, valutazione_stelle: null }]));
      }

      if (error) {
        const { error: fallbackErr } = await supabase.from('profumi').insert([
          {
            nome: fullPayload.nome,
            brand: fullPayload.brand,
            concentrazione: fullPayload.concentrazione,
            famiglia_olfattiva: fullPayload.famiglia_olfattiva,
            naso: fullPayload.naso,
            note_olfattive: fullPayload.note_olfattive,
            formato_ml: fullPayload.formato_ml,
            stagione_ideale: fullPayload.stagione_ideale,
            occasione_ideale: fullPayload.occasione_ideale,
            voto_longevita: fullPayload.voto_longevita,
            voto_scia: fullPayload.voto_scia,
            voto_proiezione: fullPayload.voto_proiezione,
            voto_complessita: fullPayload.voto_complessita,
            valutazione_stelle: null,
            url_foto_vetrina: finalBottleUrl,
            stato: destination,
          },
        ]);
        if (fallbackErr) throw fallbackErr;
      }

      showToast(
        destination === 'radar'
          ? 'Creazione inviata al Testing Radar.'
          : 'Creazione custodita nella Collezione.'
      );
      router.push(destination === 'radar' ? '/collezione?vista=radar' : '/collezione');
    } catch (err: any) {
      showToast(`Errore nel salvataggio: ${err?.message}`, 'error');
    } finally {
      setSavingTarget(null);
    }
  }

  const draftPreviewImg = processedPreview || draft?.url_foto_vetrina || null;

  return (
    <main className="mx-auto w-full max-w-5xl px-4 sm:px-8 py-8 pb-36">
      <PageHeader
        title="Acquisizione"
        subtitle="Scanner Olfattivo"
        variant="compact"
        rightSlot={
          <Link
            href="/collezione"
            style={{ borderColor: `${aura.primary}45` }}
            className="touch-feedback flex min-h-[48px] items-center gap-2 rounded-full border bg-[#140D1C] px-4 py-2 text-xs font-semibold text-[#F6EFE4] hover:border-white/50"
          >
            <Library style={{ color: aura.primary }} className="h-3.5 w-3.5" />
            <span>Collezione</span>
          </Link>
        }
      />

      <section
        style={{ borderColor: `${aura.primary}45` }}
        className="mt-6 rounded-[28px] border bg-[#1E1428]/90 p-5 sm:p-6 aura-shadow space-y-5"
      >
        <div
          role="group"
          aria-label="Modo di acquisizione"
          className="grid grid-cols-3 gap-2 rounded-full bg-[#140D1C] p-1.5 border border-white/15"
        >
          {(
            [
              { id: 'name', label: 'Ricerca', Icon: Search },
              { id: 'photo', label: 'Foto', Icon: Camera },
              { id: 'url', label: 'Link', Icon: Link2 },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setMode(id)}
                className={`touch-feedback relative flex min-h-[48px] items-center justify-center rounded-full text-xs font-semibold ${
                  active ? 'text-[#140D1C]' : 'text-[#B8A9C9] hover:text-[#F6EFE4]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="scanner-mode-pill"
                    aria-hidden="true"
                    style={{ backgroundColor: aura.primary }}
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 420, damping: 34 }
                    }
                    className="absolute inset-0 rounded-full"
                  />
                )}
                <span className="relative z-10 flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </span>
              </button>
            );
          })}
        </div>

        {mode === 'name' && (
          <form onSubmit={handleExtract} className="animate-fade-in space-y-3">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-[#B8A9C9]">
              Maison e nome · ricerca a mano, zero IA
            </label>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <input
                  type="text"
                  value={inputName}
                  onChange={(e) => {
                    setInputName(e.target.value);
                    setShowSuggest(true);
                  }}
                  onFocus={() => setShowSuggest(true)}
                  onBlur={() => setTimeout(() => setShowSuggest(false), 150)}
                  autoComplete="off"
                  placeholder="Es. Lorenzo Pazzaglia Van Sea, Ex Nihilo Blue Talisman..."
                  className="min-h-[48px] w-full rounded-[16px] border border-white/15 bg-[#140D1C] px-4 py-3 text-sm text-[#F6EFE4] placeholder:text-[#B8A9C9]/45 focus:border-white/35 focus:outline-none"
                />
                {showSuggest && suggestions.length > 0 && (
                  <ul className="absolute left-0 right-0 top-full z-20 mt-2 max-h-72 overflow-y-auto rounded-[16px] border border-white/10 bg-[#140D1C] shadow-2xl">
                    {suggestions.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectCatalogHit(s);
                          }}
                          className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-white/5"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="truncate text-sm text-[#F6EFE4]">
                              {s.name}
                              <span className="text-[#B8A9C9]"> — {s.brand}</span>
                            </span>
                            {s.concentration && (
                              <span
                                style={{
                                  borderColor: `${aura.primary}40`,
                                  color: aura.primary,
                                }}
                                className="shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider"
                              >
                                {s.concentration}
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-[10px] text-[#B8A9C9]">
                            {s.release_year || (s.source === 'ultranicchia' ? 'Ultra-Nicchia' : '')}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <button
                type="submit"
                disabled={extracting || !inputName.trim()}
                aria-busy={extracting}
                style={{ backgroundColor: aura.primary }}
                className="touch-feedback flex min-h-[48px] min-w-[136px] shrink-0 items-center justify-center gap-2 rounded-[16px] px-6 py-3 text-xs font-bold text-[#140D1C] hover:opacity-90 disabled:opacity-40"
              >
                {extracting ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>Verifica</span>
              </button>
            </div>

            {recentSearches.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-[#B8A9C9]/65">
                  <History className="h-3 w-3" />
                  <span>Recenti:</span>
                </span>
                {recentSearches.map((item, idx) => (
                  <button
                    key={`${item.brand}-${item.nome}-${idx}`}
                    type="button"
                    disabled={extracting}
                    onClick={() => handleSelectRecent(item)}
                    className="rounded-full border border-white/10 bg-[#140D1C] px-3 py-1 font-mono text-[10px] text-[#B8A9C9] transition hover:border-white/30 hover:text-[#F6EFE4] disabled:opacity-50"
                  >
                    {item.brand} · {item.nome}
                  </button>
                ))}
              </div>
            )}
          </form>
        )}

        {mode === 'photo' && (
          <div className="animate-fade-in space-y-4">
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />

            {!imagePreview ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="touch-feedback flex min-h-[48px] flex-col items-center justify-center gap-3 rounded-[22px] border border-white/10 bg-[#140D1C] p-6 hover:border-white/30"
                >
                  <Camera style={{ color: aura.primary }} className="h-6 w-6" />
                  <span className="text-sm font-semibold text-[#F6EFE4]">
                    Scatta foto
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="touch-feedback flex min-h-[48px] flex-col items-center justify-center gap-3 rounded-[22px] border border-white/10 bg-[#140D1C] p-6 hover:border-white/30"
                >
                  <ImageIcon style={{ color: aura.primary }} className="h-6 w-6" />
                  <span className="text-sm font-semibold text-[#F6EFE4]">
                    Seleziona da Libreria
                  </span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-4 rounded-[20px] bg-[#140D1C] p-4 border border-white/10">
                <div className="flex items-center gap-4">
                  <img
                    src={imagePreview}
                    alt="Anteprima etichetta"
                    className="h-16 w-16 rounded-xl object-contain bg-transparent p-1"
                  />
                  <div>
                    <p className="text-sm font-semibold text-[#F6EFE4]">
                      Etichetta acquisita
                    </p>
                    <button
                      type="button"
                      onClick={() => setImagePreview(null)}
                      className="text-xs text-red-400 mt-1"
                    >
                      Rimuovi
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleExtract()}
                  disabled={extracting}
                  style={{ backgroundColor: aura.primary }}
                  className="touch-feedback flex min-h-[48px] items-center gap-2 rounded-full px-6 py-3 text-xs font-bold text-[#140D1C]"
                >
                  {extracting && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
                  <span>{extracting ? 'Lettura...' : 'Identifica'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {mode === 'url' && (
          <form onSubmit={handleExtract} className="animate-fade-in space-y-3" noValidate>
            <label
              htmlFor="scanner-link"
              className="block font-mono text-[11px] uppercase tracking-wider text-[#B8A9C9]"
            >
              Link casa, rivenditore, Fragrantica o Parfumo
            </label>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                id="scanner-link"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={inputUrl}
                onChange={(e) => {
                  setInputUrl(e.target.value);
                  if (linkError) setLinkError(null);
                }}
                placeholder="https://www.fragrantica.com/... oppure Parfumo"
                aria-invalid={linkError ? true : undefined}
                aria-describedby={linkError ? "scanner-link-error" : undefined}
                className={`min-h-[48px] flex-1 rounded-[16px] border bg-[#140D1C] px-4 py-3 text-sm text-[#F6EFE4] placeholder:text-[#B8A9C9]/45 focus:outline-none ${
                  linkError
                    ? 'border-[#E5484D]/70 focus:border-[#E5484D]'
                    : 'border-white/15 focus:border-white/35'
                }`}
              />
              <button
                type="submit"
                disabled={extracting || !inputUrl.trim()}
                aria-busy={extracting}
                style={{ backgroundColor: aura.primary }}
                className="touch-feedback min-h-[48px] min-w-[136px] shrink-0 rounded-[16px] px-6 py-3 text-xs font-bold text-[#140D1C] disabled:opacity-50"
              >
                {extracting ? 'Verifica…' : 'Verifica'}
              </button>
            </div>
            {/* Altezza riservata: l'errore inline non sposta il resto. */}
            <div className="min-h-[72px]" aria-live="polite">
              {linkError && (
                <p
                  id="scanner-link-error"
                  role="alert"
                  className="animate-fade-in rounded-[14px] border border-[#E5484D]/45 border-l-2 border-l-[#E5484D] bg-[#140D1C] px-3 py-2 text-[13px] leading-snug text-[#F6EFE4]"
                >
                  {linkError}
                </p>
              )}
            </div>
          </form>
        )}
      </section>

      {photoCandidates !== null && !draft && (
        <section style={{borderColor:`${aura.primary}35`}} className="mt-4 rounded-2xl border bg-[#1E1428]/95 p-4 space-y-3" aria-label="Prova di identita, conferma richiesta">
          <div className="flex items-start gap-3">
            {identityMode==='photo'&&imagePreview&&<img src={imagePreview} alt="Etichetta" className="h-14 w-11 shrink-0 rounded-lg object-cover border border-white/10" />}
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[10px] uppercase tracking-wider" style={{color:aura.primary}}>
                {identityState==='forte'?'Corrispondenza forte':identityState==='plausibile'?'Da verificare':identityState==='sconosciuto'?'Non verificabile ora':'Nessun candidato'} · conferma tua
              </p>
              <h2 className="break-words text-base font-semibold text-[#F6EFE4]">{identityMode==='name'?'Ricerca':identityMode==='url'?'Dal link':'Letto'}: {[photoIdentity?.brand_leggibile,photoIdentity?.nome_leggibile].filter(Boolean).join(' — ')||'nome non letto'}</h2>
              <p className="text-xs text-[#B8A9C9]">{photoIdentity?.concentrazione_leggibile||'concentrazione non dichiarata'}{photoIdentity?.formato_ml_leggibile?` · ${photoIdentity.formato_ml_leggibile} ml`:''} · {identityReason}</p>
              {identitySource&&<p className="text-[11px] text-[#B8A9C9]/80">{identitySource}. Niente salvato.</p>}
            {enriching&&<p className="text-[11px] font-semibold text-amber-200">Note e foto in arrivo automatico…</p>}
            </div>
          </div>
          {photoCandidates.length===0?(
            <p className="rounded-xl border border-white/10 bg-[#140D1C] px-3 py-2.5 text-sm text-[#F6EFE4]">Nessuna scheda inventata. Crea a mano dai soli dati letti, cerca a mano o riprova.</p>
          ):(
            <ul className="divide-y divide-white/10 rounded-xl border border-white/10 bg-[#140D1C]">
              {photoCandidates.slice(0,3).map(c=>(
                <li key={c.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  {c.foto?.url&&<img src={c.foto.url} alt={`Bottiglia ${c.brand} ${c.nome}`} loading="lazy" className="h-20 w-14 shrink-0 rounded-lg bg-white/5 object-contain" />}
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-semibold text-[#F6EFE4]">{c.brand} — {c.nome}</p>
                    <p className="break-words text-[11px] leading-relaxed text-[#B8A9C9]">{c.concentrazione||'concentrazione non dichiarata'}{c.anno?` · ${c.anno}`:''} · {c.motivo}</p>
                    {(c.source==='web'||c.noteStato||c.foto)&&(
                      c.noteStato==='verificate'&& (c.note_testa||c.note_cuore||c.note_fondo||c.note) ? (
                        <div className="mt-1 space-y-0.5 text-[12px] leading-relaxed text-[#F6EFE4]">
                          {c.note_testa&&<p><span className="text-[#B8A9C9]">Testa:</span> {c.note_testa}</p>}
                          {c.note_cuore&&<p><span className="text-[#B8A9C9]">Cuore:</span> {c.note_cuore}</p>}
                          {c.note_fondo&&<p><span className="text-[#B8A9C9]">Fondo:</span> {c.note_fondo}</p>}
                          {c.note&&<p><span className="text-[#B8A9C9]">Note:</span> {c.note}</p>}
                          <p className="text-[11px] text-[#B8A9C9]">Fonte: {c.sourceType==='casa'?'casa':c.sourceType==='rivenditore'?'rivenditore':'riferimento personale'} · {c.noteFonte?.host||c.host||''}{c.foto?' · foto uso personale, quarantena multiutente':''}</p>
                          {(c.note_originali?.testa||c.note_originali?.cuore||c.note_originali?.fondo||c.note_originali?.lineari)&&(
                            <p className="break-words text-[11px] text-[#B8A9C9]/80">Originale: {[c.note_originali?.testa,c.note_originali?.cuore,c.note_originali?.fondo,c.note_originali?.lineari].filter(Boolean).join(' · ')}</p>
                          )}
                        </div>
                      ) : (
                        <p className="mt-1 text-[12px] font-semibold text-amber-200">Note mancanti — da verificare</p>
                      )
                    )}
                    {(c.differenze||[]).filter(d=>!/note verificate da|Note mancanti/.test(d)).map(d=><p key={d} className="text-[11px] text-amber-200/90">{d}</p>)}
                  </div>
                  <button type="button" disabled={extracting||confirmingCandidateId!==null} onClick={()=>void confirmCandidate(c)} style={{backgroundColor:aura.primary}} className="min-h-11 shrink-0 rounded-full px-4 text-xs font-bold text-[#140D1C] disabled:opacity-50">{confirmingCandidateId===c.id?'Attendi':'Conferma'}</button>
                </li>))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={createManualDraft} className="min-h-11 rounded-full border border-white/15 px-4 text-xs font-semibold text-[#F6EFE4]">Nessuno · crea a mano</button>
            {photoCandidates.length>0&&<button type="button" onClick={()=>setSegnalazione({tipo:'candidato_sbagliato',azione:identityMode,query:[photoIdentity?.brand_leggibile,photoIdentity?.nome_leggibile].filter(Boolean).join(' '),candidati:photoCandidates.map(c=>({brand:c.brand,nome:c.nome,concentrazione:c.concentrazione}))})} className="min-h-11 rounded-full px-3 text-xs font-semibold text-[#B8A9C9]">Non è questo</button>}
            <button type="button" onClick={()=>{setMode('name');setInputName([photoIdentity?.brand_leggibile,photoIdentity?.nome_leggibile].filter(Boolean).join(' '));setPhotoCandidates(null);}} className="min-h-11 rounded-full px-3 text-xs font-semibold text-[#B8A9C9]">Cerca a mano</button>
            {identityMode==='photo'&&<button type="button" onClick={()=>{setMode('photo');setPhotoCandidates(null);setImagePreview(null);}} className="min-h-11 rounded-full px-3 text-xs font-semibold text-[#B8A9C9]">Riprova foto</button>}
            {identityMode==='url'&&<button type="button" onClick={()=>{setMode('url');setPhotoCandidates(null);}} className="min-h-11 rounded-full px-3 text-xs font-semibold text-[#B8A9C9]">Altro link</button>}
          </div>
        </section>
      )}

      {draft && (
        <section
          style={{ borderColor: `${aura.primary}45` }}
          className="mt-6 rounded-[28px] border bg-[#1E1428]/95 p-6 space-y-5 shadow-2xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/10">
            <div className="flex items-center gap-4">
              <BottlePedestal
                src={draftPreviewImg}
                alt={draft.nome || 'Creazione'}
                brand={draft.brand}
                famiglia={draft.famiglia_olfattiva}
                concentrazione={draft.concentrazione}
                size="sm"
                bare={true}
                className="h-20 w-16 shrink-0"
              />
              <div>
                <span
                  style={{ color: aura.primary }}
                  className="font-mono text-[10px] uppercase tracking-wider"
                >
                  Fonte: {modelSource}
                </span>
                <h2 className="font-serif text-2xl text-[#F6EFE4]">
                  {draft.brand} — {draft.nome}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setBottleStudioOpen((v) => !v)}
              style={{ borderColor: `${aura.primary}45`, color: aura.primary }}
              className="flex items-center gap-1.5 rounded-full border bg-[#140D1C] px-4 py-2 text-xs font-semibold transition hover:opacity-90"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Isola flacone</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#140D1C]/85 px-4 py-2.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8A9C9]">
              Verifica fonte:
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={
                  sourceLinks.official ||
                  `https://www.google.com/search?q=${encodeURIComponent(
                    `${draft.brand || ''} ${draft.nome || ''} profumo`
                  )}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-[#1E1428] px-3 py-1 font-mono text-[10px] font-semibold text-[#F6EFE4] transition hover:border-white/40"
              >
                <span>Ricerca web</span>
                <ExternalLink className="h-2.5 w-2.5 opacity-75" />
              </a>
              <button
                type="button"
                onClick={() => {
                  setMode('url');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                style={{ borderColor: `${aura.primary}50`, color: aura.primary }}
                className="rounded-full border bg-[#1E1428] px-3 py-1 font-mono text-[10px] font-semibold transition hover:bg-white/5"
              >
                Importa da Link
              </button>
            </div>
          </div>

          {detectedVariants.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-[#140D1C]/80 px-4 py-3">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#B8A9C9]">
                Altre concentrazioni/versioni:
              </span>
              {detectedVariants.map((variant) => (
                <button
                  key={variant}
                  type="button"
                  disabled={extracting}
                  onClick={() => handleSwitchVariant(variant)}
                  style={{ borderColor: `${aura.primary}50`, color: aura.primary }}
                  className="rounded-full border bg-[#1E1428] px-3 py-1 text-xs font-semibold transition hover:bg-white/5 disabled:opacity-50"
                >
                  Passa a {variant}
                </button>
              ))}
            </div>
          )}

          {bottleStudioOpen && (
            <div
              style={{ borderColor: `${aura.primary}50` }}
              className="rounded-2xl border bg-[#140D1C] p-4 space-y-4"
            >
              <div className="flex items-center justify-between">
                <span
                  style={{ color: aura.primary }}
                  className="font-mono text-[10px] font-bold uppercase tracking-widest"
                >
                  Studio Flacone Puro (PNG trasparente)
                </span>
                <button
                  type="button"
                  onClick={() => setBottleStudioOpen(false)}
                  className="font-mono text-[10px] text-[#B8A9C9] hover:text-white"
                >
                  Chiudi
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  ref={bottleFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setRawBottleSource(f);
                  }}
                />
                <button
                  type="button"
                  onClick={() => bottleFileInputRef.current?.click()}
                  style={{ borderColor: `${aura.primary}45` }}
                  className="flex items-center justify-center gap-2 rounded-xl border bg-[#1E1428] px-3.5 py-2.5 text-xs font-semibold text-[#F6EFE4] hover:border-white/40 transition"
                >
                  <Camera className="h-4 w-4" />
                  <span>Carica foto o incolla (Ctrl+V)</span>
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
                      className="w-full rounded-xl border bg-[#1E1428] pl-8 pr-2.5 py-2 text-xs text-[#F6EFE4] placeholder:text-[#B8A9C9]/45 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (bottleUrlInput.trim()) setRawBottleSource(bottleUrlInput.trim());
                    }}
                    style={{ backgroundColor: aura.primary }}
                    className="rounded-xl px-3 py-2 text-xs font-bold text-[#140D1C]"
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
                  <div className="flex items-center gap-2 text-xs text-[#B8A9C9]">
                    {processingBottle ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Elaborazione...</span>
                      </>
                    ) : processedBlob ? (
                      <>
                        <span className="inline-flex items-center gap-1 text-emerald-300 font-mono text-[11px]">
                          <Check className="h-3.5 w-3.5" />
                          Flacone pronto
                        </span>
                        <button
                          type="button"
                          disabled={syncingBottleDb}
                          onClick={handleSyncBottleToGlobalDb}
                          style={{ borderColor: `${aura.primary}60`, color: aura.primary }}
                          className="inline-flex items-center gap-1.5 rounded-full border bg-[#1E1428] px-3 py-1 font-mono text-[10px] font-bold transition hover:bg-white/5 disabled:opacity-50"
                        >
                          {syncingBottleDb ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Database className="h-3 w-3" />
                          )}
                          <span>Aggiorna DB</span>
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label
                  style={{ color: aura.primary }}
                  className="block text-[10px] font-mono uppercase mb-1"
                >
                  Maison
                </label>
                <input
                  type="text"
                  value={draft.brand || ''}
                  onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                />
              </div>
              <div>
                <label
                  style={{ color: aura.primary }}
                  className="block text-[10px] font-mono uppercase mb-1"
                >
                  Creazione
                </label>
                <input
                  type="text"
                  value={draft.nome || ''}
                  onChange={(e) => setDraft({ ...draft, nome: e.target.value })}
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                />
              </div>
              <div>
                <label
                  style={{ color: aura.primary }}
                  className="block text-[10px] font-mono uppercase mb-1"
                >
                  Famiglia Pura
                </label>
                <select
                  value={draft.famiglia_olfattiva || ''}
                  onChange={(e) => {
                    const nextFam = e.target.value;
                    setDraft({ ...draft, famiglia_olfattiva: nextFam || null });
                    setCustomAura(resolveAura(nextFam || null, draft.nome));
                  }}
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                >
                  <option value="" className="bg-[#140D1C]">
                    non dichiarato
                  </option>
                  {draft.famiglia_olfattiva &&
                    !(PURE_FAMILIES as readonly string[]).includes(draft.famiglia_olfattiva) && (
                      <option value={draft.famiglia_olfattiva} className="bg-[#140D1C]">
                        {draft.famiglia_olfattiva}
                      </option>
                    )}
                  {PURE_FAMILIES.map((f) => (
                    <option key={f} value={f} className="bg-[#140D1C]">
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  style={{ color: aura.primary }}
                  className="block text-[10px] font-mono uppercase mb-1"
                >
                  Naso (Maître Parfumeur)
                </label>
                <div className="relative">
                  <UserCheck className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#B8A9C9]" />
                  <input
                    type="text"
                    value={draft.naso || ''}
                    onChange={(e) => setDraft({ ...draft, naso: e.target.value })}
                    placeholder="non dichiarato"
                    className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] pl-8 pr-3 py-2 text-xs text-[#F6EFE4]"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[10px] font-mono uppercase text-[#B8A9C9] mb-1">
                  Concentrazione
                </label>
                <input
                  type="text"
                  value={draft.concentrazione || ''}
                  onChange={(e) => setDraft({ ...draft, concentrazione: e.target.value })}
                  placeholder="non dichiarato"
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-[#B8A9C9] mb-1">
                  Formato Riferimento (ml)
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={draft.formato_ml ?? ''}
                  placeholder="non dichiarato"
                  onChange={(e) =>
                    setDraft({ ...draft, formato_ml: numOrNull(e.target.value) })
                  }
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-[#B8A9C9] mb-1">
                  Prezzo Listino Ufficiale
                </label>
                <input
                  type="text"
                  value={draft.prezzo_stimato_euro || ''}
                  onChange={(e) =>
                    setDraft({ ...draft, prezzo_stimato_euro: e.target.value })
                  }
                  placeholder="non dichiarato"
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="block text-[10px] font-mono uppercase text-[#B8A9C9] mb-1">
                  Note di Testa
                </label>
                <input
                  type="text"
                  value={draft.note_testa || ''}
                  placeholder="non dichiarato"
                  onChange={(e) => setDraft({ ...draft, note_testa: e.target.value })}
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-[#B8A9C9] mb-1">
                  Note di Cuore
                </label>
                <input
                  type="text"
                  value={draft.note_cuore || ''}
                  placeholder="non dichiarato"
                  onChange={(e) => setDraft({ ...draft, note_cuore: e.target.value })}
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase text-[#B8A9C9] mb-1">
                  Note di Fondo
                </label>
                <input
                  type="text"
                  value={draft.note_fondo || ''}
                  placeholder="non dichiarato"
                  onChange={(e) => setDraft({ ...draft, note_fondo: e.target.value })}
                  className="w-full rounded-[14px] border border-white/10 bg-[#140D1C] px-3 py-2 text-xs text-[#F6EFE4]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-2xl border border-white/10 bg-[#140D1C]/80 px-4 py-3 text-xs text-[#B8A9C9]">
              <span>Stagione: {draft.stagione_ideale || 'non dichiarato'}</span>
              <span>Occasione: {draft.occasione_ideale || 'non dichiarato'}</span>
              <span>Longevita: {draft.voto_longevita ?? 'non dichiarato'}</span>
              <span>Scia: {draft.voto_scia ?? 'non dichiarato'}</span>
              <span>Proiezione: {draft.voto_proiezione ?? 'non dichiarato'}</span>
              <span>Complessita: {draft.voto_complessita ?? 'non dichiarato'}</span>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-white/10">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded-full px-4 py-2.5 text-xs font-semibold text-[#B8A9C9] hover:text-[#F6EFE4]"
              >
                Annulla
              </button>

              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  disabled={savingTarget !== null || processingBottle}
                  onClick={() => saveWithDestination('radar')}
                  style={{ borderColor: aura.primary, color: aura.primary }}
                  className="flex items-center justify-center gap-2 rounded-full border bg-[#140D1C] px-5 py-2.5 text-xs font-bold transition hover:bg-white/5 disabled:opacity-50"
                >
                  <Compass className="h-3.5 w-3.5" />
                  <span>
                    {savingTarget === 'radar'
                      ? 'Invio al Radar...'
                      : 'Invia al Testing Radar'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={savingTarget !== null || processingBottle}
                  onClick={() => saveWithDestination('collezione')}
                  style={{ backgroundColor: aura.primary }}
                  className="flex items-center justify-center gap-2 rounded-full px-6 py-2.5 text-xs font-bold text-[#140D1C] transition hover:opacity-90 disabled:opacity-50"
                >
                  <Library className="h-3.5 w-3.5" />
                  <span>
                    {savingTarget === 'collezione'
                      ? 'Registrazione...'
                      : 'Custodisci in Collezione'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
      <SegnalazioneErrore contesto={segnalazione} messaggio="Qualcosa non ha funzionato." />
    </main>
  );
}
