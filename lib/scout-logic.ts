import { apiFetch } from '@/lib/api-fetch';
import { isEligibleForSuggestion } from '@/lib/catalogo-qualita';
import type { SchedaProvenance } from '@/lib/provenienza.mjs';

export type ScoutMode = 'trittico' | 'ultranicchia';
export type ScoutCategory = 'Designer' | 'Nicchia' | 'Artistico' | 'Ultra-Nicchia';

export interface ScoutFilters {
  mode: ScoutMode;
  scoutFamily: string;
  lastFamily?: string | null;
  freeQuery?: string;
  includeNotes: string[];
  excludeNotes: string[];
}

export interface ScoutProposal {
  brand: string;
  nome: string;
  concentrazione: string | null;
  famiglia_olfattiva: string | null;
  accordi?: string | string[] | null;
  naso: string | null;
  note_testa: string | null;
  note_cuore: string | null;
  note_fondo: string | null;
  categoria: ScoutCategory;
  fonte: 'catalogo' | 'ultranicchia';
  motivo: string;
  dominanza?: 'dominante' | 'forte' | 'presente' | null;
  evidenza_famiglia?: string | null;
  categoria_fonte?: 'lista' | 'esclusione';
  qualita_dati?: string[];
  anno?: number | null;
  provenienza?: SchedaProvenance;
  contrasto?: { score: number | null; motivi: string[] } | null;
  url_foto_vetrina: string | null;
}

export interface ScoutResponse {
  proposals: ScoutProposal[];
  resolvedFamily: string | null;
  totalMatches: number;
  avviso?: string | null;
  qualita?: { candidati: number; eleggibili: number; esclusi_scheda_incompleta?: number };
}

export function normalizeScoutKey(value?: string | null): string {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function makeScoutPairKey(brand?: string | null, name?: string | null): string {
  return `${normalizeScoutKey(brand)}|${normalizeScoutKey(name)}`;
}

function proposalKey(item: ScoutProposal): string {
  return makeScoutPairKey(item.brand, item.nome);
}

function hasCompleteSheet(item: ScoutProposal): boolean {
  return isEligibleForSuggestion({ brand: item.brand, name: item.nome, famiglia: item.famiglia_olfattiva, accordi: item.accordi ?? null, note_testa: item.note_testa, note_cuore: item.note_cuore, note_fondo: item.note_fondo });
}

export function ownedListForPrompt(owned: { brand?: string | null; nome?: string | null }[]): string[] {
  return owned.map((p) => makeScoutPairKey(p.brand, p.nome)).filter((k) => k !== '|');
}

export function filterNewProposals(proposals: ScoutProposal[], ownedKeys: string[] = []): ScoutProposal[] {
  const seen = new Set<string>(ownedKeys);
  const out: ScoutProposal[] = [];
  for (const item of proposals || []) {
    const key = proposalKey(item);
    if (!key || key === '|' || seen.has(key)) continue;
    if (!hasCompleteSheet(item)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export async function collectProposals(filters: ScoutFilters, ownedKeys: string[] = [], excludedKeys: string[] = []): Promise<ScoutResponse> {
  const collected: ScoutProposal[] = [];
  const seen = new Set<string>([...ownedKeys, ...excludedKeys]);
  let resolvedFamily: string | null = null;
  let totalMatches = 0;
  let avviso: string | null = null;
  let qualita: ScoutResponse['qualita'];
  for (let attempt = 0; attempt < 4 && collected.length < 3; attempt += 1) {
    const res = await apiFetch('/api/scout', { method: 'POST', body: JSON.stringify({ ...filters, scoutFamily: resolvedFamily ?? filters.scoutFamily, excludedKeys: Array.from(seen) }) });
    const data = (await res.json()) as ScoutResponse & { error?: string };
    if (!res.ok) throw new Error(data.error || `Scout non disponibile (${res.status})`);
    resolvedFamily = data.resolvedFamily ?? resolvedFamily;
    totalMatches = data.totalMatches ?? totalMatches;
    avviso = data.avviso ?? avviso;
    qualita = data.qualita ?? qualita;
    const fresh = filterNewProposals(data.proposals || [], Array.from(seen));
    if (fresh.length === 0) { for (const item of data.proposals || []) seen.add(proposalKey(item)); continue; }
    for (const item of fresh) {
      if (collected.length >= 3) break;
      collected.push(item);
      seen.add(proposalKey(item));
    }
  }
  if (collected.length < 3 && !avviso) avviso = `Schede complete verificate insufficienti per criteri esatti: trovate ${collected.length}. Nessun profumo senza note, incompleto o fuori criterio aggiunto.`;
  return { proposals: collected, resolvedFamily, totalMatches, avviso: collected.length < 3 ? avviso : null, qualita };
}
