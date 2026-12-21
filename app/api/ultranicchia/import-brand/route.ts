// Import brand chiuso senza fonte: nome brand solo dal catalogo locale,
// link solo da casa nota o rivenditore autorizzato. Senza fonte ci si
// ferma: niente ricerca web aperta, niente Gemini a memoria.
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser } from '@/lib/api-auth';
import { callGeminiWithFallback, extractJsonFromAiText } from '@/lib/gemini-engine';
import { tavilyExtract, hasTavilyKey } from '@/lib/web-search';
import { checkAiBudget, logAiCall } from '@/lib/ai-ledger';
import { classifySourceUrl } from '@/lib/source-policy';

export const runtime = 'nodejs';
export const maxDuration = 30;
export const dynamic = 'force-dynamic';

const MAX_SCAN_CALLS = 2; // una lettura pagina + una chiamata IA

function isHttpUrl(str: string): boolean {
  return /^https?:\/\/[^\s]+$/i.test(str.trim());
}
function fold(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function stripBrandPrefix(nome: string, brand: string): string {
  const cleanName = nome.trim();
  const cleanBrand = brand.trim();
  if (!cleanBrand || isHttpUrl(cleanBrand)) return cleanName;
  const escaped = cleanBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return cleanName.replace(new RegExp(`^${escaped}[\\s\\-–—:]+`, 'i'), '').trim() || cleanName;
}

async function fetchDirectText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return '';
    const html = (await res.text()).slice(0, 700_000);
    const body = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return body.includes('Just a moment...') ? '' : body.slice(0, 8000);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const userId = (auth as any).user?.id || 'utente';

    const { brand } = await req.json();
    const rawInput = typeof brand === 'string' ? brand.trim().slice(0, 2048) : '';
    if (!rawInput) {
      return NextResponse.json({ error: 'Inserisci un brand o un link catalogo.' }, { status: 400 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    const supabase =
      supabaseUrl && supabaseKey
        ? createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } })
        : null;

    // Nome brand: solo catalogo locale, zero chiamate esterne.
    if (!isHttpUrl(rawInput)) {
      if (!supabase) {
        return NextResponse.json({ error: 'Catalogo non disponibile.' }, { status: 503 });
      }
      const res = await supabase
        .from('perfumes')
        .select('name, concentration')
        .ilike('brand', `%${rawInput}%`)
        .limit(80);
      const candidates = (res.data || [])
        .filter((r: any) => typeof r?.name === 'string' && r.name.trim().length > 1)
        .map((r: any) => ({
          nome: stripBrandPrefix(r.name, rawInput),
          concentrazione: r.concentration ? String(r.concentration).trim() : null,
        }));
      const seen = new Set<string>();
      const merged = candidates.filter((c) => {
        const key = `${c.nome.toLowerCase()}::${(c.concentrazione || '').toLowerCase()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (merged.length === 0) {
        return NextResponse.json(
          {
            error: `Nessuna creazione in catalogo per "${rawInput}". Senza fonte ci fermiamo: incolla il link catalogo della casa o di un rivenditore autorizzato.`,
            candidates: [],
          },
          { status: 404 }
        );
      }
      return NextResponse.json({ brand: rawInput, candidates: merged, fonte: 'catalogo' });
    }

    // Link: solo fonte ammessa.
    const source = classifySourceUrl(rawInput);
    if (!source.ok) {
      return NextResponse.json({ error: source.reason, candidates: [] }, { status: 422 });
    }
    const scanId = crypto.randomUUID();

    // Lettura diretta prima; Tavily solo se la diretta non basta.
    let webContext = await fetchDirectText(rawInput);
    if (webContext.length <= 200 && hasTavilyKey()) {
      const budget = await checkAiBudget(supabase, userId, scanId, { maxScanCalls: MAX_SCAN_CALLS });
      if (!budget.ok) {
        return NextResponse.json({ error: budget.reason, candidates: [] }, { status: 429 });
      }
      const t0 = Date.now();
      const extracted = await tavilyExtract(rawInput, 7000).catch(() => null);
      await logAiCall(supabase, {
        userId, scanId, kind: 'import-extract', role: 'altro',
        reason: 'lettura diretta insufficiente', provider: 'tavily', model: 'extract',
        ms: Date.now() - t0, ok: Boolean(extracted),
        error: extracted ? null : 'lettura pagina fallita',
      });
      webContext = extracted?.trim() || '';
    }
    if (webContext.length <= 200) {
      return NextResponse.json(
        {
          error: 'Pagina non leggibile da questa fonte. Senza fonte ci fermiamo: prova il link catalogo della casa.',
          candidates: [],
        },
        { status: 422 }
      );
    }

    const prompt = `Sei un catalogatore di profumeria di nicchia.
Analizza questa pagina (${source.sourceType === 'casa' ? 'sito della casa' : 'rivenditore autorizzato'}) ed estrai:
1. Il nome esatto del brand ("brand")${source.brand ? `, che deve essere "${source.brand}"` : ''}.
2. L'elenco delle fragranze di quel brand presenti nella pagina ("profumi").

Testo della pagina:
---
${webContext.slice(0, 6500)}
---

REGOLE:
- Non inventare nulla e ignora prodotti di altri brand.
- Nel campo "nome" metti solo il nome della creazione, scritto come nella pagina.
- In "concentrazione" metti la concentrazione solo se scritta, altrimenti null.
- Rispondi SOLO con JSON valido:
{"brand": "Nome Brand", "profumi": [{"nome": "Creazione", "concentrazione": "Extrait de Parfum"}]}`;

    let budgetReason = '';
    let parsed: any;
    try {
      const aiResult = await callGeminiWithFallback([{ text: prompt }], {
        temperature: 0.1,
        jsonMode: true,
        timeoutMs: 8000,
        maxAttempts: 1,
        beforeAttempt: async () => {
          const b = await checkAiBudget(supabase, userId, scanId, { maxScanCalls: MAX_SCAN_CALLS });
          budgetReason = b.reason || '';
          return b.ok;
        },
      });
      for (const a of aiResult.attempts) {
        await logAiCall(supabase, {
          userId, scanId, kind: 'import-brand', role: 'estrazione',
          reason: 'elenco da fonte ammessa', provider: a.provider, model: a.model,
          ms: a.latencyMs, ok: a.ok, error: a.error || null,
          inputTokens: a.inputTokens, outputTokens: a.outputTokens,
        });
      }
      parsed = extractJsonFromAiText(aiResult.text);
    } catch (err: any) {
      for (const a of err?.attempts || []) {
        await logAiCall(supabase, {
          userId, scanId, kind: 'import-brand', role: 'estrazione',
          reason: 'elenco da fonte ammessa', provider: a.provider, model: a.model,
          ms: a.latencyMs, ok: a.ok, error: a.error || null,
          inputTokens: a.inputTokens, outputTokens: a.outputTokens,
        });
      }
      if (err?.budgetBlocked) {
        return NextResponse.json({ error: budgetReason || 'Tetto chiamate raggiunto.', candidates: [] }, { status: 429 });
      }
      return NextResponse.json({ error: 'Estrazione dalla fonte fallita. Riprova.', candidates: [] }, { status: 502 });
    }

    const resolvedBrand =
      source.brand ||
      (typeof parsed?.brand === 'string' && parsed.brand.trim() ? parsed.brand.trim() : '');
    const rawList: any[] = Array.isArray(parsed?.profumi) ? parsed.profumi : [];
    // Ogni nome deve comparire davvero nel testo fonte: il resto si scarta.
    const sourceFold = fold(webContext);
    const seen = new Set<string>();
    const merged: Array<{ nome: string; concentrazione: string | null }> = [];
    for (const item of rawList) {
      if (!item || typeof item.nome !== 'string') continue;
      const nome = stripBrandPrefix(item.nome, resolvedBrand);
      if (nome.length < 2 || !sourceFold.includes(fold(nome))) continue;
      const conc =
        typeof item.concentrazione === 'string' && item.concentrazione.trim()
          ? item.concentrazione.trim()
          : null;
      const key = `${nome.toLowerCase()}::${(conc || '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ nome, concentrazione: conc });
    }
    if (!resolvedBrand || merged.length === 0) {
      return NextResponse.json(
        { error: 'Nessun profumo leggibile da questa fonte.', candidates: [] },
        { status: 404 }
      );
    }
    return NextResponse.json({
      brand: resolvedBrand,
      candidates: merged,
      fonte: source.sourceType === 'casa' ? 'sito_casa' : 'rivenditore_autorizzato',
    });
  } catch (error: any) {
    console.error('[AtelierLG:ImportBrand]', error);
    return NextResponse.json(
      { error: 'Errore durante la ricerca. Prova a incollare il link diretto del brand.' },
      { status: 500 }
    );
  }
}
