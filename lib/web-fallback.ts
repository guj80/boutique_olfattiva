// Fallback fuori catalogo, controllato e dichiarato.
// Quando il DB non trova il profumo (brand+nome o solo nome), si cerca sul
// web SOLO su domini ammessi: casa nota e rivenditori autorizzati prima;
// Fragrantica/Parfumo solo come riferimento personale dichiarato, in
// quarantena diritti. Nessuna IA generativa: parsing deterministico di
// titolo/slug, provenienza per candidato, conferma umana. La chiamata web
// (Tavily) passa dai tetti ai_calls nel chiamante e viene dichiarata:
// non è "zero IA" e non va presentata come tale.
import { foldPerfumeText, extractSearchTokens, concentrationBucket, extractRequestedConcentrationHint } from './perfume-resolver';
import { tokenMatch, type CatalogCandidate } from './catalog-candidates';
import { parseAllowedLink, RETAILER_HOSTS, officialHostForBrand } from './source-policy';
import { tavilySearch, hasTavilyKey, type WebSearchResult } from './web-search';

export type WebSourceType = 'casa' | 'rivenditore' | 'riferimento-personale';
export interface WebCandidate extends Omit<CatalogCandidate, 'source'> {
  source: 'web';
  sourceType: WebSourceType;
  url: string;
  host: string;
}

const REFERENCE_HOSTS = ['fragrantica.com', 'parfumo.com'];
const OFFICIAL_HOSTS = [
  'lorenzopazzaglia.com','borntostandout.com','nasomatto.com','ortoparisi.com','xerjoff.com',
  'ex-nihilo-paris.com','stephanehumbertlucas.com','pekji.com','francescabianchiperfumes.com',
  'meofusciuni.com','filipposorcinelli.com','nishane.com','amouage.com','diptyqueparis.com',
  'sergelutens.com','byredo.com','lelabofragrances.com','franciskurkdjian.com',
  'parfums-de-marly.com','initioparfums.com','creedfragrance.com','fredericmalle.com',
  'profumum.com','mendittorosa.com','masquemilano.com','zoologistperfumes.com',
  'artisanparfumeur.com','penhaligons.com','acquadiparma.com','tomfordbeauty.com',
  'guerlain.com','dior.com','chanel.com','hermes.com','maisoncrivelli.com',
  'marcoccia.com','streetorigins.com',
];

export function webFallbackDomains(brandHint: string): string[] {
  const official = officialHostForBrand(brandHint);
  const base = [...RETAILER_HOSTS, ...REFERENCE_HOSTS];
  return official ? [official, ...base] : [...OFFICIAL_HOSTS, ...base];
}

