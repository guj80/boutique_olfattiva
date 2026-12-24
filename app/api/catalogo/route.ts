import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { ilikePattern, tokenMatch } from '@/lib/catalog-candidates';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STOPWORDS = new Set([
  'de',
  'du',
  'des',
  'la',
  'le',
  'les',
  'di',
  'da',
  'del',
  'della',
  'delle',
  'dei',
  'the',
  'by',
  'of',
  'and',
  'et',
  'pour',
]);

export interface CatalogSearchResult {
  id: string;
  rawId: string | number;
  name: string;
  brand: string;
  release_year: number | string | null;
  concentration: string | null;
  source: 'ultranicchia' | 'catalogo';
}

function fold(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalConcentration(raw: unknown): string | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;
  const f = fold(clean);
  if (f === 'edp' || f === 'eau de parfum') return 'Eau de Parfum';
  if (f === 'edt' || f === 'eau de toilette') return 'Eau de Toilette';
  if (f === 'edc' || f === 'eau de cologne') return 'Eau de Cologne';
  if (f === 'extrait' || f === 'extrait de parfum' || f === 'pure perfume') {
    return 'Extrait de Parfum';
  }
  if (f === 'parfum') return 'Parfum';
  if (f === 'elixir') return 'Elixir';
  return clean;
}

function concentrationKey(conc: string | null): string {
  if (!conc) return 'std';
  const f = fold(conc);
  if (f.includes('extrait')) return 'extrait';
  if (f.includes('elixir')) return 'elixir';
  if (f.includes('parfum') && !f.includes('eau')) return 'parfum';
  if (f.includes('eau de parfum') || f === 'edp') return 'edp';
  if (f.includes('eau de toilette') || f === 'edt') return 'edt';
  if (f.includes('cologne') || f === 'edc') return 'edc';
  return f;
}

function makeVariantDedupeKey(brand: string, name: string, conc: string | null): string {
  return `${fold(brand)}::${fold(name)}::${concentrationKey(conc)}`;
}

