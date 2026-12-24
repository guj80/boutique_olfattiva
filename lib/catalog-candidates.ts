// Candidati deterministici, nessuna IA. Soglia e stato sono parte del
// contratto: sotto soglia il candidato non viene mostrato.
//
// Ricerca a mano (24 dic 2026): la query libera "Maison Nome" arriva come
// nome intero con maison vuota. Il motore deve quindi ragionare per token
// su maison+nome insieme, mostrare omonimi di altre maison e creazioni
// della maison scritta come ipotesi dichiarate, e non perdere righe per
// accenti (Gardénia) o per troncamento alfabetico della query DB.
import { foldPerfumeText, extractSearchTokens, concentrationBucket, ilikePattern } from './perfume-resolver';
export { ilikePattern };

export type CandidateState = 'forte' | 'plausibile' | 'nessuno';
export interface CatalogCandidate {
  id: string; source: 'ultranicchia' | 'catalogo' | 'collezione';
  brand: string; nome: string; concentrazione: string | null; anno: number | null;
  score: number; motivo: string; differenze: string[]; brandDalCatalogo: boolean;
  conflittoConcentrazione: boolean; tokenExtra?: number;
}
export interface CandidateResult { candidati: CatalogCandidate[]; stato: CandidateState; motivoStato: string; }
export interface CandidateRow { id: unknown; brand: unknown; nome: unknown; concentrazione?: unknown; anno?: unknown; source: CatalogCandidate['source']; }
export const CANDIDATE_THRESHOLD = 55;

const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Distanza di edit limitata: ci interessa solo <= 2. */
export function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  return 1 - editDistance(a, b) / Math.max(a.length, b.length);
}

/**
 * Token uguali, oppure typo ragionevole: una lettera diversa su token
 * lunghi almeno 5, due su token da 9+. Mai sottostringa: "sangue" non
 * combacia con "blood", "blood" non diventa esatto per "Blood Orange".
 */
export function tokenMatch(query: string, candidate: string): 'exact' | 'fuzzy' | null {
  if (!query || !candidate) return null;
  if (query === candidate) return 'exact';
  const min = Math.min(query.length, candidate.length);
  if (min >= 4 && Math.max(query.length, candidate.length) >= 5 &&
    editDistance(query, candidate) <= (min >= 9 ? 2 : 1)) return 'fuzzy';
  return null;
}

/** Quanti token query trovano riscontro (esatto o fuzzy) nei token candidati. */
function tokenCoverage(queryTokens: string[], candTokens: string[]) {
  let exact = 0, fuzzy = 0;
  const missing: string[] = [];
  for (const q of queryTokens) {
    let best: 'exact' | 'fuzzy' | null = null;
    for (const c of candTokens) {
      const m = tokenMatch(q, c);
      if (m === 'exact') { best = 'exact'; break; }
      if (m === 'fuzzy') best = 'fuzzy';
    }
    if (best === 'exact') exact++;
    else if (best === 'fuzzy') fuzzy++;
    else missing.push(q);
  }
  return { exact, fuzzy, missing, covered: exact + fuzzy };
}

const BRAND_SUFFIXES = new Set(['fragrances', 'fragrance', 'perfumes', 'parfums', 'profumi']);
const BRAND_ALIASES: Record<string, string> = {
  mfk: 'maison francis kurkdjian',
  mac: 'm a c',
};