function titleCase(s: string): string {
  return s.split(' ').filter(Boolean)
    .map((w) => (w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
}

/** Brand/nome dallo slug Fragrantica/Parfumo: .../Brand/Nome-123.html */
export function parseReferenceSlug(url: string): { brand: string; nome: string } | null {
  let u: URL; try { u = new URL(url); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (!REFERENCE_HOSTS.some((h) => host === h || host.endsWith('.' + h))) return null;
  const segs = u.pathname.split('/').filter(Boolean)
    .map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  if (segs.length < 2) return null;
  const nomeSeg = segs[segs.length - 1].replace(/\.html?$/i, '').replace(/-\d{3,}$/, '');
  const brandSeg = segs[segs.length - 2];
  if (!brandSeg || !nomeSeg || /^(perfume|perfumes|parfums?)$/i.test(brandSeg)) return null;
  const brand = titleCase(brandSeg.replace(/[-_+]/g, ' '));
  const nome = titleCase(nomeSeg.replace(/[-_+]/g, ' '));
  return brand && nome ? { brand, nome } : null;
}

function coverage(queryTokens: string[], candTokens: string[]) {
  let covered = 0, fuzzy = 0;
  for (const q of queryTokens) {
    let best: 'exact' | 'fuzzy' | null = null;
    for (const c of candTokens) {
      const m = tokenMatch(q, c);
      if (m === 'exact') { best = 'exact'; break; }
      if (m === 'fuzzy') best = 'fuzzy';
    }
    if (best) { covered++; if (best === 'fuzzy') fuzzy++; }
  }
  return { covered, fuzzy };
}

/**
 * Risultati web -> candidati identità. Solo risultati i cui token
 * brand+nome coprono la query (o il nome, se query solo nome): mai
 * schede inventate, mai note copiate. Omonimi distinti per maison.
 */
export function webResultsToCandidates(results: WebSearchResult[], query: string): WebCandidate[] {
  const queryTokens = extractSearchTokens(query);
  if (!queryTokens.length) return [];
  const out: WebCandidate[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    let host = '';
    try { host = new URL(r.url).hostname.toLowerCase().replace(/^www\./, ''); } catch { continue; }
    const allowed = parseAllowedLink(r.url);
    const reference = allowed.ok ? null : parseReferenceSlug(r.url);
    let brand = '', nome = '', sourceType: WebSourceType;
    if (allowed.ok && allowed.nome) {
      sourceType = allowed.sourceType === 'casa' ? 'casa' : 'rivenditore';
      nome = allowed.nome;
      brand = allowed.brand || '';
      if (!brand) {
        // Rivenditore: slug intero; maison = token query non nel nome, se resta.
        const slugTokens = extractSearchTokens(nome);
        const nameTokens = new Set(slugTokens);
        const rest = queryTokens.filter((t) => !nameTokens.has(t));
        if (rest.length) {
          brand = titleCase(rest.join(' '));
          nome = titleCase(slugTokens.filter((t) => !rest.includes(t)).join(' ')) || nome;
        } else if (slugTokens.length > 1 && queryTokens.includes(slugTokens[slugTokens.length - 1])) {
          // Slug rivenditore "nome-maison": ultima parola maison se nella query.
          brand = titleCase(slugTokens[slugTokens.length - 1]);
          nome = titleCase(slugTokens.slice(0, -1).join(' '));
        } else if (slugTokens.length > 1 && queryTokens.includes(slugTokens[0])) {
          brand = titleCase(slugTokens[0]);
          nome = titleCase(slugTokens.slice(1).join(' '));
        }
      }
    } else if (reference) {
      sourceType = 'riferimento-personale';
      brand = reference.brand; nome = reference.nome;
    } else continue;
    if (!brand || !nome) continue;
    const candTokens = extractSearchTokens(`${brand} ${nome}`);
    const cov = coverage(queryTokens, candTokens);
    // Copertura piena della query, oppure nome esatto con query solo nome.
    const nameExact = foldPerfumeText(nome) === foldPerfumeText(query);
    if (cov.covered < queryTokens.length && !nameExact) continue;
    const conc = allowed.ok ? allowed.concentrazione : extractRequestedConcentrationHint(r.url.replace(/[-_]/g, ' ')) || null;
    const key = `${foldPerfumeText(brand)}::${foldPerfumeText(nome)}::${concentrationBucket(conc || '')}::${sourceType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = sourceType === 'casa' ? 82 : sourceType === 'rivenditore' ? 74 : 62;
    const score = base - cov.fuzzy * 4;
    out.push({
      id: `web-${sourceType}-${foldPerfumeText(brand).replace(/\s/g, '-')}-${foldPerfumeText(nome).replace(/\s/g, '-')}`,
      source: 'web', sourceType, url: r.url, host,
      brand, nome, concentrazione: conc, anno: null,
      score,
      motivo: sourceType === 'casa'
        ? `fuori catalogo, pagina ufficiale ${host}`
        : sourceType === 'rivenditore'
          ? `fuori catalogo, rivenditore autorizzato ${host}`
          : `fuori catalogo, riferimento personale dichiarato ${host} (non ufficiale)`,
      differenze: sourceType === 'riferimento-personale'
        ? ['fonte non ufficiale: scheda provvisoria needs_review, diritti in quarantena, note non copiate']
        : ['non nel DB: conferma tu, scheda dalla pagina fonte'],
      brandDalCatalogo: false, conflittoConcentrazione: false,
    });
  }
  const rank = (c: WebCandidate) => c.score;
  return out.sort((a, b) => rank(b) - rank(a) || a.brand.localeCompare(b.brand)).slice(0, 3);
}

export interface WebFallbackOutcome {
  candidati: WebCandidate[];
  /** Chiamate web a consumo effettuate (da dichiarare, tetti già applicati). */
  chiamateWeb: number;
  motivo: string;
}

/**
 * Cerca fuori catalogo. Il chiamante applica tetti ai_calls PRIMA e
 * registra la chiamata DOPO: qui solo la ricerca su domini ammessi.
 */
export async function searchWebFallback(query: string, brandHint: string): Promise<WebFallbackOutcome> {
  if (!hasTavilyKey()) return { candidati: [], chiamateWeb: 0, motivo: 'Ricerca web non configurata: nessun fallback fuori catalogo.' };
  const res = await tavilySearch(`${query} perfume`, {
    maxResults: 8, includeDomains: webFallbackDomains(brandHint), timeoutMs: 7000,
  });
  if (!res) return { candidati: [], chiamateWeb: 1, motivo: 'Ricerca web fuori catalogo senza risultati ammessi.' };
  const candidati = webResultsToCandidates(res.results, query);
  return {
    candidati, chiamateWeb: 1,
    motivo: candidati.length
      ? 'Non nel DB: ipotesi fuori catalogo con provenienza, conferma tua.'
      : 'Ricerca web fuori catalogo senza identità verificabile.',
  };
}
