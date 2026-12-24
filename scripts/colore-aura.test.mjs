import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const provider = readFileSync(new URL('../components/AuraProvider.tsx', import.meta.url), 'utf8');
const families = readFileSync(new URL('../lib/families.ts', import.meta.url), 'utf8');
const aura = readFileSync(new URL('../components/Aura.tsx', import.meta.url), 'utf8');

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

test('niente arancio saturo dominante nelle aure', () => {
  for (const src of [provider, families]) {
    assert.doesNotMatch(src, /#F59E0B|#FB923C|#D97706|#F97316|#EAB308/i);
  }
  assert.match(provider, /scanner: \{\s*\n\s*primary: '#C98A9B'/);
});

test('accento scanner contrasto AA su testo scuro e sfondo', () => {
  assert.ok(contrast('#C98A9B', '#050308') >= 4.5, 'testo scuro su accento');
  assert.ok(contrast('#C98A9B', '#140D1C') >= 4.5, 'accento su sfondo');
  assert.ok(contrast('#B8A9C9', '#140D1C') >= 4.5, 'testo muted su sfondo');
});

test('effetto aura rimosso, fondo pulito', () => {
  assert.match(aura, /data-clean-background="true"/);
  assert.match(aura, /bg-\[#140D1C\]/);
  assert.doesNotMatch(aura, /blur-|opacity-20|opacity-25|aura-grain|repeat: Infinity/);
});
