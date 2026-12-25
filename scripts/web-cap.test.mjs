// Tetti separati web fallback / IA generativa (regressione 25 dic 2026:
// benchmark ricerca aveva consumato il tetto condiviso 60/giorno e il
// caso reale Fugazzi Angel Dust risultava "nessuno" senza chiamata web).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let checkAiBudget;
before(async () => {
  const out = mkdtempSync(join(tmpdir(), 'web-cap-'));
  process.env.TAVILY_API_KEY = 'test-only-secret';
  execFileSync('npx', ['tsc', 'lib/ai-ledger.ts', '--outDir', out,
    '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
    '--esModuleInterop', '--skipLibCheck'], { stdio: 'pipe' });
  const mod = await import(pathToFileURL(join(out, 'ai-ledger.js')).href);
  checkAiBudget = mod.checkAiBudget;
});

// Supabase finto: conta righe ai_calls per kind secondo i filtri eq/neq.
function fakeSupabase(counts) {
  return {
    from() {
      const filters = [];
      const q = {
        select() { return q; },
        eq(col, val) { filters.push(['eq', col, val]); return q; },
        neq(col, val) { filters.push(['neq', col, val]); return q; },
        gte() { return q; },
        limit() { return q; },
        then(resolve) {
          const kindEq = filters.find((f) => f[0] === 'eq' && f[1] === 'kind');
          const kindNeqs = filters.filter((f) => f[0] === 'neq' && f[1] === 'kind').map((f) => f[2]);
          const scanEq = filters.find((f) => f[0] === 'eq' && f[1] === 'scan_id');
          let count = 0;
          if (scanEq) count = 0;
          else if (kindEq) count = counts[kindEq[2]] || 0;
          else if (kindNeqs.length) count = Object.entries(counts)
            .filter(([k]) => !kindNeqs.includes(k)).reduce((a, [, v]) => a + v, 0);
          else count = Object.values(counts).reduce((a, v) => a + v, 0);
          resolve({ count, data: [], error: null });
        },
      };
      return q;
    },
  };
}

const scan = () => crypto.randomUUID();

test('web sotto tetto proprio anche con IA generativa a 60', async () => {
  const sb = fakeSupabase({ 'identity-photo': 60, 'identity-web-fallback': 24 });
  const web = await checkAiBudget(sb, 'u1', scan(), { scope: 'web' });
  assert.equal(web.ok, true);
  const ai = await checkAiBudget(sb, 'u1', scan());
  assert.equal(ai.ok, false);
});

test('IA libera anche con web al tetto 100', async () => {
  const sb = fakeSupabase({ 'identity-photo': 3, 'identity-web-fallback': 100 });
  const web = await checkAiBudget(sb, 'u2', scan(), { scope: 'web' });
  assert.equal(web.ok, false);
  const ai = await checkAiBudget(sb, 'u2', scan());
  assert.equal(ai.ok, true);
});

test('identity: bloccato dai tetti = sconosciuto, mai assente', () => {
  const src = readFileSync('app/api/identity/route.ts', 'utf8');
  assert.ok(src.includes(",{scope:'web'}"));
  assert.ok(src.includes("web.bloccato||web.timeout||web.chiamateWeb===0?'sconosciuto':'nessuno'"));
  assert.ok(src.includes('Non vuol dire assente'));
  const scanner = readFileSync('app/scanner/page.tsx', 'utf8');
  assert.ok(scanner.includes("'Non verificabile ora'"));
});


test('storico benchmark rimosso non consuma cap IA generativa', async () => {
  const sb = fakeSupabase({ 'identity-photo': 3, 'identity-web-fallback': 100, 'identity-web-benchmark': 48 });
  const ai = await checkAiBudget(sb, 'u5', scan());
  assert.equal(ai.ok, true);
});

test('benchmark temporaneo rimosso: niente pagina, API o token in identity', () => {
  const src = readFileSync('app/api/identity/route.ts', 'utf8');
  assert.doesNotMatch(src, /benchmark/i);
});
