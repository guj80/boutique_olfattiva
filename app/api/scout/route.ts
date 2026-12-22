import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser , supabaseUserClient} from '@/lib/api-auth';
import { getNoteSearchVariants, formatPerfumeNote } from '@/lib/dictionary';
import { extractCanonicalFamilies, normalizeFamily, PURE_FAMILIES } from '@/lib/families';
import { makeScoutPairKey, type ScoutCategory, type ScoutProposal } from '@/lib/scout-logic'; import { assessPerfumeSheet, isEligibleForSuggestion } from '@/lib/catalogo-qualita';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Scout deterministico: selezione e motivi solo da catalogo/archivio,
// nessuna chiamata IA. Campo assente = null, mai default inventati
// (concentrazione e famiglia non vengono presunte).
const DESIGNER_BRANDS = new Set([
  'dior', 'christian dior', 'chanel', 'guerlain', 'hermes', 'tom ford',
  'yves saint laurent', 'ysl', 'giorgio armani', 'armani', 'prada', 'valentino',
  'givenchy', 'cartier', 'bulgari', 'bvlgari', 'versace', 'gucci', 'burberry',
  'loewe', 'celine', 'louis vuitton', 'maison margiela', 'jean paul gaultier',
  'paco rabanne', 'carolina herrera', 'hugo boss', 'calvin klein', 'kenzo',
  'narciso rodriguez', 'mugler', 'lancome', 'acqua di parma', 'jo malone',
  'jo malone london', 'lalique', 'montblanc', 'azzaro', 'chloe', 'coach',
]);
const ARTISTIC_BRANDS = new Set([
  'serge lutens', 'diptyque', 'frederic malle', 'byredo', 'le labo',
  'l artisan parfumeur', 'aesop', 'etat libre d orange', 'histoires de parfums',
  'penhaligon s', 'miller harris', 'goutal', 'vilhelm parfumerie',
  'juliette has a gun', 'escentric molecules', 'comme des garcons', 'nobile 1942',
  'profumum roma', 'santa maria novella', 'lorenzo villoresi', 'carthusia',
  'laboratorio olfattivo', 'masque milano', 'mendittorosa', 'heeley',
  'papillon artisan perfumes', 'zoologist', 'imaginary authors', 'kerosene',
  'slumberhouse', 'filippo sorcinelli', 'orto parisi', 'nasomatto',
  'francesca bianchi', 'meo fusciuni', 'bogue', 'baruti',
]);
const FAMILY_TO_ACCORDS: Record<string, string[]> = {
  Agrumata: ['citrus'],
  Aromatica: ['aromatic', 'herbal', 'lavender', 'fougere'],
  Marina: ['marine', 'aquatic', 'ozonic', 'salty'],
  Floreale: ['floral', 'white floral', 'rose', 'iris', 'powdery'],
  Fruttata: ['fruity', 'tropical', 'cherry', 'berry'],
  Verde: ['green', 'earthy', 'mossy', 'chypre'],
  Speziata: ['warm spicy', 'fresh spicy', 'spicy', 'cinnamon'],
  Legnosa: ['woody', 'oud', 'sandalwood', 'cedar', 'patchouli'],
  Ambrata: ['amber', 'balsamic', 'resinous', 'incense'],
  Gourmand: ['sweet', 'vanilla', 'caramel', 'chocolate', 'honey', 'coffee'],
  Cuoiata: ['leather', 'animalic', 'tobacco'],
  Muschiata: ['musky', 'soapy', 'clean'],
};

