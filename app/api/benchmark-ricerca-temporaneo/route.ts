// Route TEMPORANEA benchmark ricerca reale (24 dic 2026).
// La verifica proprietario server-side e' stata rimossa: la chiave server
// configurata non puo' interrogare Auth Admin/ai_calls (403/401) e il
// benchmark non ne ha bisogno. Usa solo catalogo leggero leggibile da
// autenticato via RLS e /api/identity autenticata con i suoi tetti.
// Nessun dato personale, nessun salvataggio scheda.
// Rischio temporaneo dichiarato: qualsiasi sessione autenticata valida puo'
// avviare il benchmark finche' questa route esiste; per questo ha un tetto
// breve per utente/globale e va rimossa subito dopo la raccolta JSON.
// Anonimo o Bearer non valido: 401 da requireUser. Se OWNER_USER_ID verra'
// impostata, requireUser continuera' a imporla automaticamente.
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';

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
  for (const [key, bucket] of buckets) {
    if (now - bucket.startedAt >= WINDOW_MS) buckets.delete(key);
  }

  if (!consume('global', MAX_GLOBAL, now) || !consume('user:' + user.id, MAX_PER_USER, now)) {
    return NextResponse.json(
      { error: 'Benchmark temporaneo gia avviato troppe volte. Riprova piu tardi.', reason: 'benchmark_rate_limited' },
      { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '900' } },
    );
  }

  return NextResponse.json(
    { ok: true, temporaneo: true, tettoAvviiPerUtente: MAX_PER_USER, finestraMinuti: 15 },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
