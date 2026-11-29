// lib/perfume-resolver.ts
// Motore unico di risoluzione e normalizzazione cross-tabella:
// Priorità 1: ultranicchia_import (catalogo curato in italiano + flaconi)
// Priorità 2: perfumes (catalogo globale)

export type DbRecord = Record<string, any>;

export interface DbLookupResult {
  primary: DbRecord | null;
  siblingVariants: string[];
  sourceTable: 'ultranicchia' | 'perfumes' | null;
}

const SEARCH_STOPWORDS = new Set([
  'de', 'du', 'des', 'la', 'le', 'les', 'di', 'da', 'del', 'della', 'delle', 'dei',
  'the', 'by', 'of', 'and', 'et', 'pour', 'eau', 'parfum', 'toilette', 'cologne',
  'edp', 'edt', 'edc', 'extrait', 'elixir', 'ml', 'perfume', 'perfumes', 'profumo',
  'profumi', 'product', 'products', 'shop', 'store', 'fragrance', 'fragrances',
]);

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), Math.max(1, ms));
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

export function foldPerfumeText(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function canonicalConcentration(raw: unknown): string {
  const clean = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  if (!clean) return '';
  const f = foldPerfumeText(clean);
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

export function concentrationBucket(raw: unknown): string {
  const f = foldPerfumeText(String(raw || ''));
  if (!f) return '';
  if (f.includes('extrait') || f.includes('pure perfume')) return 'extrait';
  if (f.includes('elixir')) return 'elixir';
  if (f.includes('eau de parfum') || f === 'edp') return 'edp';
  if (f.includes('eau de toilette') || f === 'edt') return 'edt';
  if (f.includes('cologne') || f === 'edc') return 'edc';
  if (f.includes('parfum')) return 'parfum';
  return f;
}

export function extractRequestedConcentrationHint(text: string): string {
  const f = foldPerfumeText(text);
  if (/\bextrait\b/.test(f)) return 'extrait';
  if (/\belixir\b/.test(f)) return 'elixir';
  if (/\beau de parfum\b|\bedp\b/.test(f)) return 'edp';
  if (/\beau de toilette\b|\bedt\b/.test(f)) return 'edt';
  if (/\beau de cologne\b|\bedc\b/.test(f)) return 'edc';
  if (/\bparfum\b/.test(f)) return 'parfum';
  return '';
}

export function extractSearchTokens(target: string): string[] {
  return foldPerfumeText(target)
    .split(' ')
    .map((w) => w.replace(/[^a-z0-9]/g, '').slice(0, 30))
    .filter((w) => (w.length >= 2 || /^\d+$/.test(w)) && !SEARCH_STOPWORDS.has(w))
    .slice(0, 5);
}

/**
 * Estrae un indizio pulito "brand nome" dallo slug di un URL
 * (Parfumo, Fragrantica, siti ufficiali) per il pre-check sul DB.
 */
export function extractPerfumeHintFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const parts = u.pathname
      .split('/')
      .filter(Boolean)
      .map((seg) => {
        let decoded = seg;
        try {
          decoded = decodeURIComponent(seg);
        } catch {}
        return decoded
          .replace(/\.html?$/i, '')
          .replace(/-\d{3,8}$/i, '')
          .replace(/[-_+]/g, ' ')
          .trim();
      })
      .filter((s) => s.length >= 2 && !SEARCH_STOPWORDS.has(foldPerfumeText(s)));

    // Su Fragrantica/Parfumo gli ultimi 2 segmenti sono quasi sempre Brand + Nome
    if (host.includes('fragrantica.') || host.includes('parfumo.')) {
      return parts.slice(-2).join(' ').trim();
    }

    // Sui siti ufficiali unisce il nome del dominio al segmento finale del prodotto
    const domainBrand = host.split('.')[0].replace(/perfumes?|parfums?|fragrances?|official/gi, ' ').trim();
    const productSlug = parts.slice(-1)[0] || '';
    return [domainBrand, productSlug].filter(Boolean).join(' ').trim();
  } catch {
    return '';
  }
}

/**
 * Cerca in cascata ultranicchia_import (priorità 1) e perfumes (priorità 2).
 */
