import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  noteGate, schedaChecklist, mergeCatalogWebCandidates, fetchAllPages,
  hasDuplicateIdentity, enrichOutcome, validateEan, samePerfumeIdentity,
} from '../lib/scanner-contract.mjs';

test('gate note: senza note non salvabile, parziale/lineari dichiarate', () => {
  assert.equal(noteGate({}).ok, false);
  assert.equal(noteGate({ note_testa: 'Bergamotto', note_cuore: 'Rosa', note_fondo: 'Muschio' }).stato, 'piramide-completa');
  const parziale = noteGate({ note_testa: 'Bergamotto' });
  assert.equal(parziale.ok, true);
  assert.deepEqual(parziale.mancanti, ['note_cuore', 'note_fondo']);
  assert.equal(noteGate({ note: 'Cashmeran, Pepe' }).stato, 'lineari');
  // Stessa nota ripetuta su tre livelli non è una piramide.
  assert.equal(noteGate({ note_testa: 'Muschio', note_cuore: 'Muschio', note_fondo: 'Muschio' }).ok, false);
  const scheda = schedaChecklist({ brand: 'Fugazzi', nome: 'Angel Dust' });
  assert.equal(scheda.salvabile, false);
  assert.ok(scheda.mancanti.includes('note'));
  assert.ok(scheda.mancanti.includes('concentrazione'));
  assert.ok(scheda.mancanti.includes('provenienza'));
});

test('merge catalogo+web: note IT/originale/provenienza sul candidato catalogo', () => {
  const catalogo = [{ id: 'catalogo-1', source: 'catalogo', brand: 'Fugazzi', nome: 'Angel Dust', concentrazione: 'Eau de Parfum', score: 94, differenze: [] }];
  const web = [{
    id: 'web-1', source: 'web', sourceType: 'riferimento-personale', brand: 'Fugazzi', nome: 'Angel Dust',
    concentrazione: 'Eau de Parfum', score: 62, url: 'https://www.fragrantica.com/perfume/Fugazzi/Angel-Dust-73921.html',
    host: 'fragrantica.com', note_testa: 'Pepe rosa', note_cuore: 'Legno di cashmere', note_fondo: 'Ambra bianca',
    note_originali: { testa: 'Pink Pepper', cuore: 'Cashmere Wood', fondo: 'White Amber', lineari: null },
    noteStato: 'verificate', noteFonte: { host: 'fragrantica.com', tipo: 'riferimento-personale' }, differenze: [],
  }];
  const [merged] = mergeCatalogWebCandidates(catalogo, web);
  assert.equal(merged.source, 'catalogo');
  assert.equal(merged.note_testa, 'Pepe rosa');
  assert.equal(merged.note_originali.testa, 'Pink Pepper');
  assert.equal(merged.provenienza.host, 'fragrantica.com');
  assert.equal(merged.scheda.completa, true);
  assert.equal(merged.scheda.salvabile, true);
});

test('merge: fuori catalogo resta candidato web; concentrazione distinta non si fonde', () => {
  const web = [
    { id: 'w1', source: 'web', sourceType: 'casa', brand: 'Maison X', nome: 'Nuovo', concentrazione: 'Extrait de Parfum', score: 82, url: 'https://example.com/nuovo', host: 'example.com', note_testa: 'Bergamotto', noteStato: 'verificate', differenze: [] },
  ];
  const catalogo = [{ id: 'c1', source: 'catalogo', brand: 'Maison X', nome: 'Nuovo', concentrazione: 'Eau de Toilette', score: 90, differenze: [] }];
  const merged = mergeCatalogWebCandidates(catalogo, web);
  assert.equal(merged.length, 2);
  const edt = merged.find((c) => c.concentrazione === 'Eau de Toilette');
  assert.equal(edt.note_testa, undefined);
  assert.ok(edt.scheda.mancanti.includes('note'));
  assert.equal(edt.scheda.salvabile, false);
  assert.equal(samePerfumeIdentity(catalogo[0], web[0]), false);
});

