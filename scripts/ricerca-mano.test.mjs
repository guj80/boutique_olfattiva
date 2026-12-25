// Test ricerca a mano deterministica. Compila lib/catalog-candidates.ts
// (e dipendenza) in una cartella temporanea e prova casi reali screenshot
// 24 dic 2026 più negativi. Dati: Fugazzi/Arcana/Theodoros dallo screenshot
// di Luca; resto esempi dichiarati.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync } from 'node:fs';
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
  if (arcana) assert.match(arcana.motivo + arcana.differenze.join(' '), /[Mm]aison diversa/);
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
  // tsc non copia le dipendenze .mjs: senza, il require compilato fallisce.
  for (const m of ['note-parser.mjs', 'reference-link.mjs']) {
    copyFileSync(new URL(`../lib/${m}`, import.meta.url), join(out, m));
  }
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
  // Rivenditore esatto prima; stessa identita' dal riferimento deduplicata.
  assert.equal(c[0].brand, 'Fugazzi'); assert.equal(c[0].nome, 'Angel Dust');
  assert.equal(c[0].sourceType, 'rivenditore');
  assert.equal(c.filter((x) => x.brand === 'Fugazzi' && x.nome === 'Angel Dust').length, 1);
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
  assert.equal(r.candidati.length, 4); // varianti distinte, nessuna fusione
  assert.equal(new Set(r.candidati.map((c) => c.concentrazione)).size, 4);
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

// --- Fetch DB: troncamento alfabetico e typo nell'ancora (semantica ilike) ---
let findResult;
before(async () => {
  const out = mkdtempSync(join(tmpdir(), 'ricerca-fetch-'));
  execFileSync('npx', ['tsc', 'lib/catalog-candidates.ts', '--outDir', out,
    '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
    '--esModuleInterop', '--skipLibCheck'], { stdio: 'pipe' });
  const mod = await import(pathToFileURL(join(out, 'catalog-candidates.js')).href);
  findResult = mod.findCatalogCandidateResult;
});
function ilikeRx(pat) {
  return new RegExp('^' + pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'i');
}
function fakeSupabase(tables) {
  return {
    from(table) {
      const rows = tables[table] || [];
      const filters = [];
      const q = {
        select() { return q; },
        or(expr) {
          const parts = expr.split(/,(?=[a-z_]+\.ilike\.)/).map((p) => {
            const m = p.match(/^([a-z_]+)\.ilike\.(.*)$/); return { field: m[1], rx: ilikeRx(m[2]) };
          });
          filters.push((r) => parts.some(({ field, rx }) => rx.test(String(r[field] ?? ''))));
          return q;
        },
        ilike(field, pat) { const rx = ilikeRx(pat); filters.push((r) => rx.test(String(r[field] ?? ''))); return q; },
        order(field) { q._order = field; return q; },
        limit(n) {
          let data = rows.filter((r) => filters.every((f) => f(r)));
          if (q._order) data = [...data].sort((a, b) => String(a[q._order]).localeCompare(String(b[q._order])));
          return Promise.resolve({ data: data.slice(0, n) });
        },
      };
      return q;
    },
  };
}
test('fetch: nome solo comune "Rose" non troncato fuori dai primi alfabetici', async () => {
  const many = Array.from({ length: 800 }, (_, i) => ({
    id: i + 1, brand: 'Maison ' + i, name: 'A Rose Number ' + String(i).padStart(4, '0'), concentration: 'Eau de Parfum',
  }));
  many.push({ id: 9999, brand: 'Maison Vera', name: 'Rose', concentration: 'Eau de Parfum' });
  const r = await findResult(fakeSupabase({ perfumes: many }), '', 'Rose');
  assert.ok(r.candidati.some((c) => c.nome === 'Rose' && c.brand === 'Maison Vera'), JSON.stringify(r.candidati));
});
test('fetch: typo consonante caduta nell ancora "Dior Sauvge"', async () => {
  const rows = [
    { id: 1, brand: 'Dior', name: 'Sauvage', concentration: 'Eau de Toilette' },
    { id: 2, brand: 'Dior', name: 'Sauvage', concentration: 'Eau de Parfum' },
  ];
  const r = await findResult(fakeSupabase({ perfumes: rows }), '', 'Dior Sauvge');
  assert.equal(r.candidati[0]?.nome, 'Sauvage');
  assert.equal(r.stato, 'plausibile');
});
test('concentrazione richiesta, catalogo ignoto: sotto la variante certa, differenza dichiarata', () => {
  const r = evaluate([
    row(21, 'Dior', 'Sauvage', null),
    row(22, 'Dior', 'Sauvage', 'Eau de Toilette'),
  ], 'Dior', 'Sauvage', 'Eau de Toilette');
  assert.equal(r.candidati[0].concentrazione, 'Eau de Toilette');
  const ignoto = r.candidati.find((c) => !c.concentrazione);
  if (ignoto) assert.match(ignoto.differenze.join(' '), /da confermare/);
});
test('adiacente extract nome/link: resolver trova accento, typo ancora, nome comune', async () => {
  const out = mkdtempSync(join(tmpdir(), 'resolver-'));
  execFileSync('npx', ['tsc', 'lib/perfume-resolver.ts', '--outDir', out,
    '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
    '--esModuleInterop', '--skipLibCheck'], { stdio: 'pipe' });
  const { resolveCatalogPerfume } = await import(pathToFileURL(join(out, 'perfume-resolver.js')).href);
  const many = Array.from({ length: 800 }, (_, i) => ({
    id: i + 1, brand: 'Maison ' + i, name: 'A Rose Number ' + String(i).padStart(4, '0'), concentration: 'Eau de Parfum',
  }));
  many.push({ id: 9999, brand: 'Maison Vera', name: 'Rose', concentration: 'Eau de Parfum' });
  many.push({ id: 10000, brand: 'Theodoros Kalotinis', name: 'Gardénia', concentration: 'Eau de Parfum' });
  many.push({ id: 10001, brand: 'Dior', name: 'Sauvage', concentration: 'Eau de Toilette' });
  const sb = fakeSupabase({ perfumes: many });
  assert.equal((await resolveCatalogPerfume(sb, 'Rose')).primary?.brand, 'Maison Vera');
  assert.equal((await resolveCatalogPerfume(sb, 'Theodoros Kalotinis Gardenia')).primary?.name, 'Gardénia');
  assert.equal((await resolveCatalogPerfume(sb, 'Dior Sauvge', 'Eau de Toilette')).primary?.name, 'Sauvage');
});

