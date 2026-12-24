// Route TEMPORANEA benchmark ricerca reale (24 dic 2026): verifica
// proprietario prima che la pagina esegua il benchmark in sessione.
// Da rimuovere con secondo deploy appena il benchmark e' raccolto.
// Protezione fail-closed: Bearer valido (anon/fake 401) + proprietario
// dichiarato, unico utente Auth, oppure unico user_id in ai_calls solo se
// Auth Admin non e' utilizzabile con la chiave server configurata.
// Nessun dato oltre {ok:true}; nessun token/segreto in risposta o log.
import { NextResponse } from 'next/server';
import { requireUser, supabaseAdminClient } from '@/lib/api-auth';
import { decideBenchmarkOwner } from '@/lib/benchmark-owner';

export const dynamic = 'force-dynamic';

function denied(reason: string) {
  return NextResponse.json(
    { error: 'Accesso riservato al proprietario.', reason },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ('error' in auth && auth.error) return auth.error;
  const user = (auth as { user: { id: string } }).user;
  const ownerUserId = (process.env.OWNER_USER_ID || '').trim();
  if (ownerUserId) {
    const decision = decideBenchmarkOwner({ userId: user.id, ownerUserId });
    return decision.ok
      ? NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
      : denied(decision.reason);
  }

  try {
    const admin = supabaseAdminClient();
    const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 2 });
    if (!error && data?.users?.length) {
      const decision = decideBenchmarkOwner({
        userId: user.id,
        authUserIds: data.users.map((u) => u.id),
      });
      return decision.ok
        ? NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
        : denied(decision.reason);
    }

    // Auth Admin puo' rifiutare la chiave server nuova (secret key) pur
    // funzionando PostgREST service-role. Fallback stretto e temporaneo:
    // l'autenticato deve essere l'unico user_id nel registro ai_calls.
    const { data: calls, error: callsError } = await admin
      .from('ai_calls')
      .select('user_id')
      .limit(10000);
    if (callsError || !calls?.length) return denied('owner_verification_unavailable');
    const decision = decideBenchmarkOwner({
      userId: user.id,
      authAdminError: true,
      aiCallUserIds: calls.map((row: { user_id: string }) => row.user_id),
    });
    return decision.ok
      ? NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
      : denied(decision.reason);
  } catch {
    return denied('owner_verification_unavailable');
  }
}
