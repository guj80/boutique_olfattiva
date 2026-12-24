// Test logica pura potenziamenti. Esegui: node --test scripts/potenziamenti.test.mjs
// Dati dichiarati: Rancé/Givenchy reali da fonte ufficiale 2026-12-23, resto esempi sintetici.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchCollection, similarHonest, buildStagingPayload, completeness } from '../lib/potenziamenti.mjs';
// Dati anteprima — DICHIARATI, non è la collezione di Luca.
// Reali (fonte ufficiale verificata 2026-12-23): Rancé Le Vainqueur, Givenchy Blue Label.
// Tutti gli altri: esempi sintetici marcati mock:true, solo per giudicare UX e logica.
const PROFUMI = [
  { id: 'r1', brand: 'Rancé', nome: 'Le Vainqueur', concentrazione: 'Eau de Parfum', stato: 'collezione',
    note_testa: 'Bergamot, Tangerine, Marine Accord', note_cuore: 'Lavender Flower, Ginger, Nutmeg, Geranium',
    note_fondo: 'Sandalwood, Cedarwood, Leather, Musk', main_accords: 'watery, aromatic, citrus',
    famiglia_olfattiva: 'Aromatica', valutazione_stelle: 4, stagione_ideale: 'Primavera', occasione_ideale: 'Giorno',
    note_pelle: 'Sul polso resta pulito, il cuoio arriva dopo due ore senza sporcare.',
    note_mouche: 'Apertura marina netta, niente effetto detersivo.',
    fonte: 'https://rance1795.com/products/le-vainqueur' },
  { id: 'g1', brand: 'Givenchy', nome: 'Pour Homme Blue Label', stato: 'radar',
    note_testa: 'Agrumi', note_cuore: 'Davana', note_fondo: 'Legno di Olibano',
    main_accords: 'citrus, aromatic', famiglia_olfattiva: 'Agrumata', valutazione_stelle: null,
    stagione_ideale: 'Estate', occasione_ideale: 'Ufficio', note_pelle: '', note_mouche: '',
    fonte: 'https://www.givenchybeauty.com/it/p/givenchy-pour-homme-blue-label-F10100033.html' },
  { id: 'm1', mock: true, brand: 'Maison Esempio', nome: 'Vetiver Freddo', stato: 'collezione',
    note_testa: 'Bergamot, Grapefruit', note_cuore: 'Lavender, Sage', note_fondo: 'Vetiver, Cedarwood, Musk',
    main_accords: 'citrus, aromatic, woody', famiglia_olfattiva: 'Aromatica', valutazione_stelle: 5,
    stagione_ideale: 'Estate', occasione_ideale: 'Ufficio',
    note_pelle: 'Il vetiver mi resta addosso fino a sera, camicia pulita.',
    note_mouche: 'Secco, quasi metallico i primi minuti.' },
  { id: 'm2', mock: true, brand: 'Maison Esempio', nome: 'Cuoio di Sera', stato: 'collezione',
    note_testa: 'Bergamot, Cardamom', note_cuore: 'Iris, Leather', note_fondo: 'Sandalwood, Leather, Amber',
    main_accords: 'leather, woody, warm spicy', famiglia_olfattiva: 'Cuoiata', valutazione_stelle: 4,
    stagione_ideale: 'Autunno', occasione_ideale: 'Sera',
    note_pelle: 'Perfetto con la giacca, scia presente ma educata.', note_mouche: '' },
  { id: 'm3', mock: true, brand: 'Atelier Prova', nome: 'Neve sul Lago', stato: 'collezione',
    note_testa: 'Aldehydes, Bergamot', note_cuore: 'Iris, Snow', note_fondo: 'Musk, Cedarwood',
    main_accords: 'powdery, musky, fresh', famiglia_olfattiva: 'Muschiata', valutazione_stelle: 3,
    stagione_ideale: 'Inverno', occasione_ideale: 'Giorno',
    note_pelle: 'Freddo e pulito, ricorda la neve vera la mattina presto.', note_mouche: '' },
  { id: 'm4', mock: true, brand: 'Atelier Prova', nome: 'Sangue e Rosa', stato: 'radar',
    note_testa: 'Blood Orange', note_cuore: 'Rose, Blood', note_fondo: 'Patchouli, Musk',
    main_accords: 'rose, citrus, earthy', famiglia_olfattiva: 'Floreale', valutazione_stelle: null,
    stagione_ideale: 'Autunno', occasione_ideale: 'Sera', note_pelle: '', note_mouche: 'Rosa scura, zero zucchero.' },
  { id: 'm5', mock: true, brand: 'Maison Esempio', nome: 'Fico Verde', stato: 'collezione',
    note_testa: 'Fig Leaf, Bergamot', note_cuore: 'Fig, Green Tea', note_fondo: 'Cedarwood, Musk',
    main_accords: 'green, citrus, fresh', famiglia_olfattiva: 'Verde', valutazione_stelle: 4,
    stagione_ideale: 'Estate', occasione_ideale: 'Giorno',
    note_pelle: 'Il fico resta verde, non diventa marmellata.', note_mouche: '' },
  { id: 'm6', mock: true, brand: 'Atelier Prova', nome: 'Vaniglia Nera', stato: 'collezione',
    note_testa: 'Cardamom', note_cuore: 'Vanilla, Iris', note_fondo: 'Sandalwood, Amber, Musk',
    main_accords: 'vanilla, powdery, amber', famiglia_olfattiva: 'Gourmand', valutazione_stelle: 5,
    stagione_ideale: 'Inverno', occasione_ideale: 'Sera',
    note_pelle: 'Caldo senza essere dolce da pasticceria.', note_mouche: '' },
  { id: 'm7', mock: true, brand: 'Maison Esempio', nome: 'Scheda Vuota (esempio D)', stato: 'radar',
    note_testa: '', note_cuore: '', note_fondo: '', main_accords: 'fresh',
    famiglia_olfattiva: '', valutazione_stelle: null, stagione_ideale: '', occasione_ideale: '',
    note_pelle: '', note_mouche: '' },
  { id: 'm8', mock: true, brand: 'Atelier Prova', nome: 'Solo Accordi (esempio)', stato: 'radar',
    note_testa: '', note_cuore: '', note_fondo: '', main_accords: 'citrus, aromatic',
    famiglia_olfattiva: 'Agrumata', valutazione_stelle: null, stagione_ideale: '', occasione_ideale: '',
    note_pelle: '', note_mouche: '' },
];

