import { apiFetch } from '@/lib/api-fetch';
import { isEligibleForSuggestion } from '@/lib/catalogo-qualita';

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
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function makeScoutPairKey(brand?: string | null, name?: string | null): string {
  return `${normalizeScoutKey(brand)}|${normalizeScoutKey(name)}`;
}

function proposalKey(item: ScoutProposal): string {
  return makeScoutPairKey(item.brand, item.nome);
}

function hasCompleteSheet(item: ScoutProposal): boolean {
  return isEligibleForSuggestion({
    brand: item.brand,
    name: item.nome,
    famiglia: item.famiglia_olfattiva,
    accordi: item.accordi ?? item.famiglia_olfattiva,
    note_testa: item.note_testa,
    note_cuore: item.note_cuore,
    note_fondo: item.note_fondo,
  });
}

export function filterNewProposals(items: ScoutProposal[], existingKeys: Set<string>): ScoutProposal[] {
  const seen = new Set<string>();
  const out: ScoutProposal[] = [];
  for (const item of items || []) {
    const key = proposalKey(item);
    if (!key || key === '|' || seen.has(key) || existingKeys.has(key)) continue;
    // Difesa in profondita: anche se una vecchia API restituisse una scheda
    // senza note, il client non la propone mai.
    if (!hasCompleteSheet(item)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export async function collectScoutProposals(filters: ScoutFilters, existingKeys: Set<string>): Promise<ScoutResponse> {
  const collected: ScoutProposal[] = [];
  const collectedKeys = new Set<string>(existingKeys);
  let resolvedFamily: string | null = null;
  let totalMatches = 0;
  let avviso: string | null = null;
  let qualita: ScoutResponse['qualita'];

  for (let attempt = 0; attempt < 4 && collected.length < 3; attempt += 1) {
    const res = await apiFetch('/api/scout', {
      method: 'POST',
      body: JSON.stringify({ ...filters, excludeKeys: Array.from(collectedKeys) }),
    });
    const data = (await res.json()) as ScoutResponse;
    resolvedFamily = data.resolvedFamily ?? resolvedFamily;
    totalMatches = data.totalMatches ?? totalMatches;
    avviso = data.avviso ?? avviso;
    qualita = data.qualita ?? qualita;
    const fresh = filterNewProposals(data.proposals || [], collectedKeys);
    if (fresh.length === 0) break;
    for (const item of fresh) {
      if (collected.length >= 3) break;
      collected.push(item);
      collectedKeys.add(proposalKey(item));
    }
  }

  if (collected.length < 3 && !avviso) {
    avviso = 'Fallback dichiarato: schede complete insufficienti, nessun profumo senza note aggiunto.';
  }
  return { proposals: collected, resolvedFamily, totalMatches, avviso: collected.length < 3 ? avviso : null, qualita };
}
