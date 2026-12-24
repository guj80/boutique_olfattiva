import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  sanitizzaSegnalazione, severitaSegnalazione, fingerprintSegnalazione, valutaInvio,
} from '../lib/segnalazione.mjs';

test('sanitizza email, segreti, query URL, telefoni', () => {
  const s = sanitizzaSegnalazione({
    tipo: 'link_rifiutato', query: 'https://casa.example/prodotto?token=segreto123',
    errore: 'utente luca@example.com chiave sk-abcdefgh123456 tel +39 333 1234567',
    candidati: [{ brand: 'Fugazzi', nome: 'Angel Dust', concentrazione: 'Eau de Parfum' }],
  });
  assert.equal(s.query, 'https://casa.example/prodotto');
  assert.ok(!s.errore.includes('luca@example.com'));
  assert.ok(!s.errore.includes('sk-'));
  assert.ok(!s.errore.includes('333'));
  assert.equal(s.candidati[0].nome, 'Angel Dust');
});

test('tipo ignoto cade su errore_app, lunghezze tagliate', () => {
  const s = sanitizzaSegnalazione({ tipo: 'hack', query: 'x'.repeat(500), candidati: Array(20).fill({ brand: 'A', nome: 'B' }) });
  assert.equal(s.tipo, 'errore_app');
  assert.ok(s.query.length <= 160);
  assert.equal(s.candidati.length, 6);
});

test('severita per tipo', () => {
  assert.equal(severitaSegnalazione({ tipo: 'errore_salvataggio' }), 'alta');
  assert.equal(severitaSegnalazione({ tipo: 'nessun_candidato' }), 'media');
  assert.equal(severitaSegnalazione({ tipo: 'link_rifiutato' }), 'bassa');
});

test('fingerprint stabile e deduplica 24h', () => {
  const a = sanitizzaSegnalazione({ tipo: 'nessun_candidato', pagina: '/scanner', query: 'Fugazzi Angel Dust' });
  const b = sanitizzaSegnalazione({ tipo: 'nessun_candidato', pagina: '/scanner', query: '  fugazzi   angel dust ' });
  assert.equal(fingerprintSegnalazione(a), fingerprintSegnalazione(b));
  const ora = Date.now();
  const v = valutaInvio({ recenti: [{ fingerprint: fingerprintSegnalazione(a), created_at: new Date(ora - 1000).toISOString(), id: 'x' }], fingerprint: fingerprintSegnalazione(a), ora });
  assert.deepEqual([v.ok, v.motivo], [false, 'duplicata']);
});

test('freno spam 10/ora', () => {
  const ora = Date.now();
  const recenti = Array.from({ length: 10 }, (_, i) => ({ fingerprint: 'seg-' + i, created_at: new Date(ora - i * 1000).toISOString() }));
  assert.equal(valutaInvio({ recenti, fingerprint: 'seg-nuova', ora }).motivo, 'troppe');
  assert.equal(valutaInvio({ recenti: recenti.slice(0, 9), fingerprint: 'seg-nuova', ora }).ok, true);
});

test('endpoint autenticato, niente service role, popup discreto', () => {
  const route = readFileSync(new URL('../app/api/segnalazioni/route.ts', import.meta.url), 'utf8');
  assert.ok(route.includes('requireUser'));
  assert.ok(!route.includes('supabaseAdminClient'));
  assert.ok(!route.includes('SERVICE_ROLE'));
  const popup = readFileSync(new URL('../components/SegnalazioneErrore.tsx', import.meta.url), 'utf8');
  assert.ok(popup.includes('Segnala al team'));
  assert.ok(popup.includes('Non ora'));
  assert.ok(!/zero IA|fallback|needs_review|staging/i.test(popup));
});

test('migrazione RLS proprietario, anon revocato, stati triage', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261225001000_segnalazioni_team.sql', import.meta.url), 'utf8');
  assert.ok(sql.includes('enable row level security'));
  assert.ok(sql.includes('revoke all on public.segnalazioni_team from anon'));
  assert.ok(sql.includes('auth.uid() = user_id'));
  assert.ok(sql.includes('falso_positivo'));
});