// Candidati pilota Rancé: Le Vainqueur reale A; Elisa = D noto dal lotto 1;
// terzo = duplicato voluto per mostrare il dedupe. Nessuna nota inventata.
const PILOTA_RANCE = {
  brand: 'Rancé', officialHost: 'rance1795.com',
  candidates: [
    { nome: 'Le Vainqueur', concentrazione: 'Eau de Parfum', perfumes_id: 26234,
      fonte_url: 'https://rance1795.com/products/le-vainqueur',
      note_testa: 'Bergamot, Tangerine, Marine Accord',
      note_cuore: 'Lavender Flower, Ginger, Nutmeg, Geranium',
      note_fondo: 'Sandalwood, Cedarwood, Leather, Musk' },
    { nome: 'Elisa', fonte_url: 'https://rance1795.com/', descrizione: '', },
    { nome: 'Le Vainqueur', fonte_url: 'https://rance1795.com/products/le-vainqueur',
      note_testa: 'Bergamot', note_cuore: 'Lavender', note_fondo: 'Musk' },
    { nome: 'Copia da aggregatore (esempio respinto)', fonte_url: 'https://example-aggregator.invalid/le-vainqueur',
      note_testa: 'Bergamot', note_cuore: 'Lavender', note_fondo: 'Musk' },
  ],
  existing: [],
};


