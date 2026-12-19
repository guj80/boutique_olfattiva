// lib/photo-identity.ts
// Identita' prima, scheda dopo. Una chiamata vision a schema stretto:
// legge SOLO il testo sull'etichetta, non genera mai note olfattive.
// Primario gemini-3.5-flash-lite (thinking MINIMAL; temperature/top_p/top_k
// sono ignorati dall'API su quel modello e non vengono inviati).
// Hedge Groq qwen/qwen3.8-27b con immagine allegata davvero come image_url,
// avviato solo se il primario non ha risposto entro hedgeMs o e' incerto.
// Arbitro raro gemini-3.8-flash: solo bassa confidenza o disaccordo.

export interface PhotoIdentity {
  brand_leggibile: string | null;
  nome_leggibile: string | null;
  concentrazione_leggibile: string | null;
  formato_ml_leggibile: number | null;
  testo_letto: string;
  confidenza: number;
}

export interface PhotoAttempt {
  provider: 'gemini' | 'groq';
  model: string;
  ms: number;
  ok: boolean;
  error?: string;
}

export interface PhotoIdentityResult {
  identity: PhotoIdentity | null;
  attempts: PhotoAttempt[];
  latencyMs: number;
  arbiterUsed: boolean;
  hedgeUsed: boolean;
}

export const PHOTO_PRIMARY_MODEL = 'gemini-3.5-flash-lite';
export const PHOTO_ARBITER_MODEL = 'gemini-3.8-flash';
export const PHOTO_HEDGE_MODEL = 'qwen/qwen3.8-27b';

const PROMPT =
  "Leggi SOLO cio che e scritto sull'etichetta del flacone di profumo in foto. " +
  'Non dedurre note, piramide o famiglia. Se un campo non e leggibile, metti null. ' +
  "Se non c'e nessun flacone, tutti i campi null e confidenza 0. " +
  "Rispondi solo con l'oggetto JSON dello schema.";

const GEMINI_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    brand_leggibile: { type: 'STRING', nullable: true },
    nome_leggibile: { type: 'STRING', nullable: true },
    concentrazione_leggibile: { type: 'STRING', nullable: true },
    formato_ml_leggibile: { type: 'NUMBER', nullable: true },
    testo_letto: { type: 'STRING' },
    confidenza: { type: 'NUMBER' },
  },
  required: [
    'brand_leggibile',
    'nome_leggibile',
    'concentrazione_leggibile',
    'formato_ml_leggibile',
    'testo_letto',
    'confidenza',
  ],
};

const GROQ_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    brand_leggibile: { type: ['string', 'null'] },
    nome_leggibile: { type: ['string', 'null'] },
    concentrazione_leggibile: { type: ['string', 'null'] },
    formato_ml_leggibile: { type: ['number', 'null'] },
    testo_letto: { type: 'string' },
    confidenza: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: [
    'brand_leggibile',
    'nome_leggibile',
    'concentrazione_leggibile',
    'formato_ml_leggibile',
    'testo_letto',
    'confidenza',
  ],
  additionalProperties: false,
};

function cleanStr(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim().slice(0, 120);
  return s.length > 0 ? s : null;
}

export function validatePhotoIdentity(raw: unknown): PhotoIdentity | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const confRaw = Number(o.confidenza);
  const formatoRaw = Number(o.formato_ml_leggibile);
  return {
    brand_leggibile: cleanStr(o.brand_leggibile),
    nome_leggibile: cleanStr(o.nome_leggibile),
    concentrazione_leggibile: cleanStr(o.concentrazione_leggibile),
    formato_ml_leggibile:
      o.formato_ml_leggibile !== null &&
      Number.isFinite(formatoRaw) &&
      formatoRaw >= 1 &&
      formatoRaw <= 1000
        ? formatoRaw
        : null,
    testo_letto: typeof o.testo_letto === 'string' ? o.testo_letto.slice(0, 500) : '',
    confidenza: Number.isFinite(confRaw) ? Math.max(0, Math.min(1, confRaw)) : 0,
  };
}

function fold(s: string | null): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function fetchJson(url: string, init: RequestInit, timeoutMs: number): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, timeoutMs));
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 160)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function callPhotoGemini(
  model: string,
  image: { mime: string; data: string },
  timeoutMs: number
): Promise<PhotoIdentity> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('GEMINI_API_KEY mancante');
  const json = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: PROMPT },
              { inline_data: { mime_type: image.mime, data: image.data } },
            ],
          },
        ],
        generationConfig: {
          thinkingConfig: { thinkingLevel: model === PHOTO_PRIMARY_MODEL ? 'MINIMAL' : 'LOW' },
          responseMimeType: 'application/json',
          responseSchema: GEMINI_SCHEMA,
          maxOutputTokens: 512,
        },
      }),
    },
    timeoutMs
  );
  const text = (json?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '')
    .join('');
  const parsed = validatePhotoIdentity(JSON.parse(text));
  if (!parsed) throw new Error('Schema identita non valido');
  return parsed;
}

