// lib/catalog-candidates.ts
// Confronto deterministico col catalogo: ultranicchia_import, perfumes, profumi.
// Nessuna IA. Restituisce al massimo 3 candidati motivati; la conferma e' umana,
// mai auto-add. pg_trgm: indici versionati in migrazione, qui ricerca ilike
// sull'ancora + punteggio a token (funziona senza la migrazione applicata).

import { foldPerfumeText, extractSearchTokens, concentrationBucket } from '@/lib/perfume-resolver';

export interface CatalogCandidate {
  id: string;
  source: 'ultranicchia' | 'catalogo' | 'collezione';
  brand: string;
  nome: string;
  concentrazione: string | null;
  anno: number | null;
  score: number;
  motivo: string;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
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

export async function findCatalogCandidates(
  supabase: any,
  brand: string,
  nome: string,
  concentrazione?: string | null
): Promise<CatalogCandidate[]> {
  if (!supabase) return [];
  const target = `${brand || ''} ${nome || ''}`.trim();
  const tokens = extractSearchTokens(target);
  if (tokens.length === 0) return [];
  const anchor = [...tokens].sort((a, b) => b.length - a.length)[0];
  const reqBucket = concentrationBucket(concentrazione || '');
  const foldBrand = foldPerfumeText(brand || '');
  const foldNome = foldPerfumeText(nome || '');

  const [ultra, cat, coll] = await Promise.all([
    withTimeout(
      Promise.resolve(
        supabase
          .from('ultranicchia_import')
          .select('id, brand, nome, concentrazione')
          .or(`brand.ilike.%${anchor}%,nome.ilike.%${anchor}%`)
          .limit(120)
      ),
      3500
    ).catch(() => ({ data: [] })),
    withTimeout(
      Promise.resolve(
        supabase
          .from('perfumes')
          .select('id, brand, name, concentration, release_year')
          .or(`brand.ilike.%${anchor}%,name.ilike.%${anchor}%`)
          .limit(150)
      ),
      3500
    ).catch(() => ({ data: [] })),
    withTimeout(
      Promise.resolve(
        supabase
          .from('profumi')
          .select('id, brand, nome, concentrazione')
          .or(`brand.ilike.%${anchor}%,nome.ilike.%${anchor}%`)
          .limit(60)
      ),
      3500
    ).catch(() => ({ data: [] })),
  ]);

  const out: CatalogCandidate[] = [];
  const seen = new Set<string>();

  function consider(
    source: CatalogCandidate['source'],
    id: unknown,
    b: unknown,
    n: unknown,
    conc: unknown,
    anno: unknown
  ) {
    const brandS = String(b || '').trim();
    const nomeS = String(n || '').trim();
    if (!brandS || !nomeS) return;
    const concS = typeof conc === 'string' && conc.trim() ? conc.trim() : null;
    const key = `${foldPerfumeText(brandS)}::${foldPerfumeText(nomeS)}::${concentrationBucket(concS || '')}`;
    const full = foldPerfumeText(`${brandS} ${nomeS}`);
    const matched = tokens.filter((t) => full.includes(t));
    if (matched.length === 0) return;
    let score = matched.length * 20;
    const motivi: string[] = [`${matched.length}/${tokens.length} parole lette presenti`];
    if (foldPerfumeText(brandS) === foldBrand && foldBrand) {
      score += 30;
      motivi.push('brand identico');
    }
    if (foldPerfumeText(nomeS) === foldNome && foldNome) {
      score += 40;
      motivi.push('nome identico');
    }
    if (reqBucket && concentrationBucket(concS || '') === reqBucket) {
      score += 20;
      motivi.push('concentrazione concorde');
    }
    if (source === 'ultranicchia') {
      score += 10;
      motivi.push('archivio ultranicchia curato');
    } else if (source === 'collezione') {
      score += 8;
      motivi.push('gia nella tua collezione/radar');
    } else {
      score += 5;
      motivi.push('catalogo generale');
    }
    const candidate: CatalogCandidate = {
      id: `${source}-${String(id)}`,
      source,
      brand: brandS,
      nome: nomeS,
      concentrazione: concS,
      anno: typeof anno === 'number' ? anno : null,
      score,
      motivo: motivi.join('; '),
    };
    if (seen.has(key)) {
      const idx = out.findIndex(
        (c) =>
          `${foldPerfumeText(c.brand)}::${foldPerfumeText(c.nome)}::${concentrationBucket(c.concentrazione || '')}` ===
          key
      );
      if (idx >= 0 && candidate.score > out[idx].score) out[idx] = candidate;
      return;
    }
    seen.add(key);
    out.push(candidate);
  }

  for (const r of ultra.data || []) consider('ultranicchia', r.id, r.brand, r.nome, r.concentrazione, null);
  for (const r of coll.data || []) consider('collezione', r.id, r.brand, r.nome, r.concentrazione, null);
  for (const r of cat.data || []) consider('catalogo', r.id, r.brand, r.name, r.concentration, r.release_year);

  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}
