// Test ricerca a mano deterministica. Compila lib/catalog-candidates.ts
// (e dipendenza) in una cartella temporanea e prova casi reali screenshot
// 24 dic 2026 più negativi. Dati: Fugazzi/Arcana/Theodoros dallo screenshot
// di Luca; resto esempi dichiarati.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let evaluate, ilikePattern, tokenMatch;
before(async () => {
  const out = mkdtempSync(join(tmpdir(), 'ricerca-mano-'));
  execFileSync('npx', ['tsc', 'lib/catalog-candidates.ts', '--outDir', out,
    '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
    '--esModuleInterop', '--skipLibCheck'], { stdio: 'pipe' });
  const mod = await import(pathToFileURL(join(out, 'catalog-candidates.js')).href);
  evaluate = mod.evaluateCatalogCandidates;
  ilikePattern = mod.ilikePattern;
  tokenMatch = mod.tokenMatch;
});

const row = (id, brand, nome, concentrazione = 'Eau de Parfum') =>
  ({ id, brand, nome, concentrazione, source: 'catalogo' });
const ROWS = [
  row(1, 'Fugazzi', 'Angel Dust'),
  row(2, 'Fugazzi', 'Angel Dust', 'Extrait de Parfum'),
  row(3, 'Arcana Wildcraft', 'Angel Dust'),
  row(4, 'Fugazzi', 'Vanilla Haze'),
  row(5, 'Theodoros Kalotinis', 'Gardénia'),
  row(6, 'Maison Esempio', 'Blood Orange'),
  row(7, 'Maison Esempio', 'Sangue e Rosa'),
  row(8, 'Fugazzi Fragrances', 'Passionfroudh'),
];

test('screenshot: Fugazzi Angel Dust query libera trova esatto, omonimo dichiarato', () => {
  const r = evaluate(ROWS, '', 'Fugazzi Angel Dust');
  assert.equal(r.candidati[0].brand, 'Fugazzi');
  assert.equal(r.candidati[0].nome, 'Angel Dust');
  assert.ok(r.candidati[0].score >= 86);
  const arcana = r.candidati.find((c) => c.brand === 'Arcana Wildcraft');
  if (arcana) assert.match(arcana.motivo + arcana.differenze.join(' '), /maison diversa/);
  assert.notEqual(r.stato, 'nessuno');
});

test('token invertiti: Angel Dust Fugazzi', () => {
  const r = evaluate(ROWS, '', 'Angel Dust Fugazzi');
  assert.equal(r.candidati[0].brand, 'Fugazzi');
  assert.ok(r.candidati[0].score >= 86);
});

test('varianti concentrazione distinte, nessuna scelta silenziosa', () => {
  const r = evaluate(ROWS, 'Fugazzi', 'Angel Dust');
  const concs = r.candidati.filter((c) => c.nome === 'Angel Dust').map((c) => c.concentrazione);
  assert.ok(concs.includes('Eau de Parfum') && concs.includes('Extrait de Parfum'));
  assert.equal(r.stato, 'plausibile');
});

test('accenti Gardénia: query senza accento e pattern DB', () => {
  const r = evaluate(ROWS, '', 'Theodoros Kalotinis Gardenia');
  assert.equal(r.candidati[0].nome, 'Gardénia');
  assert.equal(ilikePattern('gardenia'), 'g_rd_n__');
  // il pattern con wildcard combacia con la grafia accentata
  const rx = new RegExp('^' + ilikePattern('gardenia').replace(/_/g, '.') + '$', 'i');
  assert.ok(rx.test('Gardénia'));
});

test('typo ragionevoli: Fugazi Angel Dust / Fugazzi Angel Dustt', () => {
  for (const q of ['Fugazi Angel Dust', 'Fugazzi Angel Dustt']) {
    const r = evaluate(ROWS, '', q);
    assert.equal(r.candidati[0]?.brand, 'Fugazzi', q);
    assert.equal(r.candidati[0]?.nome, 'Angel Dust', q);
    assert.equal(r.stato, 'plausibile', q);
  }
});

test('negativo sangue: non combacia Blood Orange', () => {
  assert.equal(tokenMatch('sangue', 'blood'), null);
  const r = evaluate(ROWS, '', 'sangue');
  assert.ok(!r.candidati.some((c) => c.nome === 'Blood Orange'));
  assert.ok(r.candidati.some((c) => c.nome === 'Sangue e Rosa'));
});

test('nome solo omonimo: più maison, stato plausibile', () => {
  const r = evaluate(ROWS, '', 'Angel Dust');
  assert.ok(r.candidati.length >= 2);
  assert.equal(r.stato, 'plausibile');
});

test('maison sola: creazioni della maison, scegli tu', () => {
  const r = evaluate(ROWS, '', 'Fugazzi');
  assert.ok(r.candidati.length >= 1);
  assert.ok(r.candidati.every((c) => /Fugazzi/.test(c.brand)));
  assert.equal(r.stato, 'plausibile');
});

