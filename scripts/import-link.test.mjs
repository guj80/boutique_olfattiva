import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyReferenceLink, parseReferencePage } from '../lib/reference-link.mjs';

const fragranticaHtml = `<html><head>
<meta property="og:title" content="Angel Dust Fugazzi perfume - a fragrance for women and men 2021">
<meta property="og:image" content="https://fimgs.net/mdimg/perfume/375x500.73921.jpg">
<meta property="og:description" content="Angel Dust was launched in 2021. Top notes are Pink Pepper and Calabrian bergamot; middle note is Cashmere Wood; base notes are Cashmeran and White Amber.">
</head><body><h1>Angel Dust</h1></body></html>`;
const parfumoHtml = `<html><head>
<meta property="og:title" content="Angel Dust by Fugazzi (Eau de Parfum) » Reviews">
<meta property="og:image" content="https://media.parfumo.com/perfumes/angel-dust.jpg">
</head><body><p>A perfume by Fugazzi, released in 2021.</p>
<h2>Fragrance Notes</h2><div>Cashmeran</div><div>Cashmere</div><div>Pepper</div><div>White amber</div><div>Calabrian bergamot</div>
<h2>Ratings</h2></body></html>`;

test('Fragrantica reale simulato: identità, anno, piramide IT, originale, foto diritti', () => {
  const link = classifyReferenceLink('https://www.fragrantica.com/perfume/Fugazzi/Angel-Dust-73921.html?x=1');
  assert.equal(link.ok, true); assert.equal(link.url.includes('?'), false);
  const p = parseReferencePage(link, fragranticaHtml);
  assert.equal(p.brand, 'Fugazzi'); assert.equal(p.nome, 'Angel Dust'); assert.equal(p.anno, 2021);
  assert.match(p.note_testa, /Pepe rosa/); assert.match(p.note_testa, /Bergamotto calabrese/);
  assert.match(p.note_cuore, /Legno di cashmere/); assert.match(p.note_fondo, /Ambra bianca/);
  assert.match(p.note_originali.testa, /Pink Pepper/);
  assert.equal(p.foto.host, 'fimgs.net'); assert.match(p.foto.diritto, /quarantena/);
});

test('Parfumo reale simulato: concentrazione distinta, note lineari IT, foto', () => {
  const link = classifyReferenceLink('https://www.parfumo.com/Perfumes/Fugazzi/angel-dust-eau-de-parfum');
  const p = parseReferencePage(link, parfumoHtml);
  assert.equal(p.nome, 'Angel Dust'); assert.equal(p.concentrazione, 'Eau de Parfum'); assert.equal(p.anno, 2021);
  assert.match(p.note, /Cashmeran/); assert.match(p.note, /Ambra bianca/); assert.equal(p.note_testa, null);
  assert.ok(p.foto.url.includes('media.parfumo.com'));
});

test('anti-SSRF/spoofing e pagine non scheda respinte', () => {
  for (const url of [
    'https://fragrantica.com.evil.example/perfume/Fugazzi/Angel-Dust-1.html',
    'https://fragrantica.evil.example/perfume/Fugazzi/Angel-Dust-1.html',
    'http://www.fragrantica.com/perfume/Fugazzi/Angel-Dust-1.html',
    'https://www.parfumo.com/Perfumes/Fugazzi/angel-dust/reviews/1',
    'https://127.0.0.1/perfume/Fugazzi/Angel-Dust-1.html',
  ]) assert.equal(classifyReferenceLink(url).ok, false, url);
});

test('foto CDN non ammessa scartata, note mancanti dichiarate', () => {
  const link = classifyReferenceLink('https://www.fragrantica.it/profumo/Fugazzi/Angel-Dust-73921.html');
  const p = parseReferencePage(link, '<meta property="og:image" content="https://evil.example/x.jpg">');
  assert.equal(p.foto, null); assert.equal(p.noteStato, 'mancanti');
});

test('progressivo automatico, cache, timeout e bozza needs_review', () => {
  const identity = readFileSync('app/api/identity/route.ts', 'utf8');
  const scanner = readFileSync('app/scanner/page.tsx', 'utf8');
  const web = readFileSync('lib/web-fallback.ts', 'utf8');
  const importLink = readFileSync('app/api/import-link/route.ts', 'utf8');
  assert.match(identity, /phase==='catalog'/); assert.match(identity, /Promise\.all/);
  assert.match(scanner, /phase:'catalog'/); assert.match(scanner, /Note e foto in arrivo automatico/);
  assert.match(web, /WEB_CACHE/); assert.match(web, /timeoutMs = 3500/);
  assert.match(importLink, /stato: 'needs_review'/); assert.match(importLink, /diritti_quarantena: true/);
  assert.match(scanner, /foto uso personale, quarantena multiutente/);
});