export async function callPhotoGroq(
  image: { mime: string; data: string },
  timeoutMs: number
): Promise<PhotoIdentity> {
  const apiKey = (process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) throw new Error('GROQ_API_KEY mancante');
  const json = await fetchJson(
    'https://api.groq.com/openai/v1/chat/completions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: PHOTO_HEDGE_MODEL,
        temperature: 0,
        max_completion_tokens: 512,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'identita_flacone', strict: true, schema: GROQ_SCHEMA },
        },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: PROMPT },
              {
                type: 'image_url',
                image_url: { url: `data:${image.mime};base64,${image.data}` },
              },
            ],
          },
        ],
      }),
    },
    timeoutMs
  );
  const content = json?.choices?.[0]?.message?.content;
  const parsed = validatePhotoIdentity(JSON.parse(String(content || '')));
  if (!parsed) throw new Error('Schema identita non valido');
  return parsed;
}

interface Settled {
  identity: PhotoIdentity | null;
  attempt: PhotoAttempt;
}

async function settle(
  provider: 'gemini' | 'groq',
  model: string,
  fn: () => Promise<PhotoIdentity>
): Promise<Settled> {
  const t0 = Date.now();
  try {
    const identity = await fn();
    return { identity, attempt: { provider, model, ms: Date.now() - t0, ok: true } };
  } catch (e: any) {
    return {
      identity: null,
      attempt: {
        provider,
        model,
        ms: Date.now() - t0,
        ok: false,
        error: String(e?.message || e).slice(0, 200),
      },
    };
  }
}

function completeness(id: PhotoIdentity | null): number {
  if (!id) return -1;
  let score = id.confidenza * 100;
  if (id.brand_leggibile) score += 10;
  if (id.nome_leggibile) score += 10;
  if (id.concentrazione_leggibile) score += 3;
  if (id.formato_ml_leggibile !== null) score += 2;
  return score;
}

export async function identifyPhoto(
  image: { mime: string; data: string },
  opts?: { deadlineMs?: number; hedgeMs?: number; perCallMs?: number }
): Promise<PhotoIdentityResult> {
  const t0 = Date.now();
  const deadlineMs = opts?.deadlineMs ?? 14000;
  const hedgeMs = opts?.hedgeMs ?? 1200;
  const perCallMs = opts?.perCallMs ?? 7000;
  const remaining = () => Math.max(500, deadlineMs - (Date.now() - t0));
  const attempts: PhotoAttempt[] = [];

  const primaryPromise = settle('gemini', PHOTO_PRIMARY_MODEL, () =>
    callPhotoGemini(PHOTO_PRIMARY_MODEL, image, Math.min(perCallMs, remaining()))
  );

  // Hedge: parte solo se il primario non ha finito entro hedgeMs.
  const early = await Promise.race([
    primaryPromise,
    new Promise<null>((r) => setTimeout(() => r(null), hedgeMs)),
  ]);

  let settledList: Settled[] = [];
  let hedgeUsed = false;
  if (
    early &&
    early.identity &&
    early.identity.brand_leggibile &&
    early.identity.nome_leggibile &&
    early.identity.confidenza >= 0.75
  ) {
    settledList = [early];
  } else {
    hedgeUsed = true;
    const hedgePromise = settle('groq', PHOTO_HEDGE_MODEL, () =>
      callPhotoGroq(image, Math.min(perCallMs, remaining()))
    );
    settledList = await Promise.all([primaryPromise, hedgePromise]);
  }
  for (const s of settledList) attempts.push(s.attempt);

  const valid = settledList
    .map((s) => s.identity)
    .filter((x): x is PhotoIdentity => Boolean(x))
    .sort((a, b) => completeness(b) - completeness(a));
  let best: PhotoIdentity | null = valid[0] || null;

  const disagree =
    valid.length >= 2 &&
    (fold(valid[0].brand_leggibile) !== fold(valid[1].brand_leggibile) ||
      fold(valid[0].nome_leggibile) !== fold(valid[1].nome_leggibile));
  const lowConfidence = !best || best.confidenza < 0.6 || !best.brand_leggibile || !best.nome_leggibile;

  let arbiterUsed = false;
  if ((disagree || lowConfidence) && remaining() > 1500) {
    arbiterUsed = true;
    const arb = await settle('gemini', PHOTO_ARBITER_MODEL, () =>
      callPhotoGemini(PHOTO_ARBITER_MODEL, image, Math.min(perCallMs, remaining()))
    );
    attempts.push(arb.attempt);
    if (arb.identity && completeness(arb.identity) >= completeness(best)) {
      best = arb.identity;
    }
  }

  return {
    identity: best,
    attempts,
    latencyMs: Date.now() - t0,
    arbiterUsed,
    hedgeUsed,
  };
}
