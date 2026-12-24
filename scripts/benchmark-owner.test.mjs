import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

let decide;
let adminHeaders;
before(async () => {
  const out = mkdtempSync(join(tmpdir(), 'benchmark-owner-'));
  execFileSync('npx', ['tsc', 'lib/benchmark-owner.ts', '--outDir', out,
    '--module', 'commonjs', '--target', 'es2020', '--moduleResolution', 'node',
    '--esModuleInterop', '--skipLibCheck'], { stdio: 'pipe' });
  const mod = await import(pathToFileURL(join(out, 'benchmark-owner.js')).href);
  decide = mod.decideBenchmarkOwner;
  adminHeaders = mod.benchmarkAdminHeaders;
});

test('secret key sb_secret_: solo apikey, mai Bearer non-JWT', () => {
  assert.deepEqual(adminHeaders('sb_secret_example'), { apikey: 'sb_secret_example' });
});

test('legacy service_role JWT: apikey + Bearer', () => {
  assert.deepEqual(adminHeaders('eyJ.example'), {
    apikey: 'eyJ.example',
    Authorization: 'Bearer eyJ.example',
  });
});

test('owner env: proprietario passa, member no', () => {
  assert.equal(decide({ userId: 'owner', ownerUserId: 'owner' }).ok, true);
  assert.equal(decide({ userId: 'member', ownerUserId: 'owner' }).ok, false);
});

test('unico utente Auth: proprietario passa', () => {
  assert.equal(decide({ userId: 'owner', authUserIds: ['owner'] }).ok, true);
});

test('utenti Auth >1: member negato, nessun fallback ai_calls', () => {
  assert.equal(decide({
    userId: 'member', authUserIds: ['owner', 'member'],
    authAdminError: true, aiCallUserIds: ['member'],
  }).ok, false);
});

test('Auth Admin non utilizzabile: unico user_id ai_calls passa', () => {
  const d = decide({ userId: 'owner', authAdminError: true, aiCallUserIds: ['owner', 'owner'] });
  assert.equal(d.ok, true);
  assert.equal(d.reason, 'sole_ai_calls_user_auth_admin_unavailable');
});

test('Auth Admin non utilizzabile: member o registro misto negati', () => {
  assert.equal(decide({ userId: 'member', authAdminError: true, aiCallUserIds: ['owner'] }).ok, false);
  assert.equal(decide({ userId: 'owner', authAdminError: true, aiCallUserIds: ['owner', 'member'] }).ok, false);
  assert.equal(decide({ userId: 'owner', authAdminError: true, aiCallUserIds: [] }).ok, false);
});
