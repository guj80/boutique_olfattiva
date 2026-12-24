import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifySourceHost, schedaProvenance, valutaFonteImport, isQuarantined, quarantineFor } from '../lib/provenienza.mjs';
import { selectExactCandidates, expertShortlist, contrastBetween, selectContrastTrio } from '../lib/trittico-exatto.mjs';
import { buildStagingPayload } from '../lib/potenziamenti.mjs';
import { validaGateCampione, dividiLotti, preparaLotto, LOTTO1_D } from '../lib/lotti-note.mjs';

const pairKey = (brand, name) => `${String(brand).toLowerCase()}|${String(name).toLowerCase()}`;
const completa = (brand, name, extra = {}) => ({
  brand, name, main_accords: 'green', top_notes: 'Bergamot, Leaves',
  middle_notes: 'Iris, Rose', base_notes: 'Cedarwood, Vetiver',
  url: 'https://www.parfumo.com/Perfumes/X/Y', release_year: 2020, concentration: 'Eau de Parfum', ...extra,
});

test('provenienza catalogo: aggregatore dichiarato, data non inventata, non promuovibile', () => {
  const p = schedaProvenance(completa('Casa', 'Verde'));
  assert.equal(p.fonte_tipo, 'aggregatore');
  assert.equal(p.fonte_host, 'parfumo.com');
  assert.equal(p.piramide_dichiarata, 'completa');
  assert.equal(p.data_rilevazione, null);
  assert.equal(p.promuovibile, false);
  assert.match(p.etichetta, /aggregatore \(non la casa\) parfumo\.com/);
  assert.match(p.etichetta, /data di rilevazione non registrata/);
});

test('provenienza: ufficiale solo con host noto al server, sconosciuto resta sconosciuto', () => {
  const row = completa('Guerlain', 'Vetiver', { url: 'https://www.guerlain.com/it/p/vetiver.html' });
  assert.equal(schedaProvenance(row, { officialHost: 'guerlain.com' }).fonte_tipo, 'ufficiale');
  assert.equal(schedaProvenance(row, { officialHost: 'guerlain.com' }).promuovibile, true);
  assert.equal(schedaProvenance(row).fonte_tipo, 'sconosciuta');
  assert.equal(schedaProvenance(row).promuovibile, false);
  const rivenditore = schedaProvenance(completa('Casa', 'X', { url: 'https://www.sephora.it/p/x.html' }));
  assert.equal(rivenditore.fonte_tipo, 'rivenditore');
  const assente = schedaProvenance({ brand: 'Casa', nome: 'X', note_olfattive: 'Bergamot, Iris, Musk' });
  assert.equal(assente.fonte_tipo, 'assente');
  assert.equal(assente.piramide_dichiarata, 'lineare_senza_livelli');
  const parziale = schedaProvenance({ brand: 'Casa', nome: 'X', note_testa: 'Bergamot', note_fondo: 'Musk', fonte_url: 'https://casa.example/x', fonte_rilevata_il: '2026-12-23T10:00:00Z' });
  assert.equal(parziale.piramide_dichiarata, 'parziale');
  assert.deepEqual(parziale.livelli_dichiarati, ['testa', 'fondo']);
  assert.equal(parziale.data_rilevazione, '2026-12-23T10:00:00.000Z');
});

test('negativi host: spoofing sottodominio, userinfo, porta, http mai ufficiali', () => {
  assert.equal(classifySourceHost('https://sephora.evil.com/x').tipo, 'sospetta');
  assert.equal(classifySourceHost('https://fragrantica.evil.com/x').tipo, 'sospetta');
  assert.equal(classifySourceHost('https://parfumo.com.evil.com/x').tipo, 'sospetta');
  assert.equal(classifySourceHost('https://www.parfumo.com/x').tipo, 'aggregatore');
  assert.equal(classifySourceHost('https://user@guerlain.com/x', { officialHost: 'guerlain.com' }).tipo, 'sospetta');
  assert.equal(classifySourceHost('https://guerlain.com:8443/x', { officialHost: 'guerlain.com' }).tipo, 'sospetta');
  assert.equal(classifySourceHost('http://guerlain.com/x', { officialHost: 'guerlain.com' }).tipo, 'sconosciuta');
  assert.equal(classifySourceHost('https://shop.guerlain.com/x', { officialHost: 'guerlain.com' }).tipo, 'ufficiale');
});

