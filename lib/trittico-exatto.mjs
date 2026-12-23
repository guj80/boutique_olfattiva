// Criteri esatti Trittico: nessuna approssimazione, nessuna invenzione.
// Scheda completa verificata = brand + nome + accordi + famiglia canonica
// derivata da accordi esatti + almeno 3 note distinte su almeno 2 livelli
// della piramide. Note lineari/solo accordi/parziali non bastano.
export const FAMILY_ACCORDS = {
  // Solo accordi che nominano la famiglia. Earthy/mossy/chypre, sweet,
  // powdery, mineral ecc. NON vengono approssimati a una famiglia.
  Agrumata: ['citrus', 'citrusy'],
  Aromatica: ['aromatic', 'herbal', 'fougere'],
  Marina: ['marine', 'aquatic', 'ozonic', 'salty'],
  Floreale: ['floral', 'floral notes', 'white floral', 'yellow floral'],
  Fruttata: ['fruity', 'tropical'],
  Verde: ['green', 'green notes'],
  Speziata: ['warm spicy', 'fresh spicy', 'soft spicy', 'spicy'],
  Legnosa: ['woody', 'woody notes'],
  Ambrata: ['amber', 'ambery', 'oriental'],
  Gourmand: ['gourmand'],
  Cuoiata: ['leather', 'leathery'],
  Muschiata: ['musky', 'musky notes', 'musk'],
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
// Muschiata/Ambrata: nel catalogo reale nessun accordo musky/amber/oriental.
// Famiglia esatta lessicale dalla nota dichiarata, non approssimazione:
// parola intera musk/muschio (mai oakmoss/muschio di quercia/moss/muscat),
// parola intera amber/ambra o token chiuso ambergris/amberwood.
// Powdery/clean/soapy/animalic/resin/balsamic/ambrette/ambroxan esclusi.
const MUSK_EXCLUDED = new Set(['oakmoss','oak moss','muschio di quercia','muschio vegetale','tree moss','moss','muscat grape']);
export function exactFamiliesFromNotes(notes) {
  const found = [];
  for (const note of notes || []) {
    const n = normalizeExact(note);
    if (!n || MUSK_EXCLUDED.has(n)) continue;
    const words = new Set(n.split(' '));
    if ((words.has('musk') || words.has('muschio')) && !found.includes('Muschiata')) found.push('Muschiata');
    if ((words.has('amber') || words.has('ambra') || n === 'ambergris' || n === 'amberwood') && !found.includes('Ambrata')) found.push('Ambrata');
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
  const families = [...new Set([...exactFamiliesFromAccords(accords), ...exactFamiliesFromNotes([...layers.testa, ...layers.cuore, ...layers.fondo])])];
  // Famiglia da accordi esatti o nota lessicale esatta Musk/Amber: nessun ripiego.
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

// --- Livello esperto: presenza != dominanza -------------------------------
// Un esperto non chiama "Ambrata" un cuoiato con amber ottava nota di
// fondo. La dominanza si misura solo su dati dichiarati, mai stimata:
// 1) posizione dell'accordo famiglia in main_accords (ordine dichiarato
//    dal catalogo: primo = accordo guida);
// 2) per Muschiata/Ambrata (famiglia da nota): posizione e quota della
//    nota musk/amber nel suo livello e quanti livelli la dichiarano;
// 3) famiglie concorrenti dichiarate prima di quella cercata.
// Esito dichiarato in scheda: dominante / forte / presente, con evidenza.
const FAMILY_NOTE_WORDS = { Muschiata: ['musk', 'muschio'], Ambrata: ['amber', 'ambra', 'ambergris', 'amberwood'] };
export function familyDominance(row, family) {
  const accords = parseExactList(row.main_accords ?? row.accordi ?? row.famiglia_tags);
  const accordKeys = accords.map(normalizeExact);
  const familyAccords = new Set((FAMILY_ACCORDS[family] || []).map(normalizeExact));
  const accordIndex = accordKeys.findIndex((a) => familyAccords.has(a));
  const layers = sheetLayers(row);
  const noteWords = FAMILY_NOTE_WORDS[family] || [];
  const noteHits = [];
  for (const [layerName, notes] of Object.entries(layers)) {
    notes.forEach((note, i) => {
      const n = normalizeExact(note);
      if (MUSK_EXCLUDED.has(n)) return;
      const words = new Set(n.split(' '));
      if (noteWords.some((w) => words.has(w))) noteHits.push({ layer: layerName, note, position: i, layerSize: notes.length });
    });
  }
  const competingBefore = accordIndex > 0
    ? [...new Set(accordKeys.slice(0, accordIndex).flatMap((a) => ACCORD_TO_FAMILIES.get(a) || []))].filter((f) => f !== family)
    : [];
  let tier = 'presente'; let evidence = '';
  if (accordIndex === 0) { tier = 'dominante'; evidence = `accordo ${accords[0]} primo su ${accords.length}`; }
  else if (accordIndex === 1) { tier = 'forte'; evidence = `accordo ${accords[1]} secondo su ${accords.length}`; }
  else if (accordIndex > 1) { tier = 'presente'; evidence = `accordo ${accords[accordIndex]} ${accordIndex + 1}° su ${accords.length}`; }
  else if (noteHits.length) {
    const best = noteHits.slice().sort((a, b) => a.position - b.position || a.layerSize - b.layerSize)[0];
    const layersHit = new Set(noteHits.map((h) => h.layer)).size;
    if (layersHit >= 2 || (best.position === 0 && best.layerSize <= 4)) tier = 'dominante';
    else if (best.position <= 2 && best.layerSize <= 7) tier = 'forte';
    else tier = 'presente';
    evidence = `nota ${best.note} ${best.position + 1}ª su ${best.layerSize} nel ${best.layer}${layersHit > 1 ? `, dichiarata in ${layersHit} livelli` : ''}`;
  }
  // Punteggio ordinabile e spiegabile: tier >> posizione accordo/nota >>
  // completezza piramide. rating_count solo spareggio finale (popolarita'
  // non e' qualita'), mai sopra la dominanza.
  const tierScore = { dominante: 300, forte: 200, presente: 100 }[tier];
  const positionScore = accordIndex >= 0 ? Math.max(0, 40 - accordIndex * 10)
    : noteHits.length ? Math.max(0, 30 - Math.min(...noteHits.map((h) => h.position)) * 6 - Math.max(0, Math.min(...noteHits.map((h) => h.layerSize)) - 4) * 2) : 0;
  const assessment = assessCompleteExact(row);
  const completenessScore = assessment.layerCount * 5 + Math.min(assessment.noteCount, 15);
  const popularityTiebreak = Math.min(9, Math.log10(1 + Math.max(0, Number(row.rating_count) || 0)));
  return {
    tier, evidence, accordIndex, competingBefore, noteHits,
    score: tierScore + positionScore + completenessScore + popularityTiebreak,
  };
}
// Scelta esperta in categoria: mai un "presente" se esiste un dominante.
// Scoperta preservata pescando a caso solo nella fascia alta dello stesso
// tier migliore disponibile.
export function rankExpertCandidates(rows, family) {
  return (rows || []).map((row) => ({ row, dominance: familyDominance(row, family) }))
    .sort((a, b) => b.dominance.score - a.dominance.score);
}
export function expertShortlist(rows, family, size = 10) {
  const ranked = rankExpertCandidates(rows, family);
  if (!ranked.length) return [];
  const bestTier = ranked[0].dominance.tier;
  return ranked.filter((x) => x.dominance.tier === bestTier).slice(0, size);
}
// Qualita' dati dichiarata: bandiere, non correzioni inventate. Una scheda
// segnalata resta eleggibile solo fuori dal trittico esperto finche' la
// riga non e' verificata sulla fonte.
export function dataQualityFlags(row) {
  const flags = [];
  const layers = sheetLayers(row);
  const all = [...layers.testa, ...layers.cuore, ...layers.fondo];
  if (all.length > 30) flags.push('note_eccessive_possibile_scraping');
  const seen = new Map();
  for (const n of all) { const k = normalizeExact(n); seen.set(k, (seen.get(k) || 0) + 1); }
  if ([...seen.values()].some((c) => c >= 3)) flags.push('nota_ripetuta_tre_livelli');
  if (!String(row.url || '').trim()) flags.push('fonte_catalogo_assente');
  if (!row.release_year) flags.push('anno_assente');
  if (!row.concentration) flags.push('concentrazione_assente');
  return flags;
}
