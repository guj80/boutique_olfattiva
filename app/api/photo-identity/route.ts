import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser } from '@/lib/api-auth';
import { identifyPhoto } from '@/lib/photo-identity';
import { findCatalogCandidates } from '@/lib/catalog-candidates';
import { checkPhotoRate, logAiCall } from '@/lib/ai-ledger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_IMAGE_B64_CHARS = 7_000_000;
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

function parseImage(body: any): { mime: string; data: string } | null {
  const raw = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
  if (!raw || raw.length > MAX_IMAGE_B64_CHARS) return null;
  let mime = typeof body?.mimeType === 'string' ? body.mimeType.toLowerCase() : 'image/jpeg';
  let data = raw;
  const m = raw.match(/^data:(image\/[a-z+.-]+);base64,/i);
  if (m) {
    mime = m[1].toLowerCase();
    data = raw.slice(m[0].length);
  }
  if (!ALLOWED_MIME.includes(mime)) mime = 'image/jpeg';
  return data ? { mime, data } : null;
}

function supabaseServer() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

// Identita' prima: legge l'etichetta, propone 3 candidati da catalogo.
// Nessuna scheda, nessuna nota generata dalla foto, nessun auto-add:
// la scheda si compila solo dopo la conferma umana del candidato.
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth.error) return auth.error;
  const userId = (auth as any).user?.id || 'utente';

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Richiesta non valida.' }, { status: 400 });
  }
  const image = parseImage(body);
  if (!image) {
    return NextResponse.json({ error: 'Foto mancante o troppo grande.' }, { status: 400 });
  }

  const rate = checkPhotoRate(userId);
  if (!rate.ok) {
    return NextResponse.json(
      {
        error: `Tetto foto raggiunto (${rate.hourLimit}/ora, ${rate.dayLimit}/giorno). Riprova piu tardi.`,
        rate,
      },
      { status: 429 }
    );
  }

  const result = await identifyPhoto(image, { deadlineMs: 14000, hedgeMs: 1200, perCallMs: 7000 });
  const supabase = supabaseServer();

  let ledgerWritten = false;
  for (const attempt of result.attempts) {
    const written = await logAiCall(supabase, {
      userId,
      kind: 'photo-identity',
      provider: attempt.provider,
      model: attempt.model,
      ms: attempt.ms,
      ok: attempt.ok,
      error: attempt.error || null,
    });
    ledgerWritten = ledgerWritten || written;
  }

  const id = result.identity;
  const candidati =
    id && id.brand_leggibile && id.nome_leggibile
      ? await findCatalogCandidates(
          supabase,
          id.brand_leggibile,
          id.nome_leggibile,
          id.concentrazione_leggibile
        )
      : [];

  return NextResponse.json({
    identita: id,
    candidati,
    richiedeConferma: true,
    autoAdd: false,
    noteGenerateDallaFoto: false,
    tentativi: result.attempts,
    hedgeUsato: result.hedgeUsed,
    arbitroUsato: result.arbiterUsed,
    latenzaMs: result.latencyMs,
    rate,
    ledger: ledgerWritten ? 'ai_calls' : 'tabella ai_calls non ancora applicata: solo log server',
  });
}