test('regressione produzione 24 dic: slug rivenditore maison-nome, ufficiale prima, varianti distinte', () => {
  const c = webToCandidates([
    wr('https://50-ml.com/products/fugazzi-angel-dust-eau-de-parfum'),
    wr('https://50-ml.com/products/fugazzi-angel-dust-vanilla-haze-eau-de-parfum'),
    wr('https://fugazzifragrances.com/products/angel-dust-extrait-de-parfum'),
    wr('https://fugazzifragrances.com/products/angel-dust-eau-de-parfum'),
  ], 'Fugazzi Angel Dust');
  // Mai brand "Dust" / nome "Fugazzi Angel".
  assert.ok(c.every((x) => x.brand === 'Fugazzi'), JSON.stringify(c));
  // Ufficiale EDP primo, identita' esatta.
  assert.equal(c[0].sourceType, 'casa');
  assert.equal(c[0].nome, 'Angel Dust');
  assert.equal(c[0].concentrazione, 'Eau de Parfum');
  // Extrait distinto, Vanilla Haze variante distinta sotto le esatte.
  const extrait = c.find((x) => x.concentrazione === 'Extrait de Parfum');
  assert.ok(extrait && extrait.nome === 'Angel Dust');
  const vanilla = c.find((x) => /Vanilla Haze/.test(x.nome));
  if (vanilla) assert.ok(c.indexOf(vanilla) > c.indexOf(extrait));
});

