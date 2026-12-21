// Criterio unico di qualita scheda per Scout e suggerimenti.
// Un profumo e suggeribile solo con note sufficienti, famiglia e accordi:
// mai riempire un trittico con schede senza note.
export type PerfumeSheetInput = {
  brand?: string | null;
  marca?: string | null;
  name?: string | null;
  nome?: string | null;
  family?: string | null;
  famiglia?: string | null;
  main_accords?: string | string[] | null;
  accordi?: string | string[] | null;
  top_notes?: string | string[] | null;
  middle_notes?: string | string[] | null;
  base_notes?: string | string[] | null;
  note_testa?: string | string[] | null;
  note_cuore?: string | string[] | null;
  note_fondo?: string | string[] | null;
  note?: { testa?: string | string[] | null; cuore?: string | string[] | null; fondo?: string | string[] | null } | null;
};

const PLACEHOLDERS = new Set(['', 'unknown', 'sconosciuta', 'sconosciuto', 'n/d', 'nd', 'none', 'null', '-', 'non dichiarate', 'note non dichiarate']);

export function parseSheetList(value: string | string[] | null | undefined): string[] {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[,;|]/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item || '').trim();
    const key = clean.toLowerCase();
    if (PLACEHOLDERS.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function meaningful(value: string | null | undefined): boolean {
  return !PLACEHOLDERS.has(String(value || '').trim().toLowerCase());
}

export type SheetAssessment = {
  eligible: boolean;
  noteCount: number;
  noteLayers: number;
  accordCount: number;
  hasFamily: boolean;
  missing: string[];
};

export function assessPerfumeSheet(input: PerfumeSheetInput): SheetAssessment {
  const layers = [
    parseSheetList(input.top_notes ?? input.note_testa ?? input.note?.testa),
    parseSheetList(input.middle_notes ?? input.note_cuore ?? input.note?.cuore),
    parseSheetList(input.base_notes ?? input.note_fondo ?? input.note?.fondo),
  ];
  const distinctNotes = new Set(layers.flat().map((n) => n.toLowerCase()));
  const accords = parseSheetList(input.main_accords ?? input.accordi);
  // Nel catalogo la famiglia e derivata dagli accordi principali: senza
  // famiglia esplicita servono comunque accordi verificabili.
  const hasFamily = meaningful(input.family ?? input.famiglia) || accords.length > 0;
  const missing: string[] = [];
  if (!meaningful(input.brand ?? input.marca)) missing.push('marca');
  if (!meaningful(input.name ?? input.nome)) missing.push('nome');
  if (distinctNotes.size < 3) missing.push('note_insufficienti');
  if (layers.filter((l) => l.length > 0).length < 2) missing.push('livelli_note_insufficienti');
  if (!hasFamily) missing.push('famiglia');
  if (accords.length < 1) missing.push('accordi');
  return {
    eligible: missing.length === 0,
    noteCount: distinctNotes.size,
    noteLayers: layers.filter((l) => l.length > 0).length,
    accordCount: accords.length,
    hasFamily,
    missing,
  };
}

export function isEligibleForSuggestion(input: PerfumeSheetInput): boolean {
  return assessPerfumeSheet(input).eligible;
}

function noteText(input: PerfumeSheetInput): string {
  return [input.top_notes, input.middle_notes, input.base_notes, input.note_testa, input.note_cuore, input.note_fondo]
    .map((v) => (Array.isArray(v) ? v.join(', ') : String(v || '')))
    .join(' ')
    .toLowerCase();
}

export function summarizeCatalogQuality(rows: PerfumeSheetInput[]) {
  const summary = {
    totale: rows.length,
    senza_note: 0,
    note_insufficienti: 0,
    senza_famiglia: 0,
    senza_accordi: 0,
    eleggibili_suggerimenti: 0,
    non_eleggibili: 0,
    con_nota_sangue: 0,
    con_nota_neve: 0,
  };
  for (const row of rows) {
    const a = assessPerfumeSheet(row);
    if (a.noteCount === 0) summary.senza_note += 1;
    if (a.missing.includes('note_insufficienti') || a.missing.includes('livelli_note_insufficienti')) summary.note_insufficienti += 1;
    if (!a.hasFamily) summary.senza_famiglia += 1;
    if (a.accordCount === 0) summary.senza_accordi += 1;
    if (a.eligible) summary.eleggibili_suggerimenti += 1;
    else summary.non_eleggibili += 1;
    const text = noteText(row);
    if (/\b(blood|sangue)\b/.test(text)) summary.con_nota_sangue += 1;
    if (/\b(snow|neve)\b/.test(text)) summary.con_nota_neve += 1;
  }
  return summary;
}
