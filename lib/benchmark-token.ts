// Token TEMPORANEO benchmark ricerca: emesso solo dalla route benchmark
// autenticata e rate-limited, legato a utente+run, scadenza breve.
// Serve a separare il budget web del benchmark dal cap di produzione:
// un flag client da solo sarebbe falsificabile da qualsiasi autenticato.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const BENCHMARK_WEB_BUDGET = 48;
export const BENCHMARK_TOKEN_TTL_MS = 15 * 60 * 1000;

type Payload = { uid: string; run: string; exp: number; budget: number };

function secret(): string {
  return (
    process.env.TAVILY_API_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.CRON_SECRET ||
    process.env.GEMINI_API_KEY ||
    ''
  ).trim();
}
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (body: string, key: string) =>
  createHmac('sha256', key).update(body).digest('base64url');

export function issueBenchmarkToken(userId: string, runId: string, now = Date.now()): string | null {
  const key = secret();
  if (!key || !userId || !runId) return null;
  const payload: Payload = {
    uid: userId,
    run: runId,
    exp: now + BENCHMARK_TOKEN_TTL_MS,
    budget: BENCHMARK_WEB_BUDGET,
  };
  const body = b64(JSON.stringify(payload));
  return `${body}.${sign(body, key)}`;
}

export function verifyBenchmarkToken(
  token: unknown,
  userId: string,
  now = Date.now(),
): { ok: true; runId: string; budget: number } | { ok: false } {
  const key = secret();
  if (!key || typeof token !== 'string') return { ok: false };
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra) return { ok: false };
  const expected = Buffer.from(sign(body, key));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false };
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
    if (
      payload.uid !== userId ||
      typeof payload.run !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(payload.run) ||
      !Number.isFinite(payload.exp) ||
      payload.exp < now ||
      payload.budget !== BENCHMARK_WEB_BUDGET
    ) return { ok: false };
    return { ok: true, runId: payload.run, budget: payload.budget };
  } catch {
    return { ok: false };
  }
}
