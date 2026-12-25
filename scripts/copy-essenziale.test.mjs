// Copy essenziale: in faccia solo maison, nome, concentrazione, stato.
// Scan statico delle superfici principali (benchmark temporaneo escluso):
// niente dettagli parlanti di app/IA. Stati interni (needs_review come
// valore DB, nomi tabella) non sono copy e non vengono cercati qui.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');
// Via i commenti: il divieto riguarda ciò che si legge in faccia.
const stripComments = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const uiFiles = [
  ...readdirSync(join(root, 'app'), { recursive: true })
    .filter((f) => String(f).endsWith('.tsx') && !String(f).includes('benchmark'))
    .map((f) => join('app', String(f))),
  ...readdirSync(join(root, 'components'))
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => join('components', f)),
];
// Messaggi che dalle API/lib arrivano in faccia (motivo, label, reply, avviso).
const messageFiles = [
  'lib/catalog-candidates.ts',
  'lib/web-fallback.ts',
  'lib/source-policy.ts',
  'lib/source-links.ts',
  'app/api/identity/route.ts',
  'app/api/oracolo/route.ts',
  'app/api/scout/route.ts',
  'lib/scout-logic.ts',
];

const FORBIDDEN = [
  'zero IA', 'DB globale', 'Aggiorna DB', 'Studio Flacone',
  'deterministic[io]', 'eleggibili', 'In quarantena', 'scheda inventata',
  'fuori catalogo', 'Corrispondenza forte', 'Nessun candidato',
  'Ricerca web', 'Importa da Link', 'Verifica fonte', 'soglia',
  'fallback web', 'fallback fuori', 'Provenienza ', 'non promuovibile', 'risposta generata',
  'risposte generate', 'lascia che l', 'verified-engine', 'Niente salvato',
  'conferma tua', 'ipotesi', 'tetto pool', 'penalita',
];

test('superfici principali senza dettagli parlanti', () => {
  for (const file of [...uiFiles, ...messageFiles]) {
    const text = stripComments(read(file));
    for (const word of FORBIDDEN) {
      assert.ok(!new RegExp(`\\b${word}\\b`).test(text), `${file} contiene ancora "${word}"`);
    }
  }
});

test('scanner: maison/nome/concentrazione/stato in parole brevi', () => {
  const scanner = read('app/scanner/page.tsx');
  for (const s of ['Maison e nome', 'Link del profumo', 'È questo?',
    'Scegli la creazione', 'Non trovato', 'Crea scheda', 'Nuova ricerca',
    'Foto flacone', 'Da confermare', 'Sito maison',
    'Etichetta non letta. Riprova o cerca per nome.']) {
    assert.ok(scanner.includes(s), `scanner senza "${s}"`);
  }
});

test('candidati: solo differenze decisive', () => {
  const c = read('lib/catalog-candidates.ts');
  for (const s of ['Maison diversa', 'Concentrazione diversa:',
    'Concentrazione da confermare', 'Grafia diversa']) {
    assert.ok(c.includes(s), `catalog-candidates senza "${s}"`);
  }
  assert.ok(!/%\)/.test(c.split('motivi')[1] || ''), 'percentuali nel motivo');
});

test('collezione/bozze/simili: stato breve, niente conteggi tecnici in faccia', () => {
  assert.ok(read('app/collezione/page.tsx').includes('entra in archivio'));
  assert.ok(read('app/collezione/page.tsx').includes('Scegli le creazioni da aggiungere.'));
  assert.ok(read('components/UltranicchiaDrafts.tsx').includes('Completa le note per approvare.'));
  assert.ok(read('components/Oracolo.tsx').includes('Scrivi maison e nome.'));
  assert.ok(read('app/api/scout/route.ts').includes("non c'è un trittico completo"));
});

test('fonte: solo link diretti, niente ricerca generica', () => {
  const links = read('lib/source-links.ts');
  assert.ok(!links.includes('google.com/search'), 'ricerca Google generica rimasta');
  assert.ok(links.includes("'Sito maison'"));
});
