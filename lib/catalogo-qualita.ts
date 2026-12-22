// Criterio unico di qualita scheda. Metrica note: vuota/lineare/parziale/completa,
// includendo note_olfattive lineari (non ripartite) oltre a testa/cuore/fondo.
import { classificaNote } from './note-olfattive.mjs';
export type PerfumeSheetInput = {
  brand?: string | null; marca?: string | null; name?: string | null; nome?: string | null;
  family?: string | null; famiglia?: string | null;
  main_accords?: string | string[] | null; accordi?: string | string[] | null;
  top_notes?: string | string[] | null; middle_notes?: string | string[] | null; base_notes?: string | string[] | null;
  note_testa?: string | string[] | null; note_cuore?: string | string[] | null; note_fondo?: string | string[] | null;
  note_olfattive?: string | string[] | null; descrizione?: string | null;
  note?: { testa?: string | string[] | null; cuore?: string | string[] | null; fondo?: string | string[] | null } | null;
};
export type SheetAssessment = {
  eleggibile: boolean; issues: string[]; layers: ReturnType<typeof perfumeNoteLayers>;
  note_state: string; note_class: string;
};
const PLACEHOLDERS = new Set(['', 'unknown', 'sconosciuta', 'sconosciuto', 'n/d', 'nd', 'none', 'null', '-', 'non dichiarate', 'non dichiarata']);
export function parseSheetList(value: string | string[] | null | undefined): string[] {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[,;|]/);
  const seen = new Set<string>(); const out: string[] = [];
  for (const item of raw) { const clean = String(item || '').trim(); const key = clean.toLowerCase();
    if (PLACEHOLDERS.has(key) || seen.has(key)) continue; seen.add(key); out.push(clean); }
  return out;
}
export function perfumeNoteLayers(p: PerfumeSheetInput) {
  return {
    testa: parseSheetList(p.top_notes ?? p.note_testa ?? p.note?.testa),
    cuore: parseSheetList(p.middle_notes ?? p.note_cuore ?? p.note?.cuore),
    fondo: parseSheetList(p.base_notes ?? p.note_fondo ?? p.note?.fondo),
    lineari: parseSheetList(p.note_olfattive),
  };
}
export function statoNote(p: PerfumeSheetInput) {
  const l = perfumeNoteLayers(p);
  return classificaNote({ testa: l.testa, cuore: l.cuore, fondo: l.fondo, lineari: l.lineari, descrizione: p.descrizione ?? '' });
}
export function hasSufficientNotes(p: PerfumeSheetInput): boolean {
  const l = perfumeNoteLayers(p);
  const layers = [l.testa, l.cuore, l.fondo].filter((x) => x.length > 0);
  const distinct = new Set([...l.testa, ...l.cuore, ...l.fondo, ...l.lineari].map((x) => x.toLowerCase()));
  return distinct.size >= 2 && (layers.length >= 2 || (layers.length === 0 && l.lineari.length >= 2));
}
export function sheetQualityIssues(p: PerfumeSheetInput): string[] {
  const issues: string[] = [];
  const stato = statoNote(p).stato;
  if (stato === 'vuota') issues.push('note_non_dichiarate');
  if (stato === 'lineare') issues.push('note_lineari_non_ripartite');
  if (stato === 'parziale') issues.push('piramide_parziale');
  if (!hasSufficientNotes(p) && stato !== 'vuota') issues.push('note_insufficienti');
  if (!String(p.family ?? p.famiglia ?? '').trim()) issues.push('famiglia_mancante');
  if (parseSheetList(p.main_accords ?? p.accordi).length === 0) issues.push('accordi_mancanti');
  return issues;
}
export function isEligibleForSuggestion(p: PerfumeSheetInput): boolean {
  return sheetQualityIssues(p).filter((i) => i !== 'note_lineari_non_ripartite').length === 0;
}
export function assessPerfumeSheet(p: PerfumeSheetInput): SheetAssessment {
  const c = statoNote(p);
  return { eleggibile: isEligibleForSuggestion(p), issues: sheetQualityIssues(p),
    layers: perfumeNoteLayers(p), note_state: c.stato, note_class: c.classe };
}
export function summarizeCatalogQuality(rows: PerfumeSheetInput[]) {
  const s = { totale: rows.length, eleggibili: 0, suggeribili: 0, senza_note: 0, note_vuote: 0,
    note_lineari: 0, note_parziali: 0, note_complete: 0, classe_A: 0, classe_B: 0, classe_C: 0,
    classe_D: 0, senza_famiglia: 0, senza_accordi: 0 };
  for (const p of rows) {
    const c = statoNote(p);
    if (c.stato === 'vuota') { s.note_vuote++; s.senza_note++; }
    if (c.stato === 'lineare') s.note_lineari++;
    if (c.stato === 'parziale') s.note_parziali++;
    if (c.stato === 'completa') s.note_complete++;
    s[`classe_${c.classe}` as 'classe_A' | 'classe_B' | 'classe_C' | 'classe_D']++;
    if (!String(p.family ?? p.famiglia ?? '').trim()) s.senza_famiglia++;
    if (parseSheetList(p.main_accords ?? p.accordi).length === 0) s.senza_accordi++;
    if (isEligibleForSuggestion(p)) { s.eleggibili++; s.suggeribili++; }
  }
  return s;
}
