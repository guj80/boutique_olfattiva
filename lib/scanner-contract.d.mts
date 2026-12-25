export interface NoteGateResult {
  ok: boolean;
  stato: 'piramide-completa' | 'piramide-parziale' | 'lineari' | 'mancanti';
  mancanti: string[];
  motivo: string;
}
export interface SchedaChecklist {
  completa: boolean;
  salvabile: boolean;
  mancanti: string[];
  noteStato: NoteGateResult['stato'];
  gateNote: NoteGateResult;
  provenienza: { tipo: string; host: string | null; url: string | null } | null;
}
export function foldScannerText(v: unknown): string;
export function scannerConcentrationBucket(raw: unknown): string;
export function noteGate(input?: Record<string, any>): NoteGateResult;
export function schedaChecklist(s?: Record<string, any>): SchedaChecklist;
export function samePerfumeIdentity(a: any, b: any): boolean;
export function mergeCatalogWebCandidates(catalogo?: any[], web?: any[]): any[];
export function fetchAllPages(
  build: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>,
  opts?: { pageSize?: number; maxPages?: number },
): Promise<{ data: any[]; error: Error | null }>;
export function hasDuplicateIdentity(rows: any[], opts: {
  nome: string; concentrazione?: string | null;
  nameKey?: string; concKey?: string; requireNotes?: boolean;
}): boolean;
export function enrichOutcome(result?: { status?: string; error?: string }): {
  esito: 'aggiornata' | 'budget' | 'non-trovata' | 'dati-invalidi';
  httpStatus: number; updated: boolean; error: string | null;
};
export function validateEan(raw: unknown): { ok: boolean; code: string | null; motivo: string };