test('alias maison: Fugazzi Fragrances = Fugazzi', () => {
  const r = evaluate(ROWS, 'Fugazzi', 'Passionfroudh');
  assert.equal(r.candidati[0]?.nome, 'Passionfroudh');
  assert.ok(r.candidati[0].score >= 80);
});

test('assente vero: nessun candidato inventato', () => {
  const r = evaluate(ROWS, '', 'Zqxwv Kjjhg');
  assert.equal(r.candidati.length, 0);
  assert.equal(r.stato, 'nessuno');
});

// --- Fallback fuori catalogo: parsing deterministico, provenienza ---
let webToCandidates, parseRef;
before(async () => {
  const out = mkdtempSync(join(tmpdir(), 'web-fallback-'));
  execFileSync('npx', ['tsc', 'lib/web-fallback.ts', '--outDir', out,
    '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
    '--esModuleInterop', '--skipLibCheck'], { stdio: 'pipe' });
  const mod = await import(pathToFileURL(join(out, 'web-fallback.js')).href);
  webToCandidates = mod.webResultsToCandidates;
  parseRef = mod.parseReferenceSlug;
});
const wr = (url, title = '') => ({ url, title, content: 'x' });

test('fuori DB brand+nome: casa ufficiale prima, riferimento dichiarato ultimo', () => {
  const c = webToCandidates([
    wr('https://www.fragrantica.com/perfume/Fugazzi/Angel-Dust-73921.html'),
    wr('https://www.luckyscent.com/product/angel-dust-fugazzi'),
  ], 'Fugazzi Angel Dust');
  assert.ok(c.length >= 1);
  const ref = c.find((x) => x.sourceType === 'riferimento-personale');
  assert.ok(ref); assert.equal(ref.brand, 'Fugazzi'); assert.equal(ref.nome, 'Angel Dust');
  assert.match(ref.motivo, /riferimento personale dichiarato/);
  assert.match(ref.differenze.join(' '), /needs_review/);
});

test('fuori DB solo nome: omonimi distinti per maison', () => {
  const c = webToCandidates([
    wr('https://www.fragrantica.com/perfume/Fugazzi/Angel-Dust-73921.html'),
    wr('https://www.parfumo.com/Perfumes/Arcana_Wildcraft/Angel_Dust'),
  ], 'Angel Dust');
  const brands = c.map((x) => x.brand);
  assert.ok(brands.includes('Fugazzi') && brands.some((b) => /Arcana/.test(b)), brands.join(','));
});

test('fuori DB: dominio non ammesso e identità non coperta scartati', () => {
  const c = webToCandidates([
    wr('https://example.com/fugazzi-angel-dust'),
    wr('https://www.fragrantica.com/perfume/Chanel/Coco-123.html'),
    wr('https://sephora.evil.com/fugazzi-angel-dust'),
  ], 'Fugazzi Angel Dust');
  assert.equal(c.length, 0);
});

test('slug riferimento: parsing brand/nome, niente invenzioni', () => {
  assert.deepEqual(parseRef('https://www.fragrantica.com/perfume/Theodoros-Kalotinis/Gardenia-12345.html'),
    { brand: 'Theodoros Kalotinis', nome: 'Gardenia' });
  assert.equal(parseRef('https://example.com/a/b'), null);
});

// --- Concentrazione = identità variante: mai fondere EDP/EDT/Extrait ---
const CONC_ROWS = [
  row(11, 'Dior', 'Sauvage', 'Eau de Toilette'),
  row(12, 'Dior', 'Sauvage', 'Eau de Parfum'),
  row(13, 'Dior', 'Sauvage', 'Extrait de Parfum'),
  row(14, 'Dior', 'Sauvage', 'Eau de Cologne'),
];
test('stesso brand+nome, concentrazioni separate se query non specifica', () => {
  const r = evaluate(CONC_ROWS, '', 'Dior Sauvage');
  assert.equal(r.candidati.length, 3); // top3, varianti distinte
  assert.equal(new Set(r.candidati.map((c) => c.concentrazione)).size, 3);
  assert.equal(r.stato, 'plausibile'); // scelta umana, mai fusione
});
test('query specifica EDT: EDT primo, alternative segnalate', () => {
  const r = evaluate(CONC_ROWS, 'Dior', 'Sauvage', 'Eau de Toilette');
  assert.equal(r.candidati[0].concentrazione, 'Eau de Toilette');
  const alt = r.candidati.find((c) => c.concentrazione === 'Eau de Parfum');
  if (alt) assert.equal(alt.conflittoConcentrazione, true);
});
test('fuori DB: EDP e EDT stesso nome non fusi', () => {
  const c = webToCandidates([
    wr('https://www.luckyscent.com/product/sauvage-eau-de-toilette-dior'),
    wr('https://www.luckyscent.com/product/sauvage-eau-de-parfum-dior'),
  ], 'Dior Sauvage');
  const concs = c.map((x) => x.concentrazione);
  assert.ok(concs.includes('Eau de Toilette') && concs.includes('Eau de Parfum'), concs.join(','));
});
