// Route TEMPORANEA benchmark ricerca reale (24 dic 2026): verifica
// proprietario prima che la pagina esegua il benchmark in sessione.
// Da rimuovere con secondo deploy appena il benchmark e' raccolto.
// Protezione fail-closed: Bearer valido (anon/fake 401) + proprietario
// dichiarato, unico utente Auth, oppure unico user_id in ai_calls solo se
// Auth Admin non e' utilizzabile con la chiave server configurata.
// Auth Admin/PostgREST sono chiamati via REST diretto: le secret key
// sb_secret_ vanno solo nell'header apikey, mai come Bearer non-JWT.
// Diagnostica 403: solo reason, status HTTP e conteggi; nessun id/segreto.
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';
import { benchmarkAdminHeaders, decideBenchmarkOwner } from '@/lib/benchmark-owner';

export const dynamic = 'force-dynamic';

type Diagnostics = {
  authAdminStatus?: number;
  authUsersCount?: number;
  aiCallsStatus?: number;
  aiCallRows?: number;
  aiCallDistinctUsers?: number;
};

function denied(reason: string, diagnostics: Diagnostics = {}) {
  return NextResponse.json(
    { error: 'Accesso riservato al proprietario.', reason, diagnostics },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}

function allowed() {
  return NextResponse.json(
    { ok: true },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ('error' in auth && auth.error) return auth.error;
  const user = (auth as { user: { id: string } }).user;
  const ownerUserId = (process.env.OWNER_USER_ID || '').trim();
  if (ownerUserId) {
    const decision = decideBenchmarkOwner({ userId: user.id, ownerUserId });
    return decision.ok ? allowed() : denied(decision.reason);
  }

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) return denied('owner_verification_unavailable');
  const headers = benchmarkAdminHeaders(serviceKey);
  const diagnostics: Diagnostics = {};

  try {
    const usersResponse = await fetch(
      supabaseUrl + '/auth/v1/admin/users?page=1&per_page=2',
      { headers, cache: 'no-store' },
    );
    diagnostics.authAdminStatus = usersResponse.status;
    if (usersResponse.ok) {
      const payload = await usersResponse.json().catch(() => null);
      const users = Array.isArray(payload?.users) ? payload.users : [];
      diagnostics.authUsersCount = users.length;
      if (users.length) {
        const decision = decideBenchmarkOwner({
          userId: user.id,
          authUserIds: users.map((u: { id: string }) => u.id),
        });
        return decision.ok ? allowed() : denied(decision.reason, diagnostics);
      }
    }

    // Fallback stretto e temporaneo, solo se Auth Admin non risponde in
    // modo utilizzabile: l'autenticato deve essere l'unico user_id ai_calls.
    const callsResponse = await fetch(
      supabaseUrl + '/rest/v1/ai_calls?select=user_id&limit=10000',
      { headers: { ...headers, Accept: 'application/json' }, cache: 'no-store' },
    );
    diagnostics.aiCallsStatus = callsResponse.status;
    if (!callsResponse.ok) return denied('owner_verification_unavailable', diagnostics);
    const calls = await callsResponse.json().catch(() => null);
    if (!Array.isArray(calls) || !calls.length) {
      diagnostics.aiCallRows = Array.isArray(calls) ? calls.length : 0;
      diagnostics.aiCallDistinctUsers = 0;
      return denied('owner_verification_unavailable', diagnostics);
    }
    const aiCallUserIds = calls.map((row: { user_id: string }) => row.user_id);
    diagnostics.aiCallRows = calls.length;
    diagnostics.aiCallDistinctUsers = new Set(aiCallUserIds.filter(Boolean)).size;
    const decision = decideBenchmarkOwner({
      userId: user.id,
      authAdminError: true,
      aiCallUserIds,
    });
    return decision.ok ? allowed() : denied(decision.reason, diagnostics);
  } catch {
    return denied('owner_verification_unavailable', diagnostics);
  }
}
