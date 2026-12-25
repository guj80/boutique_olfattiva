import { NextResponse } from 'next/server';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { classifyImportSourceUrl, officialHostForBrand, RETAILER_HOSTS, REFERENCE_HOSTS } from '@/lib/source-policy';
import { discoverBrand } from '@/lib/import-brand.mjs';
import { fetchDeclaredPage } from '@/lib/import-fetch';
import { tavilySearch, hasTavilyKey } from '@/lib/web-search';
import { checkAiBudget, logAiCall } from '@/lib/ai-ledger';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isUrl = (v: string) => /^https?:\/\/[^\s]+$/i.test(v);
type SourceInput = { url: string; sourceType: string; label: string; verified: boolean };

function parseSource(raw: string, brand: string): SourceInput | { error: string } {
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return { error: 'Link non valido.' }; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) {
    return { error: 'Serve un link https senza credenziali o porte non standard.' };
  }
  const classified = classifyImportSourceUrl(raw);
  if (!classified.ok) return { error: classified.reason };
  if (classified.brand && brand && classified.brand.toLowerCase() !== brand.toLowerCase()) {
    return { error: `Il link è di ${classified.brand}, non di ${brand}.` };
  }
  return {
    url: raw,
    sourceType: classified.sourceType,
    label: classified.host,
    verified: classified.verified,
  };
}

