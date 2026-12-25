// CAMILLA — nucleo puro Boutique. Nessuna rete, nessun DB, nessuna copia da Still Room.
// Regole: sconosciuto != assente; niente note/prezzi inventati; concentrazioni distinte;
// ogni scrittura passa da proposta + conferma umana; provenienza per campo.

export const CAMILLA_CAPABILITIES = Object.freeze([
  'ricerca', 'scanner_foto', 'scanner_link', 'scanner_barcode',
  'import_link', 'import_brand', 'note', 'simili', 'trittico',
  'gusto', 'collezione', 'wishlist', 'segnalazione', 'azione',
]);

export const FAMIGLIE_TRITTICO = Object.freeze([
  'Agrumata', 'Floreale', 'Fruttata', 'Verde', 'Aromatica', 'Speziata',
  'Legnosa', 'Ambrata', 'Muschiata', 'Cuoio', 'Gourmand', 'Acquatica',
]);

const clean = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
export const normalizeText = (v) => clean(v).toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function identityKey({ brand, name, concentration } = {}) {
  return [brand, name, concentration].map(normalizeText).join('|');
}

export function validateEan(raw) {
  const code = String(raw ?? '').replace(/[\s-]/g, '');
  if (!/^\d{8}$|^\d{13}$/.test(code)) return { valid: false, code, reason: 'formato' };
  const digits = [...code].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  const expected = (10 - (sum % 10)) % 10;
  return { valid: expected === check, code, reason: expected === check ? null : 'checksum' };
}

export function classifyUrl(raw) {
  let url;
  try { url = new URL(String(raw ?? '')); } catch { return { valid: false, reason: 'url_non_valido' }; }
  const host = url.hostname.toLowerCase();
  const privateHost = host === 'localhost' || host.endsWith('.local') ||
    /^(127\.|10\.|192\.168\.|169\.254\.|::1$)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (url.protocol !== 'https:' || url.username || url.password || privateHost) {
    return { valid: false, reason: 'url_non_sicuro', host };
  }
  const type = /(^|\.)fragrantica\.|parfumo\./.test(host) ? 'riferimento_personale' : 'casa_o_rivenditore';
  return { valid: true, url: url.toString(), host, type,
    rights: type === 'riferimento_personale' ? 'quarantena_multiutente' : 'da_verificare' };
}

// Dizionario minimo e verificabile: fuori dizionario = quarantena, mai traduzione inventata.
const NOTE_IT = new Map(Object.entries({
  bergamot: 'Bergamotto', lemon: 'Limone', orange: 'Arancia', 'bitter orange': 'Arancia amara',
  grapefruit: 'Pompelmo', mandarin: 'Mandarino', neroli: 'Neroli', jasmine: 'Gelsomino',
  rose: 'Rosa', iris: 'Iris', violet: 'Violetta', lavender: 'Lavanda', cedar: 'Cedro',
  sandalwood: 'Sandalo', vetiver: 'Vetiver', patchouli: 'Patchouli', amber: 'Ambra',
  musk: 'Muschio', vanilla: 'Vaniglia', tonka: 'Fava tonka', coffee: 'Caffè',
  cardamom: 'Cardamomo', pepper: 'Pepe', 'black pepper': 'Pepe nero', ginger: 'Zenzero',
  cinnamon: 'Cannella', leather: 'Cuoio', tobacco: 'Tabacco', fig: 'Fico', pear: 'Pera',
  apple: 'Mela', peach: 'Pesca', coconut: 'Cocco', almond: 'Mandorla', honey: 'Miele',
}));

export function harmonizeNotes(notes = []) {
  const original = [...new Set((notes || []).map(clean).filter(Boolean))];
  const italian = []; const quarantine = [];
  for (const note of original) {
    const mapped = NOTE_IT.get(normalizeText(note));
    if (mapped) { if (!italian.includes(mapped)) italian.push(mapped); }
    else quarantine.push(note);
  }
  return { original, italian, quarantine,
    complete: original.length > 0 && quarantine.length === 0 };
}