export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const raw = (searchParams.get('q') || '').slice(0, 80);
    const foldedQuery = fold(raw);

    const tokens = foldedQuery
      .split(' ')
      .map((t) => t.slice(0, 30))
      .filter((t) => (t.length >= 2 || /^\d+$/.test(t)) && !STOPWORDS.has(t))
      .slice(0, 5);

    if (raw.trim().length < 2 || tokens.length === 0) {
      return NextResponse.json({ results: [] });
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return NextResponse.json({ results: [] });

    const supabase = supabaseUserClient(auth.token!);

    const anchorToken = [...tokens].sort((a, b) => b.length - a.length)[0];

    // Pattern con vocali wildcard: "gardenia" trova "Gardénia" (ilike DB è
    // sensibile agli accenti). AND di tutti i token più ancora sul token
    // più lungo, così typo e troncamento alfabetico non perdono la riga.
    // Nome esatto + stem ancora: un nome solo comune ("Rose") non deve
    // essere troncato fuori dai primi N alfabetici, un typo nell'ancora
    // ("Sauvge") non deve perdere la riga. Post-filtro token decide.
    const exactNamePatterns = [1, 2, 3]
      .filter((n) => n <= tokens.length)
      .map((n) => tokens.slice(-n).map(ilikePattern).join(' '));
    const anchorStem = anchorToken.slice(0, Math.max(4, anchorToken.length - 2));
    const queryTable = async (table: string, select: string, nameField: string, limit: number) => {
      const orToken = (t: string) => `brand.ilike.%${ilikePattern(t)}%,${nameField}.ilike.%${ilikePattern(t)}%`;
      let andQ: any = (supabase as any).from(table).select(select);
      for (const t of tokens) andQ = andQ.or(orToken(t));
      const anchorQ: any = (supabase as any).from(table).select(select).or(orToken(anchorToken));
      const exactQ: any = (supabase as any).from(table).select(select)
        .or(exactNamePatterns.map((p) => `${nameField}.ilike.${p}`).join(','));
      const stemQ: any = (supabase as any).from(table).select(select)
        .or(`brand.ilike.%${ilikePattern(anchorStem)}%,${nameField}.ilike.%${ilikePattern(anchorStem)}%`);
      const [andRes, anchorRes, exactRes, stemRes] = await Promise.all([
        andQ.order(nameField, { ascending: true }).limit(limit),
        anchorQ.order(nameField, { ascending: true }).limit(limit),
        exactQ.order(nameField, { ascending: true }).limit(120),
        stemQ.order(nameField, { ascending: true }).limit(limit),
      ]);
      const seen = new Map<string, any>();
      for (const r of [...(andRes.data || []), ...(anchorRes.data || []), ...(exactRes.data || []), ...(stemRes.data || [])])
        if (r && r.id !== undefined) seen.set(String(r.id), r);
      return { data: Array.from(seen.values()) };
    };
    const [ultraRes, catalogRes] = await Promise.all([
      queryTable('ultranicchia_import', 'id, nome, brand, concentrazione', 'nome', 120),
      queryTable('perfumes', 'id, name, brand, release_year, concentration', 'name', 300),
    ]);
    // Post-filtro per token esatto/fuzzy sul testo ripiegato: mai sottostringa.
    const tokensCovered = (searchable: string) => {
      const cand = searchable.split(' ').filter(Boolean);
      return tokens.every((t) => cand.some((c) => tokenMatch(t, c)));
    };

    const merged = new Map<string, CatalogSearchResult>();

    for (const row of ultraRes.data || []) {
      const brand = String(row.brand || '').trim();
      const name = String(row.nome || '').trim();
      if (!brand || !name) continue;

      const conc = canonicalConcentration(row.concentrazione);
      const searchable = fold(`${brand} ${name} ${conc || ''}`);
      if (!tokensCovered(searchable)) continue;

      const k = makeVariantDedupeKey(brand, name, conc);
      if (!merged.has(k)) {
        merged.set(k, {
          id: `ultra-${row.id}`,
          rawId: row.id,
          name,
          brand,
          release_year: null,
          concentration: conc,
          source: 'ultranicchia',
        });
      }
    }

    for (const row of catalogRes.data || []) {
      const brand = String(row.brand || '').trim();
      const name = String(row.name || '').trim();
      if (!brand || !name) continue;

      const conc = canonicalConcentration(row.concentration);
      const searchable = fold(`${brand} ${name} ${conc || ''}`);
      if (!tokensCovered(searchable)) continue;

      const k = makeVariantDedupeKey(brand, name, conc);
      const existing = merged.get(k);
      if (!existing) {
        merged.set(k, {
          id: `cat-${row.id}`,
          rawId: row.id,
          name,
          brand,
          release_year: row.release_year ?? null,
          concentration: conc,
          source: 'catalogo',
        });
      } else {
        if (!existing.release_year && row.release_year) {
          existing.release_year = row.release_year;
        }
        if (!existing.concentration && conc) {
          existing.concentration = conc;
        }
      }
    }

    const firstToken = tokens[0];
    const lastToken = tokens[tokens.length - 1];

    const ranked = Array.from(merged.values())
      .map((item) => {
        const fBrand = fold(item.brand);
        const fName = fold(item.name);
        const fConc = fold(item.concentration || '');
        const fFull = `${fBrand} ${fName} ${fConc}`.trim();

        let score = 0;
        if (`${fBrand} ${fName}` === foldedQuery || fName === foldedQuery) score += 30;
        if (fFull === foldedQuery) score += 35;
        if (fName.startsWith(foldedQuery)) score += 16;
        if (fFull.startsWith(foldedQuery)) score += 14;
        if (fName.startsWith(firstToken) || fName.startsWith(lastToken)) score += 6;
        if (fBrand.startsWith(firstToken)) score += 5;
        if (item.source === 'ultranicchia') score += 4;

        return { item, score, len: fFull.length };
      })
      .sort((a, b) => b.score - a.score || a.len - b.len)
      .slice(0, 15)
      .map((entry) => entry.item);

    return NextResponse.json({ results: ranked });
  } catch {
    return NextResponse.json({ results: [] });
  }
}
