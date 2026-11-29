// app/api/ultranicchia/parfumo-bottles/route.ts
import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/api-auth';
import { tavilySearch } from '@/lib/web-search';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 25;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

interface BottleCandidate {
  name: string;
  imageUrl: string;
}

function isSafeParfumoUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname.toLowerCase().includes('parfumo.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function cleanTitle(raw: string, brand: string): string {
  let s = raw
    .replace(/&amp;/g, '&')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

  const escapedBrand = brand.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (escapedBrand) {
    s = s
      .replace(new RegExp(`^${escapedBrand}[\\s\\-–—:]+`, 'i'), '')
      .replace(new RegExp(`[\\s\\-–—:]+by\\s+${escapedBrand}$`, 'i'), '')
      .replace(new RegExp(`[\\s\\-–—:]+${escapedBrand}$`, 'i'), '')
      .trim();
  }

  return s;
}

function extractFromHtml(html: string, brand: string): BottleCandidate[] {
  const results: BottleCandidate[] = [];
  const seen = new Set<string>();

  // Cattura tutti i tag <img> che puntano al CDN immagini di Parfumo
  const imgRegex = /<img\b[^>]*>/gi;
  let match: RegExpExecArray | null;

  while ((match = imgRegex.exec(html)) !== null) {
    const tag = match[0];

    const srcMatch =
      tag.match(/\bdata-src=["']([^"']+)["']/i) ||
      tag.match(/\bsrc=["']([^"']+)["']/i);
    const altMatch =
      tag.match(/\balt=["']([^"']+)["']/i) ||
      tag.match(/\btitle=["']([^"']+)["']/i);

    const rawSrc = srcMatch?.[1]?.replace(/&amp;/g, '&').trim() || '';
    const rawAlt = altMatch?.[1]?.trim() || '';

    if (!rawSrc || !rawAlt) continue;
    if (!/(media\.parfumo\.com|images\.parfumo\.de)\/perfumes\//i.test(rawSrc)) {
      continue;
    }
    if (/(placeholder|no_image|default|avatar|logo)/i.test(rawSrc)) continue;

    const imageUrl = rawSrc.startsWith('//') ? `https:${rawSrc}` : rawSrc;
    const name = cleanTitle(rawAlt, brand);
    if (name.length < 2) continue;

    const key = `${name.toLowerCase()}::${imageUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({ name, imageUrl });
  }

  return results;
}

function extractFromMarkdown(md: string, brand: string): BottleCandidate[] {
  const results: BottleCandidate[] = [];
  const seen = new Set<string>();

  const mdImgRegex =
    /!\[([^\]]{2,120})\]\((https?:\/\/(?:media\.parfumo\.com\vert{}images\.parfumo\.de)\/perfumes\/[^\s)]+)\)/gi;

  let match: RegExpExecArray | null;
  while ((match = mdImgRegex.exec(md)) !== null) {
    const rawAlt = match[1].trim();
    const imageUrl = match[2].trim();
    if (/(placeholder|no_image|default|avatar|logo)/i.test(imageUrl)) continue;

    const name = cleanTitle(rawAlt, brand);
    if (name.length < 2) continue;

    const key = `${name.toLowerCase()}::${imageUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({ name, imageUrl });
  }

  return results;
}

async function fetchWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const brand = typeof body?.brand === 'string' ? body.brand.trim() : '';
    const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';

    if (!brand) {
      return NextResponse.json({ error: 'Brand mancante.' }, { status: 400 });
    }

    let targetUrl = rawUrl ? isSafeParfumoUrl(rawUrl) : null;

    if (rawUrl && !targetUrl) {
      return NextResponse.json(
        { error: 'Inserisci un link valido di Parfumo (es. https://www.parfumo.com/Perfumes/...).' },
        { status: 400 }
      );
    }

    // Se l'utente non ha incollato il link, prova a trovare la pagina brand su Parfumo
    if (!targetUrl) {
      const searchRes = await tavilySearch(`"${brand}" site:parfumo.com/Perfumes`, {
        maxResults: 4,
        timeoutMs: 5000,
      }).catch(() => null);

      const hit = (searchRes?.results || []).find((r) =>
        /parfumo\.com\/perfumes\/[^/]+\/?$/i.test(r.url)
      );
      targetUrl = hit?.url || searchRes?.results?.[0]?.url || null;
    }

    if (!targetUrl) {
      return NextResponse.json(
        { error: `Pagina Parfumo non trovata per "${brand}". Incolla direttamente il link del brand.` },
        { status: 404 }
      );
    }

    // 1. Fetch HTML diretto con header browser
    let candidates: BottleCandidate[] = [];
    const html = await fetchWithTimeout(
      targetUrl,
      {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9,it;q=0.8',
      },
      7500
    );

    if (html && html.length > 500) {
      candidates = extractFromHtml(html, brand);
    }

    // 2. Fallback via Jina Reader se l'HTML era bloccato o vuoto
    if (candidates.length === 0) {
      const jinaHeaders: Record<string, string> = { Accept: 'text/plain' };
      if (process.env.JINA_API_KEY) {
        jinaHeaders.Authorization = `Bearer ${process.env.JINA_API_KEY}`;
      }
      const md = await fetchWithTimeout(
        `https://r.jina.ai/${targetUrl}`,
        jinaHeaders,
        8500
      );
      if (md && md.length > 200) {
        candidates = extractFromMarkdown(md, brand);
      }
    }

    if (candidates.length === 0) {
      return NextResponse.json(
        {
          error:
            'Nessuna boccetta leggibile da questa pagina Parfumo. Verifica che sia la pagina del brand (es. /Perfumes/maqueda).',
          brandUrl: targetUrl,
          candidates: [],
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      brandUrl: targetUrl,
      candidates,
    });
  } catch (err: any) {
    console.error('[AtelierLG:ParfumoBottles]', err);
    return NextResponse.json(
      { error: err?.message || 'Errore lettura boccette da Parfumo.' },
      { status: 500 }
    );
  }
}
