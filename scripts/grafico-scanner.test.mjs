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
  // Copy essenziale: niente spiegazione lunga; il riferimento resta
  // dichiarato personale e mai etichettato ufficiale.
  assert.match(scanner, /riferimento personale dichiarato/);
  assert.doesNotMatch(scanner, /(Fragrantica|Parfumo)[^'\n]{0,40}fonte ufficiale/i);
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

test('nessun glow aura, ombra neutra e bordi definiti', () => {
  assert.match(globals, /box-shadow: 0 16px 36px -20px rgba\(0, 0, 0, 0\.78\)/);
  assert.doesNotMatch(globals, /color-mix\(in srgb, var\(--aura-1\)/);
});