export async function POST(req: Request) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const body = await req.json().catch(() => ({}));
    let brand = text(body.brand).slice(0, 120);
    const rawLinks = [
      text(body.sourceUrl || body.officialUrl || body.url || body.link),
      ...(Array.isArray(body.sourceUrls) ? body.sourceUrls.map((x: unknown) => text(x)) : []),
      ...(Array.isArray(body.links) ? body.links.map((x: unknown) => text(x)) : []),
    ].filter(Boolean).slice(0, 6);
    if (isUrl(brand) && !rawLinks.length) { rawLinks.push(brand); brand = ''; }
    if (!brand && !rawLinks.length) {
      return NextResponse.json({ error: 'Inserisci nome brand o un link.' }, { status: 400 });
    }

    const supabase = supabaseUserClient(auth.token);
    const sources: SourceInput[] = [];
    for (const raw of rawLinks) {
      const parsed = parseSource(raw, brand);
      if ('error' in parsed) return NextResponse.json({ error: parsed.error, candidates: [] }, { status: 422 });
      sources.push(parsed);
      const classified = classifyImportSourceUrl(raw);
      if (!brand && classified.brand) brand = classified.brand;
    }
    if (!brand) {
      return NextResponse.json({ error: 'Inserisci anche il nome del brand.', candidates: [] }, { status: 422 });
    }

    // Catalogo già presente: identità note, senza fingere discovery esterna.
    if (!sources.length && supabase) {
      const { data } = await supabase.from('perfumes')
        .select('id,brand,name,concentration,top_notes,middle_notes,base_notes,url')
        .ilike('brand', brand.replace(/[%_\\]/g, '\\$&')).limit(120);
      const rows = data || [];
      if (rows.length) {
        return NextResponse.json({
          brand: rows[0].brand || brand,
          candidates: rows.map((r: any) => ({
            brand: r.brand, nome: r.name, concentrazione: r.concentration || null,
            fonte_url: r.url || null, sourceType: 'catalogo', sourceHost: null, officialHost: officialHostForBrand(brand),
            sourceLabel: 'Catalogo', evidenza: 'già in catalogo',
            fonti: r.url ? [{ url: r.url, host: null, tipo: 'catalogo', label: 'Catalogo', adapter: 'catalogo', evidenza: 'già in catalogo' }] : [],
            note_testa: r.top_notes || null, note_cuore: r.middle_notes || null, note_fondo: r.base_notes || null,
            note: null, identityOnly: !(r.top_notes || r.middle_notes || r.base_notes), perfumes_id: r.id,
          })),
          excluded: [], sources: [], limits: [], caps: { maxProducts: 120, productUrls: rows.length },
        });
      }
    }

    const knownHost = officialHostForBrand(brand);
    if (!sources.length && knownHost) {
      sources.push({ url: `https://${knownHost}/`, sourceType: 'casa', label: knownHost, verified: true });
    }

    const runDiscovery = (items: SourceInput[]) => discoverBrand({
      brand,
      sources: items,
      fetchPage: (url: string, host: string) => fetchDeclaredPage(url, host),
      maxProducts: 160,
      maxSitemaps: 10,
      maxCollections: 12,
    });

    let result: any = null;
    let discoveryError: string | null = null;
    if (sources.length) {
      try { result = await runDiscovery(sources); } catch (e: any) { discoveryError = e?.message || 'Fonte non leggibile.'; }
    }

    // Fallback multi-fonte: casa bloccata/JS o brand nuovo senza link.
    // Ricerca controllata su casa nota, rivenditori e riferimenti dichiarati;
    // i risultati diventano fonti da leggere, non schede inventate.
    let fallbackUsed = false;
    let fallbackLimit: string | null = null;
    let fallbackBlocked = false;
    if (!result?.candidates?.length) {
      if (!hasTavilyKey()) {
        fallbackLimit = 'Ricerca di altre fonti non configurata.';
      } else {
        const userId = (auth as any).user.id;
        const scanId = crypto.randomUUID();
        const budget = await checkAiBudget(supabase, userId, scanId, {
          scope: 'web', maxScanCalls: 1, kind: 'import-brand-source-search', provider: 'tavily',
        });
        if (!budget.ok) {
          fallbackBlocked = true;
          fallbackLimit = budget.reason || 'Tetto ricerca raggiunto.';
        } else {
          const t0 = Date.now();
          const domains = Array.from(new Set([knownHost, ...RETAILER_HOSTS, ...REFERENCE_HOSTS].filter(Boolean))) as string[];
          const web = await tavilySearch(`"${brand}" perfume collection`, {
            maxResults: 10, includeDomains: domains, timeoutMs: 7000,
          }).catch(() => null);
          await logAiCall(supabase, {
            userId, scanId, kind: 'import-brand-source-search', role: 'altro',
            reason: 'fallback multi-fonte import brand', provider: 'tavily', model: 'search',
            ms: Date.now() - t0, ok: Boolean(web?.results?.length),
            error: web?.results?.length ? null : 'nessuna fonte trovata',
            reservationId: budget.reservationId || null,
          });
          const fallbackSources: SourceInput[] = [];
          const seenHosts = new Set(sources.map((s) => s.label));
          for (const r of web?.results || []) {
            const parsed = parseSource(r.url, brand);
            if ('error' in parsed || seenHosts.has(parsed.label)) continue;
            seenHosts.add(parsed.label);
            fallbackSources.push(parsed);
            if (fallbackSources.length >= 5) break;
          }
          if (fallbackSources.length) {
            fallbackUsed = true;
            try {
              const fallbackResult = await runDiscovery(fallbackSources);
              result = fallbackResult;
              sources.push(...fallbackSources);
            } catch (e: any) {
              discoveryError = e?.message || discoveryError;
            }
          } else {
            fallbackLimit = 'Nessuna altra fonte leggibile trovata.';
          }
        }
      }
    }

    if (!result?.candidates?.length) {
      // Ricerca bloccata dai tetti senza candidati: sconosciuto (429),
      // mai "nessun profumo" come se fosse stato verificato.
      if (fallbackBlocked) {
        return NextResponse.json({
          error: fallbackLimit || 'Tetto ricerca raggiunto.',
          stato: 'sconosciuto', motivoStato: 'Non verificabile ora.',
          candidates: [], excluded: result?.excluded || [], sources: result?.sources || [],
          limits: [...(result?.limits || []), fallbackLimit].filter(Boolean), caps: result?.caps || {},
        }, { status: 429 });
      }
      return NextResponse.json({
        error: discoveryError || 'Nessun profumo leggibile. Aggiungi un link casa, negozio o collezione.',
        candidates: [], excluded: result?.excluded || [], sources: result?.sources || [],
        limits: [...(result?.limits || []), fallbackLimit].filter(Boolean), caps: result?.caps || {},
      }, { status: 404 });
    }

    return NextResponse.json({
      ...result,
      fallbackUsed,
      limits: [...(result.limits || []), fallbackLimit].filter(Boolean),
      dominioInRevisione: sources.some((s) => !s.verified),
      fonte: sources.some((s) => s.sourceType === 'casa' && s.verified)
        ? 'casa_preferita'
        : 'fonti_dichiarate_da_confermare',
    });
  } catch (error: any) {
    console.error('[Boutique:ImportBrand]', error);
    return NextResponse.json({ error: error?.message || 'Import non riuscito.' }, { status: 502 });
  }
}