/** Maison canonica per confronto: via suffissi generici, alias dichiarati. */
export function canonicalBrand(raw: string): string {
  const folded = foldPerfumeText(raw);
  if (BRAND_ALIASES[folded]) return BRAND_ALIASES[folded];
  const tokens = folded.split(' ').filter(Boolean);
  while (tokens.length > 1 && BRAND_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(' ');
}

function diffLabel(read: string, candidate: string): string {
  const a = foldPerfumeText(read).replace(/\s/g, ''), b = foldPerfumeText(candidate).replace(/\s/g, '');
  let i = 0; while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
  return `grafia diversa dal carattere ${i + 1}: letto “${read}”, catalogo “${candidate}”`;
}

export function evaluateCatalogCandidates(rows: CandidateRow[], brandIn: string, nomeIn: string, concentrazione?: string | null): CandidateResult {
  const brand = brandIn.trim(), nome = nomeIn.trim();
  const fBrand = foldPerfumeText(brand), fNome = foldPerfumeText(nome);
  const canonBrand = canonicalBrand(brand);
  const reqBucket = concentrationBucket(concentrazione || '');
  const queryTokens = extractSearchTokens(`${brand} ${nome}`);
  const nameTokens = extractSearchTokens(nome);
  if (!queryTokens.length) return { candidati: [], stato: 'nessuno', motivoStato: 'Nessun nome leggibile.' };

  const byKey = new Map<string, CatalogCandidate>();
  for (const row of rows) {
    const b = clean(row.brand), n = clean(row.nome); if (!b || !n) continue;
    const fb = foldPerfumeText(b), fn = foldPerfumeText(n), conc = clean(row.concentrazione) || null;
    const bucket = concentrationBucket(conc || '');
    const brandTokens = extractSearchTokens(b);
    const candNameTokens = extractSearchTokens(n);
    // Sigle puntate: "M.A.C" deve combaciare con il token query "mac".
    const brandCompact = fb.replace(/\s/g, '');
    const compactToken = brandCompact.length >= 2 && (brandTokens.length !== 1 || brandTokens[0] !== brandCompact)
      ? [brandCompact] : [];
    const fullTokens = [...brandTokens, ...compactToken, ...candNameTokens];
    const exactBrand = Boolean(canonBrand && (canonicalBrand(b) === canonBrand ||
      canonicalBrand(b).replace(/\s/g, '') === canonBrand.replace(/\s/g, '')));
    const brandInQuery = !fBrand && brandTokens.length > 0 &&
      (tokenCoverage(brandTokens, queryTokens).covered === brandTokens.length ||
        queryTokens.includes(brandCompact));
    const nameCov = tokenCoverage(candNameTokens, nameTokens);
    const queryCov = tokenCoverage(queryTokens, fullTokens);
    const extraTokens = [...brandTokens, ...candNameTokens]
      .filter((t) => !queryTokens.some((q) => tokenMatch(q, t))).length;
    const exactTokenSet = queryCov.covered === queryTokens.length && extraTokens === 0;
    // Apostrofi/particelle contano nell'identità: For Her L'Eau ≠ For Her.
    const rawQuery = fNome.split(' ').filter(Boolean).sort().join(' ');
    const rawCand = `${fb} ${fn}`.split(' ').filter(Boolean).sort().join(' ');
    const exactRawTokenSet = !fBrand && rawQuery === rawCand;
    const exactName = fn === fNome;
    const exactFull = `${fb} ${fn}` === fNome || (Boolean(fBrand) && exactBrand && exactName);
    const sim = similarity(fn, fNome);

    let score = 0; const motivi: string[] = []; const differenze: string[] = [];
    if (exactFull || exactRawTokenSet) { score = 94; motivi.push('maison e nome identici'); }
    else if (exactTokenSet && queryTokens.length > 1) {
      score = queryCov.fuzzy ? 84 : 92;
      motivi.push(queryCov.fuzzy ? 'maison e nome presenti con grafia vicina' : 'maison e nome identici, ordine libero');
      if (queryCov.fuzzy) differenze.push(diffLabel(nome, `${b} ${n}`));
    } else if (fBrand && exactBrand && candNameTokens.length > 0 && nameCov.covered === candNameTokens.length) {
      score = (nameCov.fuzzy ? 78 : 84) - Math.min(8, extraTokens * 2);
      motivi.push(nameCov.fuzzy ? 'maison identica, nome con grafia vicina' : 'maison identica, nome contenuto nella ricerca');
      if (nameCov.fuzzy) differenze.push(diffLabel(nome, n));
    } else if (fBrand && exactBrand && nameTokens.length > 0 && tokenCoverage(nameTokens, candNameTokens).covered === nameTokens.length) {
      score = 80 - Math.min(8, extraTokens * 2); motivi.push('maison identica, parole del nome presenti');
    } else if (!fBrand && queryTokens.length > 1 && queryCov.covered === queryTokens.length) {
      score = (queryCov.fuzzy ? 76 : 86) - Math.min(12, extraTokens * 4);
      motivi.push(queryCov.fuzzy ? 'maison e nome presenti con grafia vicina' : 'maison e nome presenti, ordine libero');
      if (queryCov.fuzzy) differenze.push(diffLabel(nome, `${b} ${n}`));
    } else if (exactName) {
      score = fBrand ? 60 : 90; motivi.push('nome identico');
    } else if (!fBrand && candNameTokens.length > 0 && nameCov.covered === candNameTokens.length && queryTokens.length > candNameTokens.length) {
      score = 56; motivi.push('nome identico, maison diversa da quella scritta');
      differenze.push(`maison catalogo “${b}”: verifica che sia quella che cercavi`);
    } else if ((exactBrand || brandInQuery) && queryTokens.length > 1) {
      score = 55; motivi.push('della maison scritta, nome diverso');
      differenze.push(`nome catalogo “${n}” diverso da quello scritto`);
    } else if (exactBrand || brandInQuery || (queryTokens.length === 1 && tokenCoverage(queryTokens, fullTokens).covered === 1)) {
      // Maison sola: maison esatta prima delle maison che contengono
      // soltanto la parola cercata (Câline/Comin ambigue nel benchmark).
      const maisonEsatta = queryTokens.length === 1 &&
        (canonicalBrand(b) === canonicalBrand(nome) || brandCompact === queryTokens[0]);
      score = maisonEsatta ? 72 : 58; motivi.push('della maison cercata, scegli la creazione');
    } else if (sim >= 0.72 && fNome.length >= 5) {
      score = Math.round(sim * 62); motivi.push(`nome simile (${Math.round(sim * 100)}%)`); differenze.push(diffLabel(nome, n));
    } else if (nameTokens.length > 0 && tokenCoverage(nameTokens, candNameTokens).covered === nameTokens.length) {
      score = 58; motivi.push('tutte le parole del nome presenti');
    } else continue;

    // Soglia identità: un token lungo/numerico scritto e assente nel
    // candidato non è un'ipotesi debole da mostrare, è un altro profumo.
    // Gli assenti veri devono dare nessuno, non candidati plausibili.
    const missingDiscriminating = queryCov.missing.filter((t) => t.length >= 5 || /\d/.test(t));
    if (queryTokens.length > 1 && missingDiscriminating.length > 0) continue;
    if (queryTokens.length > 1 && queryCov.missing.length > 1) continue;
    if (queryTokens.length > 1 && queryCov.missing.length === 1 && score < 70) continue;

    if (fBrand && !exactBrand) {
      score -= exactName ? 4 : 40;
      differenze.push(`maison diversa: letto “${brand}”, catalogo “${b}”`);
    } else if (!fBrand && !brandInQuery && !exactFull) {
      motivi.push('maison dal catalogo, non scritta');
    }
    let conflitto = false;
    if (reqBucket && bucket) {
      if (reqBucket === bucket) { score += 5; motivi.push('concentrazione concorde'); }
      else { score -= 5; conflitto = true; differenze.push(`concentrazione diversa: letto “${concentrazione}”, catalogo “${conc}”`); }
    } else if (reqBucket && !bucket) {
      // Concentrazione richiesta ma non dichiarata in catalogo: mai pari
      // alla variante certa, differenza esplicita (ignoto ≠ concorde).
      score -= 3; differenze.push(`concentrazione non dichiarata in catalogo: verifica che sia “${concentrazione}”`);
    }
    if (score < CANDIDATE_THRESHOLD) continue;
    const c: CatalogCandidate = {
      id: `${row.source}-${String(row.id)}`, source: row.source, brand: b, nome: n,
      concentrazione: conc, anno: typeof row.anno === 'number' ? row.anno : null,
      score, motivo: motivi.join('; '), differenze,
      brandDalCatalogo: !fBrand && !brandInQuery, conflittoConcentrazione: conflitto,
      tokenExtra: extraTokens,
    };
    const key = `${fb}::${fn}::${bucket}`;
    const old = byKey.get(key);
    const rank = (x: CatalogCandidate) => x.score + (x.source === 'collezione' ? 2 : x.source === 'ultranicchia' ? 1 : 0);
    if (!old || rank(c) > rank(old)) byKey.set(key, c);
  }

  const candidati = Array.from(byKey.values())
    .sort((a, b) => b.score - a.score || (a.tokenExtra || 0) - (b.tokenExtra || 0) ||
      a.brand.localeCompare(b.brand) || a.nome.localeCompare(b.nome))
    .slice(0, 6);
  if (!candidati.length) return { candidati, stato: 'nessuno', motivoStato: 'Nessun candidato sopra soglia: scheda manuale o nuova ricerca.' };
  const top = candidati[0], second = candidati[1];
  const topExact = foldPerfumeText(top.nome) === fNome || `${foldPerfumeText(top.brand)} ${foldPerfumeText(top.nome)}` === fNome ||
    (Boolean(fBrand) && canonicalBrand(top.brand) === canonBrand && foldPerfumeText(top.nome) === fNome) ||
    (!fBrand && top.score >= 86);
  const forte = topExact && !top.conflittoConcentrazione && (!second || (top.score - second.score >= 15 && second.score < 75));
  return {
    candidati, stato: forte ? 'forte' : 'plausibile',
    motivoStato: forte ? 'Corrispondenza forte, conferma comunque tua.' : 'Più ipotesi o differenza da verificare: scegli tu.',
  };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('timeout')), ms); p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); }); });
}

