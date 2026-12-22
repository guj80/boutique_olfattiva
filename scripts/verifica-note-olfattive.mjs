import assert from 'node:assert/strict';
import { CASI_GOLDEN, parseNoteImport, classificaNote, riepilogoNote, campioneStratificato, pianoBackfill } from '../lib/note-olfattive.mjs';
for (const g of CASI_GOLDEN.filter((x) => x.testo)) {
  const c = classificaNote(parseNoteImport(g.testo));
  assert.equal(c.classe, g.classe, g.nome); assert.equal(c.stato, g.stato, g.nome);
  console.log('golden OK', g.nome, c.classe, c.stato);
}
assert.deepEqual(classificaNote({ note_olfattive: 'Bergamotto, Muschio' }).stato, 'lineare');
assert.equal(classificaNote({ note_olfattive: 'Bergamotto, Muschio' }).classe, 'B');
assert.equal(classificaNote({ descrizione: 'Solo racconto ufficiale' }).classe, 'C');
assert.equal(classificaNote({}).classe, 'D');
assert.equal(classificaNote({ testa: 'Bergamotto' }).stato, 'parziale');
const r = riepilogoNote([{ note_olfattive: 'A, B' }, {}, { testa: 'A', cuore: 'B', fondo: 'C' }]);
assert.deepEqual([r.lineare, r.vuota, r.completa], [1, 1, 1]);
const rows = Array.from({ length: 300 }, (_, i) => ({ id: i, maison: 'M' + (i % 10), fonte: 'F' + (i % 3), import: 'I' + (i % 2) }));
const campione = campioneStratificato(rows, 200);
assert.equal(campione.length, 200); assert.equal(new Set(campione.map((x) => x.id)).size, 200);
const staging = pianoBackfill({}, { note_olfattive: 'Bergamotto, Muschio', fonte_ufficiale: true, fonte_url: 'https://example.com' });
assert.equal(staging.staging.status, 'needs_review'); assert.equal(staging.dry_run, true);
assert.equal(pianoBackfill({}, { descrizione: 'x' }).azione, 'marca_non_dichiarate');
assert.equal(pianoBackfill({}, { note_olfattive: 'A, B' }).azione, 'bloccato_fonte_non_ufficiale');
console.log('Tutte le verifiche note olfattive superate');
