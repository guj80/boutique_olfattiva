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
          'Dimmi il profumo di partenza con Maison e nome, per esempio: simili a "Xerjoff Naxos". Cerco solo nel catalogo reale, senza inventare alternative.',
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
          reply: `Non ho trovato "${seed}" nel catalogo, quindi non propongo alternative inventate. Controlla Maison e nome, o cercalo nello Scanner.`,
        });
      }
      const seedLabel = found.seeds
        .map((r: any) => `${r.brand} ${r.name}${r.concentration ? ` (${r.concentration})` : ''}`)
        .join('; ');
      if (found.results.length === 0) {
        return NextResponse.json({
          reply: `Partendo da ${seedLabel}, nessun profumo del catalogo supera la soglia di somiglianza verificabile. Prova la modalita sorprendente o un altro punto di partenza.`,
        });
      }
      return NextResponse.json({
        reply: `Partendo da ${seedLabel} (${mode === 'sorprendimi' ? 'stessa anima, struttura diversa' : 'vicini'}), questi sono risultati reali dal catalogo con evidenza condivisa dichiarata nel motivo; ordine con penalita' popolarita' e diversita' maison, quindi il primo non e' necessariamente il piu' vicino in assoluto.`,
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
        reply: 'Il catalogo non e raggiungibile in questo momento; non propongo alternative a memoria.',
      });
    }
  }

  return NextResponse.json({
    reply:
      'La chat libera e stata tagliata: niente risposte generate. Per scoprire profumi usa Scout (famiglia e note, solo catalogo), per una scheda usa lo Scanner per nome, link o foto, e qui chiedimi pure "simili a Maison Nome".',
  });
}