test('ricerca trova la piramide (oggi invisibile: solo nome/brand/note_olfattive)', () => {
  const r = searchCollection(PROFUMI, { q: 'davana' });
  assert.deepEqual(r.map((x) => x.profumo.id), ['g1']);
  assert.ok(r[0].matchedIn.includes('cuore'));
});
test('note personali cercabili, con provenienza del match', () => {
  const r = searchCollection(PROFUMI, { q: 'camicia' });
  assert.deepEqual(r.map((x) => x.profumo.id), ['m1']);
  assert.equal(r[0].personale, true);
  assert.ok(r[0].matchedIn.includes('note_pelle'));
});
test('alias italiano: "sangue" trova blood, "neve" trova snow', () => {
  assert.ok(searchCollection(PROFUMI, { q: 'sangue' }).some((x) => x.profumo.id === 'm4'));
  assert.ok(searchCollection(PROFUMI, { q: 'neve' }).some((x) => x.profumo.id === 'm3'));
});
test('filtri nota per livello + esclusione + stagione + stelle', () => {
  const r = searchCollection(PROFUMI, { includeNotes: ['leather'], layer: 'fondo', stagione: 'Autunno', minStelle: 4 });
  assert.deepEqual(r.map((x) => x.profumo.id), ['m2']);
  const r2 = searchCollection(PROFUMI, { includeNotes: ['bergamot'], excludeNotes: ['leather'] });
  assert.ok(!r2.some((x) => x.profumo.id === 'r1'));
  assert.ok(r2.some((x) => x.profumo.id === 'm1'));
});
test('solo schede complete esclude vuote e solo-accordi', () => {
  const r = searchCollection(PROFUMI, { soloComplete: true });
  assert.ok(!r.some((x) => ['m7', 'm8'].includes(x.profumo.id)));
});
test('similarità: solo complete, spiegata, deterministica', () => {
  const target = PROFUMI.find((p) => p.id === 'r1');
  const a = similarHonest(target, PROFUMI);
  const b = similarHonest(target, PROFUMI);
  assert.deepEqual(a.results.map((x) => [x.profumo.id, x.score]), b.results.map((x) => [x.profumo.id, x.score]));
  assert.ok(a.excludedIncomplete >= 2);
  assert.ok(a.results.every((x) => completeness(x.profumo).eligible && x.motivo.length));
  assert.ok(a.results[0].score >= a.results.at(-1).score);
});
test('pilota Rancé: A in staging needs_review, D/duplicato/aggregatore respinti', () => {
  const { rows, skipped } = buildStagingPayload(PILOTA_RANCE);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stato, 'needs_review');
  assert.equal(rows[0].fonte_dettagli[0].classe, 'A');
  assert.equal(rows[0].fonte_dettagli[0].provenance.length, 3);
  assert.match(rows[0].note_cuore, /Nutmeg/); // piramide ufficiale, non descrizione
  assert.equal(skipped.length, 3);
  assert.ok(skipped.some((s) => /classe D/.test(s.motivo)));
  assert.ok(skipped.some((s) => /duplicato/.test(s.motivo)));
  assert.ok(skipped.some((s) => /non ufficiale|dominio fonte diverso/.test(s.motivo)));
});

test('gate: C solo-descrizione e http respinti, B lineare ammesso needs_review', () => {
  const out = buildStagingPayload({ brand: 'Casa', officialHost: 'casa.example', now: '2026-12-23T00:00:00Z', candidates: [
    { nome: 'Solo Descrizione', fonte_url: 'https://casa.example/a', descrizione: 'Fresco e luminoso' },
    { nome: 'Http', fonte_url: 'http://casa.example/b', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk' },
    { nome: 'Lineare', fonte_url: 'https://shop.casa.example/c', note_olfattive: 'Bergamot, Iris, Musk' },
  ]});
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].nome, 'Lineare');
  assert.equal(out.rows[0].fonte_dettagli[0].classe, 'B');
  assert.equal(out.skipped.length, 2);
});
test('alias in esclusione e filtro livello cuore', () => {
  assert.ok(!searchCollection(PROFUMI, { excludeNotes: ['sangue'] }).some((x) => x.profumo.id === 'm4'));
  assert.deepEqual(searchCollection(PROFUMI, { includeNotes: ['davana'], layer: 'cuore' }).map((x) => x.profumo.id), ['g1']);
  assert.equal(searchCollection(PROFUMI, { includeNotes: ['davana'], layer: 'fondo' }).length, 0);
});

test('revisione avversariale: sangue non matcha Blood Orange, ordine originale, facets lineari', async () => {
  const { noteFacets } = await import('../lib/potenziamenti.mjs');
  const soloArancia = [{ id: 'x1', brand: 'Casa', nome: 'Arancia', note_testa: 'Blood Orange', note_cuore: 'Iris', note_fondo: 'Musk', main_accords: 'citrus' }];
  assert.equal(searchCollection(soloArancia, { q: 'sangue' }).length, 0);
  assert.equal(searchCollection(soloArancia, { q: 'blood' }).length, 1); // parola vera nella nota
  const ids = searchCollection(PROFUMI, { sort: 'originale' }).map((x) => x.profumo.id);
  assert.deepEqual(ids, PROFUMI.map((p) => p.id));
  const facets = noteFacets([{ note_olfattive: 'Bergamot, Iris' }]);
  assert.ok(facets.some((f) => f.nota === 'bergamot'));
});
test('revisione avversariale: target incompleto nessun simile; B lineare con provenance onesta', () => {
  const vuoto = PROFUMI.find((p) => p.id === 'm7');
  const out = similarHonest(vuoto, PROFUMI);
  assert.equal(out.targetEligible, false);
  assert.deepEqual(out.results, []);
  const payload = buildStagingPayload({ brand: 'Casa', officialHost: 'casa.example', now: '2026-12-23T00:00:00Z', candidates: [
    { nome: 'Lineare', fonte_url: 'https://casa.example/c', note_olfattive: 'Bergamot, Iris, Musk' },
  ]});
  const prov = payload.rows[0].fonte_dettagli[0].provenance;
  assert.equal(prov.length, 1);
  assert.equal(prov[0].tipo, 'note_dichiarate_senza_livelli');
});
