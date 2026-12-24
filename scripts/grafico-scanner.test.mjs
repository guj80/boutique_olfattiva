import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const scanner = readFileSync(new URL('../app/scanner/page.tsx', import.meta.url), 'utf8');
const globals = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');

test('errore link inline, niente toast coprente per il link', () => {
  assert.match(scanner, /id="scanner-link-error"/);
  assert.match(scanner, /min-h-\[72px\]/);
  assert.match(scanner, /aria-invalid=\{linkError/);
  assert.doesNotMatch(scanner, /showToast\('Incolla link/);
  assert.doesNotMatch(scanner, /showToast\('Inserisci un link ufficiale/);
});

test('Fragrantica/Parfumo mai ufficiali', () => {
  assert.match(scanner, /non è fonte ufficiale per la verifica/);
  assert.match(scanner, /riferimento personale dichiarato/);
});

test('segmented scorrevole, target 48px, reduced-motion', () => {
  assert.match(scanner, /layoutId="scanner-mode-pill"/);
  assert.match(scanner, /useReducedMotion/);
  assert.match(scanner, /min-h-\[48px\]/);
  assert.match(scanner, /aria-pressed=\{active\}/);
  assert.match(globals, /prefers-reduced-motion: reduce\) \{\s*\.aura-skeleton/);
  assert.match(globals, /\.animate-fade-in \{ animation: none; \}/);
});

test('Verifica stabile in attesa', () => {
  assert.match(scanner, /min-w-\[136px\]/);
  assert.match(scanner, /aria-busy=\{extracting\}/);
  assert.match(scanner, /Verifica…/);
});

test('glow ridotto 30-40% e bordi definiti', () => {
  assert.match(globals, /--aura-1\) 17%/);
  assert.match(globals, /--aura-1\) 22%/);
  assert.doesNotMatch(globals, /--aura-1\) 28%/);
  assert.doesNotMatch(globals, /--aura-1\) 35%/);
});
