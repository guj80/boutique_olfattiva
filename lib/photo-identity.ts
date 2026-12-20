// lib/photo-identity.ts
// Identita' prima, scheda dopo. Una chiamata vision a schema stretto:
// legge SOLO il testo sull'etichetta, non genera mai note olfattive.
// Primario gemini-3.5-flash-lite (thinking MINIMAL; temperature/top_p/top_k
// sono ignorati dall'API su quel modello e non vengono inviati).
// Groq solo ripiego tecnico se Gemini fallisce. Arbitro raro e mirato:
// distingue grafie candidate precise, mai decide per confidenza.

export interface PhotoIdentity {
  brand_leggibile: string | null;
  nome_leggibile: string | null;
  concentrazione_leggibile: string | null;
  formato_ml_leggibile: number | null;
  testo_letto: string;
  confidenza: number;
}

export interface PhotoAttempt {
  provider: 'gemini' | 'groq'; model: string; ms: number; ok: boolean; error?: string;
  role: 'primario' | 'arbitro' | 'groq_ripiego'; reason: string;
  inputTokens: number | null; outputTokens: number | null;
}

export interface PhotoIdentityResult {
  identity: PhotoIdentity | null;
  attempts: PhotoAttempt[];
  latencyMs: number;
  arbiterUsed: boolean;
  hedgeUsed: boolean; // compatibilita: ora significa ripiego Groq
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
): Promise<{identity:PhotoIdentity;inputTokens:number|null;outputTokens:number|null}> {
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
  return {identity:parsed,inputTokens:Number.isFinite(json?.usageMetadata?.promptTokenCount)?json.usageMetadata.promptTokenCount:null,outputTokens:Number.isFinite(json?.usageMetadata?.candidatesTokenCount)?json.usageMetadata.candidatesTokenCount:null};
}

export async function callPhotoGroq(
  image: { mime: string; data: string },
  timeoutMs: number
): Promise<{identity:PhotoIdentity;inputTokens:number|null;outputTokens:number|null}> {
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
  return {identity:parsed,inputTokens:Number.isFinite(json?.usage?.prompt_tokens)?json.usage.prompt_tokens:null,outputTokens:Number.isFinite(json?.usage?.completion_tokens)?json.usage.completion_tokens:null};
}

interface Settled { identity: PhotoIdentity | null; attempt: PhotoAttempt; }
async function settle(provider:'gemini'|'groq',model:string,role:PhotoAttempt['role'],reason:string,fn:()=>Promise<{identity:PhotoIdentity;inputTokens:number|null;outputTokens:number|null}>):Promise<Settled>{
  const t0=Date.now();
  try{const r=await fn();return{identity:r.identity,attempt:{provider,model,ms:Date.now()-t0,ok:true,role,reason,inputTokens:r.inputTokens,outputTokens:r.outputTokens}};}
  catch(e:any){return{identity:null,attempt:{provider,model,ms:Date.now()-t0,ok:false,error:String(e?.message||e).slice(0,200),role,reason,inputTokens:null,outputTokens:null}};}
}
export async function identifyPhoto(image:{mime:string;data:string},opts?:{deadlineMs?:number;perCallMs?:number;beforeCall?:(role:PhotoAttempt['role'])=>Promise<boolean>}):Promise<PhotoIdentityResult>{
  const t0=Date.now(), deadlineMs=opts?.deadlineMs??14000, perCallMs=opts?.perCallMs??7000;
  const remaining=()=>Math.max(500,deadlineMs-(Date.now()-t0)); const attempts:PhotoAttempt[]=[];
  if(opts?.beforeCall&&!(await opts.beforeCall('primario'))) return{identity:null,attempts,latencyMs:Date.now()-t0,arbiterUsed:false,hedgeUsed:false};
  const primary=await settle('gemini',PHOTO_PRIMARY_MODEL,'primario','lettura etichetta',()=>callPhotoGemini(PHOTO_PRIMARY_MODEL,image,Math.min(perCallMs,remaining())));
  attempts.push(primary.attempt);
  if(primary.identity) return{identity:primary.identity,attempts,latencyMs:Date.now()-t0,arbiterUsed:false,hedgeUsed:false};
  if(opts?.beforeCall&&!(await opts.beforeCall('groq_ripiego'))) return{identity:null,attempts,latencyMs:Date.now()-t0,arbiterUsed:false,hedgeUsed:false};
  const fallback=await settle('groq',PHOTO_HEDGE_MODEL,'groq_ripiego','primario fallito',()=>callPhotoGroq(image,Math.min(perCallMs,remaining())));
  attempts.push(fallback.attempt);
  return{identity:fallback.identity,attempts,latencyMs:Date.now()-t0,arbiterUsed:false,hedgeUsed:true};
}
export async function arbitratePhotoSpelling(image:{mime:string;data:string},hypotheses:string[],timeoutMs=7000):Promise<{choice:string|null;attempt:PhotoAttempt}>{
  const clean=Array.from(new Set(hypotheses.map(x=>x.trim()).filter(Boolean))).slice(0,3);
  const t0=Date.now();
  try{
    const apiKey=(process.env.GEMINI_API_KEY||'').trim(); if(!apiKey) throw new Error('GEMINI_API_KEY mancante');
    const prompt=`Guarda solo l'etichetta. Quale grafia si legge esattamente tra: ${clean.map((x,i)=>`${i+1}. ${x}`).join(' | ')}? Rispondi solo con il numero, oppure 0 se non si distingue.`;
    const json=await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(PHOTO_ARBITER_MODEL)}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':apiKey},body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt},{inline_data:{mime_type:image.mime,data:image.data}}]}],generationConfig:{thinkingConfig:{thinkingLevel:'LOW'},maxOutputTokens:16}})},timeoutMs);
    const text=(json?.candidates?.[0]?.content?.parts||[]).map((p:any)=>p?.text||'').join('').trim();
    const n=Number(text.match(/[0-3]/)?.[0]||0);
    return{choice:n>=1&&n<=clean.length?clean[n-1]:null,attempt:{provider:'gemini',model:PHOTO_ARBITER_MODEL,ms:Date.now()-t0,ok:true,role:'arbitro',reason:'grafie candidate plausibili',inputTokens:Number.isFinite(json?.usageMetadata?.promptTokenCount)?json.usageMetadata.promptTokenCount:null,outputTokens:Number.isFinite(json?.usageMetadata?.candidatesTokenCount)?json.usageMetadata.candidatesTokenCount:null}};
  }catch(e:any){return{choice:null,attempt:{provider:'gemini',model:PHOTO_ARBITER_MODEL,ms:Date.now()-t0,ok:false,error:String(e?.message||e).slice(0,200),role:'arbitro',reason:'grafie candidate plausibili',inputTokens:null,outputTokens:null}};}
}