function brandKey(brand?: string | null): string {
  return (brand || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9&'\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function classifyBrand(brand?: string | null): 'Designer' | 'Nicchia' | 'Artistico' {
  const b = brandKey(brand);
  if (!b) return 'Nicchia';
  if (ARTISTIC_BRANDS.has(b)) return 'Artistico';
  if (DESIGNER_BRANDS.has(b)) return 'Designer';
  for (const d of Array.from(DESIGNER_BRANDS)) if (b.startsWith(`${d} `)) return 'Designer';
  for (const a of Array.from(ARTISTIC_BRANDS)) if (b.includes(a)) return 'Artistico';
  return 'Nicchia';
}
function shuffle<T>(items: T[]): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function sanitizeToken(token: string): string {
  return token
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim();
}
function noteGroups(rawNotes: string[]): string[][] {
  return rawNotes
    .map((raw) =>
      Array.from(new Set([raw, ...getNoteSearchVariants(raw)].map(sanitizeToken).filter((v) => v.length >= 2))).slice(0, 6)
    )
    .filter((g) => g.length > 0);
}
function matchesAll(haystack: string, groups: string[][]): boolean {
  const lower = haystack.toLowerCase();
  return groups.every((variants) => variants.some((v) => lower.includes(v)));
}
function matchesAny(haystack: string, groups: string[][]): boolean {
  const lower = haystack.toLowerCase();
  return groups.some((variants) => variants.some((v) => lower.includes(v)));
}
function motivoPiramide(nome: string, testa: string | null, cuore: string | null, fondo: string | null): string {
  const parts = [
    testa ? `testa ${testa}` : null,
    cuore ? `cuore ${cuore}` : null,
    fondo ? `fondo ${fondo}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `${nome}: ${parts.join('; ')}.` : `${nome}: note non dichiarate nel catalogo.`;
}

export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth.error) return auth.error;
  try {
    const body = await req.json();
    const mode = body.mode === 'ultranicchia' ? 'ultranicchia' : 'trittico';
    const requestedFamily = typeof body.scoutFamily === 'string' ? body.scoutFamily : 'Qualsiasi';
    const lastFamily = typeof body.lastFamily === 'string' ? body.lastFamily : null;
    const includeNotes: string[] = Array.isArray(body.includeNotes) ? body.includeNotes : [];
    const excludeNotes: string[] = Array.isArray(body.excludeNotes) ? body.excludeNotes : [];
    const ownedKeys = new Set<string>(Array.isArray(body.ownedKeys) ? body.ownedKeys : []);
    const excludedKeys = new Set<string>(Array.isArray(body.excludedKeys) ? body.excludedKeys : []);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json({ error: 'Configurazione Supabase mancante.' }, { status: 500 });
    }
    const supabase = supabaseUserClient(auth.token!);

    let resolvedFamily: string | null =
      requestedFamily && requestedFamily !== 'Qualsiasi' ? requestedFamily : null;
    if (!resolvedFamily && includeNotes.length === 0 && mode === 'trittico') {
      const pool = PURE_FAMILIES.filter((f) => f !== lastFamily);
      resolvedFamily = pool[Math.floor(Math.random() * pool.length)] || null;
    }
    const includeGroups = noteGroups(includeNotes);
    const excludeGroups = noteGroups(excludeNotes);

    if (mode === 'ultranicchia') {
      let query = supabase
        .from('ultranicchia_import')
        .select('id, brand, nome, concentrazione, famiglia_originale, famiglia_tags, naso, note_testa, note_cuore, note_fondo, immagine_url, dati_completi')
        .limit(400);
      if (includeGroups.length > 0) {
        query = query.or(
          includeGroups[0]
            .flatMap((v) => [`nome.ilike.%${v}%,famiglia_originale.ilike.%${v}%,note_testa.ilike.%${v}%`, `note_cuore.ilike.%${v}%`, `note_fondo.ilike.%${v}%`])
            .join(',')
        );
      }
      const { data: rows, error } = await query;
      if (error) throw new Error(`Errore query ultranicchia: ${error.message}`);
      const valid = (rows || []).filter((r: any) => {
        if (!r?.brand || !r?.nome) return false; if (!isEligibleForSuggestion({ brand: r.brand, name: r.nome, famiglia: r.famiglia_originale, accordi: r.famiglia_tags, note_testa: r.note_testa, note_cuore: r.note_cuore, note_fondo: r.note_fondo })) return false;
        const pair = makeScoutPairKey(r.brand, r.nome);
        if (ownedKeys.has(pair) || excludedKeys.has(pair)) return false;
        if (resolvedFamily) {
          const rawFams = [r.famiglia_originale || '', ...(Array.isArray(r.famiglia_tags) ? r.famiglia_tags : [])].filter(Boolean);
          if (!extractCanonicalFamilies(rawFams).includes(resolvedFamily as any)) return false;
        }
        const blob = `${r.nome ?? ''} ${r.brand ?? ''} ${r.famiglia_originale ?? ''} ${(r.famiglia_tags ?? []).join(' ')} ${JSON.stringify(r.dati_completi ?? {})} ${r.note_testa || ''} ${r.note_cuore || ''} ${r.note_fondo || ''}`;
        if (includeGroups.length > 0 && !matchesAll(blob, includeGroups)) return false;
        if (excludeGroups.length > 0 && matchesAny(blob, excludeGroups)) return false;
        return true;
      });
      const proposals: ScoutProposal[] = shuffle(valid)
        .slice(0, 3)
        .map((r: any) => {
          const famRaw = [r.famiglia_originale || '', ...(Array.isArray(r.famiglia_tags) ? r.famiglia_tags : [])]
            .filter(Boolean)
            .join(', ');
          return {
            brand: r.brand,
            nome: r.nome,
            concentrazione: r.concentrazione || null,
            famiglia_olfattiva: resolvedFamily ?? normalizeFamily(famRaw),
            naso: r.naso || null,
            note_testa: r.note_testa || null,
            note_cuore: r.note_cuore || null,
            note_fondo: r.note_fondo || null,
            categoria: 'Ultra-Nicchia' as ScoutCategory,
            fonte: 'ultranicchia' as const,
            motivo: motivoPiramide(r.nome, r.note_testa || null, r.note_cuore || null, r.note_fondo || null),
            url_foto_vetrina: r.immagine_url || null,
          };
        });
      return NextResponse.json({ proposals, resolvedFamily, totalMatches: valid.length, avviso: proposals.length < 3 ? 'Fallback dichiarato: schede complete insufficienti, nessun profumo senza note aggiunto.' : null, qualita: { candidati: (rows || []).length, eleggibili: valid.length } });
    }

    let query = supabase
      .from('perfumes')
      .select('id, name, brand, release_year, concentration, rating_count, main_accords, top_notes, middle_notes, base_notes, perfumers, url')
      .order('rating_count', { ascending: false, nullsFirst: false })
      .limit(1000);
    if (includeGroups.length > 0) {
      query = query.or(
        includeGroups[0]
          .flatMap((v) => [`name.ilike.%${v}%,main_accords.ilike.%${v}%,top_notes.ilike.%${v}%`, `middle_notes.ilike.%${v}%`, `base_notes.ilike.%${v}%`])
          .join(',')
      );
    }
    if (resolvedFamily && FAMILY_TO_ACCORDS[resolvedFamily]) {
      query = query.or(FAMILY_TO_ACCORDS[resolvedFamily].map((a) => `main_accords.ilike.%${a}%`).join(','));
    }
    const { data: rows, error } = await query;
    if (error) throw new Error(`Errore query catalogo: ${error.message}`);

    const usable = (r: any) => {
      if (!r?.brand || !r?.name) return false;
      const pair = makeScoutPairKey(r.brand, r.name);
      return !ownedKeys.has(pair) && !excludedKeys.has(pair) && isEligibleForSuggestion(r);
    };
    let candidates = (rows || []).filter((r: any) => {
      if (!usable(r)) return false;
      const blob = `${r.name || ''} ${r.brand || ''} ${r.main_accords || ''} ${r.top_notes || ''} ${r.middle_notes || ''} ${r.base_notes || ''}`;
      if (includeGroups.length > 0 && !matchesAll(blob, includeGroups)) return false;
      if (excludeGroups.length > 0 && matchesAny(blob, excludeGroups)) return false;
      return true;
    });
    if (candidates.length < 3 && includeGroups.length > 1) {
      candidates = (rows || []).filter((r: any) => {
        if (!usable(r)) return false;
        const blob = `${r.name || ''} ${r.brand || ''} ${r.main_accords || ''} ${r.top_notes || ''} ${r.middle_notes || ''} ${r.base_notes || ''}`;
        return matchesAny(blob, includeGroups) && !(excludeGroups.length > 0 && matchesAny(blob, excludeGroups));
      });
    }

    const byCategory: Record<string, any[]> = { Designer: [], Nicchia: [], Artistico: [] };
    for (const row of candidates) byCategory[classifyBrand(row.brand)].push(row);
    const picked: Array<{ row: any; category: ScoutCategory }> = [];
    const used = new Set<string>();
    for (const cat of ['Designer', 'Nicchia', 'Artistico'] as const) {
      const chosen = shuffle(byCategory[cat].slice(0, 60)).find(
        (r) => !used.has(makeScoutPairKey(r.brand, r.name))
      );
      if (chosen) {
        used.add(makeScoutPairKey(chosen.brand, chosen.name));
        picked.push({ row: chosen, category: cat });
      }
    }
    if (picked.length < 3) {
      for (const row of shuffle(candidates.slice(0, 100))) {
        if (picked.length >= 3) break;
        const pair = makeScoutPairKey(row.brand, row.name);
        if (used.has(pair)) continue;
        used.add(pair);
        picked.push({ row, category: classifyBrand(row.brand) });
      }
    }

    const proposals: ScoutProposal[] = picked.map(({ row, category }) => {
      const testa = formatPerfumeNote(row.top_notes) || null;
      const cuore = formatPerfumeNote(row.middle_notes) || null;
      const fondo = formatPerfumeNote(row.base_notes) || null;
      const fam = resolvedFamily ?? normalizeFamily(row.main_accords);
      return {
        brand: row.brand,
        nome: row.name,
        concentrazione: row.concentration || null,
        famiglia_olfattiva: fam,
        naso: row.perfumers || null,
        note_testa: testa,
        note_cuore: cuore,
        note_fondo: fondo,
        categoria: category,
        fonte: 'catalogo' as const,
        motivo: motivoPiramide(row.name, testa, cuore, fondo),
        url_foto_vetrina: null,
      };
    });
    return NextResponse.json({ proposals, resolvedFamily, totalMatches: candidates.length, avviso: proposals.length < 3 ? 'Fallback dichiarato: schede complete insufficienti, nessun profumo senza note aggiunto.' : null, qualita: { candidati: (rows || []).length, eleggibili: candidates.length, esclusi_scheda_incompleta: (rows || []).filter((r: any) => !assessPerfumeSheet(r).eligible).length } });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Errore interno durante la ricerca.' }, { status: 500 });
  }
}
