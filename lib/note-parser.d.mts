export interface NoteOriginali { testa: string | null; cuore: string | null; fondo: string | null; lineari: string | null; }
export interface ParsedNotes {
  note_testa: string | null; note_cuore: string | null; note_fondo: string | null;
  note: string | null; note_originali: NoteOriginali;
  noteStato: 'verificate' | 'mancanti'; evidenzaNote: string | null;
}
export function harmonizeNote(original: string): string;
export function splitNoteList(value: string): string[];
export function parseNotesFromLines(lines: string[]): ParsedNotes;
export function linesFromHtml(html: string): string[];
export function parseNotesFromHtml(html: string): ParsedNotes;
export function originaliBreve(noteOriginali: NoteOriginali | null | undefined): string;
export function applyCandidateNotes<T extends Record<string, any>>(candidate: T, html: string | null): T & ParsedNotes & { noteFonte: { host: string; tipo: string }; differenze: string[] };
