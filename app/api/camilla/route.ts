import { NextResponse } from 'next/server';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { createCamillaService } from '@/lib/camilla-service.mjs';
import { createCamillaPorts } from '@/lib/camilla-ports';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// CAMILLA: unico ingresso IA Boutique. Motori esistenti dietro porte,
// scritture solo dopo conferma umana firmata e a scadenza.
export async function POST(req: Request) {
  const auth: any = await requireUser(req);
  if (auth.error) return auth.error;
  let body: any;
  try { body = await req.json(); } catch {
    return NextResponse.json({ assistant: 'CAMILLA', status: 'richiesta_non_valida', error: 'Richiesta non valida.' }, { status: 400 });
  }
  // Compatibilità chat: ultimo messaggio utente diventa testo CAMILLA.
  if (!body?.text && Array.isArray(body?.messages)) {
    const last = [...body.messages].reverse().find((m: any) => m?.role === 'user');
    body = { ...body, text: typeof last?.content === 'string' ? last.content.slice(0, 1000) : '' };
  }
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.CAMILLA_CONFIRM_SECRET || '';
  if (!secret) {
    return NextResponse.json({ assistant: 'CAMILLA', status: 'sconosciuto',
      message: 'Non verificabile ora: conferma azioni non configurata.' }, { status: 503 });
  }
  const supabase = supabaseUserClient(auth.token);
  const service = createCamillaService(
    createCamillaPorts({ supabase, token: auth.token, userId: auth.user.id }) as any,
    { secret } as any,
  );
  try {
    const result: any = await service.handle(body, auth.user.id);
    const reply = result.message || (result.status === 'ok' ? 'Fatto.' :
      result.status === 'conferma_richiesta' ? 'Controlla e conferma.' :
      result.status === 'candidati_da_confermare' ? 'Conferma identità e scheda.' :
      result.status === 'azione_eseguita' ? 'Fatto.' : 'Non verificabile ora.');
    const status = result.status === 'sconosciuto' ? 429
      : /non_valid/.test(result.status) ? 422 : 200;
    return NextResponse.json({ ...result, reply }, { status });
  } catch (e: any) {
    return NextResponse.json({ assistant: 'CAMILLA', status: 'sconosciuto',
      message: 'Non verificabile ora. Non significa assente.',
      reply: 'Non verificabile ora. Non significa assente.',
      error: String(e?.message || 'Errore CAMILLA').slice(0, 200) }, { status: 503 });
  }
}
