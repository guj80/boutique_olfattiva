import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const file of [
  'app/api/ultranicchia/save-candidates/route.ts',
  'app/api/ultranicchia/enrich/route.ts',
]) {
  test(`${file}: percorso autenticato RLS, niente chiave server sb_secret_ come Bearer`, () => {
    const source = readFileSync(file, 'utf8');
    assert.match(source, /supabaseUserClient\(\(auth as any\)\.token\)/);
    assert.doesNotMatch(source, /supabaseAdminClient/);
  });
}

test('save-candidates: verifica duplicati fail-closed prima insert', () => {
  const source = readFileSync('app/api/ultranicchia/save-candidates/route.ts', 'utf8');
  const check = source.indexOf("Verifica duplicati non riuscita");
  const insert = source.indexOf(".from('profumi_staging').insert(rows)");
  assert.ok(check > -1 && insert > check);
  assert.match(source, /status: 503/);
});
