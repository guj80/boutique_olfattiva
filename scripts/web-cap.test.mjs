// Caps atomici: lato TS deve solo riservare via RPC e bloccare a ogni
// dubbio (fail-closed). Conteggi/concorrenza veri: scripts/caps-pg-test.sh
// su Postgres effimero. Regressione storica: web e IA tetti separati,
// bloccato = sconosciuto, mai assente.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let checkAiBudget, logAiCall;
before(async () => {
  const out = mkdtempSync(join(tmpdir(), 'caps-'));
  execFileSync('npx', ['tsc', 'lib/ai-ledger.ts', '--outDir', out,
    '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
    '--esModuleInterop', '--skipLibCheck'], { stdio: 'pipe' });
  const mod = await import(pathToFileURL(join(out, 'ai-ledger.js')).href);
  checkAiBudget = mod.checkAiBudget;
  logAiCall = mod.logAiCall;
  assert.equal(mod.WEB_DAILY_CAP, 100);
  assert.equal(mod.AI_DAILY_CAP, 60);
});

const U = '11111111-1111-4111-8111-111111111111';
const S = '22222222-2222-4222-8222-222222222222';
const R = '33333333-3333-4333-8333-333333333333';
const okData = { ok: true, reservation_id: R, scan_calls: 0, day_calls: 3, global_day_calls: 5, cap: 100, window_start: 'x', window_end: 'y' };
const rpcSb = (impl) => ({ rpc: impl });

test('riserva ok: passa scope/scan/kind alla RPC, caps mai dal client', async () => {
  let args;
  const sb = rpcSb(async (fn, a) => { args = [fn, a]; return { data: okData, error: null }; });
  const b = await checkAiBudget(sb, U, S, { scope: 'web', maxScanCalls: 1, kind: 'identity-web-fallback', provider: 'tavily' });
  assert.equal(b.ok, true);
  assert.equal(b.reservationId, R);
  assert.equal(b.ledger, 'caps_db');
  assert.equal(args[0], 'reserve_boutique_cap');
  assert.deepEqual(args[1], {
    p_scope: 'web', p_session_id: S, p_max_scan_calls: 1,
    p_intent: 'identity-web-fallback', p_provider: 'tavily',
    p_day_cost_cap: null, p_month_cost_cap: null,
  });
});

test('blocco DB propagato con reason_code (tetto utente/globale/scan)', async () => {
  for (const code of ['user_day_cap', 'global_day_cap', 'scan_cap']) {
    const sb = rpcSb(async () => ({ data: { ok: false, reason_code: code, reason: 'Tetto.', scan_calls: 1, day_calls: 60, global_day_calls: 60 }, error: null }));
    const b = await checkAiBudget(sb, U, S, { scope: 'ai' });
    assert.equal(b.ok, false);
    assert.equal(b.reasonCode, code);
  }
});

test('fail-closed: niente client, identita invalida, rpc errore/eccezione/malformata', async () => {
  assert.equal((await checkAiBudget(null, U, S)).ok, false);
  assert.equal((await checkAiBudget({}, U, S)).ok, false);
  assert.equal((await checkAiBudget(rpcSb(async () => ({ data: okData, error: null })), 'utente', S)).ok, false);
  assert.equal((await checkAiBudget(rpcSb(async () => ({ data: okData, error: null })), U, 'scan')).ok, false);
  assert.equal((await checkAiBudget(rpcSb(async () => ({ data: null, error: { message: 'x' } })), U, S)).ok, false);
  assert.equal((await checkAiBudget(rpcSb(async () => { throw new Error('down'); }), U, S)).ok, false);
  assert.equal((await checkAiBudget(rpcSb(async () => ({ data: { ok: true }, error: null })), U, S)).ok, false);
  assert.equal((await checkAiBudget(rpcSb(async () => ({ data: { ...okData, reservation_id: 'no' }, error: null })), U, S)).ok, false);
  assert.equal((await checkAiBudget(rpcSb(async () => ({ data: okData, error: null })), U, S, { maxScanCalls: 99 })).ok, false);
});

test('fail-closed: tetto costo env invalido blocca, valido passa solo per ai', async () => {
  process.env.AI_DAILY_COST_CAP = 'abc';
  try {
    const sb = rpcSb(async () => ({ data: okData, error: null }));
    assert.equal((await checkAiBudget(sb, U, S, { scope: 'ai' })).ok, false);
    process.env.AI_DAILY_COST_CAP = '2.5';
    let args;
    const sb2 = rpcSb(async (fn, a) => { args = a; return { data: okData, error: null }; });
    assert.equal((await checkAiBudget(sb2, U, S, { scope: 'ai' })).ok, true);
    assert.equal(args.p_day_cost_cap, 2.5);
    await checkAiBudget(sb2, U, S, { scope: 'web' });
    assert.equal(args.p_day_cost_cap, null);
  } finally { delete process.env.AI_DAILY_COST_CAP; }
});

