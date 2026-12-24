// Route TEMPORANEA benchmark ricerca reale (24 dic 2026): verifica
// proprietario prima che la pagina esegua il benchmark in sessione.
// Da rimuovere con secondo deploy appena il benchmark e' raccolto.
// Protezione: Bearer valido + (OWNER_USER_ID se impostata, via requireUser)
// oppure unico utente Auth del progetto e id coincidente (fail-closed se
// gli utenti diventano >1 senza OWNER_USER_ID). Nessun dato restituito
// oltre {ok:true}; nessun token/segreto in risposta o log.
import { NextResponse } from 'next/server';
import { requireUser, supabaseAdminClient } from '@/lib/api-auth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if ('error' in auth && auth.error) return auth.error;
  const user = (auth as { user: { id: string } }).user;
  if ((process.env.OWNER_USER_ID || '').trim()) {
    // requireUser ha gia' imposto la coincidenza con OWNER_USER_ID.
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const admin = supabaseAdminClient();
    const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 2 });
    if (error || !data?.users?.length) {
      return NextResponse.json({ error: 'Verifica proprietario non riuscita.' }, { status: 403 });
    }
    if (data.users.length !== 1 || data.users[0].id !== user.id) {
      return NextResponse.json({ error: 'Accesso riservato al proprietario.' }, { status: 403 });
    }
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Verifica proprietario non riuscita.' }, { status: 403 });
  }
}
