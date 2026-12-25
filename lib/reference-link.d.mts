import type { NoteOriginali } from './note-parser.mjs';
export interface ReferenceLink {
  ok: boolean; reason?: string; source?: 'Fragrantica' | 'Parfumo';
  host?: string; domain?: string; url?: string;
  brand?: string | null; nome?: string | null;
}
export interface ReferencePreview {
  brand: string | null; nome: string | null; concentrazione: string | null; anno: number | null;
  note_testa: string | null; note_cuore: string | null; note_fondo: string | null; note: string | null;
  note_originali: NoteOriginali; noteStato: 'verificate' | 'mancanti';
  foto: { url: string; fonte: string; fonteUrl: string; host: string; diritto: string; registrata_il: string } | null;
  fonte: { tipo: string; label: string; host: string; url: string; diritti: string };
  differenze: string[];
}
export function classifyReferenceLink(raw: string): ReferenceLink;
export function parseReferencePage(link: ReferenceLink, html?: string): ReferencePreview;
export function harmonizeNote(original: string): string;
