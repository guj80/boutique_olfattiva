// Tipi per lib/segnalazione.mjs (logica pura, test: scripts/segnalazione.test.mjs)
export interface CandidatoSegnalazione { brand: string; nome: string; concentrazione: string | null }
export interface SegnalazioneSanitizzata {
  tipo: string; pagina: string; azione: string; query: string; errore: string;
  candidati: CandidatoSegnalazione[]; versione: string;
}
export function sanitizzaSegnalazione(input?: Record<string, unknown>): SegnalazioneSanitizzata;
export function severitaSegnalazione(s: SegnalazioneSanitizzata): string;
export function fingerprintSegnalazione(s: SegnalazioneSanitizzata): string;
export function valutaInvio(opts: {
  recenti?: Array<{ fingerprint: string; created_at: string; id?: string }>;
  fingerprint: string; ora?: number; maxOra?: number; finestraDuplicatoMs?: number;
}): { ok: boolean; motivo?: string; id?: string | null };
