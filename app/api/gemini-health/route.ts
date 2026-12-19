import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser } from '@/lib/api-auth';
import { tavilyLedgerState } from '@/lib/web-search';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Health senza consumare IA: solo presenza variabili (mai valori),
// conteggio catalogo Supabase e stato ledger Tavily locale.
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth.error) return auth.error;

  const supaUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supaKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  let supabaseTest: Record<string, unknown> = { ok: false, error: 'configurazione mancante' };
  if (supaUrl && supaKey) {
    try {
      const supabase = createClient(supaUrl, supaKey, { auth: { persistSession: false } });
      const cat = await supabase.from('perfumes').select('*', { count: 'exact', head: true });
      supabaseTest = {
        ok: !cat.error,
        tabella_perfumes_catalogo: cat.count,
        error: cat.error?.message || null,
      };
    } catch (e: any) {
      supabaseTest = { ok: false, error: String(e?.message || e).slice(0, 200) };
    }
  }

  return NextResponse.json({
    timestamp: new Date().toISOString(),
    aiConsumata: false,
    envCheck: {
      hasGeminiKey: Boolean((process.env.GEMINI_API_KEY || '').trim()),
      hasGroqKey: Boolean((process.env.GROQ_API_KEY || '').trim()),
      hasTavilyKey: Boolean((process.env.TAVILY_API_KEY || '').trim()),
      hasSupabaseUrl: Boolean(supaUrl),
      hasSupabaseKey: Boolean(supaKey),
      usesServiceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      misuraTokenImpostato: Boolean((process.env.MISURA_TOKEN || '').trim()),
    },
    modelliFoto: {
      primario: 'gemini-3.5-flash-lite',
      hedge: 'qwen/qwen3.8-27b (Groq, immagine allegata)',
      arbitro: 'gemini-3.8-flash (solo bassa confidenza/disaccordo)',
    },
    tavily: tavilyLedgerState(),
    supabaseTest,
  });
}