// --- Regressioni benchmark reale 141 casi, catalogo 59.324 (24 dic sera) ---
test('benchmark: solo nome Fior di Mandorlo esatto sopra parziali', () => {
  const r = evaluate([
    row(101, 'Napoleon', 'Fior di Mandorlo'),
    row(102, 'Fiori', 'Mandorlo Dolce'),
    row(103, 'Mandorlo', 'Fiori Bianchi'),
    row(104, 'Altra Maison', 'Fior di Mandorlo Intense'),
  ], '', 'Fior di Mandorlo');
  assert.equal(r.candidati[0].brand, 'Napoleon');
  assert.ok(r.candidati.slice(0, 3).some((c) => c.brand === 'Napoleon'));
});
test('benchmark: invertito apostrofo Narciso For Her L Eau esatto sopra extra', () => {
  const r = evaluate([
    row(111, 'Narciso Rodriguez', "For Her L'Eau"),
    row(112, 'Narciso Rodriguez', 'For Her Pure Musc'),
    row(113, 'Altra', 'For Her Narciso Intense'),
    row(114, 'Narciso Rodriguez', 'For Her'),
  ], '', "L'Eau For Her Narciso Rodriguez");
  assert.equal(r.candidati[0].nome, "For Her L'Eau");
});
test('benchmark: typo sigle punti MAC Creations MV3', async () => {
  const rows = [{ id: 121, brand: 'M.A.C', name: 'Creations MV3', concentration: 'Eau de Parfum' }];
  const r = evaluate(rows.map((x) => row(x.id, x.brand, x.name, x.concentration)), '', 'mac cretions mv3');
  assert.equal(r.candidati[0]?.brand, 'M.A.C');
  const f = await findResult(fakeSupabase({ perfumes: rows }), '', 'mac cretions mv3');
  assert.equal(f.candidati[0]?.nome, 'Creations MV3');
});
test('benchmark: maison sola esatta Câline e Comin prima di parziali', () => {
  for (const [q, exact] of [['Câline', 'Câline'], ['Comin', 'Comin']]) {
    const r = evaluate([
      row(131, exact, 'Creazione Uno'),
      row(132, `Maison ${exact} Paris`, 'Creazione Due'),
      row(133, `${exact} Extra`, 'Creazione Tre'),
    ], '', q);
    assert.equal(r.candidati[0].brand, exact, q);
  }
});
test('benchmark: assenti veri nessuno, niente deboli plausibili', () => {
  const rows = [
    row(141, 'Velluto', 'Rosa'),
    row(142, 'Nebbia', 'Mare'),
    row(143, 'Quantico', 'Blu'),
    row(144, 'Titanio', 'Grigio'),
  ];
  for (const q of ['Zqxwv Kjjhg', 'Velluto Quantico Inesistente', 'Nebbia di Titanio Zzz']) {
    const r = evaluate(rows, '', q);
    assert.equal(r.candidati.length, 0, q);
    assert.equal(r.stato, 'nessuno', q);
  }
});
test('benchmark: solo nome Angel Dust web rivenditore Fugazzi', () => {
  const c = webToCandidates([
    wr('https://50-ml.com/products/fugazzi-angel-dust-eau-de-parfum'),
    wr('https://www.luckyscent.com/product/angel-dust-arcana-wildcraft'),
  ], 'Angel Dust');
  assert.ok(c.some((x) => x.brand === 'Fugazzi' && x.nome === 'Angel Dust'), JSON.stringify(c));
});
test('benchmark: Amouage Overture 41 numero finale, brand non 41', () => {
  const c = webToCandidates([
    wr('https://amouage.com/products/overture-41'),
    wr('https://www.luckyscent.com/product/amouage-overture-41'),
  ], 'Amouage Overture 41');
  assert.ok(c.length >= 1);
  assert.ok(c.every((x) => x.brand === 'Amouage' && /41/.test(x.nome)), JSON.stringify(c));
});
test('benchmark: Ex Nihilo Demon Dancer niente duplicato EX', () => {
  const c = webToCandidates([
    wr('https://www.luckyscent.com/product/ex-nihilo-demon-dancer'),
    wr('https://ex-nihilo-paris.com/products/demon-dancer'),
  ], 'Ex Nihilo Demon Dancer');
  assert.ok(c.length >= 1);
  assert.ok(c.every((x) => x.brand === 'Ex Nihilo' && x.nome === 'Demon Dancer'), JSON.stringify(c));
  assert.equal(c.length, 1);
});
test('benchmark: typo maison Baronessa Cali web sbagliato scartato', () => {
  const wrong = webToCandidates([
    wr('https://www.luckyscent.com/product/altra-maison-rosa-antica'),
  ], 'Baronesa Cali Rosa Antica');
  assert.equal(wrong.length, 0);
  const right = webToCandidates([
    wr('https://www.luckyscent.com/product/baronessa-cali-rosa-antica'),
  ], 'Baronesa Cali Rosa Antica');
  assert.equal(right[0]?.brand, 'Baronessa Cali');
});

