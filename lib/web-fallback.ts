// Fallback fuori catalogo, controllato e dichiarato.
// Quando il DB non trova il profumo (brand+nome o solo nome), si cerca sul
// web SOLO su domini ammessi: casa nota e rivenditori autorizzati prima;
// Fragrantica/Parfumo solo come riferimento personale dichiarato, in
// quarantena diritti. Nessuna IA generativa: parsing deterministico di
// titolo/slug e delle note dichiarate in pagina casa/rivenditore (tradotte
// e armonizzate in italiano, originale in differenze), provenienza per
// candidato, conferma umana. Candidato senza note = dichiarato mancante,
// mai scheda vuota presentata utile. La chiamata web
// (Tavily) passa dai tetti ai_calls nel chiamante e viene dichiarata:
// non è "zero IA" e non va presentata come tale.
import { foldPerfumeText, extractSearchTokens, concentrationBucket, extractRequestedConcentrationHint, canonicalConcentration } from './perfume-resolver';
import { tokenMatch, type CatalogCandidate } from './catalog-candidates';
import { parseAllowedLink, RETAILER_HOSTS, officialHostForBrand } from './source-policy';
import { tavilySearch, hasTavilyKey, type WebSearchResult } from './web-search';
import { fetchDeclaredPage } from './import-fetch';
import { applyCandidateNotes, type NoteOriginali } from './note-parser.mjs';
import { classifyReferenceLink, parseReferencePage } from './reference-link.mjs';

export type WebSourceType = 'casa' | 'rivenditore' | 'riferimento-personale';
export interface WebCandidate extends Omit<CatalogCandidate, 'source'> {
  source: 'web';
  sourceType: WebSourceType;
  url: string;
  host: string;
  /** Note italiane armonizzate dalla pagina fonte, prima della conferma. */
  note_testa?: string | null;
  note_cuore?: string | null;
  note_fondo?: string | null;
  /** Note lineari senza livelli dichiarati: restano lineari. */
  note?: string | null;
  note_originali?: NoteOriginali;
  noteStato?: 'verificate' | 'mancanti';
  noteFonte?: { host: string; tipo: string };
  foto?: { url: string; fonte: string; fonteUrl: string; host: string; diritto: string; registrata_il: string } | null;
}

const REFERENCE_HOSTS = ['fragrantica.com', 'fragrantica.it', 'parfumo.com', 'parfumo.net'];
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
const NEWS_SEGMENTS = new Set([
  'news', 'article', 'articles', 'blog', 'journal', 'magazine', 'stories',
  'story', 'press', 'editorial', 'guide', 'guides', 'review', 'reviews',
]);
const CONC_PHRASES: Array<[string[], string]> = [
  [['extrait', 'de', 'parfum'], 'Extrait de Parfum'],
  [['eau', 'de', 'parfum'], 'Eau de Parfum'],
  [['eau', 'de', 'toilette'], 'Eau de Toilette'],
  [['eau', 'de', 'cologne'], 'Eau de Cologne'],
];
/** Nome senza frase concentrazione in coda: stessa identità da URL varianti. */
function stripConcentrationPhrase(nome: string): { nome: string; conc: string | null } {
  const tokens = extractSearchTokens(nome);
  for (const [phrase, label] of CONC_PHRASES) {
    if (tokens.length > phrase.length
      && tokens.slice(-phrase.length).join(' ') === phrase.join(' ')) {
      return { nome: titleCase(tokens.slice(0, -phrase.length).join(' ')), conc: label };
    }
  }
  return { nome, conc: null };
}
/** "Fugazzi Fragrances" e "Fugazzi" sono la stessa maison. */
const CONC_TOKENS = new Set(['extrait','eau','de','parfum','toilette','cologne','edp','edt','edc']);
const SAMPLE_TOKENS = new Set(['sample','samples','vial','vials','miniature','mini','decant','decants','campione','campioni','discovery']);
const CAMPAIGN_TOKENS = new Set(['campaign','campagna']);
/** Maison ripetuta nel nome (Fugazzi / Fugazzi Angel Dust) = stessa identità. */
function stripRepeatedBrand(nome: string, brand: string): string {
  const bt = extractSearchTokens(brand);
  let nt = extractSearchTokens(nome);
  while (bt.length && nt.length > bt.length && nt.slice(0, bt.length).join(' ') === bt.join(' ')) {
    nt = nt.slice(bt.length);
  }
  while (bt.length && nt.length > bt.length && nt.slice(-bt.length).join(' ') === bt.join(' ')) {
    nt = nt.slice(0, -bt.length);
  }
  return nt.length ? titleCase(nt.join(' ')) : nome;
}
function normalizeBrand(brand: string): string {
  const tokens = extractSearchTokens(brand);
  if (tokens.length > 1 && ['fragrances', 'fragrance'].includes(tokens[tokens.length - 1])) {
    return titleCase(tokens.slice(0, -1).join(' '));
  }
  return brand;
}

