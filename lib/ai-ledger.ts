// lib/ai-ledger.ts
// Tetti foto (30/ora, 120/giorno per utente) e registro chiamate ai_calls.
// Limite dichiarato: il contatore e' in memoria per istanza serverless,
// quindi e' un freno, non una garanzia globale. Il registro durevole e'
// la tabella ai_calls (migrazione versionata); se la tabella non esiste
// ancora nel database, l'inserimento fallisce in silenzio e viene dichiarato
// nel campo ledger della risposta, senza bloccare il flusso.

interface WindowEntry {
  hourStart: number;
  hourCount: number;
  dayStart: number;
  dayCount: number;
}

const globalStore = globalThis as unknown as {
  __photoRate?: Map<string, WindowEntry>;
};

function store(): Map<string, WindowEntry> {
  if (!globalStore.__photoRate) globalStore.__photoRate = new Map();
  return globalStore.__photoRate;
}

export function checkPhotoRate(userId: string): {
  ok: boolean;
  hourCount: number;
  dayCount: number;
  hourLimit: number;
  dayLimit: number;
} {
  const hourLimit = 30;
  const dayLimit = 120;
  const now = Date.now();
  const map = store();
  let entry = map.get(userId);
  if (!entry) {
    entry = { hourStart: now, hourCount: 0, dayStart: now, dayCount: 0 };
    map.set(userId, entry);
  }
  if (now - entry.hourStart >= 3600_000) {
    entry.hourStart = now;
    entry.hourCount = 0;
  }
  if (now - entry.dayStart >= 86400_000) {
    entry.dayStart = now;
    entry.dayCount = 0;
  }
  const ok = entry.hourCount < hourLimit && entry.dayCount < dayLimit;
  if (ok) {
    entry.hourCount += 1;
    entry.dayCount += 1;
  }
  return { ok, hourCount: entry.hourCount, dayCount: entry.dayCount, hourLimit, dayLimit };
}

export async function logAiCall(
  supabase: any,
  row: {
    userId?: string | null;
    kind: string;
    provider: string;
    model: string;
    ms: number;
    ok: boolean;
    error?: string | null;
  }
): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { error } = await supabase.from('ai_calls').insert({
      user_id: row.userId || null,
      kind: row.kind,
      provider: row.provider,
      model: row.model,
      latency_ms: row.ms,
      ok: row.ok,
      error: row.error ? row.error.slice(0, 200) : null,
    });
    return !error;
  } catch {
    return false;
  }
}
