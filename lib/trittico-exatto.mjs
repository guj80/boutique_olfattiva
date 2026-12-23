// Criteri esatti Trittico: nessuna approssimazione, nessuna invenzione.
// Scheda completa verificata = brand + nome + accordi + famiglia canonica
// derivata da accordi esatti + almeno 3 note distinte su almeno 2 livelli
// della piramide. Note lineari/solo accordi/parziali non bastano.
export const FAMILY_ACCORDS = {
  Agrumata: ['citrus', 'citrusy'],
  Aromatica: ['aromatic', 'herbal', 'lavender', 'fougere'],
  Marina: ['marine', 'aquatic', 'ozonic', 'salty', 'watery', 'mineral'],
  Floreale: ['floral', 'floral notes', 'white floral', 'yellow floral', 'rose', 'iris', 'violet', 'tuberose'],
  Fruttata: ['fruity', 'tropical', 'cherry', 'berry'],
  Verde: ['green', 'green notes', 'earthy', 'mossy', 'chypre'],
  Speziata: ['warm spicy', 'fresh spicy', 'soft spicy', 'spicy', 'cinnamon', 'anise'],
  Legnosa: ['woody', 'woody notes', 'oud', 'sandalwood', 'cedar', 'cedarwood', 'patchouli', 'vetiver'],
  Ambrata: ['amber', 'ambery', 'oriental', 'balsamic', 'resinous', 'incense'],
  Gourmand: ['gourmand', 'sweet', 'vanilla', 'caramel', 'chocolate', 'honey', 'coffee', 'cacao', 'lactonic', 'nutty', 'creamy'],
  Cuoiata: ['leather', 'leathery', 'animalic', 'tobacco', 'smoky', 'metallic'],
  Muschiata: ['musky', 'musky notes', 'soapy', 'clean', 'powdery'],
};
export const PURE_FAMILY_NAMES = Object.keys(FAMILY_ACCORDS);
const ACCORD_TO_FAMILIES = new Map();
for (const [family, accords] of Object.entries(FAMILY_ACCORDS)) {
  for (const accord of accords) {
    if (!ACCORD_TO_FAMILIES.has(accord)) ACCORD_TO_FAMILIES.set(accord, []);
    ACCORD_TO_FAMILIES.get(accord).push(family);
  }
}
export function normalizeExact(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
const GENERIC_OR_PLACEHOLDER = new Set(['top notes','middle notes','base notes','heart notes','head notes','note di testa','note di cuore','note di fondo','notes','note','unknown','n a','na','none','null','-','non dichiarate','non dichiarato']);
export function parseExactList(value) {
  const raw = Array.isArray(value) ? value : String(value || '').replace(/^\[|\]$/g, '').split(/[,;|•·/]|\s+and\s+/i);
  const seen = new Set(); const out = [];
  for (const item of raw) {
    const clean = String(item || '').replace(/^['"]|['"]$/g, '').replace(/\s+/g, ' ').trim();
    const key = normalizeExact(clean);
    if (!clean || seen.has(key) || GENERIC_OR_PLACEHOLDER.has(key)) continue;
    seen.add(key); out.push(clean);
  }
  return out;
}
export function exactFamiliesFromAccords(accords) {
  const found = [];
  for (const accord of parseExactList(accords)) {
    for (const family of ACCORD_TO_FAMILIES.get(normalizeExact(accord)) || []) {
      if (!found.includes(family)) found.push(family);
    }
  }
  return found;
}
export function sheetLayers(row) {
  return {
    testa: parseExactList(row.top_notes ?? row.note_testa),
    cuore: parseExactList(row.middle_notes ?? row.note_cuore),
    fondo: parseExactList(row.base_notes ?? row.note_fondo),
  };
}
export function assessCompleteExact(row) {
  const layers = sheetLayers(row);
  const layerCount = [layers.testa, layers.cuore, layers.fondo].filter((x) => x.length > 0).length;
  const NOTE_CANONICAL = { rosa: 'rose', muschio: 'musk', 'legno di cedro': 'cedarwood', cedar: 'cedarwood', sandalo: 'sandalwood', vaniglia: 'vanilla', bergamotto: 'bergamot', gelsomino: 'jasmine', lavanda: 'lavender' };
  const notes = new Set([...layers.testa, ...layers.cuore, ...layers.fondo].map((n) => NOTE_CANONICAL[normalizeExact(n)] || normalizeExact(n)));
  const accords = parseExactList(row.main_accords ?? row.accordi ?? row.famiglia_tags);
  const families = exactFamiliesFromAccords(accords);
  const declaredFamily = row.famiglia_olfattiva ?? row.famiglia ?? row.famiglia_originale ?? null;
  const declaredCanonical = PURE_FAMILY_NAMES.find((f) => normalizeExact(f) === normalizeExact(declaredFamily));
  if (declaredCanonical && families.length === 0) families.push(declaredCanonical);
  const missing = [];
  if (!String(row.brand || '').trim()) missing.push('brand');
  if (!String(row.name ?? row.nome ?? '').trim()) missing.push('nome');
  if (accords.length === 0) missing.push('accordi');
  if (families.length === 0) missing.push('famiglia');
  if (notes.size < 3) missing.push('note_insufficienti');
  if (layerCount < 2) missing.push('livelli_note_insufficienti');
  return { eligible: missing.length === 0, missing, noteCount: notes.size, layerCount, accordCount: accords.length, families, layers };
}
export function isCompleteExact(row) { return assessCompleteExact(row).eligible; }
const FULL_NOTE_ONLY = new Set(['blood', 'sangue', 'snow', 'neve']);
export function phraseMatchesExact(text, phrase) {
  const hay = normalizeExact(text);
  const needle = normalizeExact(phrase);
  if (!needle) return false;
  if (FULL_NOTE_ONLY.has(needle)) return hay === needle;
  if ((needle === 'muschio' || needle === 'musk') && (hay === 'muschio di quercia' || hay === 'oakmoss')) return false;
  return ` ${hay} `.includes(` ${needle} `);
}
export function rowMatchesNoteGroups(row, groups) {
  const layers = sheetLayers(row);
  const notes = [...layers.testa, ...layers.cuore, ...layers.fondo];
  return groups.every((variants) => variants.some((variant) => notes.some((note) => phraseMatchesExact(note, variant))));
}
export function rowMatchesAnyNoteGroup(row, groups) {
  const layers = sheetLayers(row);
  const notes = [...layers.testa, ...layers.cuore, ...layers.fondo];
  return groups.some((variants) => variants.some((variant) => notes.some((note) => phraseMatchesExact(note, variant))));
}
export function selectExactCandidates(rows, { family = null, includeGroups = [], excludeGroups = [], ownedKeys = new Set(), excludedKeys = new Set(), pairKey }) {
  return (rows || []).filter((row) => {
    const assessment = assessCompleteExact(row);
    if (!assessment.eligible) return false;
    if (family && !assessment.families.includes(family)) return false;
    const pair = pairKey(row.brand, row.name ?? row.nome);
    if (ownedKeys.has(pair) || excludedKeys.has(pair)) return false;
    if (includeGroups.length && !rowMatchesNoteGroups(row, includeGroups)) return false;
    if (excludeGroups.length && rowMatchesAnyNoteGroup(row, excludeGroups)) return false;
    return true;
  });
}