test('gate import: sconosciuto senza officialHost respinto, rivenditore/aggregatore mai piramide', () => {
  assert.equal(valutaFonteImport({ fonteUrl: 'https://casa-ignota.example/x' }).ok, false);
  assert.match(valutaFonteImport({ fonteUrl: 'https://casa-ignota.example/x' }).motivo, /host fonte non dichiarato/);
  const dichiarato = valutaFonteImport({ fonteUrl: 'https://casa-ignota.example/x', officialHostClient: 'casa-ignota.example' });
  assert.equal(dichiarato.ok, true);
  assert.equal(dichiarato.host_ufficiale_verificato_server, false);
  assert.equal(dichiarato.fonte.tipo, 'sconosciuta'); // dichiarato != verificato
  assert.equal(valutaFonteImport({ fonteUrl: 'https://www.sephora.it/x', officialHostClient: 'sephora.it' }).ok, true);
  const riferimento = valutaFonteImport({ fonteUrl: 'https://www.parfumo.com/x', officialHostClient: 'parfumo.com' }); assert.equal(riferimento.ok, true); assert.equal(riferimento.diritti_quarantena, true);
  assert.equal(valutaFonteImport({ fonteUrl: 'https://sephora.evil.com/x', officialHostClient: 'sephora.evil.com' }).ok, false);
  assert.equal(valutaFonteImport({ fonteUrl: 'https://altra.example/x', officialHostServer: 'guerlain.com' }).ok, false);
  assert.equal(valutaFonteImport({ fonteUrl: 'https://www.guerlain.com/x', officialHostServer: 'guerlain.com' }).host_ufficiale_verificato_server, true);
});