test('rerun: duplicati Fragrantica URL varianti dedupe, Extrait distinto', () => {
  const c = webToCandidates([
    wr('https://www.fragrantica.com/perfume/Fugazzi/Angel-Dust-73921.html', 'Angel Dust Fugazzi Eau de Parfum'),
    wr('https://www.fragrantica.com/perfume/Fugazzi-Fragrances/Angel-Dust-Eau-de-Parfum-73921.html'),
    wr('https://www.parfumo.com/Perfumes/Fugazzi/Angel_Dust', 'Angel Dust Extrait de Parfum'),
    wr('https://fugazzifragrances.com/products/angel-dust-eau-de-parfum'),
  ], 'Fugazzi Angel Dust');
  const fugazzi = c.filter((x) => x.brand === 'Fugazzi' && x.nome === 'Angel Dust');
  assert.equal(fugazzi.length, 2, JSON.stringify(c));
  assert.ok(fugazzi.some((x) => x.concentrazione === 'Eau de Parfum'));
  assert.ok(fugazzi.some((x) => x.concentrazione === 'Extrait de Parfum'));
});

test('rerun: news/articoli e parsing numerico spazzatura esclusi', () => {
  const c = webToCandidates([
    wr('https://www.fragrantica.com/news/Fugazzi/Angel-Dust-73921.html'),
    wr('https://50-ml.com/blogs/news/fugazzi-angel-dust'),
    wr('https://www.luckyscent.com/product/100-9353'),
    wr('https://www.luckyscent.com/product/fugazzi-angel-dust-eau-de-parfum'),
  ], 'Fugazzi Angel Dust');
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.equal(c[0].brand, 'Fugazzi');
  assert.equal(c[0].nome, 'Angel Dust');
});

test('rerun: soglia web, varianti con troppe parole extra fuori', () => {
  const c = webToCandidates([
    wr('https://www.fragrantica.com/perfume/Fugazzi/Angel-Dust-Vanilla-Haze-Intense-Night-Edition-73921.html'),
    wr('https://50-ml.com/products/fugazzi-angel-dust-vanilla-haze-eau-de-parfum'),
  ], 'Fugazzi Angel Dust');
  assert.ok(c.every((x) => !/Intense Night/.test(x.nome)), JSON.stringify(c));
  assert.ok(c.some((x) => /Vanilla Haze/.test(x.nome)), JSON.stringify(c));
});

test('finale: maison ripetuta nel nome dedupe, EDP/Extrait distinti', () => {
  const c = webToCandidates([
    wr('https://fugazzifragrances.com/products/angel-dust-eau-de-parfum'),
    wr('https://www.fragrantica.com/perfume/Fugazzi/Fugazzi-Angel-Dust-73921.html'),
    wr('https://fugazzifragrances.com/products/angel-dust-extrait-de-parfum'),
  ], 'Fugazzi Angel Dust');
  const fugazzi = c.filter((x) => x.brand === 'Fugazzi' && x.nome === 'Angel Dust');
  assert.equal(fugazzi.length, 2, JSON.stringify(c));
  assert.deepEqual(fugazzi.map((x) => x.concentrazione).sort(), ['Eau de Parfum', 'Extrait de Parfum']);
  assert.ok(c.every((x) => !/^Fugazzi Angel/.test(x.nome)), JSON.stringify(c));
});

test('finale: solo nome, extrait senza maison e campione 2ml esclusi', () => {
  const c = webToCandidates([
    wr('https://fugazzifragrances.com/products/angel-dust-eau-de-parfum'),
    wr('https://fugazzifragrances.com/products/angel-dust-extrait-de-parfum'),
    wr('https://www.luckyscent.com/product/angel-dust-extrait'),
    wr('https://www.luckyscent.com/product/fugazzi-angel-dust-2ml-sample'),
    wr('https://50-ml.com/products/angel-dust-sample-2-ml'),
  ], 'Angel Dust');
  assert.equal(c.length, 2, JSON.stringify(c));
  assert.ok(c.every((x) => x.brand === 'Fugazzi' && x.nome === 'Angel Dust'), JSON.stringify(c));
  assert.deepEqual(c.map((x) => x.concentrazione).sort(), ['Eau de Parfum', 'Extrait de Parfum']);
});

test('finale: Byredo Havana Tonka campaign esclusa, identità pulita resta', () => {
  const c = webToCandidates([
    wr('https://www.byredo.com/products/havana-tonka'),
    wr('https://www.byredo.com/eu_en/havana-tonka-campaign'),
    wr('https://www.luckyscent.com/product/byredo-havana-tonka-campaign'),
  ], 'Byredo Havana Tonka');
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.equal(c[0].brand, 'Byredo');
  assert.equal(c[0].nome, 'Havana Tonka');
});
