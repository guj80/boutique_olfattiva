import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseNotesFromLines, parseNotesFromHtml, applyCandidateNotes, harmonizeNote,
} from '../lib/note-parser.mjs';
import { parseProductPage, mergeCandidates } from '../lib/import-brand.mjs';

test('Fugazzi EDP: ingredienti lineari tradotti, livelli non inventati', () => {
  const r = parseNotesFromLines([
    'Angel Dust', 'Concentration, 20%', 'Smell Good Now',
    'Pepper', 'Pepper is the quiet allure in a bottle, blending with calming Cashmere and crisp Calabrian Bergamot.',
    'Cashmeran', 'Cashmeran is a refined, warm note known for its soft, musky character and woody warmth.',
    'Calabrian Bergamot', 'Calabrian Bergamot brings a fresh and vibrant citrus burst with a subtle sweetness.',
  ]);
  assert.equal(r.note, 'Pepe, Cashmeran, Bergamotto calabrese');
  assert.equal(r.note_testa, null); assert.equal(r.note_fondo, null);
  assert.equal(r.note_originali.lineari, 'Pepper, Cashmeran, Calabrian Bergamot');
  assert.equal(r.noteStato, 'verificate');
});

test('Fugazzi Extrait: Scent information, fondo slash, piramide distinta', () => {
  const r = parseNotesFromLines([
    'Scent information', 'Base notes',
    'Dark Wood / Cashmere / White Amber / Pink Pepper', 'Concentration, 30%',
    'DISCOVER THE INGREDIENTS',
    'White Amber', 'White Amber delivers a smooth, radiant warmth with a hint of sweetness and depth.',
  ]);
  assert.equal(r.note_fondo, 'Legno scuro, Cashmere, Ambra bianca, Pepe rosa');
  assert.equal(r.note, null); assert.equal(r.note_testa, null);
  assert.equal(r.note_originali.fondo, 'Dark Wood, Cashmere, White Amber, Pink Pepper');
});

test('armonizzazione: sinonimi uniti, varianti distinte mai fuse', () => {
  assert.equal(harmonizeNote('Pink Pepper'), 'Pepe rosa');
  assert.equal(harmonizeNote('Poivre rose'), 'Pepe rosa');
  assert.equal(harmonizeNote('White Amber'), 'Ambra bianca');
  assert.equal(harmonizeNote('Calabrian Bergamot'), 'Bergamotto calabrese');
  assert.equal(harmonizeNote('Dark Wood'), 'Legno scuro');
  const distinti = ['Cashmere', 'Cashmeran', 'Cashmere Wood'].map(harmonizeNote);
  assert.deepEqual(distinti, ['Cashmere', 'Cashmeran', 'Legno di cashmere']);
  assert.equal(new Set(distinti).size, 3);
  // Sconosciuta: originale dichiarato, nessuna traduzione inventata.
  assert.equal(harmonizeNote('Heliotropin'), 'Eliotropina');
  assert.equal(harmonizeNote('Akigalawood'), 'Akigalawood');
});

test('Guerlain FR e IT: etichette piramide tradotte, originale conservato', () => {
  const fr = parseNotesFromLines([
    'Notes de tête : Bergamote, Poivre rose',
    'Notes de cœur : Jasmin, Rose',
    'Notes de fond : Vanille, Fève tonka',
  ]);
  assert.equal(fr.note_testa, 'Bergamotto, Pepe rosa');
  assert.equal(fr.note_cuore, 'Gelsomino, Rosa');
  assert.equal(fr.note_fondo, 'Vaniglia, Fava tonka');
  assert.match(fr.note_originali.testa, /Bergamote/);
  const it = parseNotesFromLines([
    'Note di testa: Bergamotto, Pepe rosa',
    'Note di cuore: Gelsomino',
    'Note di fondo: Vaniglia',
  ]);
  assert.equal(it.note_cuore, 'Gelsomino');
  assert.equal(it.noteStato, 'verificate');
});

test('Pekji elenco vicino a concentrazione e Maison Crivelli scent information', () => {
  const pekji = parseNotesFromLines([
    'RUH', 'Rose, Saffron, Iris, Musk', 'Eau de Parfum 50 ml',
  ]);
  assert.equal(pekji.note, 'Rosa, Zafferano, Iris, Muschio');
  assert.equal(pekji.note_testa, null);
  const crivelli = parseNotesFromLines([
    'Scent information', 'Key notes', 'Saffron / Cacao / Vanilla / Musk',
  ]);
  assert.equal(crivelli.note, 'Zafferano, Cacao, Vaniglia, Muschio');
});

