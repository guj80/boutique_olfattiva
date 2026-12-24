export interface SchedaProvenance {
  fonte_tipo: 'ufficiale' | 'aggregatore' | 'rivenditore' | 'sconosciuta' | 'sospetta' | 'assente';
  fonte_host: string | null;
  fonte_url: string | null;
  fonte_motivo: string;
  data_rilevazione: string | null;
  piramide_dichiarata: 'completa' | 'parziale' | 'lineare_senza_livelli' | 'assente';
  livelli_dichiarati: string[];
  quarantena: { motivo: string; segnalata_il: string } | null;
  promuovibile: boolean;
  motivi_blocco: string[];
  etichetta: string;
}
export function normalizeIdentity(value: any): string;
export function hostMatchesDomain(host: string, domain: string): boolean;
export function classifySourceHost(rawUrl: any, opts?: { officialHost?: string | null; verifiedOfficialHost?: string | null }): { tipo: string; host: string | null; url: string | null; motivo: string };
export function declaredPyramid(row?: any): { tipo: string; livelli_dichiarati: string[]; note_lineari: boolean };
export function schedaProvenance(row?: any, opts?: { officialHost?: string | null; verifiedOfficialHost?: string | null }): SchedaProvenance;
export const QUARANTINE: Array<{ brand: string | null; nome: string; segnalata_il: string; motivo: string }>;
export function quarantineFor(row?: any): { brand: string | null; nome: string; segnalata_il: string; motivo: string } | null;
export function isQuarantined(row: any): boolean;
export function valutaFonteImport(opts: { fonteUrl: any; officialHostServer?: string | null; officialHostClient?: string | null; sourceType?: string | null; sourceHostClient?: string | null }): any;
