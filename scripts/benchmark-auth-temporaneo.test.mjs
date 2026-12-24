import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync('app/api/benchmark-ricerca-temporaneo/route.ts', 'utf8');

test('benchmark temporaneo: sessione valida obbligatoria', () => {
  assert.match(route, /requireUser\(req\)/);
  assert.match(route, /auth\.error/);
});

test('benchmark temporaneo: nessuna verifica proprietario via chiave server', () => {
  assert.doesNotMatch(route, /SUPABASE_SERVICE_ROLE_KEY|benchmark-owner|auth\/v1\/admin|ai_calls/);
});

test('benchmark temporaneo: tetto breve per utente e globale', () => {
  assert.match(route, /MAX_PER_USER = 3/);
  assert.match(route, /MAX_GLOBAL = 6/);
  assert.match(route, /status: 429/);
  assert.match(route, /Cache-Control.*no-store/);
});
