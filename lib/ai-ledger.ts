// Riserva atomica e registro per ogni chiamata esterna a consumo.
//
// Prima della chiamata: UNA rpc reserve_boutique_cap (migrazione
// 20261225143000_caps_atomici, NON ancora applicata) che in una sola
// transazione DB conta e prenota: web 100/giorno e IA 60/giorno, per
// utente e globali, finestra 01:00-01:00 Europe/Rome, piu' tetto per
// operazione (scan) per scope. I caps vivono nella funzione DB, non qui
// e non in env: nessun override puo' alzarli dal codice.
//
// Fail-closed ovunque: client assente, utente/scan non UUID, rpc in
// errore/timeout, risposta malformata, migrazione non applicata =
// chiamata bloccata e stato "sconosciuto" a monte, mai "assente".
// Niente contatori in memoria: tra istanze serverless non contano nulla.
//
// La riserva non si rimborsa: fallimento/timeout/log mancante consumano
// quota comunque (il provider puo' averla consumata). Dopo la chiamata
// logAiCall scrive l'audit in ai_calls e chiude la riserva; se l'audit
// fallisce la quota resta consumata lo stesso.
//
// Scope: 'web' = Tavily/Jina a consumo, 'ai' = IA generativa
// (Gemini/Groq). I fetch diretti di pagine dichiarate non passano di
// qui (limite dichiarato in docs/caps-atomici.md).
// Costo sempre null finche' i prezzi provider non sono verificati.
export const AI_PRICE_TABLE_VERSION = 'prezzi-non-verificati-2026-12-21';
export const WEB_DAILY_CAP = 100;
export const AI_DAILY_CAP = 60;
export type AiRole = 'primario' | 'arbitro' | 'groq_ripiego' | 'estrazione' | 'altro';
export type BudgetScope = 'ai' | 'web';
export interface AiBudget {
  ok: boolean;
  reason?: string;
  reasonCode?: string;
  /** Conteggi PRIMA di questa riserva, dalla stessa transazione. */
  scanCalls: number;
  dayCalls: number;
  globalDayCalls: number;
  ledger: 'caps_db';
  reservationId?: string;
  windowStart?: string;
  windowEnd?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RPC_TIMEOUT_MS = 5000;
const BLOCKED = 'Registro tetti non disponibile: tetto non verificabile, chiamata bloccata.';

function blocked(reason: string, reasonCode: string): AiBudget {
  return { ok: false, reason, reasonCode, scanCalls: 0, dayCalls: 0, globalDayCalls: 0, ledger: 'caps_db' };
}

/** Tetto costo env: assente = nessun tetto; presente ma invalido = blocco. */
function envCostCap(name: string): { value: number | null; invalid: boolean } {
  const raw = (process.env[name] || '').trim();
  if (!raw) return { value: null, invalid: false };
  const n = Number(raw);
  return Number.isFinite(n) && n > 0
    ? { value: n, invalid: false }
    : { value: null, invalid: true };
}

async function rpcWithTimeout(supabase: any, fn: string, args: Record<string, unknown>) {
  // Timeout = blocco, ma la riserva puo' comunque essere committata lato
  // DB dopo: quota consumata senza chiamata, direzione sicura.
  return Promise.race([
    supabase.rpc(fn, args),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('rpc timeout')), RPC_TIMEOUT_MS)),
  ]) as Promise<{ data: any; error: any }>;
}

export async function checkAiBudget(
  supabase: any,
  userId: string,
  scanId: string,
  opts?: { maxScanCalls?: number; scope?: BudgetScope; kind?: string; provider?: string }
): Promise<AiBudget> {
  const scope: BudgetScope = opts?.scope === 'web' ? 'web' : 'ai';
  const maxScan = opts?.maxScanCalls ?? 2;
  if (!supabase || typeof supabase.rpc !== 'function')
    return blocked(BLOCKED, 'ledger_unavailable');
  if (!UUID_RE.test(userId || '') || !UUID_RE.test(scanId || ''))
    return blocked('Identita non verificabile: chiamata bloccata.', 'invalid_identity');
  if (!Number.isInteger(maxScan) || maxScan < 1 || maxScan > 10)
    return blocked('Tetto per operazione non valido: chiamata bloccata.', 'invalid');
  const dayCost = envCostCap('AI_DAILY_COST_CAP');
  const monthCost = envCostCap('AI_MONTHLY_COST_CAP');
  if (dayCost.invalid || monthCost.invalid)
    return blocked('Configurazione tetti costo non valida: chiamata bloccata.', 'invalid_config');

  let data: any;
  try {
    const res = await rpcWithTimeout(supabase, 'reserve_boutique_cap', {
      p_scope: scope,
      p_scan_id: scanId,
      p_max_scan_calls: maxScan,
      p_kind: opts?.kind || null,
      p_provider: opts?.provider || null,
      p_day_cost_cap: scope === 'ai' ? dayCost.value : null,
      p_month_cost_cap: scope === 'ai' ? monthCost.value : null,
    });
    if (res.error) return blocked(BLOCKED, 'ledger_unavailable');
    data = res.data;
  } catch {
    return blocked(BLOCKED, 'ledger_unavailable');
  }

  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const scanCalls = num(data?.scan_calls);
  const dayCalls = num(data?.day_calls);
  const globalDayCalls = num(data?.global_day_calls);
  if (!data || typeof data.ok !== 'boolean'
      || scanCalls === null || dayCalls === null || globalDayCalls === null)
    return blocked(BLOCKED, 'ledger_unavailable');
  const base = {
    scanCalls, dayCalls, globalDayCalls, ledger: 'caps_db' as const,
    windowStart: typeof data.window_start === 'string' ? data.window_start : undefined,
    windowEnd: typeof data.window_end === 'string' ? data.window_end : undefined,
  };
  if (!data.ok) {
    return {
      ok: false,
      reason: typeof data.reason === 'string' && data.reason ? data.reason : BLOCKED,
      reasonCode: typeof data.reason_code === 'string' ? data.reason_code : 'blocked',
      ...base,
    };
  }
  if (!UUID_RE.test(data.reservation_id || ''))
    return blocked(BLOCKED, 'ledger_unavailable');
  return { ok: true, reservationId: data.reservation_id, ...base };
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
    reservationId?: string | null;
  }
): Promise<boolean> {
  if (!supabase) return false;
  const tokensAvailable = Number.isFinite(row.inputTokens) || Number.isFinite(row.outputTokens);
  let logged = false;
  try {
    const { error } = await supabase.from('ai_calls').insert({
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
    });
    logged = !error;
  } catch {
    logged = false;
  }
  // Chiusura audit best-effort: non libera quota in nessun caso.
  if (row.reservationId && UUID_RE.test(row.reservationId)
      && typeof supabase.rpc === 'function') {
    try {
      await rpcWithTimeout(supabase, 'complete_boutique_cap', {
        p_reservation_id: row.reservationId,
      });
    } catch { /* quota gia' consumata: nulla da recuperare */ }
  }
  return logged;
}
