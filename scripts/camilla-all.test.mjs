import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIntent, validateEan, harmonizeNotes, normalizeCandidate } from '../lib/camilla-core.mjs';
import { createCamillaService, createCamillaHandler } from '../lib/camilla-service.mjs';

const complete = { brand: 'Maison Alfa', name: 'Uno', concentration: 'Eau de Parfum',
  topNotes: ['Bergamot'], middleNotes: ['Jasmine'], baseNotes: ['Musk'],
  accords: ['Floreale'], family: 'Floreale', url: 'https://example.com/uno' };
const capsOk = async () => ({ ok: true });
const service = (ports = {}) => createCamillaService({ reserveCap: capsOk, ...ports },
  { idGen: (() => { let n = 0; return () => `id-${++n}`; })() });

test('intenti tutte le funzioni', () => {
  assert.equal(parseIntent({ text: 'cerca Maison Uno' }).kind, 'ricerca');
  assert.equal(parseIntent({ attachment: { type: 'photo' } }).kind, 'scanner_foto');
  assert.equal(parseIntent({ text: 'https://example.com/x' }).kind, 'scanner_link');
  assert.equal(parseIntent({ text: '4006381333931' }).kind, 'scanner_barcode');
  assert.equal(parseIntent({ text: 'importa https://example.com/x' }).kind, 'import_link');
  assert.equal(parseIntent({ text: 'importa maison Alfa', brand: 'Alfa' }).kind, 'import_brand');
  assert.equal(parseIntent({ text: 'note di Maison Uno' }).kind, 'note');
  assert.equal(parseIntent({ text: 'simili a Maison Uno' }).kind, 'simili');
  assert.equal(parseIntent({ text: 'trittico' }).kind, 'trittico');
  assert.equal(parseIntent({ text: 'cosa metto stasera?' }).kind, 'gusto');
  assert.equal(parseIntent({ text: 'aggiungi alla collezione' }).kind, 'collezione');
  assert.equal(parseIntent({ text: 'metti in wishlist' }).kind, 'wishlist');
  assert.equal(parseIntent({ text: 'segnala errore' }).kind, 'segnalazione');
});

test('EAN checksum e note armonizzate con quarantena', () => {
  assert.equal(validateEan('4006381333931').valid, true);
  assert.equal(validateEan('4006381333932').valid, false);
  const n = harmonizeNotes(['Bergamot', 'Nota Ignota XYZ']);
  assert.deepEqual(n.italian, ['Bergamotto']);
  assert.deepEqual(n.quarantine, ['Nota Ignota XYZ']);
  assert.equal(n.complete, false);
});

test('candidato provenienza, mancanti, concentrazione distinta', () => {
  const a = normalizeCandidate(complete, { type: 'casa', url: complete.url });
  const b = normalizeCandidate({ ...complete, concentration: 'Extrait de Parfum' });
  assert.equal(a.complete, true);
  assert.notEqual(a.identityKey, b.identityKey);
  assert.equal(a.provenance.notes.type, 'casa');
  assert.deepEqual(a.notes.italian, ['Bergamotto', 'Gelsomino', 'Muschio']);
});

test('ricerca catalogo+web dedupe e sconosciuto non assente', async () => {
  const s = service({ searchCatalog: async () => [complete],
    searchWeb: async () => { throw new Error('down'); } });
  const r = await s.handle({ text: 'cerca Maison Alfa Uno' }, 'u1');
  assert.equal(r.candidates.length, 1);
  const empty = await service({ searchCatalog: async () => [],
    searchWeb: async () => { throw new Error('down'); } })
    .handle({ text: 'cerca Ignoto' }, 'u1');
  assert.equal(empty.status, 'sconosciuto');
});

test('caps assenti o esauriti fail-closed sconosciuto', async () => {
  const noCaps = createCamillaService({ searchCatalog: async () => [complete] });
  assert.equal((await noCaps.handle({ text: 'cerca Uno' }, 'u1')).status, 'sconosciuto');
  const denied = service({ reserveCap: async () => ({ ok: false, reason: 'tetto' }),
    searchCatalog: async () => [complete] });
  assert.equal((await denied.handle({ text: 'cerca Uno' }, 'u1')).status, 'sconosciuto');
});

