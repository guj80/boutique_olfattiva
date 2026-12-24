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
  'marcoccia.com','streetorigins.com','fugazzifragrances.com',
];

export function webFallbackDomains(brandHint: string): string[] {
  const official = officialHostForBrand(brandHint);
  const base = [...RETAILER_HOSTS, ...REFERENCE_HOSTS];
  return official ? [official, ...base] : [...OFFICIAL_HOSTS, ...base];
}

const ACRONYMS = new Set(['mac', 'ysl', 'ck', 'mv3']);
function titleCase(s: string): string {
  return s.split(' ').filter(Boolean)
    .map((w) => {
      const f = foldPerfumeText(w);
      if (ACRONYMS.has(f) || /^[a-z]{1,3}\d+$/.test(f)) return w.toUpperCase();
      return w[0].toUpperCase() + w.slice(1);
    }).join(' ');
}

// Maison multi-parola note: il confine brand/nome nello slug rivenditore
// non si indovina dalla prima parola (Ex Nihilo non è brand "EX").
const KNOWN_BRANDS = [
  'Ex Nihilo', 'Maison Crivelli', 'Maison Francis Kurkdjian', 'Parfums de Marly',
  'Lorenzo Pazzaglia', 'Francesca Bianchi', 'Stephane Humbert Lucas',
  'Filippo Sorcinelli', 'Meo Fusciuni', 'Masque Milano', 'Zoologist Perfumes',
  "L'Artisan Parfumeur", 'Acqua di Parma', 'Tom Ford', 'Initio Parfums Prives',
  'Frederic Malle', 'Profumum Roma', 'Serge Lutens', 'Le Labo',
  'Theodoros Kalotinis', 'Arcana Wildcraft', 'Baronessa Cali', 'Narciso Rodriguez',
];
function knownBrandAt(tokens: string[], atStart: boolean): string[] | null {
  let best: string[] | null = null;
  for (const brand of KNOWN_BRANDS) {
    const bt = extractSearchTokens(brand);
    const slice = atStart ? tokens.slice(0, bt.length) : tokens.slice(-bt.length);
    if (bt.length && slice.join(' ') === bt.join(' ') && (!best || bt.length > best.length)) best = bt;
  }
  return best;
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
  const missing: string[] = [];
  for (const q of queryTokens) {
    let best: 'exact' | 'fuzzy' | null = null;
    for (const c of candTokens) {
      const m = tokenMatch(q, c);
      if (m === 'exact') { best = 'exact'; break; }
      if (m === 'fuzzy') best = 'fuzzy';
    }
    if (best) { covered++; if (best === 'fuzzy') fuzzy++; }
    else missing.push(q);
  }
  return { covered, fuzzy, missing };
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
      // Token slug veri, numeri inclusi: "overture-41" non perde il 41
      // (bug benchmark: brand "41", nome "Amouage Overture").
      const lastSeg = (() => {
        try { return decodeURIComponent(new URL(r.url).pathname.split('/').filter(Boolean).pop() || ''); }
        catch { return ''; }
      })();
      const slugTokens = extractSearchTokens(lastSeg.replace(/[-_+]/g, ' '));
      if (brand) {
        const brandTokens = extractSearchTokens(brand);
        const nameTokens = slugTokens.filter((t) => !brandTokens.includes(t));
        if (nameTokens.length && nameTokens.some((t) => /\d/.test(t))) nome = titleCase(nameTokens.join(' '));
      } else {
        const titleParts = (r.title || '').split(/\s*[|\u2013\u2014]\s*|\s+-\s+/)
          .map((x) => extractSearchTokens(x)).filter((x) => x.length);
        const knownStart = knownBrandAt(slugTokens, true);
        const knownEnd = knownBrandAt(slugTokens, false);
        const queryAt = slugTokens.join(' ').indexOf(queryTokens.join(' '));
        const rest = queryTokens.filter((t) => !slugTokens.includes(t));
        if (knownStart && slugTokens.length > knownStart.length) {
          brand = titleCase(knownStart.join(' '));
          nome = titleCase(slugTokens.slice(knownStart.length).join(' '));
        } else if (knownEnd && slugTokens.length > knownEnd.length) {
          brand = titleCase(knownEnd.join(' '));
          nome = titleCase(slugTokens.slice(0, -knownEnd.length).join(' '));
        } else if (queryAt > 0) {
          // Solo nome nello slug con maison prima: fugazzi-angel-dust.
          const before = slugTokens.slice(0, slugTokens.join(' ').slice(0, queryAt).split(' ').filter(Boolean).length);
          if (before.length) { brand = titleCase(before.join(' ')); nome = titleCase(queryTokens.join(' ')); }
        } else if (queryAt === 0 && slugTokens.length === queryTokens.length + 1) {
          // Solo nome con maison dopo: angel-dust-fugazzi. Suffisso lungo
          // ignoto è variante del nome (Angel Dust Vanilla Haze), non maison.
          brand = titleCase(slugTokens.slice(queryTokens.length).join(' '));
          nome = titleCase(queryTokens.join(' '));
        } else if (rest.length) {
          // Maison mai inventata dai token query assenti nello slug:
          // serve un segmento titolo esplicito che la dichiari.
          const titleBrand = titleParts.find((p) => p.join(' ') === rest.join(' '));
          if (titleBrand && slugTokens.length) {
            brand = titleCase(titleBrand.join(' '));
            nome = titleCase(slugTokens.join(' '));
          }
        } else if (slugTokens.length > 1 && slugTokens[0] === queryTokens[0]) {
          brand = titleCase(slugTokens[0]);
          nome = titleCase(slugTokens.slice(1).join(' '));
          for (const part of titleParts) {
            const after = slugTokens.slice(part.length);
            if (part.length > 1 && after.length >= 1
              && part.join(' ') === slugTokens.slice(0, part.length).join(' ')
              && part.every((t) => queryTokens.includes(t))) {
              brand = titleCase(part.join(' '));
              nome = titleCase(after.join(' '));
              break;
            }
          }
        } else if (slugTokens.length > 1 && slugTokens[slugTokens.length - 1] === queryTokens[0]) {
          brand = titleCase(slugTokens[slugTokens.length - 1]);
          nome = titleCase(slugTokens.slice(0, -1).join(' '));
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
    // Soglia identità web: token lungo/numerico assente o più di un typo
    // = altro profumo, non ipotesi plausibile (assenti veri, Baronessa).
    if (cov.missing.some((t) => t.length >= 5 || /\d/.test(t))) continue;
    if (cov.fuzzy > 1) continue;
    const conc = allowed.ok ? allowed.concentrazione : extractRequestedConcentrationHint(r.url.replace(/[-_]/g, ' ')) || null;
    const key = `${foldPerfumeText(brand)}::${foldPerfumeText(nome)}::${concentrationBucket(conc || '')}::${sourceType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = sourceType === 'casa' ? 82 : sourceType === 'rivenditore' ? 74 : 62;
    // Identita' esatta (token brand+nome == query) sopra le varianti con
    // parole extra nel nome (es. Angel Dust Vanilla Haze distinta, sotto).
    const extraTokens = candTokens.filter((t) => !queryTokens.includes(t)).length;
    const exactIdentity = extraTokens === 0 && cov.covered === queryTokens.length;
    const requestedConc = concentrationBucket(extractRequestedConcentrationHint(query) || '');
    const candConc = concentrationBucket(conc || '');
    const concScore = requestedConc
      ? (candConc === requestedConc ? 6 : candConc ? -6 : -3)
      : (candConc === 'edp' ? 3 : candConc === 'edt' ? 2 : candConc === 'extrait' ? 1 : 0);
    const score = base - cov.fuzzy * 4 + (exactIdentity ? 10 : 0) - extraTokens * 12 + concScore;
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
  const sorted = out.sort((a, b) => b.score - a.score || a.brand.localeCompare(b.brand));
  const deduped: WebCandidate[] = [];
  const identitySeen = new Set<string>();
  for (const c of sorted) {
    const k = `${foldPerfumeText(c.brand)}::${foldPerfumeText(c.nome)}::${concentrationBucket(c.concentrazione || '')}`;
    if (identitySeen.has(k)) continue;
    identitySeen.add(k);
    deduped.push(c);
  }
  return deduped.slice(0, 6);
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
