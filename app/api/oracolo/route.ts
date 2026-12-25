import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { findSimilar, type SimiliMode } from '@/lib/simili-engine';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Oracolo chat tagliato: nessuna chiamata IA, nessuna ricerca web.
// L'intento utile resta deterministico: profumi simili dal catalogo reale
// (simili-engine) e rinvio a Scout/Scanner per il resto.
const SIMILI_PATTERN =
  /(simil|alternativ|piace|stesso (stile|genere|tipo)|come .{2,40} ma |più strani|piu strani|sorprendimi|più vicini|piu vicini|insolit|non banal)/i;

function extractSeed(message: string): string | null {
  const quoted = message.match(/["«]([^"»]{3,70})["»]/);
  if (quoted) return quoted[1].trim();
  const patterns = [
    /simil\w*\s+(?:a|ad|al|alla|allo|ai|agli|alle|di)?\s*\s+(.+)$/i,
    /alternativ\w*\s+(?:a|ad|di)\s+(.+)$/i,
    /mi piace\s+(.+?)(?:,|;|\?|$)/i,
    /come\s+(.+?)\s+ma\b/i,
  ];
  for (const re of patterns) {
    const m = message.match(re);
    if (m && m[1]) {
      const seed = m[1].replace(/[?.!]+$/, '').trim().slice(0, 70);
      if (seed.length >= 3) return seed;
    }
  }
  return null;
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth.error) return auth.error;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Richiesta non valida.' }, { status: 400 });
  }
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const lastUser = [...messages].reverse().find((m: any) => m?.role === 'user');
  const message = typeof lastUser?.content === 'string' ? lastUser.content.trim().slice(0, 1000) : '';
  if (!message) return NextResponse.json({ error: 'Messaggio vuoto.' }, { status: 400 });

  // Contesto client ignorato: posseduti letti lato server con sessione utente.
  let owned: string[] = [];
  try {
    const userClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || '', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${(auth as any).token}` } },
    });
    const { data } = await userClient.from('profumi').select('brand,nome').order('brand').range(0,1999);
    owned = (data || []).map((r:any)=>`${r.brand} ${r.nome}`);
  } catch {}

  if (SIMILI_PATTERN.test(message) && !/non mi piace|non piace|odio|detesto/i.test(message)) {
    const seed = extractSeed(message) || (()=>{ const prev=[...messages].reverse().filter((m:any)=>m?.role==='user').slice(1); for(const m of prev){ const s=typeof m?.content==='string'?extractSeed(m.content):null; if(s) return s; } return null; })();
    if (!seed) {
      return NextResponse.json({
        reply:
          'Scrivi maison e nome. Es. simili a "Xerjoff Naxos".',
      });
    }
    const mode: SimiliMode = /(stran|sorprend|insolit|non banal|divers)/i.test(message)
      ? 'sorprendimi'
      : 'vicino';
    try {
      const catalog = supabaseUserClient(auth.token!);
      const found = await findSimilar(catalog, [seed], { mode, limit: 5, ownedItems: owned });
      if (found.seeds.length === 0) {
        return NextResponse.json({
          reply: `"${seed}" non trovato. Controlla maison e nome.`,
        });
      }
      const seedLabel = found.seeds
        .map((r: any) => `${r.brand} ${r.name}${r.concentration ? ` (${r.concentration})` : ''}`)
        .join('; ');
      if (found.results.length === 0) {
        return NextResponse.json({
          reply: `Nessun simile per ${seedLabel}. Prova un altro profumo.`,
        });
      }
      return NextResponse.json({
        reply: `Simili a ${seedLabel}:`,
        simili: found.results.map((r: any) => ({
          brand: r.brand,
          nome: r.nome,
          concentrazione: r.concentrazione,
          anno: r.anno,
          naso: r.naso,
          url: r.url,
          famiglia_raw: r.famiglia_raw,
          note_testa: r.note_testa,
          note_cuore: r.note_cuore,
          note_fondo: r.note_fondo,
          motivo: r.motivo,
        })),
        similiMeta: { seeds: [seedLabel], mode },
      });
    } catch {
      return NextResponse.json({
        reply: 'Non riesco a cercare ora. Riprova.',
      });
    }
  }

  return NextResponse.json({
    reply:
      'Chiedimi "simili a Maison Nome".',
  });
}
