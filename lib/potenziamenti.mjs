// Boutique Olfattiva — logica pura potenziamenti (potenziamenti 2026-12-23, trapianto anteprima, da provare in PR prima di qualsiasi merge)
// Nessuna dipendenza, nessuna IA generativa, nessun dato inventato:
// ogni punteggio è calcolato da note/accordi presenti e spiegato campo per campo.
import { valutaFonteImport, isQuarantined } from './provenienza.mjs';

export const fold = (v) => String(v ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9\s'-]+/g, ' ').replace(/\s+/g, ' ').trim();

// Alias canonici minimi IT/EN + Sangue/Neve (regola Luca: alias blood/snow)
const ALIAS = new Map(Object.entries({
  sangue: 'blood', neve: 'snow', bergamotto: 'bergamot', lavanda: 'lavender',
  zenzero: 'ginger', geranio: 'geranium', cuoio: 'leather', muschio: 'musk',
  sandalo: 'sandalwood', cedro: 'cedarwood', agrumi: 'citrus', davana: 'davana',
  'legno di olibano': 'olibanum wood', incenso: 'olibanum', vaniglia: 'vanilla',
  rosa: 'rose', iris: 'iris', vetiver: 'vetiver', ambra: 'amber',
  'lavender flower': 'lavender', 'marine accord': 'marine', 'lemon zests': 'lemon',
}));
export const canon = (v) => { const f = fold(v); return ALIAS.get(f) || f; };

const PLACEHOLDER_NOTES = new Set(['unknown','n a','na','none','null','-','non dichiarate','non dichiarato','notes','note','top notes','middle notes','base notes','heart notes']);
export const parseList = (v) => {
  const items = Array.isArray(v) ? v : String(v ?? '').split(/[,;|•·\n]+/);
  const seen = new Set(); const out = [];
  for (const it of items) {
    const clean = String(it ?? '').replace(/\s+/g, ' ').trim();
    const key = canon(clean);
    if (!clean || PLACEHOLDER_NOTES.has(clean.toLowerCase()) || PLACEHOLDER_NOTES.has(fold(clean)) || seen.has(key)) continue;
    seen.add(key); out.push(clean);
  }
  return out;
};

const firstList = (...values) => {
  for (const v of values) { const list = parseList(v); if (list.length) return list; }
  return [];
};
export const layersOf = (p) => ({
  testa: firstList(p.note_testa, p.top_notes),
  cuore: firstList(p.note_cuore, p.middle_notes),
  fondo: firstList(p.note_fondo, p.base_notes),
  lineari: firstList(p.note_olfattive, p.note_lineari, p.linear_notes),
});
export const accordsOf = (p) => firstList(p.main_accords, p.accordi, p.famiglia_olfattiva);

export function completeness(p) {
  const l = layersOf(p);
  const layerCount = [l.testa, l.cuore, l.fondo].filter((x) => x.length).length;
  const notes = new Set([...l.testa, ...l.cuore, ...l.fondo, ...l.lineari].map(canon));
  const accords = accordsOf(p);
  const missing = [];
  if (!String(p.brand ?? '').trim()) missing.push('brand');
  if (!String(p.nome ?? p.name ?? '').trim()) missing.push('nome');
  if (notes.size < 3) missing.push('note<3');
  if (layerCount < 2) missing.push('livelli<2');
  if (!accords.length) missing.push('accordi');
  return { eligible: missing.length === 0, missing, layerCount, noteCount: notes.size, accordCount: accords.length };
}

/* ---------- 1+2. Ricerca collezione: piramide + campi personali ---------- */
// Oggi (repo main 22bea50, app/collezione/page.tsx filteredProfumi) la ricerca
// guarda solo nome/brand/note_olfattive: piramide, note_pelle, note_mouche,
// stagione, occasione e voti sono invisibili alla ricerca. Qui tutto è cercabile,
// e ogni risultato dichiara DOVE ha matchato (niente scatola nera).
const SEARCH_FIELDS = [
  ['nome', (p) => p.nome ?? p.name], ['brand', (p) => p.brand],
  ['testa', (p) => layersOf(p).testa.join(', ')],
  ['cuore', (p) => layersOf(p).cuore.join(', ')],
  ['fondo', (p) => layersOf(p).fondo.join(', ')],
  ['note', (p) => p.note_olfattive],
  ['accordi', (p) => accordsOf(p).join(', ')],
  ['famiglia', (p) => p.famiglia_olfattiva],
  ['note_pelle', (p) => p.note_pelle], ['note_mouche', (p) => p.note_mouche],
  ['stagione', (p) => p.stagione_ideale], ['occasione', (p) => p.occasione_ideale],
  ['naso', (p) => p.naso],
];
export const PERSONAL_FIELDS = new Set(['note_pelle', 'note_mouche', 'stagione', 'occasione']);

export function searchCollection(rows, opts = {}) {
  const { q = '', includeNotes = [], excludeNotes = [], layer = 'qualsiasi',
    stagione = '', occasione = '', minStelle = 0, soloComplete = false,
    tab = '', sort = 'nome' } = opts;
  const phrase = fold(q);
  const terms = ALIAS.has(phrase) ? [phrase] : phrase.split(' ').filter(Boolean);
  const inc = includeNotes.map(canon).filter(Boolean);
  const exc = excludeNotes.map(canon).filter(Boolean);
  const out = [];
  for (const p of rows) {
    if (tab && fold(p.stato || 'collezione') !== fold(tab)) continue;
    const l = layersOf(p);
    const layerNotes = layer === 'qualsiasi'
      ? [...l.testa, ...l.cuore, ...l.fondo, ...l.lineari]
      : (l[layer] || []);
    const layerSet = new Set(layerNotes.map(canon));
    const allSet = new Set([...l.testa, ...l.cuore, ...l.fondo, ...l.lineari].map(canon));
    if (!inc.every((n) => layerSet.has(n))) continue;
    if (exc.some((n) => allSet.has(n))) continue;
    if (stagione && fold(p.stagione_ideale) !== fold(stagione)) continue;
    if (occasione && fold(p.occasione_ideale) !== fold(occasione)) continue;
    if (minStelle && !(Number(p.valutazione_stelle) >= minStelle)) continue;
    const comp = completeness(p);
    if (soloComplete && !comp.eligible) continue;
    const matchedIn = new Set();
    if (terms.length) {
      const fieldText = SEARCH_FIELDS.map(([name, get]) => [name, fold(get(p))]);
      const ok = terms.every((t) => {
        let hit = false;
        for (const [name, text] of fieldText) {
          // Prefisso di parola (digitando "bergam" trova bergamot) oppure alias
          // canonico su voce intera: "sangue" trova la nota Blood, NON Blood
          // Orange; "rosa" non trova prosa/rosemary per sottostringa.
          const wordHit = text.split(/[^a-z0-9'-]+/).some((w) => w.startsWith(t));
          const aliasHit = text.split(/[,;]/).some((item) => canon(item) === canon(t));
          if (wordHit || aliasHit) { matchedIn.add(name); hit = true; }
        }
        return hit;
      });
      if (!ok) continue;
    }
    out.push({ profumo: p, matchedIn: [...matchedIn],
      personale: [...matchedIn].some((f) => PERSONAL_FIELDS.has(f)), completeness: comp });
  }
  const by = {
    nome: (a, b) => String(a.profumo.nome ?? a.profumo.name ?? '').localeCompare(String(b.profumo.nome ?? b.profumo.name ?? ''), 'it'),
    stelle: (a, b) => (b.profumo.valutazione_stelle || 0) - (a.profumo.valutazione_stelle || 0),
    completezza: (a, b) => b.completeness.noteCount - a.completeness.noteCount,
  };
  return sort === 'originale' ? out : out.sort(by[sort] || by.nome);
}

export function noteFacets(rows) {
  const counts = new Map();
  for (const p of rows) {
    const l = layersOf(p);
    for (const n of new Set([...l.testa, ...l.cuore, ...l.fondo, ...l.lineari].map(canon))) {
      counts.set(n, (counts.get(n) || 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([nota, n]) => ({ nota, n }));
}

/* ---------- 3. Similarità onesta, deterministica, solo schede complete ---------- */
// Punteggio = Jaccard pesato per livello (testa .25, cuore .35, fondo .40)
// + accordi .20, rinormalizzato sui livelli presenti in entrambe.
// Niente embedding, niente IA: la spiegazione è l'elenco delle note condivise.
const WEIGHTS = { testa: 0.25, cuore: 0.35, fondo: 0.40, accordi: 0.20 };
const jaccard = (a, b) => {
  const A = new Set(a.map(canon)); const B = new Set(b.map(canon));
  if (!A.size || !B.size) return null;
  const inter = [...A].filter((x) => B.has(x));
  return { score: inter.length / new Set([...A, ...B]).size, shared: inter };
};

export function similarHonest(target, rows, { limit = 6 } = {}) {
  if (isQuarantined(target)) {
    return { targetEligible: false, targetMissing: ['quarantena'], excludedIncomplete: 0, results: [] };
  }
  const tComp = completeness(target);
  if (!tComp.eligible) {
    // Regola Luca: suggerimenti solo da/verso schede complete. Target
    // incompleto = nessun simile, non un ordine calcolato su note parziali.
    const excludedIncomplete = rows.filter((p) => String(p.id) !== String(target.id) && !completeness(p).eligible).length;
    return { targetEligible: false, targetMissing: tComp.missing, excludedIncomplete, results: [] };
  }
  const tl = layersOf(target); const tAcc = accordsOf(target);
  const results = []; let excludedIncomplete = 0;
  for (const p of rows) {
    if (String(p.id) === String(target.id)) continue;
    if (isQuarantined(p)) continue; // quarantena: mai suggerita
    const comp = completeness(p);
    if (!comp.eligible) { excludedIncomplete++; continue; } // regola Luca: mai suggerire schede senza note
    const l = layersOf(p);
    const parts = {}; let wSum = 0; let acc = 0;
    for (const k of ['testa', 'cuore', 'fondo']) {
      const j = jaccard(tl[k], l[k]);
      if (j) { parts[k] = j; acc += WEIGHTS[k] * j.score; wSum += WEIGHTS[k]; }
    }
    const ja = jaccard(tAcc, accordsOf(p));
    if (ja) { parts.accordi = ja; acc += WEIGHTS.accordi * ja.score; wSum += WEIGHTS.accordi; }
    if (!wSum) continue;
    const score = Math.round((acc / wSum) * 100);
    const sharedCount = Object.values(parts).reduce((s, x) => s + x.shared.length, 0);
    if (score === 0 || sharedCount === 0) continue;
    results.push({ profumo: p, score, parts, sharedCount,
      motivo: Object.entries(parts).filter(([, v]) => v.shared.length)
        .map(([k, v]) => `${k}: ${v.shared.join(', ')}`).join(' · ') });
  }
  results.sort((a, b) => b.score - a.score || b.sharedCount - a.sharedCount
    || String(a.profumo.nome ?? a.profumo.name ?? '').localeCompare(String(b.profumo.nome ?? b.profumo.name ?? ''), 'it'));
  return { targetEligible: tComp.eligible, targetMissing: tComp.missing,
    excludedIncomplete, results: results.slice(0, limit) };
}

/* ---------- 4. Import casa pilota: gate provenance, payload staging ---------- */
// Pilota scelto: Rancé 1795 — dominio ufficiale unico, piramide dichiarata in
// pagina ("Olfactory pyramid" HEAD/HEART/BASE, verificata 2026-12-23),
// catalogo piccolo. Gate identico in spirito a save-candidates, ma con
// provenance per campo e classe A/B/C/D esplicita. Output = payload pronto
// per profumi_staging needs_review. Nessuna scrittura qui.
export function classifyCandidate(c) {
  const l = layersOf(c);
  const levels = [l.testa, l.cuore, l.fondo].filter((x) => x.length).length;
  if (levels === 3) return 'A';
  if (levels >= 1 || l.lineari.length) return 'B';
  if (String(c.descrizione || '').trim()) return 'C';
  return 'D';
}

// Trascrizione ambigua o inventata non entra in staging: livelli e note
// senza livelli insieme, A con meno di 3 note uniche (stessa nota ripetuta
// su tre livelli), B senza note. Stesso gate dei lotti note.
export function validateCandidateNotes(c) {
  const l = layersOf(c);
  const levels = [l.testa, l.cuore, l.fondo].filter((x) => x.length).length;
  const unique = new Set([...l.testa, ...l.cuore, ...l.fondo].map(canon));
  if (levels > 0 && l.lineari.length) return 'note con livelli e senza livelli insieme: trascrizione ambigua';
  if (levels === 3 && unique.size < 3) return `piramide A con ${unique.size} note uniche: servono almeno 3 note distinte dichiarate`;
  if (levels === 0 && !l.lineari.length) return 'note non dichiarate';
  return null;
}
const CONC_CANON = { edp: 'eau de parfum', edt: 'eau de toilette', edc: 'eau de cologne', extrait: 'extrait de parfum', 'pure perfume': 'extrait de parfum' };
export const concentrationKey = (v) => { const f = fold(v || ''); return CONC_CANON[f] || f; };

export function buildStagingPayload({ brand, officialHost, candidates, existing = [], now = new Date().toISOString() }) {
  const rows = []; const skipped = [];
  // Dedupe brand+nome+concentrazione: EDT ed EDP noti sono schede
  // distinte; concentrazione sconosciuta non prova distinzione e blocca
  // (mai fusa in silenzio con una nota, mai duplicata in staging).
  const concKey = concentrationKey;
  const seen = new Set(existing.map((e) => fold(`${e.brand} ${e.nome ?? e.name}`) + '|' + concKey(e.concentrazione ?? e.concentration)));
  const seenNames = new Set(existing.map((e) => fold(`${e.brand} ${e.nome ?? e.name}`)));
  const seenPerfumesIds = new Set();
  for (const c of candidates) {
    const nome = String(c.nome ?? c.name ?? '').trim();
    if (!nome) { skipped.push({ nome: '(senza nome)', motivo: 'nome mancante' }); continue; }
    if (isQuarantined({ brand, nome })) { skipped.push({ nome, motivo: 'scheda in quarantena: nessuna correzione inventata' }); continue; }
    // Gate fonte condiviso: aggregatore/rivenditore/sospetta respinti,
    // host sconosciuto senza officialHost dichiarato respinto (sconosciuto
    // non e' ufficiale), userinfo/porta respinti.
    const gate = valutaFonteImport({ fonteUrl: c.fonte_url, officialHostClient: officialHost || null });
    if (!gate.ok) { skipped.push({ nome, motivo: gate.motivo }); continue; }
    const url = new URL(gate.fonte.url);
    const classe = classifyCandidate(c);
    if (classe === 'C' || classe === 'D') {
      skipped.push({ nome, motivo: `classe ${classe}: ${classe === 'C' ? 'solo descrizione, note non dichiarate' : 'note non dichiarate'} — report, non staging` });
      continue;
    }
    const noteError = validateCandidateNotes(c);
    if (noteError) { skipped.push({ nome, motivo: noteError }); continue; }
    const nameKey = fold(`${brand} ${nome}`);
    const conc = concKey(c.concentrazione ?? c.concentration);
    const key = nameKey + '|' + conc;
    if (seen.has(key) || (!conc && seenNames.has(nameKey)) || (conc && seen.has(nameKey + '|'))) {
      skipped.push({ nome, motivo: 'duplicato staging/catalogo' }); continue;
    }
    const perfumesId = Number.isInteger(c.perfumes_id) && c.perfumes_id > 0 ? c.perfumes_id : null;
    if (perfumesId !== null && seenPerfumesIds.has(perfumesId)) {
      skipped.push({ nome, motivo: `perfumes_id duplicato nel batch: ${perfumesId}` }); continue;
    }
    seen.add(key); seenNames.add(nameKey);
    if (perfumesId !== null) seenPerfumesIds.add(perfumesId);
    const l = layersOf(c);
    const provenance = ['testa', 'cuore', 'fondo'].filter((k) => l[k].length).map((k) => ({
      campo: `note_${k}`, valori: l[k], url: url.toString(),
      tipo: classe === 'A' ? 'piramide_ufficiale_dichiarata' : 'piramide_parziale_dichiarata',
      rilevata_il: now,
    }));
    if (l.lineari.length) provenance.push({
      campo: 'note_olfattive', valori: l.lineari, url: url.toString(),
      tipo: 'note_dichiarate_senza_livelli', rilevata_il: now,
    });
    rows.push({
      brand_input: brand, brand_canonico: brand, nome,
      concentrazione: c.concentrazione || null,
      // B lineare: note senza livelli mai travestite da testa; restano in
      // provenance come note_olfattive finche' lo staging non ha una
      // colonna lineari dedicata.
      note_testa: l.testa.join(', ') || null,
      note_cuore: l.cuore.join(', ') || null,
      note_fondo: l.fondo.join(', ') || null,
      fonte_dettagli: [{ url: url.toString(), tipo: 'fonte_ufficiale_da_revisionare',
        rilevata_il: now, classe, perfumes_id: perfumesId,
        host_ufficiale_verificato_server: gate.host_ufficiale_verificato_server,
        redirect_non_verificato: gate.redirect_non_verificato,
        promuovibile: false, provenance }],
      stato: 'needs_review',
    });
  }
  return { rows, skipped };
}