const splitNotes = (v) => Array.isArray(v) ? v : clean(v) ? clean(v).split(/[,;·•]/).map(clean).filter(Boolean) : [];
function noteLevels(candidate = {}) {
  const originali = candidate.note_originali || {};
  const levels = {
    testa: splitNotes(candidate.topNotes || candidate.note_testa || originali.testa),
    cuore: splitNotes(candidate.middleNotes || candidate.note_cuore || originali.cuore),
    fondo: splitNotes(candidate.baseNotes || candidate.note_fondo || originali.fondo),
    lineari: splitNotes(candidate.linearNotes || candidate.note_lineari || candidate.note || originali.lineari),
  };
  return Object.fromEntries(Object.entries(levels).map(([k, v]) => [k, harmonizeNotes(v)]));
}

export function normalizeCandidate(input = {}, fallbackSource = null) {
  const levels = noteLevels(input);
  const allOriginal = Object.values(levels).flatMap((l) => l.original);
  const allItalian = [...new Set(Object.values(levels).flatMap((l) => l.italian))];
  const quarantine = [...new Set(Object.values(levels).flatMap((l) => l.quarantine))];
  const source = input.source || fallbackSource || null;
  const provenance = { ...(input.provenance || {}) };
  for (const field of ['brand', 'name', 'concentration', 'notes', 'photo']) {
    if (!provenance[field] && source) provenance[field] = source;
  }
  const missing = [];
  if (!clean(input.brand)) missing.push('maison');
  if (!clean(input.name || input.nome)) missing.push('nome');
  if (!clean(input.concentration || input.concentrazione)) missing.push('concentrazione');
  if (allOriginal.length === 0) missing.push('note');
  if (quarantine.length) missing.push('note_da_armonizzare');
  if (!source && !Object.keys(provenance).length) missing.push('provenienza');
  return {
    id: input.id ?? null,
    brand: clean(input.brand) || null,
    name: clean(input.name || input.nome) || null,
    concentration: clean(input.concentration || input.concentrazione) || null,
    identityKey: identityKey({ brand: input.brand, name: input.name || input.nome, concentration: input.concentration || input.concentrazione }),
    notes: { levels, original: allOriginal, italian: allItalian, quarantine },
    accords: [...new Set(splitNotes(input.accords || input.mainAccords || input.main_accords || input.accordi).map(clean).filter(Boolean))],
    family: clean(input.family || input.famiglia_olfattiva || input.famiglia_raw) || null,
    year: input.year ?? input.anno ?? null,
    url: input.url || input.fonte_url || null,
    score: input.score ?? null,
    reason: input.reason || input.motivo || null,
    photo: input.photo || input.foto || null,
    source,
    provenance,
    rights: input.rights || source?.rights || 'da_verificare',
    missing,
    complete: missing.length === 0,
    saveable: Boolean(clean(input.brand) && clean(input.name || input.nome) && allOriginal.length > 0),
    status: allOriginal.length ? (missing.length ? 'parziale_dichiarata' : 'completa') : 'note_mancanti',
  };
}

export function dedupeCandidates(candidates = []) {
  const byKey = new Map();
  for (const c of candidates) {
    const key = c.identityKey || identityKey(c);
    const prev = byKey.get(key);
    if (!prev || (c.complete && !prev.complete) ||
        (c.notes?.original?.length || 0) > (prev.notes?.original?.length || 0)) byKey.set(key, c);
  }
  return [...byKey.values()];
}