test('dedupe paginato: duplicato oltre le 1000 righe viene visto, fail-closed oltre limite', async () => {
  const total = 2500;
  const build = async (from, to) => ({
    data: Array.from({ length: Math.max(0, Math.min(to, total - 1) - from + 1) }, (_, i) => ({
      nome: from + i === 2400 ? 'Angel Dust' : `Profumo ${from + i}`,
      concentrazione: 'Eau de Parfum',
    })),
    error: null,
  });
  const { data, error } = await fetchAllPages(build);
  assert.equal(error, null);
  assert.equal(data.length, total);
  assert.equal(hasDuplicateIdentity(data, { nome: 'Angel Dust', concentrazione: 'Eau de Parfum' }), true);
  assert.equal(hasDuplicateIdentity(data, { nome: 'Angel Dust', concentrazione: 'Eau de Toilette' }), false);
  const infinito = await fetchAllPages(async () => ({ data: Array(1000).fill({ nome: 'X' }), error: null }), { maxPages: 3 });
  assert.ok(infinito.error);
  const rotto = await fetchAllPages(async () => ({ data: null, error: new Error('db giù') }));
  assert.ok(rotto.error);
});

test('enrich: esito tipizzato, mai 200 con errore', () => {
  assert.deepEqual(enrichOutcome({ status: 'success' }).httpStatus, 200);
  assert.equal(enrichOutcome({ status: 'budget' }).httpStatus, 429);
  assert.equal(enrichOutcome({ status: 'not_found' }).httpStatus, 404);
  assert.equal(enrichOutcome({ status: 'invalid' }).httpStatus, 422);
  for (const status of ['budget', 'not_found', 'invalid', undefined]) {
    const o = enrichOutcome({ status });
    assert.equal(o.updated, false);
    assert.notEqual(o.httpStatus, 200);
    assert.ok(o.error);
  }
});

test('EAN: checksum valido/invalido, formati respinti', () => {
  assert.equal(validateEan('4006381333931').ok, true); // EAN-13 noto valido
  assert.equal(validateEan('4006381333932').ok, false);
  assert.equal(validateEan('96385074').ok, true); // EAN-8 noto valido
  assert.equal(validateEan('12345').ok, false);
  assert.equal(validateEan('abcdefghijklm').ok, false);
});

test('cablaggio: foto e link arricchiscono, dedupe paginato, gate in scanner', () => {
  const identity = readFileSync('app/api/identity/route.ts', 'utf8');
  // Un solo percorso di arricchimento per nome/foto/link.
  assert.match(identity, /async function enrichIdentity/);
  assert.match(identity, /motivoWeb:'foto: catalogo \+ web paralleli/);
  assert.match(identity, /motivoWeb:'link casa\/rivenditore/);
  assert.match(identity, /extraWeb:\[linkCandidate\]/);
  assert.match(identity, /mergeCatalogWebCandidates/);
  const importLink = readFileSync('app/api/import-link/route.ts', 'utf8');
  assert.match(importLink, /fetchAllPages/);
  assert.doesNotMatch(importLink, /\.limit\(1000\)/);
  assert.match(importLink, /noteGate\(preview\)/);
  const enrich = readFileSync('app/api/ultranicchia/enrich/route.ts', 'utf8');
  assert.match(enrich, /enrichOutcome\(result\)/);
  assert.match(enrich, /status: outcome\.httpStatus/);
  const scanner = readFileSync('app/scanner/page.tsx', 'utf8');
  assert.match(scanner, /schedaChecklist\(draft\)/);
  assert.match(scanner, /if \(!checklist\.salvabile\)/);
  // Conferma: niente doppia scrittura staging, niente extract-per-nome a vuoto.
  assert.doesNotMatch(scanner, /api\/import-link/);
  assert.doesNotMatch(scanner, /fromCatalogPick/);
  const drafts = readFileSync('components/UltranicchiaDrafts.tsx', 'utf8');
  assert.match(drafts, /data\?\.updated !== true/);
});
