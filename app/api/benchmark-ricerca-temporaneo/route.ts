// Route TEMPORANEA benchmark ricerca reale (24 dic 2026).
// La verifica proprietario server-side e' stata rimossa: la chiave server
// configurata non puo' interrogare Auth Admin (403/401) e il
// benchmark non ne ha bisogno. Usa solo catalogo leggero leggibile da
// autenticato via RLS e /api/identity autenticata con budget benchmark separato.
// Nessun dato personale, nessun salvataggio scheda.
// Rischio temporaneo dichiarato: qualsiasi sessione autenticata valida puo'
// avviare il benchmark finche' questa route esiste; per questo ha un tetto
// breve per utente/globale e va rimossa subito dopo la raccolta JSON.
// Anonimo o Bearer non valido: 401 da requireUser. Se OWNER_USER_ID verra'
// impostata, requireUser continuera' a imporla automaticamente.
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';
import { BENCHMARK_WEB_BUDGET, issueBenchmarkToken } from '@/lib/benchmark-token';

export const dynamic = 'force-dynamic';

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_USER = 3;
const MAX_GLOBAL = 6;

type Bucket = { startedAt: number; count: number };
const buckets = new Map<string, Bucket>();

function consume(key: string, max: number, now: number) {
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.startedAt >= WINDOW_MS) {
    buckets.set(key, { startedAt: now, count: 1 });
    return true;
  }
  if (bucket.count >= max) return false;
  bucket.count += 1;
  return true;
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ('error' in auth && auth.error) return auth.error;
  const user = (auth as { user: { id: string } }).user;

  const now = Date.now();
  // Pulizia opportunistica: la mappa resta piccola e temporanea.
  buckets.forEach((bucket, key) => {
    if (now - bucket.startedAt >= WINDOW_MS) buckets.delete(key);
  });

  if (!consume('global', MAX_GLOBAL, now) || !consume('user:' + user.id, MAX_PER_USER, now)) {
    return NextResponse.json(
      { error: 'Benchmark temporaneo gia avviato troppe volte. Riprova piu tardi.', reason: 'benchmark_rate_limited' },
      { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '900' } },
    );
  }

  const runId = crypto.randomUUID();
  const benchmarkToken = issueBenchmarkToken(user.id, runId);
  if (!benchmarkToken) {
    return NextResponse.json(
      { error: 'Benchmark temporaneo non disponibile: budget separato non emettibile.', reason: 'benchmark_token_unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return NextResponse.json(
    {
      ok: true, temporaneo: true, tettoAvviiPerUtente: MAX_PER_USER, finestraMinuti: 15,
      runId, benchmarkToken, budgetWebBenchmark: BENCHMARK_WEB_BUDGET,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
