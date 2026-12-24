import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';
import { lookup } from 'dns/promises';
import { isIP } from 'net';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const MAX_BYTES = 7 * 1024 * 1024; // 7 MB

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

function isPrivateIp(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) { const a = ip.split('.').map(Number); return a[0]===0||a[0]===10||a[0]===127||(a[0]===100&&a[1]>=64&&a[1]<=127)||(a[0]===169&&a[1]===254)||(a[0]===172&&a[1]>=16&&a[1]<=31)||(a[0]===192&&a[1]===168)||a[0]>=224; }
  if (v === 6) { const s=ip.toLowerCase(); const m=s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if(m) return isPrivateIp(m[1]); return s==='::'||s==='::1'||/^f[cd]/.test(s)||/^fe[89ab]/.test(s)||s.startsWith('ff')||s.startsWith('::ffff:'); }
  return true;
}
async function isSafeHttpUrl(raw: string): Promise<URL | null> {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'');
    if (!host || host==='localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) return null;
    if (isIP(host)) return isPrivateIp(host) ? null : parsed;
    if (!host.includes('.')) return null;
    const addrs = await lookup(host, { all: true });
    return addrs.length && addrs.every((a)=>!isPrivateIp(a.address)) ? parsed : null;
  } catch { return null; }
}
async function tryFetchImage(url: string, headers: Record<string,string>) {
  let current = url;
  for (let hop=0; hop<=3; hop++) {
    if (!(await isSafeHttpUrl(current))) throw new Error('unsafe');
    const res = await fetch(current, { headers, redirect: 'manual', signal: AbortSignal.timeout(6000) });
    if (res.status>=300 && res.status<400) { const loc=res.headers.get('location'); if(!loc) return res; current=new URL(loc,current).toString(); continue; }
    return res;
  }
  throw new Error('redirect');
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

  const targetUrl = typeof body.url === 'string' ? await isSafeHttpUrl(body.url) : null;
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
    if (!/^image\/(jpeg|png|webp|avif)(;|$)/i.test(contentType)) {
      return NextResponse.json(
        { error: 'Il link indicato non punta direttamente a un file immagine.' },
        { status: 422 }
      );
    }

    const chunks: Buffer[] = []; let total = 0;
    const reader = res.body?.getReader();
    if (!reader) return NextResponse.json({ error: 'Immagine non leggibile.' }, { status: 422 });
    for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.byteLength; if (total > MAX_BYTES) { await reader.cancel(); break; } chunks.push(Buffer.from(value)); }
    const arrayBuffer = Buffer.concat(chunks);
    if (arrayBuffer.byteLength === 0 || total > MAX_BYTES) {
      return NextResponse.json(
        { error: 'Immagine vuota o superiore a 7 MB.' },
        { status: 422 }
      );
    }

    const base64 = arrayBuffer.toString('base64');
    const dataUrl = `data:${contentType.split(';')[0]};base64,${base64}`;

    return NextResponse.json({ dataUrl });
  } catch {
    return NextResponse.json(
      { error: 'Impossibile scaricare l’immagine dal sito remoto.' },
      { status: 502 }
    );
  }
}