export async function resolveCatalogPerfume(
  supabase: any,
  target: string,
  requestedConc = ''
): Promise<DbLookupResult> {
  if (!supabase || !target.trim()) {
    return { primary: null, siblingVariants: [], sourceTable: null };
  }

  const tokens = extractSearchTokens(target);
  if (tokens.length === 0) {
    return { primary: null, siblingVariants: [], sourceTable: null };
  }

  const anchor = [...tokens].sort((a, b) => b.length - a.length)[0];
  const tailToken = tokens[tokens.length - 1];
  const reqBucket =
    concentrationBucket(requestedConc) || extractRequestedConcentrationHint(target);

  const [ultraRes, catRes] = await Promise.all([
    withTimeout(
      Promise.resolve(
        supabase
          .from('ultranicchia_import')
          .select('*')
          .or(`brand.ilike.%${anchor}%,nome.ilike.%${anchor}%,nome.ilike.%${tailToken}%`)
          .limit(120)
      ),
      3500
    ).catch(() => ({ data: [] })),
    withTimeout(
      Promise.resolve(
        supabase
          .from('perfumes')
          .select('*')
          .or(`brand.ilike.%${anchor}%,name.ilike.%${anchor}%,name.ilike.%${tailToken}%`)
          .limit(150)
      ),
      3500
    ).catch(() => ({ data: [] })),
  ]);

  const candidates: Array<{ rec: DbRecord; source: 'ultranicchia' | 'perfumes'; score: number }> =
    [];

  for (const row of ultraRes.data || []) {
    const full = foldPerfumeText(`${row.brand || ''} ${row.nome || ''}`);
    if (!tokens.every((t) => full.includes(t))) continue;

    const rowBucket = concentrationBucket(row.concentrazione);
    // Priorità alta a ultranicchia_import rispetto a perfumes
    let score = 140 - full.length;
    if (reqBucket && rowBucket === reqBucket) score += 200;
    if (row.dati_completi) score += 25;
    if (row.note_testa || row.note_cuore || row.note_fondo) score += 35;
    if (row.immagine_url) score += 15;

    const famigliaCombined = [
      row.famiglia_originale,
      Array.isArray(row.famiglia_tags) ? row.famiglia_tags.join(', ') : '',
    ]
      .filter(Boolean)
      .join(', ');

    candidates.push({
      rec: {
        ...row,
        name: row.nome,
        concentration: row.concentrazione,
        main_accords: famigliaCombined || null,
        top_notes: row.note_testa,
        middle_notes: row.note_cuore,
        base_notes: row.note_fondo,
        perfumers: row.naso,
      },
      source: 'ultranicchia',
      score,
    });
  }

  for (const row of catRes.data || []) {
    const full = foldPerfumeText(`${row.brand || ''} ${row.name || ''}`);
    if (!tokens.every((t) => full.includes(t))) continue;

    const rowBucket = concentrationBucket(row.concentration);
    let score = 90 - full.length;
    if (reqBucket && rowBucket === reqBucket) score += 200;
    if (row.top_notes || row.middle_notes || row.base_notes) score += 30;

    candidates.push({ rec: row, source: 'perfumes', score });
  }

  if (candidates.length === 0) {
    return { primary: null, siblingVariants: [], sourceTable: null };
  }

  candidates.sort((a, b) => b.score - a.score);
  const primaryEntry = candidates[0];
  const primaryConc = canonicalConcentration(primaryEntry.rec.concentration);
  const primaryNameFold = foldPerfumeText(primaryEntry.rec.name || '');

  const siblings = new Set<string>();
  for (const c of candidates.slice(1)) {
    const cConc = canonicalConcentration(c.rec.concentration);
    const cName = typeof c.rec.name === 'string' ? c.rec.name.trim().slice(0, 100) : '';
    if (cConc && cConc !== primaryConc) {
      siblings.add(cConc);
    } else if (cName && foldPerfumeText(cName) !== primaryNameFold) {
      siblings.add(cConc ? `${cName} (${cConc})` : cName);
    }
  }

  return {
    primary: primaryEntry.rec,
    siblingVariants: Array.from(siblings).slice(0, 5),
    sourceTable: primaryEntry.source,
  };
}