test('logAiCall: audit + chiusura riserva, nessun rimborso se audit fallisce', async () => {
  const calls = [];
  const sb = {
    from: () => ({ insert: async (row) => { calls.push(['insert', row]); return { error: null }; } }),
    rpc: async (fn, a) => { calls.push([fn, a]); return { data: true, error: null }; },
  };
  assert.equal(await logAiCall(sb, { userId: U, scanId: S, kind: 'extract', provider: 'gemini', model: 'm', ms: 1, ok: true, reservationId: R }), true);
  assert.deepEqual(calls.map((c) => c[0]), ['insert', 'complete_boutique_cap']);
  const sbFail = {
    from: () => ({ insert: async () => ({ error: { message: 'x' } }) }),
    rpc: async (fn) => { calls.push([fn]); return { data: true, error: null }; },
  };
  assert.equal(await logAiCall(sbFail, { userId: U, scanId: S, kind: 'extract', provider: 'gemini', model: 'm', ms: 1, ok: false, reservationId: R }), false);
});

test('chiamanti: Tavily/Jina scope web, IA scope ai, bloccato = sconosciuto', () => {
  const identity = readFileSync('app/api/identity/route.ts', 'utf8');
  assert.ok(identity.includes("{scope:'web',maxScanCalls:1,kind:'identity-web-fallback',provider:'tavily'}"));
  assert.ok(identity.includes("web.bloccato||web.timeout||web.chiamateWeb===0?'sconosciuto':'nessuno'"));
  assert.ok(identity.includes("stato:'sconosciuto',motivoStato:'Non verificabile ora.'"));
  const extract = readFileSync('app/api/extract/route.ts', 'utf8');
  assert.ok(extract.includes("scope: 'web', maxScanCalls: 2, kind: 'extract-page', provider: 'tavily'"));
  assert.ok(extract.includes("scope: 'web', maxScanCalls: 2, kind: 'extract-page', provider: 'jina'"));
  assert.ok(extract.includes("scope: 'ai', maxScanCalls: 1, kind: 'extract'"));
  assert.ok(extract.includes('budgetBlocked'));
  const enrich = readFileSync('lib/ultranicchia-enrich.ts', 'utf8');
  assert.ok(enrich.includes("scope: 'web', maxScanCalls: MAX_SCAN_WEB_CALLS, kind: 'enrich-search'"));
  assert.ok(enrich.includes("scope: 'web', maxScanCalls: MAX_SCAN_WEB_CALLS, kind: 'enrich-extract'"));
  assert.ok(enrich.includes("scope: 'ai', maxScanCalls: MAX_SCAN_AI_CALLS, kind: 'enrich'"));
  assert.ok(enrich.includes("status: 'budget', error: budget2Reason"));
  const brand = readFileSync('app/api/ultranicchia/import-brand/route.ts', 'utf8');
  assert.ok(brand.includes("scope: 'web', maxScanCalls: 1, kind: 'import-brand-source-search'"));
  assert.ok(brand.includes("stato: 'sconosciuto'"));
  for (const src of [identity, extract, enrich, brand]) assert.ok(!src.includes("'utente'"));
});

test('OWNER_USER_ID fail-closed e caps autoritativi in migrazione', () => {
  const auth = readFileSync('lib/api-auth.ts', 'utf8');
  assert.ok(auth.includes('OWNER_USER_ID fail-closed'));
  assert.ok(auth.includes("error: 'Accesso non configurato: API bloccate.'"));
  assert.ok(!auth.includes('qualsiasi utente loggato).\n  const ownerId'));
  const mig = readFileSync('supabase/migrations/20261225143000_caps_atomici.sql', 'utf8');
  assert.ok(mig.includes("case p_scope when 'web' then 100 else 60 end"));
  assert.ok(mig.includes("'Europe/Rome'"));
  assert.ok(mig.includes('pg_advisory_xact_lock'));
  assert.ok(mig.includes('auth.uid()'));
  assert.ok(!/p_user_id/.test(mig));
  const ledger = readFileSync('lib/ai-ledger.ts', 'utf8');
  assert.ok(!/WEB_DAILY_CALL_CAP|AI_DAILY_CALL_CAP|GLOBAL_DAILY_CALL_CAP/.test(ledger));
  assert.ok(!/memUsers|pending/.test(ledger));
});
