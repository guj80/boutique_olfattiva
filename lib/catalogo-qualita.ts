// Criterio unico di qualita scheda. Metrica note vuota/lineare/parziale/completa,
// includendo note_olfattive lineari oltre a testa/cuore/fondo.
import { classificaNote } from './note-olfattive.mjs';
export type PerfumeSheetInput = {
  brand?: string | null; marca?: string | null;
  name?: string | null; nome?: string | null;
  family?: string | null; famiglia?: string | null;
  main_accords?: string | string[] | null; accordi?: string | string[] | null;
  top_notes?: string | string[] | null; note_testa?: string | string[] | null;
  middle_notes?: string | string[] | null; note_cuore?: string | string[] | null;
  base_notes?: string | string[] | null; note_fondo?: string | string[] | null;
  note_olfattive?: string | string[] | null; descrizione?: string | null;
  [key: string]: unknown;
};
export type SheetAssessment = {
  eligible: boolean; missing: string[]; noteCount: number; layerCount: number;
  noteLayers: number; accordCount: number; hasFamily: boolean;
  noteState: string; noteClass: string;
};
const GENERIC = new Set(['note di testa','note di cuore','note di fondo','top notes','middle notes','base notes','head notes','heart notes']);
export function parseSheetList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : String(value || '').split(/[,;|•·]/);
  const seen = new Set<string>(); const out: string[] = [];
  for (const item of items) {
    const clean = String(item || '').replace(/\s+/g, ' ').trim();
    const key = clean.toLowerCase();
    if (!clean || GENERIC.has(key) || seen.has(key)) continue;
    seen.add(key); out.push(clean);
  }
  return out;
}
export function perfumeNoteLayers(p: PerfumeSheetInput) {
  return { testa: parseSheetList(p.top_notes ?? p.note_testa), cuore: parseSheetList(p.middle_notes ?? p.note_cuore),
    fondo: parseSheetList(p.base_notes ?? p.note_fondo), lineari: parseSheetList(p.note_olfattive) };
}
export function statoNote(p: PerfumeSheetInput) {
  const l = perfumeNoteLayers(p);
  return classificaNote({ testa: l.testa, cuore: l.cuore, fondo: l.fondo, lineari: l.lineari, descrizione: p.descrizione ?? '' });
}
export function assessPerfumeSheet(p: PerfumeSheetInput): SheetAssessment {
  const layers = perfumeNoteLayers(p);
  const layerCount = [layers.testa, layers.cuore, layers.fondo].filter((x) => x.length > 0).length;
  const distinct = new Set([...layers.testa, ...layers.cuore, ...layers.fondo, ...layers.lineari].map((x) => x.toLowerCase()));
  const noteCount = distinct.size;
  const accordCount = parseSheetList(p.main_accords ?? p.accordi).length;
  const hasFamily = Boolean(String(p.family ?? p.famiglia ?? '').trim()) || accordCount > 0;
  const c = statoNote(p);
  const missing: string[] = [];
  if (!String(p.brand ?? p.marca ?? '').trim()) missing.push('brand');
  if (!String(p.name ?? p.nome ?? '').trim()) missing.push('nome');
  if (!String(p.family ?? p.famiglia ?? '').trim()) missing.push('famiglia');
  if (accordCount === 0) missing.push('accordi');
  if (noteCount < 2) missing.push('note_insufficienti');
  if (layerCount < 2 && layers.lineari.length < 2) missing.push('livelli_note_insufficienti');
  return { eligible: missing.length === 0, missing, noteCount, layerCount, noteLayers: layerCount,
    accordCount, hasFamily, noteState: c.stato, noteClass: c.classe };
}
export function isEligibleForSuggestion(p: PerfumeSheetInput): boolean { return assessPerfumeSheet(p).eligible; }
export function sheetQualityIssues(p: PerfumeSheetInput): string[] { return assessPerfumeSheet(p).missing; }
export function summarizeCatalogQuality(rows: PerfumeSheetInput[]) {
  const summary = { totale: rows.length, eleggibili: 0, non_eleggibili: 0, senza_brand: 0, senza_nome: 0,
    senza_famiglia: 0, senza_accordi: 0, senza_note: 0, note_insufficienti: 0, livelli_insufficienti: 0,
    note_vuote: 0, note_lineari: 0, note_parziali: 0, note_complete: 0, classe_A: 0, classe_B: 0, classe_C: 0, classe_D: 0 };
  for (const row of rows) {
    const a = assessPerfumeSheet(row);
    if (a.eligible) summary.eleggibili += 1; else summary.non_eleggibili += 1;
    if (a.missing.includes('brand')) summary.senza_brand += 1;
    if (a.missing.includes('nome')) summary.senza_nome += 1;
    if (a.missing.includes('famiglia')) summary.senza_famiglia += 1;
    if (a.missing.includes('accordi')) summary.senza_accordi += 1;
    if (a.noteCount === 0) summary.senza_note += 1;
    if (a.missing.includes('note_insufficienti')) summary.note_insufficienti += 1;
    if (a.missing.includes('livelli_note_insufficienti')) summary.livelli_insufficienti += 1;
    if (a.noteState === 'vuota') summary.note_vuote += 1;
    if (a.noteState === 'lineare') summary.note_lineari += 1;
    if (a.noteState === 'parziale') summary.note_parziali += 1;
    if (a.noteState === 'completa') summary.note_complete += 1;
    summary[`classe_${a.noteClass}` as 'classe_A' | 'classe_B' | 'classe_C' | 'classe_D'] += 1;
  }
  return summary;
}
