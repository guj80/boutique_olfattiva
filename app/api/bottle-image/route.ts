import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const MAX_BYTES = 7 * 1024 * 1024; // 7 MB

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

function isSafeHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.endsWith('.local')
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function tryFetchImage(url: string, headers: Record<string, string>) {
  return fetch(url, {
    headers,
    redirect: 'follow',
  });
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth.error) return auth.error;

  let body: { url?: string };
  try {
    body = (await req.json()) as { url?: string };
  } catch {
    return NextResponse.json({ error: 'Richiesta non valida.' }, { status: 400 });
  }

  const targetUrl = typeof body.url === 'string' ? isSafeHttpUrl(body.url) : null;
  if (!targetUrl) {
    return NextResponse.json({ error: 'URL immagine non valido.' }, { status: 400 });
  }

  try {
    const baseHeaders: Record<string, string> = {
      'User-Agent': UA,
      Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8',
      'Accept-Language': 'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7',
      'Sec-Fetch-Dest': 'image',
      'Sec-Fetch-Mode': 'no-cors',
      'Sec-Fetch-Site': 'same-origin',
    };

    // Tentativo 1: con Referer del sito di origine (supera la maggior parte dei blocchi anti-hotlink)
    let res = await tryFetchImage(targetUrl.toString(), {
      ...baseHeaders,
      Referer: `${targetUrl.origin}/`,
    });

    // Tentativo 2: senza Referer
    if (res.status === 403 || res.status === 401) {
      res = await tryFetchImage(targetUrl.toString(), {
        ...baseHeaders,
        'Sec-Fetch-Site': 'cross-site',
      });
    }

    // Tentativo 3: fallback via proxy pubblico wsrv.nl (utile se il sito blocca gli IP di Vercel)
    if (res.status === 403 || res.status === 401) {
      const proxyUrl = `https://wsrv.nl/?url=${encodeURIComponent(targetUrl.toString())}&output=png`;
      res = await tryFetchImage(proxyUrl, {
        'User-Agent': UA,
        Accept: 'image/png,image/webp,image/jpeg,*/*;q=0.8',
      });
    }

    if (!res.ok) {
      return NextResponse.json(
        {
          error:
            res.status === 403
              ? 'Questo sito blocca il download automatico (403). Salva la foto sul dispositivo e usa "Carica foto flacone".'
              : `Il server remoto ha risposto con errore (${res.status}).`,
        },
        { status: 422 }
      );
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) {
      return NextResponse.json(
        { error: 'Il link indicato non punta direttamente a un file immagine.' },
        { status: 422 }
      );
    }

    const arrayBuffer = await res.arrayBuffer();
    if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_BYTES) {
      return NextResponse.json(
        { error: 'Immagine vuota o superiore a 7 MB.' },
        { status: 422 }
      );
    }

    const base64 = Buffer.from(arrayBuffer).toString('base64');
    const dataUrl = `data:${contentType.split(';')[0]};base64,${base64}`;

    return NextResponse.json({ dataUrl });
  } catch {
    return NextResponse.json(
      { error: 'Impossibile scaricare l’immagine dal sito remoto.' },
      { status: 502 }
    );
  }
}
