// Tipi per lib/potenziamenti.mjs (logica pura, test: scripts/potenziamenti.test.mjs)
export type LivelloNota = 'qualsiasi' | 'testa' | 'cuore' | 'fondo';
export interface Completeness { eligible: boolean; missing: string[]; layerCount: number; noteCount: number; accordCount: number }
export interface SearchHit<T = any> { profumo: T; matchedIn: string[]; personale: boolean; completeness: Completeness }
export interface SearchOpts {
  q?: string; includeNotes?: string[]; excludeNotes?: string[]; layer?: LivelloNota;
  stagione?: string; occasione?: string; minStelle?: number; soloComplete?: boolean;
  tab?: string; sort?: 'nome' | 'stelle' | 'completezza' | 'originale';
}
export interface SimilarHit<T = any> { profumo: T; score: number; parts: Record<string, { score: number; shared: string[] }>; sharedCount: number; motivo: string }
export interface StagingRow {
  brand_input: string; brand_canonico: string; nome: string; concentrazione: string | null;
  note_testa: string | null; note_cuore: string | null; note_fondo: string | null;
  fonte_dettagli: unknown[]; stato: 'needs_review';
}
export function fold(v: unknown): string;
export function canon(v: unknown): string;
export function parseList(v: unknown): string[];
export function layersOf(p: any): { testa: string[]; cuore: string[]; fondo: string[]; lineari: string[] };
export function accordsOf(p: any): string[];
export function completeness(p: any): Completeness;
export const PERSONAL_FIELDS: Set<string>;
export function searchCollection<T = any>(rows: T[], opts?: SearchOpts): SearchHit<T>[];
export function noteFacets(rows: any[]): { nota: string; n: number }[];
export function similarHonest<T = any>(target: T, rows: T[], opts?: { limit?: number }): {
  targetEligible: boolean; targetMissing: string[]; excludedIncomplete: number; results: SimilarHit<T>[];
};
export function classifyCandidate(c: any): 'A' | 'B' | 'C' | 'D';
export function validateCandidateNotes(c: any): string | null;
export function concentrationKey(v: unknown): string;
export function buildStagingPayload(input: {
  brand: string; officialHost?: string; candidates: any[]; existing?: any[]; now?: string;
}): { rows: StagingRow[]; skipped: { nome: string; motivo: string }[] };
