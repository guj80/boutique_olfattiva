import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const globals = read('../app/globals.css');
const scanner = read('../app/scanner/page.tsx');
const dock = read('../components/BottomDock.tsx');
const oracolo = read('../components/Oracolo.tsx');
const template = read('../app/template.tsx');
const motion = read('../lib/motion.ts');

test('feedback tatto 120ms visibile, reduced-motion senza scala', () => {
  assert.match(globals, /\.touch-feedback \{[\s\S]*transform 120ms/);
  assert.match(globals, /\.touch-feedback:active \{\s*transform: scale\(0\.96\);\s*opacity: 0\.84;/);
  assert.match(globals, /prefers-reduced-motion: reduce[\s\S]*\.touch-feedback:active \{\s*transform: none;/);
  assert.ok((scanner.match(/touch-feedback/g) || []).length >= 6);
});

test('pillola scanner e indicatore dock scorrevoli, target 48', () => {
  assert.match(scanner, /layoutId="scanner-mode-pill"/);
  assert.match(scanner, /stiffness: 420, damping: 34/);
  assert.match(dock, /layoutId="dock-active-indicator"/);
  assert.match(dock, /h-12 w-12/);
  assert.match(dock, /scale: 0\.88, opacity: 0\.82/);
});

test('contenuto 180ms y6, sheet 260ms, FAB senza alone pulsante', () => {
  assert.match(template, /y: prefersReducedMotion \? 0 : 6/);
  assert.match(template, /duration: prefersReducedMotion \? 0\.08 : 0\.18/);
  assert.match(oracolo, /duration: 0\.26/);
  assert.match(oracolo, /scale: 0\.92, opacity: 0\.84/);
  assert.doesNotMatch(oracolo, /repeat: Infinity|radial-gradient/);
  assert.match(motion, /pressTransition[\s\S]*duration: 0\.12/);
  assert.match(motion, /contentTransition[\s\S]*duration: 0\.18/);
  assert.match(motion, /sheetTransition[\s\S]*duration: 0\.26/);
});
