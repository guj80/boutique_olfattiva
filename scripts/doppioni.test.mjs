import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('una superficie per scopo: foto solo identity, scent-dna solo locale', () => {
  assert.equal(existsSync(new URL('../app/api/scent-dna/route.ts', import.meta.url)), false);
  assert.equal(existsSync(new URL('../components/Aura.tsx', import.meta.url)), false);
  const extract = read('app/api/extract/route.ts');
  assert.doesNotMatch(extract, /body\.imageBase64|identifyPhoto/);
  assert.doesNotMatch(read('components/ScentDNA.tsx'), /apiFetch|\/api\/scent-dna/);
  assert.match(read('lib/scent-dna.ts'), /export function buildScentArchetype/);
});

test('env: nessuna chiave alias che il motore non legge', () => {
  const extract = read('app/api/extract/route.ts');
  assert.doesNotMatch(extract, /GOOGLE_API_KEY|GOOGLE_GENERATIVE_AI_API_KEY|NEXT_PUBLIC_GEMINI_API_KEY/);
  assert.match(extract, /process\.env\.GEMINI_API_KEY/);
});
