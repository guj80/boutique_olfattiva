// Motore IA minimo: due modelli Gemini in sequenza, il secondo solo se il
// primo fallisce. Niente Google Search, niente provider testuali ciechi,
// niente riscritture decorative. Ogni tentativo passa dal controllo tetti
// del chiamante (beforeAttempt) e riporta i token veri del provider.
export type ProviderName = 'gemini';

export interface AIPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}
export type GeminiPart = AIPart;

export interface AiAttempt {
  provider: ProviderName;
  model: string;
  latencyMs: number;
  ok: boolean;
  error?: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface AICallOptions<T = unknown> {
  temperature?: number;
  timeoutMs?: number;
  deadline?: number;
  jsonMode?: boolean;
  responseSchema?: Record<string, unknown>;
  validator?: (data: unknown) => data is T;
  systemInstruction?: string;
  /** Massimo tentativi provider (1 = una sola chiamata, nessun ripiego). */
  maxAttempts?: number;
  /** Controllo tetti prima di ogni tentativo: false ferma tutto. */
  beforeAttempt?: (provider: ProviderName, model: string) => Promise<boolean>;
}

export interface AIResult<T = unknown> {
  text: string;
  data?: T;
  providerUsed: ProviderName;
  modelUsed: string;
  latencyMs: number;
  attempts: AiAttempt[];
}

const CHAIN = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

class ProviderError extends Error {
  constructor(message: string, public readonly retryable = true) {
    super(message);
    this.name = 'ProviderError';
  }
}

function sanitizeJsonString(raw: string): string {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  if (cleaned.startsWith('{') || cleaned.startsWith('[')) return cleaned;
  const obj = cleaned.match(/\{[\s\S]*\}/);
  if (obj) return obj[0];
  const arr = cleaned.match(/\[[\s\S]*\]/);
  if (arr) return arr[0];
  return cleaned;
}

export function extractJsonFromAiText<T = unknown>(text: string): T {
  return JSON.parse(sanitizeJsonString(text)) as T;
}

async function callGemini(
  model: string,
  parts: AIPart[],
  options: AICallOptions,
  timeoutMs: number
): Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new ProviderError('GEMINI_API_KEY mancante', false);

  const generationConfig: Record<string, unknown> = {
    thinkingConfig: { thinkingLevel: model === 'gemini-3.5-flash-lite' ? 'MINIMAL' : 'LOW' },
  };
  if (model !== 'gemini-3.5-flash-lite' && options.temperature !== undefined) {
    generationConfig.temperature = options.temperature;
  }
  if (options.jsonMode) {
    generationConfig.responseMimeType = 'application/json';
    if (options.responseSchema) generationConfig.responseSchema = options.responseSchema;
  }
  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts }],
    generationConfig,
  };
  if (options.systemInstruction) {
    body.system_instruction = { parts: [{ text: options.systemInstruction }] };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify(body),
        signal: controller.signal,
      }
    );
  } catch (err) {
    throw new ProviderError(
      err instanceof Error && err.name === 'AbortError'
        ? `Timeout dopo ${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : 'Errore di rete'
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const retryable = ![400, 401, 403, 404, 429].includes(res.status);
    throw new ProviderError(`Gemini HTTP ${res.status}: ${errText.slice(0, 200)}`, retryable);
  }
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const text = (json.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .filter(Boolean)
    .join('\n');
  if (!text.trim()) throw new ProviderError('Gemini ha restituito una risposta vuota');
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    text,
    inputTokens: num(json.usageMetadata?.promptTokenCount),
    outputTokens: num(json.usageMetadata?.candidatesTokenCount),
  };
}

export async function callAIWithFallback<T = unknown>(
  parts: AIPart[],
  options: AICallOptions<T> = {}
): Promise<AIResult<T>> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const deadline = options.deadline ?? Date.now() + 25000;
  const maxAttempts = Math.max(1, Math.min(CHAIN.length, options.maxAttempts ?? CHAIN.length));
  const attempts: AiAttempt[] = [];
  const errors: string[] = [];

  for (const model of CHAIN.slice(0, maxAttempts)) {
    const remaining = deadline - Date.now();
    if (remaining <= 500) break;
    if (options.beforeAttempt && !(await options.beforeAttempt('gemini', model))) {
      const err = new Error('Tetto chiamate raggiunto prima della chiamata IA.') as Error & {
        attempts?: AiAttempt[];
        budgetBlocked?: boolean;
      };
      err.attempts = attempts;
      err.budgetBlocked = true;
      throw err;
    }
    const start = Date.now();
    try {
      const out = await callGemini(model, parts, options, Math.min(timeoutMs, remaining));
      let data: T | undefined;
      let finalText = out.text;
      if (options.jsonMode || options.validator) {
        const cleaned = sanitizeJsonString(out.text);
        let parsed: unknown;
        try {
          parsed = JSON.parse(cleaned);
        } catch {
          throw new ProviderError('JSON malformato restituito dal modello');
        }
        if (options.validator && !options.validator(parsed)) {
          throw new ProviderError('Validazione schema fallita: risposta scartata');
        }
        data = parsed as T;
        finalText = cleaned;
      }
      const latencyMs = Date.now() - start;
      attempts.push({
        provider: 'gemini',
        model,
        latencyMs,
        ok: true,
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
      });
      return { text: finalText, data, providerUsed: 'gemini', modelUsed: model, latencyMs, attempts };
    } catch (err) {
      const latencyMs = Date.now() - start;
      const message = err instanceof Error ? err.message : String(err);
      attempts.push({
        provider: 'gemini',
        model,
        latencyMs,
        ok: false,
        error: message.slice(0, 200),
        inputTokens: null,
        outputTokens: null,
      });
      errors.push(`gemini/${model}: ${message}`);
      if (err instanceof ProviderError && !err.retryable) break;
    }
  }
  const err = new Error(
    `Chiamata IA fallita. Dettagli: ${errors.slice(-2).join(' | ') || 'deadline superata'}`
  ) as Error & { attempts?: AiAttempt[] };
  err.attempts = attempts;
  throw err;
}

export const callGeminiWithFallback = callAIWithFallback;