export async function findCatalogCandidateResult(supabase: any, brand: string, nome: string, concentrazione?: string | null): Promise<CandidateResult> {
  if (!supabase || (!nome.trim() && !brand.trim())) return evaluateCatalogCandidates([], brand, nome, concentrazione);
  const tokens = Array.from(new Set(extractSearchTokens(`${brand} ${nome}`))).slice(0, 8);
  if (!tokens.length) return evaluateCatalogCandidates([], brand, nome, concentrazione);
  const anchor = [...tokens].sort((a, b) => b.length - a.length)[0];

  const run = (table: string, select: string, bf: string, nf: string, build: (q: any) => any, limit: number) =>
    withTimeout(Promise.resolve(build(supabase.from(table).select(select)).order(nf, { ascending: true }).limit(limit)), 3500)
      .catch(() => ({ data: [] as any[] }));
  // Nome esatto (ultimi 1-3 token della query libera): senza, un nome solo
  // comune ("Rose") viene troncato fuori dai primi N alfabetici dell'ancora.
  const exactNamePatterns = [1, 2, 3]
    .filter((n) => n <= tokens.length)
    .map((n) => tokens.slice(-n).map(ilikePattern).join(' '));
  // Stem dell'ancora: un typo con consonante caduta nell'ancora ("Sauvge")
  // non combacia col pattern pieno; lo stem iniziale sì, post-filtro decide.
  // Pattern con % dopo 3 lettere: lettera caduta in mezzo (cretions).
  const anchorStem = anchor.slice(0, Math.max(4, anchor.length - 2));
  const anchorFuzzy = anchor.length >= 6 ? `${ilikePattern(anchor.slice(0, 3))}%${ilikePattern(anchor.slice(3))}` : anchorStem;
  const perTable = async (table: string, select: string, bf: string, nf: string, andLimit: number, anchorLimit: number) => {
    const orToken = (t: string) => {
      const acronym = /^[a-z]{2,4}$/.test(t) ? `,${bf}.ilike.%${t.split('').join('%')}%` : '';
      return `${bf}.ilike.%${ilikePattern(t)}%,${nf}.ilike.%${ilikePattern(t)}%${acronym}`;
    };
    const brandExactPatterns = [tokens.join(' '), tokens.join('%')].map((p) =>
      p.split(/([ %])/).map((x) => (x === ' ' || x === '%' ? x : ilikePattern(x))).join(''));
    const [andRes, anchorRes, brandRes, exactRes, stemRes, brandExactRes] = await Promise.all([
      run(table, select, bf, nf, (q: any) => tokens.reduce((acc: any, t: string) => acc.or(orToken(t)), q), andLimit),
      run(table, select, bf, nf, (q: any) => q.or(orToken(anchor)), anchorLimit),
      run(table, select, bf, nf, (q: any) => q.ilike(bf, `%${ilikePattern(tokens[0])}%`), anchorLimit),
      run(table, select, bf, nf, (q: any) => q.or(exactNamePatterns.map((p) => `${nf}.ilike.${p}`).join(',')), 120),
      run(table, select, bf, nf, (q: any) => q.or(`${bf}.ilike.%${ilikePattern(anchorStem)}%,${nf}.ilike.%${ilikePattern(anchorStem)}%,${bf}.ilike.%${anchorFuzzy}%,${nf}.ilike.%${anchorFuzzy}%`), anchorLimit),
      run(table, select, bf, nf, (q: any) => q.or(brandExactPatterns.map((p) => `${bf}.ilike.${p}`).join(',')), 120),
    ]);
    const seen = new Map<string, any>();
    for (const r of [...(andRes.data || []), ...(anchorRes.data || []), ...(brandRes.data || []), ...(exactRes.data || []), ...(stemRes.data || []), ...(brandExactRes.data || [])])
      if (r && r.id !== undefined) seen.set(String(r.id), r);
    return Array.from(seen.values());
  };

  const [ultra, cat, coll] = await Promise.all([
    perTable('ultranicchia_import', 'id, brand, nome, concentrazione', 'brand', 'nome', 120, 200),
    perTable('perfumes', 'id, brand, name, concentration, release_year', 'brand', 'name', 300, 600),
    perTable('profumi', 'id, brand, nome, concentrazione', 'brand', 'nome', 60, 60),
  ]);
  const rows: CandidateRow[] = [
    ...ultra.map((r: any) => ({ id: r.id, brand: r.brand, nome: r.nome, concentrazione: r.concentrazione, source: 'ultranicchia' as const })),
    ...coll.map((r: any) => ({ id: r.id, brand: r.brand, nome: r.nome, concentrazione: r.concentrazione, source: 'collezione' as const })),
    ...cat.map((r: any) => ({ id: r.id, brand: r.brand, nome: r.name, concentrazione: r.concentration, anno: r.release_year, source: 'catalogo' as const })),
  ];
  return evaluateCatalogCandidates(rows, brand, nome, concentrazione);
}
export async function findCatalogCandidates(supabase: any, brand: string, nome: string, concentrazione?: string | null) {
  return (await findCatalogCandidateResult(supabase, brand, nome, concentrazione)).candidati;
}