test('rivenditore key notes slash e singola nota di fondo ammessa', () => {
  const retailer = parseNotesFromHtml(
    '<h1>Uno</h1><p>Key Notes: Bergamot / Iris / White Musk</p>',
  );
  assert.equal(retailer.note, 'Bergamotto, Iris, Muschio bianco');
  const singola = parseNotesFromLines(['Base notes: Cashmere']);
  assert.equal(singola.note_fondo, 'Cashmere');
  assert.equal(singola.noteStato, 'verificate');
});

test('pagina senza note e INCI: mancanti dichiarate, mai inventate', () => {
  const vuota = parseNotesFromLines(['Angel Dust', 'Eau de Parfum', '100 ml', 'Add to cart']);
  assert.equal(vuota.noteStato, 'mancanti');
  assert.equal(vuota.note, null);
  const inci = parseNotesFromLines(['Ingredients: Alcohol, Aqua, Parfum, Limonene, Linalool']);
  assert.equal(inci.noteStato, 'mancanti');
});

test('candidato casa arricchito; riferimento personale note non copiate', () => {
  const casa = applyCandidateNotes(
    { sourceType: 'casa', host: 'fugazzifragrances.com', differenze: ['non nel DB'] },
    '<p>Scent information</p><p>Base notes</p><p>Dark Wood / Cashmere / White Amber / Pink Pepper</p>',
  );
  assert.equal(casa.noteStato, 'verificate');
  assert.equal(casa.note_fondo, 'Legno scuro, Cashmere, Ambra bianca, Pepe rosa');
  assert.match(casa.differenze.join(' '), /originale: Fondo: Dark Wood/);
  assert.equal(casa.noteFonte.host, 'fugazzifragrances.com');

  const riferimento = applyCandidateNotes(
    { sourceType: 'riferimento-personale', host: 'fragrantica.com', differenze: [] },
    '<p>Top notes: Bergamot, Pink Pepper</p>',
  );
  assert.equal(riferimento.noteStato, 'mancanti');
  assert.equal(riferimento.note_testa, null);
  assert.match(riferimento.differenze.join(' '), /Note mancanti — da verificare/);

  const senzaNote = applyCandidateNotes(
    { sourceType: 'rivenditore', host: 'negozio.example', differenze: [] },
    '<h1>Uno</h1><p>Eau de Parfum</p>',
  );
  assert.equal(senzaNote.noteStato, 'mancanti');
  assert.match(senzaNote.differenze.join(' '), /Note mancanti — da verificare/);
});

test('import staging Fugazzi EDP/Extrait: note, originale, concentrazioni distinte', () => {
  const edp = parseProductPage(
    '<h1>Angel Dust</h1><p>Eau de Parfum</p><h2>DISCOVER THE INGREDIENTS</h2>'
    + '<h3>Pepper</h3><p>Pepper is the quiet allure in a bottle, blending with calming Cashmere.</p>'
    + '<h3>Cashmeran</h3><p>Cashmeran is a refined, warm note known for its soft, musky character.</p>'
    + '<h3>Calabrian Bergamot</h3><p>Calabrian Bergamot brings a fresh and vibrant citrus burst.</p>',
    'https://www.fugazzifragrances.com/products/angel-dust', 'Fugazzi', { sourceType: 'casa' },
  );
  assert.equal(edp.concentrazione, 'Eau de Parfum');
  assert.equal(edp.note, 'Pepe, Cashmeran, Bergamotto calabrese');
  assert.equal(edp.identityOnly, false);
  assert.match(edp.evidenza, /note originali: Pepper/);

  const extrait = parseProductPage(
    '<h1>Angel Dust Extrait de Parfum</h1><p>Scent information</p><p>Base notes</p>'
    + '<p>Dark Wood / Cashmere / White Amber / Pink Pepper</p><p>Concentration, 30%</p>',
    'https://fugazzifragrances.com/products/angel-dust-extrait-de-parfum', 'Fugazzi', { sourceType: 'casa' },
  );
  assert.equal(extrait.concentrazione, 'Extrait de Parfum');
  assert.equal(extrait.note_fondo, 'Legno scuro, Cashmere, Ambra bianca, Pepe rosa');
  assert.equal(extrait.note, null);

  const merged = mergeCandidates([edp, extrait]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((c) => c.concentrazione).sort(),
    ['Eau de Parfum', 'Extrait de Parfum']);
  assert.ok(merged.every((c) => c.noteStato === 'verificate' && !c.identityOnly));
});
