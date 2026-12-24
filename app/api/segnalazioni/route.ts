import { NextResponse } from 'next/server';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import {
  sanitizzaSegnalazione, severitaSegnalazione, fingerprintSegnalazione, valutaInvio,
} from '@/lib/segnalazione.mjs';

// Coda privata team: tabella segnalazioni_team con RLS proprietario.
// Finche' la migrazione non e' applicata (approvazione Luca), GET dice
// pronta:false e il popup non mostra il pulsante: niente invii a vuoto.
const TABELLA = 'segnalazioni_team';

function tabellaMancante(err: any) {
  const m = String(err?.message || '');
  return err?.code === '42P01' || /does not exist|schema cache|Could not find the table/i.test(m);
}

export async function GET(req: Request) {
  const auth: any = await requireUser(req);
  if (auth.error) return auth.error;
  const supabase = supabaseUserClient(auth.token);
  const { error } = await supabase.from(TABELLA).select('id', { head: true, count: 'exact' }).limit(1);
  if (error && tabellaMancante(error)) return NextResponse.json({ pronta: false });
  if (error) return NextResponse.json({ pronta: false });
  return NextResponse.json({ pronta: true });
}

export async function POST(req: Request) {
  const auth: any = await requireUser(req);
  if (auth.error) return auth.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Segnalazione non valida.' }, { status: 400 });
  }
  const s = sanitizzaSegnalazione(body as Record<string, unknown>);
  const fingerprint = fingerprintSegnalazione(s);
  const supabase = supabaseUserClient(auth.token);

  const da = new Date(Date.now() - 24 * 3600e3).toISOString();
  const { data: recenti, error: errRecenti } = await supabase
    .from(TABELLA).select('id,fingerprint,created_at')
    .eq('user_id', auth.user.id).gte('created_at', da)
    .order('created_at', { ascending: false }).limit(50);
  if (errRecenti) {
    if (tabellaMancante(errRecenti)) {
      return NextResponse.json({ error: 'Coda segnalazioni non ancora attiva.' }, { status: 503 });
    }
    return NextResponse.json({ error: 'Segnalazione non inviata.' }, { status: 503 });
  }
  const valutazione = valutaInvio({ recenti: recenti || [], fingerprint });
  if (!valutazione.ok && valutazione.motivo === 'duplicata') {
    return NextResponse.json({ ok: true, duplicata: true });
  }
  if (!valutazione.ok) {
    return NextResponse.json({ error: 'Troppe segnalazioni recenti.' }, { status: 429 });
  }
  const { error } = await supabase.from(TABELLA).insert({
    user_id: auth.user.id,
    fingerprint,
    tipo: s.tipo,
    severita: severitaSegnalazione(s),
    pagina: s.pagina,
    azione: s.azione,
    query: s.query,
    errore: s.errore,
    candidati: s.candidati,
    versione: s.versione,
  });
  if (error) {
    if (tabellaMancante(error)) {
      return NextResponse.json({ error: 'Coda segnalazioni non ancora attiva.' }, { status: 503 });
    }
    return NextResponse.json({ error: 'Segnalazione non inviata.' }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
