// Registro e tetti per ogni chiamata esterna a consumo: IA, Tavily, Jina.
// Il controllo avviene prima della chiamata e prenota il posto, cosi due
// richieste parallele non superano il tetto. Costo sempre nullo finche i
// prezzi dei provider non sono verificati: mai prezzi inventati.
export const AI_PRICE_TABLE_VERSION = 'prezzi-non-verificati-2026-12-21';
export type AiRole = 'primario' | 'arbitro' | 'groq_ripiego' | 'estrazione' | 'altro';
export interface AiBudget {
  ok: boolean;
  reason?: string;
  scanCalls: number;
  dayCalls: number;
  globalDayCalls: number;
  ledger: 'ai_calls' | 'memoria';
}

const dayKey = () => new Date().toISOString().slice(0, 10);
function envNum(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
function envCap(name: string): number | null {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Contatori in memoria: freno se ai_calls non risponde e memoria delle
// chiamate gia registrate da questa istanza (mai sommati al DB: si prende
// il massimo, cosi la stessa chiamata non conta due volte).
export type BudgetScope = 'ai' | 'web' | 'benchmark';
const WEB_KIND = 'identity-web-fallback';
export const BENCHMARK_WEB_KIND = 'identity-web-benchmark';
const memUsers = new Map<string, { day: string; dayCalls: number; webDayCalls: number; benchmarkDayCalls: number; scans: Map<string, number> }>();
let memGlobal = { day: dayKey(), calls: 0, webCalls: 0, benchmarkCalls: 0 };
const pending: Array<{ userId: string; scanId: string; at: number; scope: BudgetScope }> = [];

function memUser(userId: string) {
  const d = dayKey();
  let e = memUsers.get(userId);
  if (!e || e.day !== d) {
    e = { day: d, dayCalls: 0, webDayCalls: 0, benchmarkDayCalls: 0, scans: new Map() };
    memUsers.set(userId, e);
  }
  if (memGlobal.day !== d) memGlobal = { day: d, calls: 0, webCalls: 0, benchmarkCalls: 0 };
  return e;
}
function prunePending() {
  const cutoff = Date.now() - 180_000;
  for (let i = pending.length - 1; i >= 0; i--) {
    if (pending[i].at < cutoff) pending.splice(i, 1);
  }
}

export async function checkAiBudget(
  supabase: any,
  userId: string,
  scanId: string,
  opts?: { maxScanCalls?: number; scope?: BudgetScope }
): Promise<AiBudget> {
  // Web fallback (Tavily) e IA generativa hanno tetti separati: un
  // benchmark di ricerca non deve bloccare foto/estrazione, e viceversa.
  // Il tetto web e' piu' alto perche' la ricerca a mano fuori catalogo
  // e' il percorso normale, non l'eccezione (reset giornaliero UTC).
  const scope: BudgetScope = opts?.scope === 'web' || opts?.scope === 'benchmark' ? opts.scope : 'ai';
  const maxScan = Math.max(1, Math.floor(opts?.maxScanCalls ?? 2));
  // Benchmark temporaneo: budget proprio limitato (48/giorno utente e
  // globale = un rerun completo), separato da web produzione e IA.
  const maxUserDay = scope === 'benchmark'
    ? envNum('BENCHMARK_WEB_DAILY_CALL_CAP', 48)
    : scope === 'web' ? envNum('WEB_DAILY_CALL_CAP', 100) : envNum('AI_DAILY_CALL_CAP', 60);
  const maxGlobalDay = scope === 'benchmark'
    ? envNum('BENCHMARK_WEB_GLOBAL_DAILY_CALL_CAP', 48)
    : scope === 'web' ? envNum('WEB_GLOBAL_DAILY_CALL_CAP', 100) : envNum('AI_GLOBAL_DAILY_CALL_CAP', 60);
  prunePending();
  const e = memUser(userId);
  let scanCalls = e.scans.get(scanId) || 0;
  let dayCalls = scope === 'benchmark' ? e.benchmarkDayCalls : scope === 'web' ? e.webDayCalls : e.dayCalls;
  let globalDayCalls = scope === 'benchmark' ? memGlobal.benchmarkCalls : scope === 'web' ? memGlobal.webCalls : memGlobal.calls;
  let ledger: AiBudget['ledger'] = 'memoria';

  if (supabase) {
    try {
      const now = new Date();
      const dayStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
      ).toISOString();
      const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
      const kindFilter = (q: any) => scope === 'benchmark'
        ? q.eq('kind', BENCHMARK_WEB_KIND)
        : scope === 'web' ? q.eq('kind', WEB_KIND) : q.neq('kind', WEB_KIND).neq('kind', BENCHMARK_WEB_KIND);
      const [scan, userDay, globalDay, month] = await Promise.all([
        kindFilter(supabase.from('ai_calls').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('scan_id', scanId)),
        kindFilter(supabase.from('ai_calls').select('estimated_cost', { count: 'exact' }).eq('user_id', userId).gte('created_at', dayStart).limit(500)),
        kindFilter(supabase.from('ai_calls').select('id', { count: 'exact', head: true }).gte('created_at', dayStart)),
        supabase.from('ai_calls').select('estimated_cost').eq('user_id', userId).gte('created_at', monthStart).limit(2000),
      ]);
      if (!scan.error && !userDay.error && !globalDay.error && !month.error) {
        ledger = 'ai_calls';
        scanCalls = Math.max(scanCalls, scan.count || 0);
        dayCalls = Math.max(dayCalls, userDay.count ?? (userDay.data || []).length);
        globalDayCalls = Math.max(globalDayCalls, globalDay.count || 0);
        const sum = (rows: any[]) => rows.reduce((a, r) => a + (Number(r.estimated_cost) || 0), 0);
        const dayCap = envCap('AI_DAILY_COST_CAP');
        const monthCap = envCap('AI_MONTHLY_COST_CAP');
        const base = { scanCalls, dayCalls, globalDayCalls, ledger };
        if (dayCap !== null && sum(userDay.data || []) >= dayCap)
          return { ok: false, reason: 'Tetto costo giornaliero raggiunto.', ...base };
        if (monthCap !== null && sum(month.data || []) >= monthCap)
          return { ok: false, reason: 'Tetto costo mensile raggiunto.', ...base };
      }
    } catch { return { ok: false, reason: 'Registro chiamate non disponibile: tetto non verificabile, chiamata bloccata.', scanCalls, dayCalls, globalDayCalls, ledger }; }
    if (ledger !== 'ai_calls') return { ok: false, reason: 'Registro chiamate non disponibile: tetto non verificabile, chiamata bloccata.', scanCalls, dayCalls, globalDayCalls, ledger };
  }

  const pendingScan = pending.filter((p) => p.userId === userId && p.scanId === scanId && p.scope === scope).length;
  const pendingUser = pending.filter((p) => p.userId === userId && p.scope === scope).length;
  scanCalls += pendingScan;
  dayCalls += pendingUser;
  globalDayCalls += pending.filter((p) => p.scope === scope).length;
  const base = { scanCalls, dayCalls, globalDayCalls, ledger };
  if (scanCalls >= maxScan)
    return { ok: false, reason: 'Tetto di chiamate per questa operazione raggiunto.', ...base };
  if (dayCalls >= maxUserDay)
    return { ok: false, reason: 'Tetto giornaliero di chiamate raggiunto.', ...base };
  if (globalDayCalls >= maxGlobalDay)
    return { ok: false, reason: 'Tetto giornaliero globale di chiamate raggiunto.', ...base };

  pending.push({ userId, scanId, at: Date.now(), scope });
  return { ok: true, ...base };
}

export async function logAiCall(
  supabase: any,
  row: {
    userId?: string | null;
    scanId?: string | null;
    kind: string;
    role?: AiRole;
    reason?: string | null;
    provider: string;
    model: string;
    ms: number;
    ok: boolean;
    error?: string | null;
    inputTokens?: number | null;
    outputTokens?: number | null;
    stateBefore?: string | null;
    stateAfter?: string | null;
    userChoice?: string | null;
  }
): Promise<boolean> {
  prunePending();
  const rowScope: BudgetScope = row.kind === BENCHMARK_WEB_KIND ? 'benchmark' : row.kind === WEB_KIND ? 'web' : 'ai';
  const idx = pending.findIndex((p) => p.userId === row.userId && p.scanId === row.scanId && p.scope === rowScope);
  if (idx >= 0) pending.splice(idx, 1);
  if (row.userId) {
    const e = memUser(row.userId);
    if (row.kind === BENCHMARK_WEB_KIND) { e.benchmarkDayCalls++; memGlobal.benchmarkCalls++; }
    else if (row.kind === WEB_KIND) { e.webDayCalls++; memGlobal.webCalls++; }
    else { e.dayCalls++; memGlobal.calls++; }
    if (row.scanId) e.scans.set(row.scanId, (e.scans.get(row.scanId) || 0) + 1);
  }
  if (!supabase) return false;
  const tokensAvailable = Number.isFinite(row.inputTokens) || Number.isFinite(row.outputTokens);
  const full = {
    user_id: row.userId || null,
    scan_id: row.scanId || null,
    kind: row.kind,
    role: row.role || 'altro',
    reason: row.reason || null,
    provider: row.provider,
    model: row.model,
    latency_ms: row.ms,
    ok: row.ok,
    error: row.error ? row.error.slice(0, 200) : null,
    input_tokens: row.inputTokens ?? null,
    output_tokens: row.outputTokens ?? null,
    tokens_available: tokensAvailable,
    estimated_cost: null,
    price_table_version: AI_PRICE_TABLE_VERSION,
    state_before: row.stateBefore || null,
    state_after: row.stateAfter || null,
    user_choice: row.userChoice || null,
  };
  try {
    const { error } = await supabase.from('ai_calls').insert(full);
    if (!error) return true;
    const basic = {
      user_id: full.user_id,
      kind: full.kind,
      provider: full.provider,
      model: full.model,
      latency_ms: full.latency_ms,
      ok: full.ok,
      error: full.error,
    };
    const retry = await supabase.from('ai_calls').insert(basic);
    return !retry.error;
  } catch {
    return false;
  }
}
