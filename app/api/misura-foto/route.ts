import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { requireUser } from '@/lib/api-auth';
import { createClient } from '@supabase/supabase-js';
import { findCatalogCandidates } from '@/lib/catalog-candidates';
import {
  callPhotoGemini,
  callPhotoGroq,
  identifyPhoto,
  PHOTO_PRIMARY_MODEL,
  PHOTO_HEDGE_MODEL,
} from '@/lib/photo-identity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Route di misura protetta: login utente, oppure token temporaneo
// MISURA_TOKEN (env Vercel). Senza env impostata il percorso token e' chiuso.
// Misura un modello alla volta sulle foto vere, chiavi solo nell'ambiente
// Vercel: mai valori in risposta, log o file.
async function authorized(req: Request): Promise<boolean> {
  const expected = (process.env.MISURA_TOKEN || '').trim();
  const given = (req.headers.get('x-misura-token') || '').trim();
  if (expected && given) {
    const a = Buffer.from(expected);
    const b = Buffer.from(given);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  const auth = await requireUser(req);
  return !auth.error;
}

function parseImage(body: any): { mime: string; data: string } | null {
  const raw = typeof body?.imageBase64 === 'string' ? body.imageBase64 : '';
  if (!raw || raw.length > 7_000_000) return null;
  let mime = typeof body?.mimeType === 'string' ? body.mimeType.toLowerCase() : 'image/jpeg';
  let data = raw;
  const m = raw.match(/^data:(image\/[a-z+.-]+);base64,/i);
  if (m) {
    mime = m[1].toLowerCase();
    data = raw.slice(m[0].length);
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) mime = 'image/jpeg';
  return data ? { mime, data } : null;
}

async function timed(fn: () => Promise<any>) {
  const t0 = Date.now();
  try {
    const out = await fn();
    return { ok: true, ms: Date.now() - t0, out };
  } catch (e: any) {
    return { ok: false, ms: Date.now() - t0, errore: String(e?.message || e).slice(0, 200) };
  }
}

export async function POST(req: Request) {
  if (!(await authorized(req))) {
    return NextResponse.json({ error: 'Autenticazione richiesta.' }, { status: 401 });
  }
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Richiesta non valida.' }, { status: 400 });
  }
  const image = parseImage(body);
  if (!image) return NextResponse.json({ error: 'Foto mancante.' }, { status: 400 });

  if (body.mode === 'candidati') {
    const result = await identifyPhoto(image, { deadlineMs: 14000, hedgeMs: 1200, perCallMs: 7000 });
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || '',
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
      { auth: { persistSession: false } }
    );
    const id = result.identity;
    const candidati =
      id && id.brand_leggibile && id.nome_leggibile
        ? await findCatalogCandidates(supabase, id.brand_leggibile, id.nome_leggibile, id.concentrazione_leggibile)
        : [];
    return NextResponse.json({ mode: 'candidati', ...result, candidati });
  }
  if (body.mode === 'identita') {
    const result = await identifyPhoto(image, { deadlineMs: 14000, hedgeMs: 1200, perCallMs: 7000 });
    return NextResponse.json({ mode: 'identita', ...result });
  }

  const gemini = await timed(() => callPhotoGemini(PHOTO_PRIMARY_MODEL, image, 7000));
  const groq = await timed(() => callPhotoGroq(image, 7000));
  return NextResponse.json({
    mode: 'confronto',
    gemini: { modello: PHOTO_PRIMARY_MODEL, ...gemini },
    groq: { modello: PHOTO_HEDGE_MODEL, ...groq },
  });
}
