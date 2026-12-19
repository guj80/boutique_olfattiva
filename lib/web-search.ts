// lib/web-search.ts
// Client Tavily con ledger e tetto mensile crediti.
// Regole: search solo mirata (includeDomains obbligatorio a livello di
// chiamante per extract/oracolo; qui il ledger conta ogni credito e a
// budget esaurito restituisce null dichiarando lo stato in tavilyLedgerState).
// Limite dichiarato: contatore in memoria per istanza serverless; il tetto
// e' un freno locale, la contabilita' durevole richiede la tabella ai_calls.

export interface WebSearchResult {
  title: string;
  url: string;
  content: string;
}

export interface WebSearchResponse {
  results: WebSearchResult[];
  contextText: string;
}

interface TavilyLedger {
  month: string;
  credits: number;
  calls: number;
  exhausted: boolean;
}

const globalStore = globalThis as unknown as { __tavilyLedger?: TavilyLedger };

function ledger(): TavilyLedger {
  const month = new Date().toISOString().slice(0, 7);
  if (!globalStore.__tavilyLedger || globalStore.__tavilyLedger.month !== month) {
    globalStore.__tavilyLedger = { month, credits: 0, calls: 0, exhausted: false };
  }
  return globalStore.__tavilyLedger;
}

export function tavilyMonthlyBudget(): number {
  const n = Number(process.env.TAVILY_MONTHLY_BUDGET);
  return Number.isFinite(n) && n > 0 ? n : 800;
}

export function tavilyLedgerState(): {
  month: string;
  creditsUsedLocal: number;
  callsLocal: number;
  monthlyBudget: number;
  exhausted: boolean;
  scope: string;
} {
  const l = ledger();
  const budget = tavilyMonthlyBudget();
  return {
    month: l.month,
    creditsUsedLocal: l.credits,
    callsLocal: l.calls,
    monthlyBudget: budget,
    exhausted: l.exhausted || l.credits >= budget,
    scope: 'istanza serverless (non globale)',
  };
}

function spendCredit(): boolean {
  const l = ledger();
  if (l.credits >= tavilyMonthlyBudget()) {
    l.exhausted = true;
    console.warn('[AtelierLG:Tavily] Budget mensile locale esaurito: chiamata saltata.');
    return false;
  }
  l.credits += 1;
  l.calls += 1;
  return true;
}

export async function tavilySearch(
  query: string,
  opts?: {
    maxResults?: number;
    includeDomains?: string[];
    timeoutMs?: number;
  }
): Promise<WebSearchResponse | null> {
  const apiKey = (process.env.TAVILY_API_KEY || '').trim();
  if (!apiKey || !query.trim()) return null;
  if (!spendCredit()) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts?.timeoutMs ?? 7000);
  try {
    const body: Record<string, unknown> = {
      query: query.trim(),
      search_depth: 'basic',
      max_results: opts?.maxResults ?? 5,
      include_answer: false,
      include_raw_content: false,
    };
    if (opts?.includeDomains && opts.includeDomains.length > 0) {
      body.include_domains = opts.includeDomains;
    }
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`[AtelierLG:Tavily] Search HTTP ${res.status}`);
      if (res.status === 429 || res.status === 432) ledger().exhausted = true;
      return null;
    }
    const json = (await res.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };
    const results: WebSearchResult[] = (json.results || [])
      .filter((r) => Boolean(r?.url && r?.content))
      .map((r) => ({
        title: String(r.title || '').trim(),
        url: String(r.url || '').trim(),
        content: String(r.content || '').trim(),
      }));
    if (results.length === 0) return null;
    const contextText = results
      .map((r, idx) => `[FONTE ${idx + 1}] ${r.title}\nURL: ${r.url}\nCONTENUTO:\n${r.content}`)
      .join('\n\n---\n\n');
    return { results, contextText };
  } catch (err) {
    console.warn(
      `[AtelierLG:Tavily] Search error: ${err instanceof Error ? err.message : String(err)}`
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function tavilyExtract(url: string, timeoutMs = 8000): Promise<string | null> {
  const apiKey = (process.env.TAVILY_API_KEY || '').trim();
  if (!apiKey || !url.trim()) return null;
  if (!spendCredit()) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('https://api.tavily.com/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ urls: [url.trim()], extract_depth: 'basic', format: 'text' }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`[AtelierLG:Tavily] Extract HTTP ${res.status}`);
      if (res.status === 429 || res.status === 432) ledger().exhausted = true;
      return null;
    }
    const json = (await res.json()) as {
      results?: Array<{ raw_content?: string; content?: string }>;
    };
    const text = (json.results?.[0]?.raw_content || json.results?.[0]?.content || '').trim();
    return text.length > 80 ? text.slice(0, 14000) : null;
  } catch (err) {
    console.warn(
      `[AtelierLG:Tavily] Extract error: ${err instanceof Error ? err.message : String(err)}`
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}