export function parseIntent(input = {}) {
  const text = clean(input.text);
  const t = normalizeText(text);
  const attachment = input.attachment || null;
  if (attachment?.type === 'photo') return { kind: 'scanner_foto', text, attachment };
  if (attachment?.type === 'barcode' || /^\d{8}$|^\d{13}$/.test(text.replace(/[\s-]/g, ''))) {
    return { kind: 'scanner_barcode', text, barcode: attachment?.code || text };
  }
  if (/\b(segnala|segnalazione)\b/.test(t)) return { kind: 'segnalazione', text };
  const urlInText = text.match(/https:\/\/[^\s]+/i)?.[0];
  if (attachment?.type === 'url' || urlInText) {
    const url = attachment?.url || urlInText;
    return { kind: /\bimporta\b/.test(t) ? 'import_link' : 'scanner_link', text, url };
  }
  if (/^(aiuto|help|cosa sai fare)\b/.test(t) || !t) return { kind: 'aiuto', text };
  if (/\b(segnala|segnalazione|errore|non funziona)\b/.test(t)) return { kind: 'segnalazione', text };
  if (/\btrittico\b/.test(t)) return { kind: 'trittico', text };
  if (/\b(importa|importare)\b.*\b(brand|maison|casa|marchio)\b/.test(t) ||
      /\bimporta\b/.test(t) && input.brand) return { kind: 'import_brand', text, brand: input.brand || null };
  if (/\b(simili|simile|come|mi piace|confronta|vs)\b/.test(t)) return { kind: 'simili', text };
  if (/\b(note|piramide|testa cuore fondo|traduci|armonizza)\b/.test(t)) return { kind: 'note', text };
  if (/\b(wishlist|radar|voglio provarlo|da provare)\b/.test(t)) return { kind: 'wishlist', text };
  if (/\b(collezione|comprato|aggiungi|metti|togli|rimuovi|indossato|diario)\b/.test(t)) {
    return { kind: /\b(cosa|quale|consiglia|stasera|gusto)\b/.test(t) ? 'gusto' : 'collezione', text };
  }
  if (/\b(gusto|consiglia|stasera|cosa metto|profilo olfattivo)\b/.test(t)) return { kind: 'gusto', text };
  if (/\b(cerca|trova|esiste|che profumo)\b/.test(t) || text) return { kind: 'ricerca', text };
  return { kind: 'sconosciuto', text };
}

export function planIntent(intent) {
  const writeKinds = new Set(['collezione', 'wishlist', 'segnalazione', 'import_link', 'import_brand']);
  const aiKinds = new Set(['scanner_foto']);
  const webKinds = new Set(['ricerca', 'scanner_foto', 'scanner_link', 'scanner_barcode',
    'import_link', 'import_brand', 'note']);
  return {
    kind: intent.kind,
    readOnly: !writeKinds.has(intent.kind),
    requiresConfirmation: writeKinds.has(intent.kind),
    capScopes: [
      ...(aiKinds.has(intent.kind) ? ['ai'] : []),
      ...(webKinds.has(intent.kind) ? ['web'] : []),
    ],
    unknownIsNotAbsent: true,
  };
}

export function sanitizeReport(text) {
  return clean(text)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email rimossa]')
    .replace(/(?:\+?\d[\s.-]?){8,}\d/g, '[numero rimosso]')
    .replace(/https?:\/\/[^\s?]+(?:\?[^\s]*)?/gi, (m) => m.split('?')[0])
    .replace(/\b(password|token|secret|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[rimosso]')
    .slice(0, 1000);
}

export function explainSimilar(seed, candidate) {
  const seedNotes = new Set((seed.notes?.italian || []).map(normalizeText));
  const sharedNotes = (candidate.notes?.italian || []).filter((n) => seedNotes.has(normalizeText(n)));
  const seedAccords = new Set((seed.accords || []).map(normalizeText));
  const sharedAccords = (candidate.accords || []).filter((a) => seedAccords.has(normalizeText(a)));
  return { sharedNotes, sharedAccords,
    reason: [...sharedNotes, ...sharedAccords].length
      ? `Condivide: ${[...sharedNotes, ...sharedAccords].join(', ')}.` : 'Nessuna nota o accordo condiviso dichiarato.' };
}

export function tritticoCoverage(items = []) {
  const present = new Set(items.map((i) => i.family).filter(Boolean));
  const missingFamilies = FAMIGLIE_TRITTICO.filter((f) => !present.has(f));
  return { complete: missingFamilies.length === 0, present: [...present], missingFamilies };
}