export function webResultsToCandidates(results: WebSearchResult[], query: string): WebCandidate[] {
  const queryTokens = extractSearchTokens(query);
  if (!queryTokens.length) return [];
  const out: WebCandidate[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    let host = '';
    try { host = new URL(r.url).hostname.toLowerCase().replace(/^www\./, ''); } catch { continue; }
    // News/articoli non sono schede prodotto: mai candidati identità.
    let pathSegs: string[] = [];
    try { pathSegs = new URL(r.url).pathname.toLowerCase().split('/').filter(Boolean); } catch { continue; }
    if (host.startsWith('news.') || pathSegs.some((s) => NEWS_SEGMENTS.has(s))) continue;
    // Campioni/formati prova e pagine campaign non sono identità prodotto,
    // salvo richiesta esplicita nella query.
    // Token grezzi senza tetto: extractSearchTokens tronca a 8 e
    // /eu_en/havana-tonka-campaign perderebbe proprio "campaign".
    const resultTokens = new Set(foldPerfumeText(`${r.url} ${r.title || ''}`).split(' ').filter(Boolean));
    const queryAsksSample = queryTokens.some((t) => SAMPLE_TOKENS.has(t) || t === '2ml');
    const queryAsksCampaign = queryTokens.some((t) => CAMPAIGN_TOKENS.has(t));
    const isSample = Array.from(resultTokens).some((t) => SAMPLE_TOKENS.has(t) || t === '2ml' || t === '1ml')
      || /\b(?:1[.,]5|2)\s*ml\b/.test(`${r.url} ${r.title || ''}`.toLowerCase().replace(/[-_]/g, ' '));
    if (isSample && !queryAsksSample) continue;
    if (Array.from(resultTokens).some((t) => CAMPAIGN_TOKENS.has(t)) && !queryAsksCampaign) continue;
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
      const slugTokens = extractSearchTokens(lastSeg.replace(/[-_+]/g, ' '))
        .filter((t) => !CONC_TOKENS.has(t));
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
    brand = normalizeBrand(brand);
    const stripped = stripConcentrationPhrase(nome);
    nome = stripRepeatedBrand(stripped.nome, brand);
    // Concentrazione non è mai maison: slug solo nome+Extrait senza casa
    // dichiarata è duplicato senza maison, non candidato.
    if (extractSearchTokens(brand).every((t) => CONC_TOKENS.has(t))) continue;
    if (extractSearchTokens(nome).every((t) => CONC_TOKENS.has(t))) continue;
    // Parsing numerico spazzatura (brand "100", nome "9353", ID articolo):
    // numeri puri ammessi solo se l'utente li ha scritti nella query.
    const brandTokens = extractSearchTokens(brand);
    const nomeTokens = extractSearchTokens(nome);
    const numericGarbage = (tokens: string[]) => tokens.length > 0
      && tokens.every((t) => /^\d+$/.test(t))
      && !tokens.every((t) => queryTokens.includes(t));
    if (numericGarbage(brandTokens) || numericGarbage(nomeTokens)) continue;
    if (nomeTokens.some((t) => /^\d{5,}$/.test(t) && !queryTokens.includes(t))) continue;
    if (brandTokens.some((t) => NEWS_SEGMENTS.has(t))) continue;
    const candTokens = extractSearchTokens(`${brand} ${nome}`);
    const cov = coverage(queryTokens, candTokens);
    // Copertura piena della query, oppure nome esatto con query solo nome.
    const nameExact = foldPerfumeText(nome) === foldPerfumeText(query);
    if (cov.covered < queryTokens.length && !nameExact) continue;
    // Soglia identità web: token lungo/numerico assente o più di un typo
    // = altro profumo, non ipotesi plausibile (assenti veri, Baronessa).
    if (cov.missing.some((t) => t.length >= 5 || /\d/.test(t))) continue;
    if (cov.fuzzy > 1) continue;
    const conc = canonicalConcentration(
      (allowed.ok ? allowed.concentrazione : null)
      || stripped.conc
      || extractRequestedConcentrationHint(`${r.url.replace(/[-_]/g, ' ')} ${r.title || ''}`),
    ) || null;
    const key = `${foldPerfumeText(brand)}::${foldPerfumeText(nome)}::${concentrationBucket(conc || '')}::${sourceType}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = sourceType === 'casa' ? 82 : sourceType === 'rivenditore' ? 74 : 62;
    // Identita' esatta (token brand+nome == query) sopra le varianti con
    // parole extra nel nome (es. Angel Dust Vanilla Haze distinta, sotto).
    // Solo nome: la maison trovata non è una parola extra, è l'ipotesi.
    const extraTokens = nameExact
      ? nomeTokens.filter((t) => !queryTokens.includes(t)).length
      : candTokens.filter((t) => !queryTokens.includes(t)).length;
    const exactIdentity = extraTokens === 0 && cov.covered === queryTokens.length;
    const requestedConc = concentrationBucket(extractRequestedConcentrationHint(query) || '');
    const candConc = concentrationBucket(conc || '');
    const concScore = requestedConc
      ? (candConc === requestedConc ? 6 : candConc ? -6 : -3)
      : (candConc === 'edp' ? 3 : candConc === 'edt' ? 2 : candConc === 'extrait' ? 1 : 0);
    const score = base - cov.fuzzy * 4 + (exactIdentity ? 10 : 0) - extraTokens * 12 + concScore;
    // Soglia candidati web: deboli con troppe parole extra fuori, mai
    // ipotesi quasi a caso tra i candidati fuori DB.
    if (extraTokens > 3 || score < 52) continue;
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
        ? ['fonte non ufficiale: uso personale dichiarato, diritti in quarantena multiutente']
        : ['non nel DB: conferma tu, note dalla pagina fonte'],
      note_testa: null, note_cuore: null, note_fondo: null, note: null,
      note_originali: { testa: null, cuore: null, fondo: null, lineari: null },
      noteStato: 'mancanti',
      noteFonte: { host, tipo: sourceType },
      brandDalCatalogo: false, conflittoConcentrazione: false,
    });
  }
  // Duplicato senza maison: slug solo nome+concentrazione spezzato in
  // brand "Angel" / nome "Dust" quando esiste già identità nome esatto
  // con stessa concentrazione (Fugazzi Angel Dust Extrait).
  const exactName = out.filter((c) => foldPerfumeText(c.nome) === foldPerfumeText(query));
  const cleaned = out.filter((c) => {
    const splitName = foldPerfumeText(`${c.brand} ${c.nome}`) === foldPerfumeText(query)
      && foldPerfumeText(c.nome) !== foldPerfumeText(query);
    if (!splitName) return true;
    const bucket = concentrationBucket(c.concentrazione || '');
    return !exactName.some((e) => e !== c
      && (!bucket || concentrationBucket(e.concentrazione || '') === bucket));
  });
  const sorted = cleaned.sort((a, b) => b.score - a.score || a.brand.localeCompare(b.brand));
  // Dedupe stessa identità da URL varianti (Fragrantica/Parfumo/rivenditore):
  // concentrazione nota distinta resta distinta (EDP ≠ Extrait), ma la
  // variante senza concentrazione dichiarata non duplica quella nota.
  const deduped: WebCandidate[] = [];
  for (const c of sorted) {
    const sameName = deduped.filter((d) => foldPerfumeText(d.brand) === foldPerfumeText(c.brand)
      && foldPerfumeText(d.nome) === foldPerfumeText(c.nome));
    const cBucket = concentrationBucket(c.concentrazione || '');
    if (sameName.some((d) => concentrationBucket(d.concentrazione || '') === cBucket)) continue;
    if (!cBucket && sameName.length) continue;
    const unknownIdx = deduped.findIndex((d) => foldPerfumeText(d.brand) === foldPerfumeText(c.brand)
      && foldPerfumeText(d.nome) === foldPerfumeText(c.nome)
      && !concentrationBucket(d.concentrazione || ''));
    if (cBucket && unknownIdx >= 0) deduped.splice(unknownIdx, 1);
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
const WEB_CACHE = new Map<string, { at: number; value: WebFallbackOutcome }>();
export async function searchWebFallback(query: string, brandHint: string, timeoutMs = 4500): Promise<WebFallbackOutcome> {
  const cacheKey = `${foldPerfumeText(brandHint)}::${foldPerfumeText(query)}`;
  const cached = WEB_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < 30 * 60 * 1000) {
    return { ...cached.value, candidati: cached.value.candidati.map((c) => ({ ...c })), chiamateWeb: 0, motivo: `${cached.value.motivo} Cache 30 minuti.` };
  }
  if (!hasTavilyKey()) return { candidati: [], chiamateWeb: 0, motivo: 'Ricerca web non configurata: nessun fallback fuori catalogo.' };
  const res = await tavilySearch(`"${query}" perfume`, {
    maxResults: 10, includeDomains: webFallbackDomains(brandHint), timeoutMs,
  });
  if (!res) return { candidati: [], chiamateWeb: 1, motivo: 'Ricerca web fuori catalogo senza risultati ammessi.' };
  const candidati = await enrichWebCandidates(webResultsToCandidates(res.results, query), 3500);
  const outcome = {
    candidati, chiamateWeb: 1,
    motivo: candidati.length
      ? 'Ipotesi web con provenienza, conferma tua.'
      : 'Ricerca web senza identità verificabile.',
  };
  if (candidati.length) WEB_CACHE.set(cacheKey, { at: Date.now(), value: outcome });
  return outcome;
}

/**
 * Arricchimento parallelo prima dell'unica conferma: casa/rivenditore e
 * Fragrantica/Parfumo (note tradotte/armonizzate + foto bottiglia uso
 * personale quarantena). Timeout breve per candidato: fetch fallito =
 * note/foto mancanti dichiarate, mai invenzioni o attesa due step.
 */
export async function enrichWebCandidates(candidati: WebCandidate[], timeoutMs = 3500): Promise<WebCandidate[]> {
  return Promise.all(candidati.map(async (c) => {
    try {
      if (c.sourceType === 'riferimento-personale') {
        const link = classifyReferenceLink(c.url);
        if (!link.ok || !link.domain) return { ...applyCandidateNotes(c, null), foto: null };
        const page = await fetchDeclaredPage(link.url!, link.domain, timeoutMs);
        const preview = parseReferencePage(link, page.ok ? page.text : '');
        const base = (c.differenze || []).filter((d) => !/note non copiate/i.test(d));
        return {
          ...c,
          brand: preview.brand || c.brand, nome: preview.nome || c.nome,
          concentrazione: preview.concentrazione || c.concentrazione,
          anno: preview.anno || c.anno,
          note_testa: preview.note_testa, note_cuore: preview.note_cuore,
          note_fondo: preview.note_fondo, note: preview.note,
          note_originali: preview.note_originali, noteStato: preview.noteStato,
          noteFonte: { host: c.host, tipo: c.sourceType }, foto: preview.foto,
          differenze: [...base, ...preview.differenze,
            ...(page.ok ? [] : ['pagina riferimento non letta entro timeout: anteprima da link'])],
        };
      }
      const page = await fetchDeclaredPage(c.url, c.host, timeoutMs);
      return { ...applyCandidateNotes(c, page.ok ? page.text : null), foto: null };
    } catch {
      return { ...applyCandidateNotes(c, null), foto: null,
        differenze: [...(c.differenze || []), 'arricchimento note/foto non riuscito entro timeout'] };
    }
  }));
}