test('quarantena: Sillage Guerlain e Paradise Soil escluse, omonimi esatti rispettati', () => {
  assert.equal(isQuarantined({ brand: 'Guerlain', name: 'Sillage' }), true);
  assert.equal(isQuarantined({ brand: 'GUERLAIN', nome: ' sillage ' }), true);
  assert.equal(isQuarantined({ brand: 'Altra Maison', name: 'Sillage' }), false);
  assert.equal(isQuarantined({ brand: 'Guerlain', name: 'Sillage Intense' }), false);
  assert.equal(isQuarantined({ brand: 'Qualsiasi', name: 'Paradise Soil' }), true);
  assert.equal(isQuarantined({ brand: 'Qualsiasi', name: 'Paradise' }), false);
  assert.match(quarantineFor({ brand: 'Guerlain', name: 'Sillage' }).motivo, /nessuna correzione inventata/);
  const rows = [completa('Guerlain', 'Sillage'), completa('Casa', 'Paradise Soil'), completa('Casa', 'Verde Uno')];
  assert.deepEqual(selectExactCandidates(rows, { family: 'Verde', pairKey }).map((r) => r.name), ['Verde Uno']);
  assert.deepEqual(expertShortlist(rows, 'Verde').map((x) => x.row.name), ['Verde Uno']);
  const payload = buildStagingPayload({ brand: 'Guerlain', officialHost: 'guerlain.com', candidates: [
    { nome: 'Sillage', fonte_url: 'https://www.guerlain.com/x', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk' },
  ] });
  assert.equal(payload.rows.length, 0);
  assert.match(payload.skipped[0].motivo, /quarantena/);
});

test('staging B lineare: note_testa null, provenance senza livelli; EDT/EDP distinti', () => {
  const out = buildStagingPayload({ brand: 'Casa', officialHost: 'casa.example', now: '2026-12-23T00:00:00Z', candidates: [
    { nome: 'Lineare', fonte_url: 'https://casa.example/a', note_olfattive: 'Bergamot, Iris, Musk' },
    { nome: 'Doppia', concentrazione: 'Eau de Toilette', fonte_url: 'https://casa.example/b', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk' },
    { nome: 'Doppia', concentrazione: 'Eau de Parfum', fonte_url: 'https://casa.example/c', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk' },
    { nome: 'Doppia', fonte_url: 'https://casa.example/d', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk' },
    { nome: 'Ignota', fonte_url: 'https://altro.example/e', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk' },
  ] });
  assert.deepEqual(out.rows.map((r) => r.nome), ['Lineare', 'Doppia', 'Doppia']);
  assert.equal(out.rows[0].note_testa, null);
  assert.equal(out.rows[0].fonte_dettagli[0].provenance[0].tipo, 'note_dichiarate_senza_livelli');
  assert.equal(out.rows[0].fonte_dettagli[0].promuovibile, false);
  assert.ok(out.skipped.some((s) => /duplicato/.test(s.motivo)));
  assert.ok(out.skipped.some((s) => /dominio fonte diverso|non ufficiale|host ufficiale/.test(s.motivo)));
});

test('contrasto: piramide/epoca/naso dichiarati, assenti non stimati', () => {
  const a = completa('Casa A', 'Uno', { release_year: 1960, perfumers: 'Naso Uno' });
  const b = completa('Casa B', 'Due', { top_notes: 'Yuzu, Mint', middle_notes: 'Fig, Tea', base_notes: 'Amber, Leather', release_year: 2020, perfumers: 'Naso Due' });
  const c = contrastBetween(a, b);
  assert.equal(c.pyramidDistance, 1);
  assert.equal(c.yearDiff, 60);
  assert.equal(c.noseDifferent, true);
  assert.ok(c.score > 0.9);
  const senza = contrastBetween(a, completa('Casa C', 'Tre', { release_year: null, perfumers: null }));
  assert.equal(senza.yearDiff, null);
  assert.equal(senza.noseDifferent, null);
  assert.ok(senza.motivi.some((m) => /epoca non confrontata/.test(m)));
  assert.ok(senza.motivi.some((m) => /naso non confrontato/.test(m)));
  const identica = contrastBetween(a, { ...a, brand: 'Casa D', name: 'Quattro' });
  assert.equal(identica.pyramidDistance, 0);
  assert.equal(identica.noseDifferent, false);
});

test('trittico contrasto: a parita di dominanza vince la combinazione diversa, mai un presente', () => {
  const mk = (brand, name, notes, year, nose, accords = 'green, woody') => ({
    brand, name, main_accords: accords, top_notes: notes[0], middle_notes: notes[1], base_notes: notes[2],
    release_year: year, perfumers: nose, url: 'https://www.parfumo.com/x', concentration: 'Eau de Parfum',
  });
  const simile1 = mk('Designer', 'Simile Uno', ['Bergamot, Leaves', 'Iris, Rose', 'Cedarwood, Vetiver'], 2020, 'Naso Uno');
  const simile2 = mk('Nicchia', 'Simile Due', ['Bergamot, Leaves', 'Iris, Rose', 'Cedarwood, Vetiver'], 2021, 'Naso Uno');
  const diversa = mk('Nicchia', 'Diversa', ['Yuzu, Mint', 'Fig, Tea', 'Amber, Leather'], 1965, 'Naso Due');
  const terza = mk('Artistico', 'Terza', ['Grapefruit, Basil', 'Neroli, Sage', 'Musk, Oakmoss'], 1990, 'Naso Tre');
  const presenteDiversissima = mk('Nicchia', 'Presente', ['Yuzu, Mint', 'Fig, Tea', 'Amber, Leather'], 1950, 'Naso Quattro', 'woody, citrus, green');
  const trio = selectContrastTrio([
    { categoria: 'Designer', rows: [simile1] },
    { categoria: 'Nicchia', rows: [simile2, diversa, presenteDiversissima] },
    { categoria: 'Artistico', rows: [terza] },
  ], 'Verde', { seed: 42 });
  assert.deepEqual(trio.picks.map((p) => p.row.name), ['Simile Uno', 'Diversa', 'Terza']);
  assert.ok(trio.picks.every((p) => p.dominance.tier === 'dominante'));
  assert.ok(trio.picks[1].contrasto.motivi.some((m) => /epoca:/.test(m)));
  // Deterministico a seme fissato.
  const again = selectContrastTrio([
    { categoria: 'Designer', rows: [simile1] },
    { categoria: 'Nicchia', rows: [simile2, diversa, presenteDiversissima] },
    { categoria: 'Artistico', rows: [terza] },
  ], 'Verde', { seed: 42 });
  assert.deepEqual(again.picks.map((p) => p.row.name), trio.picks.map((p) => p.row.name));
  // Categoria solo quarantena/bandiere gravi: manca, dichiarata, nessun ripiego.
  const mancante = selectContrastTrio([
    { categoria: 'Designer', rows: [completa('Guerlain', 'Sillage')] },
    { categoria: 'Nicchia', rows: [diversa] },
  ], 'Verde', { seed: 1 });
  assert.deepEqual(mancante.categorie_mancanti, ['Designer']);
  assert.equal(mancante.picks.length, 1);
});

// Campione sintetico che rispetta gate/quote/lotto1 del report.
function campioneSintetico() {
  const rows = [];
  let posizione = 0;
  const push = (quota, brand, name, id) => { posizione += 1; rows.push({ posizione, lotto: Math.floor((posizione - 1) / 20) + 1, quota, stato_note: ['accordi','assente','completa','parziale'].includes(quota) ? quota : 'completa', perfumes_id: id, brand, name }); };
  push('accordi', 'Givenchy', 'Pour Homme Blue Label', 9198);
  push('accordi', 'Rance', 'Le Vainqueur', 26234);
  for (const label of LOTTO1_D) {
    const parts = label.split(' ');
    push('accordi', parts.slice(0, -1).join(' ') || label, parts.at(-1), 10000 + posizione);
  }
  let id = 20000;
  const fill = (quota, n) => { for (let i = 0; i < n; i++) push(quota, `Casa ${quota}`, `Scheda ${id}`, id++); };
  fill('accordi', 10); fill('assente', 50); fill('completa', 85); fill('parziale', 5); fill('collezione', 20); fill('sangue_neve', 10);
  return rows;
}

test('lotti: gate lotto 1 obbligatorio, mismatch ferma tutto', () => {
  const rows = campioneSintetico();
  assert.equal(rows.length, 200);
  assert.equal(validaGateCampione(rows).ok, true);
  const { ok, lotti } = dividiLotti(rows);
  assert.equal(ok, true);
  assert.deepEqual(lotti.map((l) => l.righe.length), Array(10).fill(20));
  const rotto = rows.map((r) => (r.perfumes_id === 9198 ? { ...r, perfumes_id: 999999 } : r));
  assert.equal(validaGateCampione(rotto).ok, false);
  assert.equal(dividiLotti(rotto).ok, false);
  assert.equal(dividiLotti(rows.slice(0, 180)).ok, false);
});

test('lotti: classificazione solo da verifica ufficiale, assente resta non verificata', () => {
  const righe = [
    { perfumes_id: 1, brand: 'Casa', name: 'A Uno' },
    { perfumes_id: 2, brand: 'Casa', name: 'B Due' },
    { perfumes_id: 3, brand: 'Casa', name: 'C Tre' },
    { perfumes_id: 4, brand: 'Casa', name: 'Mai Vista' },
    { perfumes_id: 5, brand: 'Guerlain', name: 'Sillage' },
  ];
  const { pronti, report } = preparaLotto(righe, {
    1: { classe: 'A', fonte_url: 'https://casa.example/a', official_host: 'casa.example', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk', rilevata_il: '2026-12-23' },
    2: { classe: 'B', fonte_url: 'https://www.parfumo.com/x', official_host: 'parfumo.com', note_olfattive: 'Bergamot, Iris', rilevata_il: '2026-12-23' },
    3: { classe: 'A', fonte_url: 'https://casa.example/c', official_host: 'casa.example', note_testa: 'Bergamot', rilevata_il: '2026-12-23' },
  });
  assert.deepEqual(pronti.map((p) => p.perfumes_id), [1]);
  assert.equal(pronti[0].stato, 'needs_review');
  assert.equal(pronti[0].promuovibile, false);
  assert.ok(report.some((r) => r.perfumes_id === 2 && /aggregatore/.test(r.motivo)));
  assert.ok(report.some((r) => r.perfumes_id === 3 && /3 livelli/.test(r.motivo)));
  assert.ok(report.some((r) => r.perfumes_id === 4 && r.stato === 'non_verificata'));
  assert.ok(report.some((r) => r.perfumes_id === 5 && r.stato === 'quarantena'));
});

test('lotti negativi: gate esatto su posizione/lotto/quota/stato/identita A', () => {
  const rows = campioneSintetico();
  const muta = (fn) => { const r = rows.map((x) => ({ ...x })); fn(r); return validaGateCampione(r).ok; };
  assert.equal(muta((r) => { r[30].quota = 'accordi'; r[30].stato_note = 'accordi'; }), false); // fuori blocco
  assert.equal(muta((r) => { r[25].lotto = 9; }), false); // lotto incoerente
  assert.equal(muta((r) => { r[25].posizione = 26; r[26].posizione = 26; }), false); // posizione duplicata
  assert.equal(muta((r) => { r[40].stato_note = 'completa'; }), false); // stato incoerente quota assente
  assert.equal(muta((r) => { r[0].name = 'Altro Profumo'; }), false); // id A giusto, nome sbagliato
  assert.equal(muta((r) => { delete r[40].stato_note; }), false);
  assert.equal(muta((r) => { r[100].perfumes_id = r[101].perfumes_id; }), false);
});

test('lotti negativi: C/D e B ambigui mai staging, data obbligatoria', () => {
  const righe = [1,2,3,4,5,6,7].map((id) => ({ perfumes_id: id, brand: 'Casa', name: `Scheda ${id}` }));
  const base = { fonte_url: 'https://casa.example/x', official_host: 'casa.example', rilevata_il: '2026-12-23' };
  const { pronti, report } = preparaLotto(righe, {
    1: { classe: 'C', rilevata_il: '2026-12-23' }, // C senza fonte ufficiale
    2: { classe: 'D', rilevata_il: '2026-12-23' }, // D senza pagina: report onesto
    3: { classe: 'D', fonte_url: 'https://www.parfumo.com/x', official_host: 'parfumo.com', rilevata_il: '2026-12-23' },
    4: { ...base, classe: 'B', note_testa: 'A', note_cuore: 'B', note_fondo: 'C' }, // B 3 livelli
    5: { ...base, classe: 'B', note_testa: 'A', note_olfattive: 'A, B' }, // B ambiguo
    6: { classe: 'A', fonte_url: base.fonte_url, official_host: base.official_host, note_testa: 'A', note_cuore: 'B', note_fondo: 'C' }, // senza data
    7: { ...base, classe: 'A', brand: 'Altra', note_testa: 'A', note_cuore: 'B', note_fondo: 'C' }, // altra scheda
  });
  assert.deepEqual(pronti, []);
  assert.equal(report.find((r) => r.perfumes_id === 2).stato, 'D');
  assert.match(report.find((r) => r.perfumes_id === 2).motivo, /nessuna pagina/);
  for (const id of [1,3,4,5,6,7]) assert.equal(report.find((r) => r.perfumes_id === id).stato, 'respinta', `id ${id}`);
});

test('eccellenza provenienza: vuoto/placeholder non bloccano fallback, parziale non promuovibile', () => {
  const p = schedaProvenance({
    brand: 'Casa', nome: 'X', note_testa: '', top_notes: 'Bergamot',
    note_cuore: 'unknown', middle_notes: 'Iris', note_fondo: [' ', 'Musk'],
    fonte_url: '', url: 'https://www.guerlain.com/x',
  }, { officialHost: 'guerlain.com' });
  assert.equal(p.piramide_dichiarata, 'completa');
  assert.equal(p.fonte_tipo, 'ufficiale');
  const parziale = schedaProvenance({ brand: 'Casa', nome: 'Y', note_testa: 'Bergamot', fonte_url: 'https://www.guerlain.com/y' }, { officialHost: 'guerlain.com' });
  assert.equal(parziale.promuovibile, false);
  assert.ok(parziale.motivi_blocco.some((m) => /parziale/.test(m)));
  const placeholder = schedaProvenance({ brand: 'Casa', nome: 'Z', note_testa: 'unknown', note_cuore: 'none', note_fondo: '-' });
  assert.equal(placeholder.piramide_dichiarata, 'assente');
});

test('eccellenza quarantena/gate: variante maison non aggira, suffisso pubblico e IP respinti', () => {
  assert.equal(isQuarantined({ brand: 'Guerlain Paris', name: 'Sillage' }), true);
  assert.equal(isQuarantined({ brand: 'Maison Guerlain', name: 'Sillage' }), true);
  assert.equal(isQuarantined({ brand: 'Guerlaino', name: 'Sillage' }), false);
  assert.equal(valutaFonteImport({ fonteUrl: 'https://qualcosa.co.uk/x', officialHostClient: 'co.uk' }).ok, false);
  assert.equal(valutaFonteImport({ fonteUrl: 'https://casa.github.io/x', officialHostClient: 'github.io' }).ok, false);
  assert.equal(valutaFonteImport({ fonteUrl: 'https://127.0.0.1/x', officialHostClient: '127.0.0.1' }).ok, false);
  assert.equal(valutaFonteImport({ fonteUrl: 'https://casa.example./x', officialHostClient: 'casa.example.' }).ok, true);
});

test('eccellenza import: A ripetuta, livelli+lineari, perfumes_id duplicato, EDP= eau de parfum', () => {
  const out = buildStagingPayload({ brand: 'Casa', officialHost: 'casa.example', now: '2026-12-23T00:00:00Z',
    existing: [{ brand: 'Casa', nome: 'Gia', concentrazione: 'EDP' }],
    candidates: [
      { nome: 'Ripetuta', fonte_url: 'https://casa.example/a', note_testa: 'Musk', note_cuore: 'Musk', note_fondo: 'Musk' },
      { nome: 'Ambigua', fonte_url: 'https://casa.example/b', note_testa: 'Bergamot', note_olfattive: 'Bergamot, Iris' },
      { nome: 'Uno', perfumes_id: 7, fonte_url: 'https://casa.example/c', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk' },
      { nome: 'Due', perfumes_id: 7, fonte_url: 'https://casa.example/d', note_testa: 'Yuzu', note_cuore: 'Fig', note_fondo: 'Amber' },
      { nome: 'Gia', concentrazione: 'Eau de Parfum', fonte_url: 'https://casa.example/e', note_testa: 'Bergamot', note_cuore: 'Iris', note_fondo: 'Musk' },
      { nome: 'Placeholder', fonte_url: 'https://casa.example/f', note_testa: 'unknown', note_cuore: 'none', note_fondo: '-' },
    ] });
  assert.deepEqual(out.rows.map((r) => r.nome), ['Uno']);
  assert.ok(out.skipped.some((s) => /note uniche/.test(s.motivo)));
  assert.ok(out.skipped.some((s) => /ambigua/.test(s.motivo)));
  assert.ok(out.skipped.some((s) => /perfumes_id duplicato/.test(s.motivo)));
  assert.ok(out.skipped.some((s) => s.nome === 'Gia' && /duplicato/.test(s.motivo)));
  assert.ok(out.skipped.some((s) => s.nome === 'Placeholder' && /classe D/.test(s.motivo)));
});

test('eccellenza trittico: nota dominante batte accordo sepolto, stessa scheda mai due volte', async () => {
  const { familyDominance } = await import('../lib/trittico-exatto.mjs');
  const ambrata = {
    brand: 'Casa', name: 'Ambra Vera', main_accords: 'woody, citrus, floral, green, amber',
    top_notes: 'Amber, Bergamot', middle_notes: 'Iris, Rose', base_notes: 'Amber, Musk',
    release_year: 2020, concentration: 'Eau de Parfum', url: 'https://www.parfumo.com/x',
  };
  const dom = familyDominance(ambrata, 'Ambrata');
  assert.equal(dom.tier, 'dominante');
  assert.match(dom.evidence, /accordo amber 5°/);
  assert.match(dom.evidence, /nota Amber/);
  const sepolta = { ...ambrata, name: 'Sepolta', main_accords: 'woody, citrus',
    top_notes: 'A, B, C, D, E, F, Amber', middle_notes: 'Iris, Rose', base_notes: 'G, H, I, J, K, L, Amber' };
  assert.equal(familyDominance(sepolta, 'Ambrata').tier, 'presente');
  const solo = completa('Casa', 'Unica');
  const trio = selectContrastTrio([
    { categoria: 'Designer', rows: [solo] },
    { categoria: 'Nicchia', rows: [solo] },
  ], 'Verde', { seed: 1 });
  assert.deepEqual(trio.picks, []);
  assert.deepEqual(trio.categorie_mancanti, ['Designer', 'Nicchia']);
});

test('eccellenza lotti: A con nota ripetuta respinta anche con fonte ufficiale', () => {
  const { pronti, report } = preparaLotto(
    [{ perfumes_id: 1, brand: 'Casa', name: 'Ripetuta' }],
    { 1: { classe: 'A', fonte_url: 'https://casa.example/x', official_host: 'casa.example',
      note_testa: 'Musk', note_cuore: 'Musk', note_fondo: 'Musk', rilevata_il: '2026-12-23' } },
  );
  assert.deepEqual(pronti, []);
  assert.match(report[0].motivo, /note uniche/);
});