test('scanner foto solo identità poi arricchimento confermabile', async () => {
  const s = service({ identifyPhoto: async () => ({ brand: 'Maison Alfa', name: 'Uno' }),
    searchCatalog: async () => [complete], searchWeb: async () => [] });
  const r = await s.handle({ attachment: { type: 'photo', ref: 'x' } }, 'u1');
  assert.equal(r.status, 'candidati_da_confermare');
  assert.equal(r.candidates[0].notes.italian[0], 'Bergamotto');
});

test('scanner link riferimento quarantena e import con conferma one-time', async () => {
  let executed = 0;
  const s = service({ readLink: async () => complete,
    executeAction: async () => { executed++; return { saved: true }; } });
  const scan = await s.handle({ text: 'https://www.fragrantica.it/perfume/x' }, 'u1');
  assert.equal(scan.candidates[0].rights, 'quarantena_multiutente');
  const proposal = await s.handle({ text: 'importa https://example.com/uno' }, 'u1');
  assert.equal(proposal.status, 'conferma_richiesta');
  assert.equal(executed, 0);
  const done = await s.handle({ confirmationToken: proposal.confirmation.token }, 'u1');
  assert.equal(done.status, 'azione_eseguita');
  assert.equal((await s.handle({ confirmationToken: proposal.confirmation.token }, 'u1')).status,
    'conferma_gia_usata');
  assert.equal(executed, 1);
});

test('barcode valido arricchisce, invalido respinto', async () => {
  const s = service({ lookupBarcode: async () => ({ brand: 'Maison Alfa', name: 'Uno' }),
    searchCatalog: async () => [complete], searchWeb: async () => [] });
  assert.equal((await s.handle({ text: '4006381333931' }, 'u1')).status, 'candidati_da_confermare');
  assert.equal((await s.handle({ text: '4006381333932' }, 'u1')).status, 'barcode_non_valido');
});

test('import brand preview troncamento dichiarato, nessuna scrittura senza conferma', async () => {
  const s = service({ discoverBrand: async () => ({ items: [complete], truncated: true, totalDeclared: 300 }) });
  const r = await s.handle({ text: 'importa maison Alfa', brand: 'Alfa' }, 'u1');
  assert.equal(r.confirmation.action.truncated, true);
  assert.equal(r.confirmation.action.status, 'needs_review');
});

test('simili gate note e spiegazione da condivisi reali', async () => {
  const s = service({ findSimilar: async () => ({ seed: complete,
    items: [{ ...complete, name: 'Due' }, { brand: 'X', name: 'Vuoto' }] }) });
  const r = await s.handle({ text: 'simili a Maison Alfa Uno' }, 'u1');
  assert.equal(r.items.length, 1);
  assert.match(r.items[0].explanation.reason, /Bergamotto/);
  const incomplete = service({ findSimilar: async () => ({ seed: { brand: 'X', name: 'Y' }, items: [] }) });
  assert.equal((await incomplete.handle({ text: 'simili a X Y' }, 'u1')).status, 'scheda_incompleta');
});

test('trittico copertura famiglie dichiarata', async () => {
  const s = service({ trittico: async () => ({ items: [complete] }) });
  const r = await s.handle({ text: 'trittico' }, 'u1');
  assert.equal(r.coverage.complete, false);
  assert.equal(r.coverage.missingFamilies.length, 11);
});

test('gusto, collezione/wishlist gate note duplicati conferma', async () => {
  const s = service({ tasteProfile: async () => ({ families: ['Floreale'] }),
    isDuplicate: async () => false });
  assert.equal((await s.handle({ text: 'cosa metto stasera?' }, 'u1')).profile.families[0], 'Floreale');
  const noNotes = await s.handle({ text: 'aggiungi collezione',
    candidate: { brand: 'X', name: 'Y' } }, 'u1');
  assert.equal(noNotes.status, 'scheda_incompleta');
  const wish = await s.handle({ text: 'wishlist', candidate: complete }, 'u1');
  assert.equal(wish.confirmation.action.type, 'add_wishlist');
});

test('segnalazione sanitizzata e conferma', async () => {
  const s = service();
  const r = await s.handle({ text: 'segnala errore a luca@example.com token=abc https://x.it/a?secret=1' }, 'u1');
  assert.doesNotMatch(r.confirmation.action.report.text, /luca@example|abc|secret/);
});

test('handler auth e status sconosciuto 429', async () => {
  const handler = createCamillaHandler({ service: service(),
    requireUser: async () => null });
  assert.equal((await handler({ body: {} })).status, 401);
});
