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

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const dp: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return 1 - dp[a.length][b.length] / Math.max(a.length, b.length);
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
  // Prefisso per refusi di lettura (Vesuvius letto, Vesuviuur vero):
  // la query ilike sull'ancora intera li perderebbe.
  const anchorPrefix = anchor.slice(0, 5);
  const nomeTokens = extractSearchTokens(nome || '');
  const brandTokens = extractSearchTokens(brand || '');
  const nomeAnchor = nomeTokens.length ? [...nomeTokens].sort((a, b) => b.length - a.length)[0] : anchor;
  const brandAnchor = brandTokens.length ? [...brandTokens].sort((a, b) => b.length - a.length)[0] : anchor;
  const nomePrefix = nomeAnchor.slice(0, 5);
  const brandPrefix = brandAnchor.slice(0, 5);
  const reqBucket = concentrationBucket(concentrazione || '');
  const foldBrand = foldPerfumeText(brand || '');
  const foldNome = foldPerfumeText(nome || '');

  const [ultra, cat, coll] = await Promise.all([
    withTimeout(
      Promise.resolve(
        supabase
          .from('ultranicchia_import')
          .select('id, brand, nome, concentrazione')
          .or(`brand.ilike.%${brandPrefix}%,nome.ilike.%${nomePrefix}%`)
          .limit(200)
      ),
      3500
    ).catch(() => ({ data: [] })),
    withTimeout(
      Promise.resolve(
        supabase
          .from('perfumes')
          .select('id, brand, name, concentration, release_year')
          .or(`brand.ilike.%${brandPrefix}%,name.ilike.%${nomePrefix}%`)
          .limit(250)
      ),
      3500
    ).catch(() => ({ data: [] })),
    withTimeout(
      Promise.resolve(
        supabase
          .from('profumi')
          .select('id, brand, nome, concentrazione')
          .or(`brand.ilike.%${brandPrefix}%,nome.ilike.%${nomePrefix}%`)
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
    const nomeMatched = nomeTokens.filter((t) => foldPerfumeText(nomeS).includes(t));
    if (matched.length === 0 && similarity(foldPerfumeText(nomeS), foldNome) < 0.72) return;
    let score = nomeMatched.length * 30;
    const motivi: string[] = [
      nomeMatched.length > 0
        ? `${nomeMatched.length}/${nomeTokens.length || 1} parole del nome presenti`
        : 'nome non concorde con la lettura',
    ];
    if (foldPerfumeText(brandS) === foldBrand && foldBrand) {
      score += 30;
      motivi.push('brand identico');
    }
    if (foldPerfumeText(nomeS) === foldNome && foldNome) {
      score += 40;
      motivi.push('nome identico');
    }
    if (foldNome && foldPerfumeText(nomeS) !== foldNome) {
      const sim = similarity(foldPerfumeText(nomeS), foldNome);
      if (sim >= 0.72) {
        score += Math.round(sim * 30);
        motivi.push(`nome simile alla lettura (${Math.round(sim * 100)}%, possibile refuso etichetta)`);
      }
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
