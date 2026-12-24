// Import nuovi brand: motore generico multi-fonte, non legato a un sito.
// Casa preferita per provenienza, poi rivenditori e riferimenti dichiarati:
// adattatori leggeri (sitemap, Shopify, WooCommerce, JSON-LD/OpenGraph,
// JSON incorporato, link prodotto/collezione) con limiti espliciti.
// Nessuna nota inventata; foto mai importate senza diritto registrato.
export const foldImport = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
export const SOURCE_RANK = { casa: 0, rivenditore: 1, riferimento: 2, sconosciuta: 3, catalogo: 0 };
export function normalizeSourceType(value) {
  const v = foldImport(value);
  if (['casa','official','ufficiale','brand'].includes(v)) return 'casa';
  if (['rivenditore','retailer','negozio','store'].includes(v)) return 'rivenditore';
  if (['riferimento','reference','riferimento personale','aggregatore'].includes(v)) return 'riferimento';
  if (v === 'catalogo') return 'catalogo';
  return 'sconosciuta';
}
export const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, ''); } catch { return ''; } };
const decode = (s) => String(s ?? '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&euro;/g, '€');
export function htmlToLines(html) {
  return decode(String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
export function concentrationFromText(text) {
  const f = foldImport(text);
  if (/\b(extrait de parfum|extrait|pure perfume|extract)\b/.test(f)) return 'Extrait de Parfum';
  if (/\b(eau de parfum intense|edp intense)\b/.test(f)) return 'Eau de Parfum Intense';
  if (/\b(eau de parfum|edp)\b/.test(f)) return 'Eau de Parfum';
  if (/\b(eau de toilette|edt)\b/.test(f)) return 'Eau de Toilette';
  if (/\b(eau de cologne|edc)\b/.test(f)) return 'Eau de Cologne';
  if (/\bparfum\b/.test(f)) return 'Parfum';
  return null;
}
const EXCLUDED = [
  ['discovery set', /\b(discovery|sample set|set di campioni|set campioni|set of samples|coffret decouverte|kesif seti|discovery seti)\b/],
  ['campione', /\b(sample|vial|miniature|mini spray|travel spray|1[.,]5\s*ml|2\s*ml)\b/],
  ['tester', /\b(tester|testeur)\b/],
  ['ricarica', /\b(refill|ricarica|recharge|ricarica con nebulizzatore)\b/],
  ['set regalo', /\b(gift set|gift box|gift card|carte cadeau|coffret cadeau|set regalo|bundle|duo|trio set|mini set|pack|set)\b/],
  ['candela', /\b(candle|candles|candela|candele|bougie|home fragrance|diffuser|diffusore)\b/],
  ['corpo', /\b(body lotion|body cream|creme corps|crema corpo|body wash|body mist|bodyfoam|brume corporelle|shower gel|shower oil|satin shower|gel douche|dry shampoo|shampoo|soap|savon|hair mist|deodorant|deodorante|lait corps|lait pour le corps|body milk|latte corpo|latte per il corpo|laundry detergent|detergent a lessive|lessive)\b/],
  ['olio separato', /\b(sublime oil|sublime oils|perfume oil|fragrance oil|huile parfumee)\b/],
  ['accessorio', /\b(booklet|leaflet|shopper bag|tote bag|luggage belt|ceinture a bagages|toiletry bag|cap|casquette|cappello|borsa|mug|cardholder|corkscrew|ice scoop)\b/],
  ['bulk', /\bbulk\b/],
];
const GENERIC_NAMES = new Set(['perfumes','perfume','fragrances','fragrance','parfums','profumi','shop','store','all products','collection','collezione','home','official webshop','webshop','eau de parfum','eau de toilette','extrait de parfum','client challenge','just a moment','access denied','captcha','attention required']);
export const isGenericProductName = (name) => {
  const f = foldImport(name);
  return !f || GENERIC_NAMES.has(f) || /^\d+% concentration$/.test(f) || f.length < 2 || /\b(perfumes|fragrances|parfums|profumi|collection|collezione)$/.test(f);
};
export function brandEvidenceIn(brand, text) {
  const tokens = foldImport(brand).split(' ').filter((x) => x.length > 2);
  const words = new Set(foldImport(text).split(' '));
  return tokens.length > 0 && tokens.every((t) => words.has(t));
}
export function exclusionReason(text) {
  const f = foldImport(text);
  return EXCLUDED.find(([, re]) => re.test(f))?.[0] || null;
}
export function parseSitemapLocs(xml) {
  return [...String(xml ?? '').matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)].map((m) => decode(m[1].trim()));
}
const PRODUCT_PATH = /\/(product|products|prodotto|prodotti|fragrance|fragrances|perfume|perfumes|parfum|profumo|profumi)\//i;
export function isProductUrl(url) {
  try {
    const u = new URL(url);
    if (/\/(product-category|product_cat|categoria|category|categories|collections|collection|shop|brands|brand|marchi|marques)\//i.test(u.pathname)) return false;
    return PRODUCT_PATH.test(u.pathname) || /\/p-[a-z0-9-]+\.html$/i.test(u.pathname);
  } catch { return false; }
}
const NON_PRODUCT_PATH = /\/(cart|checkout|account|login|register|wishlist|compare|search|blog|news|about|chi-siamo|contact|contatti|privacy|terms|termini|faq|shipping|spedizioni|returns|resi)(\/|$)/i;
export function isLikelyProductUrl(url, label = '', brand = '') {
  try {
    const u = new URL(url);
    if (NON_PRODUCT_PATH.test(u.pathname)) return false;
    if (isProductUrl(url)) return true;
    const segments = u.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return false;
    const hay = foldImport(`${label} ${u.pathname.replace(/[-_/]/g, ' ')}`);
    if (/\/(brands|brand|collections|collection|category|categories|categoria|shop|store)(\/|$)/i.test(u.pathname)) return false;
    return Boolean(concentrationFromText(hay)
      || /\b(perfume|fragrance|parfum|profumo|extrait|eau de)\b/.test(hay));
  } catch { return false; }
}
export function isCollectionUrl(url, label = '', brand = '', sourceType = 'casa') {
  try {
    const u = new URL(url);
    if (NON_PRODUCT_PATH.test(u.pathname) || isProductUrl(url)) return false;
    const hay = foldImport(`${label} ${u.pathname.replace(/[-_/]/g, ' ')}`);
    const brandHere = brandEvidenceIn(brand, hay);
    // Negozio/riferimento: solo collezione della maison dichiarata, mai
    // l'intero catalogo o le collezioni di altre maison.
    if (normalizeSourceType(sourceType) !== 'casa') return brandHere;
    return brandHere
      || /\b(collection|collections|collezione|shop|store|catalog|catalogo|perfumes|fragrances|parfums|profumi)\b/.test(hay);
  } catch { return false; }
}
export function extractLinks(html, baseUrl) {
  const out = [];
  for (const m of String(html ?? '').matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const url = new URL(decode(m[1]), baseUrl);
      url.hash = '';
      out.push({ url: url.toString(), label: htmlToLines(m[2]).join(' ') });
    } catch {}
  }
  return out;
}
function meta(html, key) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${key}["']`, 'i');
  return decode((String(html).match(re) || String(html).match(re2) || [])[1] || '').trim();
}
function jsonLdProducts(html) {
  const products = [];
  for (const m of String(html ?? '').matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(decode(m[1]));
      const walk = (x) => {
        if (!x || typeof x !== 'object') return;
        if (Array.isArray(x)) return x.forEach(walk);
        const type = Array.isArray(x['@type']) ? x['@type'] : [x['@type']];
        if (type.includes('Product')) products.push(x);
        Object.values(x).forEach(walk);
      };
      walk(data);
    } catch {}
  }
  return products;
}
export function cleanProductName(raw, brand) {
  let name = decode(raw).replace(/\s+/g, ' ').trim();
  name = name.split(/\s+[|–—]\s+/)[0].trim();
  const brandFold = foldImport(brand);
  if (brandFold && foldImport(name).startsWith(`${brandFold} `)) {
    name = name.split(/\s+/).slice(brand.trim().split(/\s+/).length).join(' ');
  }
  name = name
    .replace(/\b(extrait de parfum|eau de parfum intense|eau de parfum|eau de toilette|eau de cologne|pure perfume|extract|extrait|edp|edt|edc|parfum)\b/gi, ' ')
    .replace(/\b\d+(?:[.,]\d+)?\s*(ml|cl|oz)\b/gi, ' ')
    .replace(/\s*[-–—:]\s*$/, '').replace(/\s+/g, ' ').trim();
  return name;
}
const noteList = (s) => String(s ?? '').split(/[,;•·]/).map((x) => x.replace(/^and\s+/i, '').trim())
  .filter((x) => x.length >= 2 && x.length <= 60 && !/^(notes?|pyramid|description|ingredients?)$/i.test(x));
export function parseNotes(lines) {
  const joined = lines.join('\n');
  const pyramid = joined.match(/pyramid\s*:?\s*\n([^\n]+)\n([^\n]+)\n([^\n]+)/i);
  if (pyramid) {
    const [testa, cuore, fondo] = [noteList(pyramid[1]), noteList(pyramid[2]), noteList(pyramid[3])];
    if (testa.length && cuore.length && fondo.length) {
      return { note_testa: testa.join(', '), note_cuore: cuore.join(', '), note_fondo: fondo.join(', '), note: null, evidenzaNote: 'piramide dichiarata' };
    }
  }
  const labelled = {};
  const labels = [
    ['note_testa', /^(top notes?|note di testa|notes de tete)\s*:?\s*(.*)$/i],
    ['note_cuore', /^(heart notes?|middle notes?|note di cuore|notes de coeur)\s*:?\s*(.*)$/i],
    ['note_fondo', /^(base notes?|note di fondo|notes de fond)\s*:?\s*(.*)$/i],
    ['note', /^(notes?|note olfattive)\s*:?\s*(.*)$/i],
  ];
  lines.forEach((line, i) => {
    for (const [field, re] of labels) {
      const m = line.match(re);
      if (!m || labelled[field]) continue;
      const value = m[2]?.trim() || lines[i + 1] || '';
      const notes = noteList(value.replace(/\.\s+This is.*$/i, '').replace(/\.\s+.*longevity.*$/i, ''));
      if (notes.length >= 2) labelled[field] = notes.join(', ');
    }
  });
  if (labelled.note_testa || labelled.note_cuore || labelled.note_fondo) {
    return { note_testa: labelled.note_testa || null, note_cuore: labelled.note_cuore || null, note_fondo: labelled.note_fondo || null, note: null, evidenzaNote: 'livelli dichiarati' };
  }
  if (labelled.note) return { note_testa: null, note_cuore: null, note_fondo: null, note: labelled.note, evidenzaNote: 'note dichiarate senza livelli' };
  // Pekji e case simili: titolo, riga note separata da virgole, formato/concentrazione.
  for (let i = 0; i < Math.min(lines.length - 1, 80); i += 1) {
    const cleanedLine = lines[i].replace(/\b\d+(?:[.,]\d+)?\s*(ml|fl\.?\s*oz\.?).*$/i, '').trim();
    const notes = noteList(cleanedLine);
    if (notes.length >= 4 && (concentrationFromText(lines[i]) || concentrationFromText(lines[i + 1]) || concentrationFromText(lines[i + 2] || '') || /\b\d+\s*ml\b/i.test(lines[i + 1])) && lines[i].length < 320 && !/discovery set|add to cart/i.test(lines[i])) {
      return { note_testa: null, note_cuore: null, note_fondo: null, note: notes.join(', '), evidenzaNote: 'note dichiarate senza livelli' };
    }
  }
  return { note_testa: null, note_cuore: null, note_fondo: null, note: null, evidenzaNote: null };
}
function brandNameFrom(value) {
  if (!value) return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return brandNameFrom(value[0]);
  return String(value.name || value['@id'] || '').trim();
}
function canonicalUrl(html, url) {
  const m = String(html).match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i)
    || String(html).match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i);
  try { return m ? new URL(decode(m[1]), url).toString() : url; } catch { return url; }
}
export function brandMatches(declared, brand, haystack = '') {
  const d = foldImport(declared); const b = foldImport(brand);
  if (!d || !b) return true;
  if (d === b || d.includes(b) || b.includes(d)) return true;
  const hay = foldImport(haystack);
  return b.split(' ').filter((x) => x.length > 2).every((t) => hay.split(' ').includes(t));
}
export function parseProductPage(html, url, brand, source = {}) {
  const products = jsonLdProducts(html);
  const product = products[0] || {};
  const title = product.name || meta(html, 'og:title') || (String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) ? htmlToLines(String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)[1]).join(' ') : '')
    || (String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i) ? decode(String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)[1]) : '');
  const lines = [...htmlToLines(product.description || meta(html, 'og:description') || meta(html, 'description')), ...htmlToLines(html)];
  const description = product.description || meta(html, 'og:description') || meta(html, 'description');
  const sourceType = normalizeSourceType(source.sourceType || source.tipo || 'sconosciuta');
  const sourceHost = hostOf(url);
  const brandDeclared = brandNameFrom(product.brand) || meta(html, 'og:brand') || meta(html, 'product:brand') || '';
  const variantText = JSON.stringify(product.offers || product.variants || '');
  // Concentrazione solo da titolo/URL/descrizione dichiarata/varianti o
  // righe accanto al titolo: mai da menu, correlati o footer.
  const titleWords = foldImport(cleanProductName(title, brand)).split(' ').filter((x) => x.length > 2);
  const titleLine = lines.findIndex((line) => titleWords.length && titleWords.every((w) => foldImport(line).split(' ').includes(w)));
  const nearTitle = titleLine >= 0 ? lines.slice(Math.max(0, titleLine - 2), titleLine + 4).join('\n') : '';
  const concentrations = [...new Set([
    concentrationFromText(`${title}\n${url}`),
    concentrationFromText(description || ''),
    concentrationFromText(nearTitle),
    concentrationFromText(variantText),
  ].filter(Boolean))];
  const concentrazione = concentrations[0] || null;
  const nome = cleanProductName(title, brand);
  const notes = parseNotes(lines.length ? lines : htmlToLines(description));
  const mismatch = brandDeclared && !brandMatches(brandDeclared, brand, `${title} ${url}`)
    ? `altra maison dichiarata: ${brandDeclared}`
    : (sourceType !== 'casa' && !brandEvidenceIn(brand, `${title} ${url} ${brandDeclared}`)
      ? 'maison non evidente nella fonte' : null);
  const fonte = {
    url, host: sourceHost, tipo: sourceType,
    label: source.label || sourceHost,
    adapter: source.adapter || 'pagina-prodotto',
    evidenza: title ? `titolo: ${title}` : 'titolo non letto',
  };
  return {
    brand, nome, concentrazione, concentrazioni: concentrations,
    fonte_url: url, canonical_url: canonicalUrl(html, url),
    sourceType, sourceHost, officialHost: sourceType === 'casa' ? sourceHost : null,
    sourceLabel: fonte.label, adapter: fonte.adapter, fonti: [fonte],
    brandDeclared: brandDeclared || null,
    evidenza: [title ? `titolo: ${title}` : null, brandDeclared ? `maison dichiarata: ${brandDeclared}` : null,
      concentrazione ? `concentrazione dichiarata: ${concentrazione}` : 'concentrazione non dichiarata', notes.evidenzaNote].filter(Boolean).join(' · '),
    ...notes,
    identityOnly: !(notes.note_testa || notes.note_cuore || notes.note_fondo || notes.note),
    excluded: exclusionReason(`${title} ${url}`) || mismatch
      || (isGenericProductName(nome) ? 'pagina non prodotto' : null)
      || (/\b(scented candle|candela profumata|bougie parfumee|home fragrance|home\s*\/\s*(candles|candele)|category\s*:\s*(candles|candele))\b/i.test(lines.slice(0, 120).join(' ')) ? 'candela' : null),
  };
}
export const candidateKey = (c) => `${foldImport(c.brand)}|${foldImport(c.nome)}|${foldImport(c.concentrazione || '')}`;
const noteScore = (c) => [c.note_testa, c.note_cuore, c.note_fondo, c.note].filter(Boolean).length;
const candidateScore = (c) => (SOURCE_RANK[normalizeSourceType(c.sourceType)] ?? 3) * 10 - noteScore(c) * 2
  + (/^\/(it|fr|de|es|pt|nl|tr)\//i.test(new URL(c.fonte_url || 'https://x.example/').pathname) ? 2
    : /^\/en\//i.test(new URL(c.fonte_url || 'https://x.example/').pathname) ? 0.5 : 0);
export function mergeCandidates(candidates) {
  const expanded = [];
  for (const c of candidates || []) {
    if (!c?.nome || isGenericProductName(c.nome)) continue;
    const concs = Array.isArray(c.concentrazioni) && c.concentrazioni.length > 1 && !c.concentrazione
      ? c.concentrazioni : [c.concentrazione || null];
    for (const concentrazione of concs) expanded.push({ ...c, concentrazione });
  }
  const byName = new Map();
  for (const c of expanded) {
    const nameKey = `${foldImport(c.brand)}|${foldImport(c.nome)}`;
    if (!byName.has(nameKey)) byName.set(nameKey, []);
    byName.get(nameKey).push(c);
  }
  const out = [];
  for (const group of byName.values()) {
    const knownConcs = [...new Set(group.map((c) => foldImport(c.concentrazione || '')).filter(Boolean))];
    const buckets = new Map();
    const specificConcs = knownConcs.filter((x) => x !== 'parfum');
    for (const c of group) {
      let conc = foldImport(c.concentrazione || '');
      if (!conc && knownConcs.length === 1) conc = knownConcs[0];
      // «Parfum» generico da locale/traduzione non crea variante se esiste
      // una sola concentrazione specifica dichiarata per lo stesso nome.
      if (conc === 'parfum' && specificConcs.length === 1) conc = specificConcs[0];
      if (!conc) {
        const pathOf = (x) => { try { return new URL(x.fonte_url).pathname.replace(/\/$/, ''); } catch { return ''; } };
        const sameUrl = group.filter((x) => x !== c && x.concentrazione && pathOf(x) && pathOf(x) === pathOf(c));
        const sameConcs = [...new Set(sameUrl.map((x) => foldImport(x.concentrazione)))];
        if (sameConcs.length === 1) conc = sameConcs[0];
      }
      if (!buckets.has(conc)) buckets.set(conc, []);
      buckets.get(conc).push(c);
    }
    for (const [bucketKey, bucket] of buckets.entries()) {
      const sorted = [...bucket].sort((a, b) => candidateScore(a) - candidateScore(b));
      const primary = { ...sorted[0] };
      const bucketConc = sorted.find((c) => foldImport(c.concentrazione || '') === bucketKey)?.concentrazione;
      if (bucketConc) primary.concentrazione = bucketConc;
      const fonti = [];
      const seenFonti = new Set();
      for (const c of sorted) {
        for (const f of c.fonti?.length ? c.fonti : [{ url: c.fonte_url, host: c.sourceHost || hostOf(c.fonte_url), tipo: normalizeSourceType(c.sourceType), label: c.sourceLabel || c.sourceHost || hostOf(c.fonte_url), adapter: c.adapter || 'pagina-prodotto', evidenza: c.evidenza || '' }]) {
          if (!f?.url || seenFonti.has(f.url)) continue;
          seenFonti.add(f.url); fonti.push(f);
        }
        for (const field of ['note_testa','note_cuore','note_fondo','note','concentrazione','brandDeclared']) {
          if (!primary[field] && c[field]) primary[field] = c[field];
        }
      }
      const noteVariants = [...new Set(sorted.map((c) => [c.note_testa,c.note_cuore,c.note_fondo,c.note].filter(Boolean).join('|')).filter(Boolean))];
      primary.fonti = fonti;
      primary.identityOnly = !(primary.note_testa || primary.note_cuore || primary.note_fondo || primary.note);
      primary.conflitti = noteVariants.length > 1 ? ['note diverse tra fonti: da confermare'] : [];
      primary.evidenza = [...new Set(sorted.map((c) => c.evidenza).filter(Boolean))].join(' · ');
      out.push(primary);
    }
  }
  return out.sort((a, b) => a.nome.localeCompare(b.nome) || String(a.concentrazione || '').localeCompare(String(b.concentrazione || '')));
}
export const dedupeCandidates = mergeCandidates;
async function mapChunks(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(...await Promise.all(items.slice(i, i + size).map(fn)));
  return out;
}
function structuredCandidates(html, baseUrl, brand, source) {
  const out = [];
  const seenObjects = new Set();
  const visit = (x, depth = 0) => {
    if (!x || typeof x !== 'object' || depth > 8 || seenObjects.has(x)) return;
    seenObjects.add(x);
    if (Array.isArray(x)) { x.slice(0, 300).forEach((v) => visit(v, depth + 1)); return; }
    const title = x.name || x.title || x.product_name || x.productName;
    const rawUrl = x.url || x.permalink || x.href || x.link || (x.handle ? `/products/${x.handle}` : null) || (x.slug ? `/product/${x.slug}` : null);
    const type = Array.isArray(x['@type']) ? x['@type'].join(' ') : String(x['@type'] || '');
    const looksProduct = /product/i.test(type) || x.product_type || x.vendor || x.brand || x.offers || x.price || x.variants;
    if (typeof title === 'string' && typeof rawUrl === 'string' && looksProduct) {
      try {
        const url = new URL(rawUrl, baseUrl).toString();
        const description = x.description || x.body_html || x.short_description || '';
        const lines = htmlToLines(description);
        const notes = parseNotes(lines);
        const declaredBrand = brandNameFrom(x.brand || x.vendor || '');
        const concentrazione = concentrationFromText(`${title} ${url} ${JSON.stringify(x.variants || x.offers || '')}`);
        const nomePulito = cleanProductName(title, brand);
        const productLike = isProductUrl(url) || /product/i.test(type)
          || (brandEvidenceIn(brand, `${title} ${url}`) && Boolean(concentrazione));
        const reason = exclusionReason(`${title} ${url} ${x.product_type || ''}`)
          || (isGenericProductName(nomePulito) ? 'pagina non prodotto' : null)
          || (declaredBrand && !brandMatches(declaredBrand, brand, `${title} ${url}`) ? `altra maison dichiarata: ${declaredBrand}` : null)
          || (normalizeSourceType(source.sourceType) !== 'casa' && !brandEvidenceIn(brand, `${title} ${url} ${declaredBrand}`) ? 'maison non evidente nella fonte' : null);
        if (!productLike && !reason) return;
        out.push({
          brand, nome: nomePulito, concentrazione, fonte_url: url,
          sourceType: normalizeSourceType(source.sourceType), sourceHost: hostOf(url),
          officialHost: normalizeSourceType(source.sourceType) === 'casa' ? hostOf(url) : null,
          sourceLabel: source.label || hostOf(url), adapter: source.adapter || 'json-incorporato',
          brandDeclared: declaredBrand || null,
          evidenza: `dati strutturati: ${title}${declaredBrand ? ` · maison dichiarata: ${declaredBrand}` : ''}${concentrazione ? ` · ${concentrazione}` : ''}`,
          fonti: [{ url, host: hostOf(url), tipo: normalizeSourceType(source.sourceType), label: source.label || hostOf(url), adapter: source.adapter || 'json-incorporato', evidenza: `dati strutturati: ${title}` }],
          ...notes, identityOnly: !(notes.note_testa || notes.note_cuore || notes.note_fondo || notes.note),
          excluded: reason,
        });
      } catch {}
    }
    Object.values(x).slice(0, 80).forEach((v) => visit(v, depth + 1));
  };
  for (const m of String(html ?? '').matchAll(/<script[^>]+type=["'](?:application\/ld\+json|application\/json)["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(decode(m[1]))); } catch {}
  }
  const nextData = String(html ?? '').match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (nextData) { try { visit(JSON.parse(decode(nextData[1]))); } catch {} }
  return out;
}

async function discoverSource({ brand, source, fetchPage, maxProducts, maxSitemaps, maxCollections }) {
  const start = new URL(source.url);
  const host = hostOf(source.url);
  const sourceType = normalizeSourceType(source.sourceType);
  const sameHost = (url) => { const h = hostOf(url); return h === host || h.endsWith(`.${host}`); };
  const excluded = []; const errors = []; const limits = [];
  const productUrls = new Map(); const collectionUrls = new Map();
  const structured = [];
  const addExcluded = (url, label, motivo) => {
    if (!excluded.some((x) => x.url === url && x.motivo === motivo)) excluded.push({ url, label, motivo, sourceType, sourceHost: host });
  };
  const localeOf = (url) => { try { return new URL(url).pathname.match(/^\/(it|fr|de|es|pt|nl|tr|en)(\/|$)/i)?.[1]?.toLowerCase() || ''; } catch { return ''; } };
  const productKey = (url) => { try { const u = new URL(url); return `${hostOf(url)}${u.pathname.replace(/^\/(it|fr|de|es|pt|nl|tr|en)(?=\/)/i, '')}`; } catch { return url; } };
  const addUrl = (url, label = '') => {
    try {
      const u = new URL(url, source.url); u.hash = '';
      ['utm_source','utm_medium','utm_campaign','add-to-cart','variation_id','attribute_pa_size'].forEach((k) => u.searchParams.delete(k));
      const clean = u.toString();
      if (!sameHost(clean)) return;
      if (isLikelyProductUrl(clean, label, brand)) {
        const reason = exclusionReason(`${label} ${clean}`);
        if (reason) addExcluded(clean, label, reason);
        else {
          const key = productKey(clean);
          const existing = productUrls.get(key);
          // Stesso prodotto in più lingue: una sola pagina, preferita
          // senza locale o inglese.
          if (!existing || (localeOf(existing.url) && localeOf(existing.url) !== 'en' && (!localeOf(clean) || localeOf(clean) === 'en'))) {
            productUrls.set(key, { url: clean, label });
          }
        }
      } else if ((isCollectionUrl(clean, label, brand, sourceType)
        || (u.pathname === start.pathname && (u.searchParams.has('page') || /\/page\/\d+/i.test(u.pathname))))
        && !collectionUrls.has(clean)) {
        collectionUrls.set(clean, label);
      }
    } catch {}
  };
  const collectFromHtml = (html, baseUrl, adapter) => {
    for (const link of extractLinks(html, baseUrl)) addUrl(link.url, link.label);
    for (const c of structuredCandidates(html, baseUrl, brand, { ...source, sourceType, adapter })) {
      if (!sameHost(c.fonte_url)) continue;
      if (c.excluded) addExcluded(c.fonte_url, c.nome, c.excluded);
      else structured.push(c);
    }
  };

  const input = await fetchPage(source.url, host).catch((e) => ({ ok: false, status: 0, text: '', finalUrl: source.url, error: e?.message }));
  let finalInputUrl = input?.finalUrl || source.url;
  if (input?.ok && sameHost(finalInputUrl)) {
    collectFromHtml(input.text, finalInputUrl, 'link-pagina');
    if (isProductUrl(finalInputUrl)) addUrl(finalInputUrl, brand);
  } else {
    errors.push({ url: source.url, motivo: input?.status ? `HTTP ${input.status}` : 'lettura fallita', sourceType, sourceHost: host });
    limits.push(`pagina iniziale non leggibile (${input?.status || 'rete'}): provati sitemap e cataloghi strutturati`);
    finalInputUrl = source.url;
  }

  // Collezioni/paginazione: un livello, cap dichiarato. Serve ai siti JS
  // dove la home non elenca prodotti ma la collezione è server-rendered.
  const collections = [...collectionUrls.keys()].slice(0, maxCollections);
  for (const url of collections) {
    if (productUrls.size >= maxProducts) break;
    const page = await fetchPage(url, host).catch(() => null);
    if (!page?.ok || !sameHost(page.finalUrl || url)) { errors.push({ url, motivo: page?.status ? `HTTP ${page.status}` : 'lettura fallita', sourceType, sourceHost: host }); continue; }
    collectFromHtml(page.text, page.finalUrl || url, 'link-collezione');
  }
  if (collectionUrls.size > maxCollections) limits.push(`collezioni lette ${maxCollections}/${collectionUrls.size}`);

  // Shopify products.json.
  const shopify = await fetchPage(new URL('/products.json?limit=250', start.origin).toString(), host).catch(() => null);
  if (shopify?.ok && sameHost(shopify.finalUrl || start.origin)) {
    try {
      const data = JSON.parse(shopify.text);
      for (const p of data.products || []) {
        const url = new URL(`/products/${p.handle}`, start.origin).toString();
        const vendor = p.vendor || '';
        const reason = exclusionReason(`${p.title} ${p.handle} ${p.product_type} ${(p.tags || []).join(' ')}`)
          || (vendor && !brandMatches(vendor, brand, `${p.title} ${url}`) ? `altra maison dichiarata: ${vendor}` : null);
        if (reason) { addExcluded(url, p.title, reason); continue; }
        if (sourceType !== 'casa' && !(vendor && brandMatches(vendor, brand))) continue;
        if (isGenericProductName(cleanProductName(p.title, brand))) continue;
        const lines = htmlToLines(p.body_html || '');
        const notes = parseNotes(lines);
        const concentrazione = concentrationFromText(`${p.title} ${p.handle} ${p.product_type || ''} ${(p.tags || []).join(' ')}`);
        structured.push({
          brand, nome: cleanProductName(p.title, brand), concentrazione, fonte_url: url,
          sourceType, sourceHost: host, officialHost: sourceType === 'casa' ? host : null,
          sourceLabel: source.label || host, adapter: 'shopify-products-json', brandDeclared: vendor || null,
          evidenza: `catalogo strutturato${vendor ? ` · maison dichiarata: ${vendor}` : ''}${concentrazione ? ` · ${concentrazione}` : ''}`,
          fonti: [{ url, host, tipo: sourceType, label: source.label || host, adapter: 'shopify-products-json', evidenza: `catalogo strutturato: ${p.title}` }],
          ...notes, identityOnly: !(notes.note_testa || notes.note_cuore || notes.note_fondo || notes.note),
        });
      }
    } catch {}
  }

  // WooCommerce Store API.
  const wooUrl = new URL('/wp-json/wc/store/v1/products?per_page=100', start.origin);
  if (sourceType !== 'casa') wooUrl.searchParams.set('search', brand);
  const woo = await fetchPage(wooUrl.toString(), host).catch(() => null);
  if (woo?.ok && sameHost(woo.finalUrl || start.origin)) {
    try {
      const data = JSON.parse(woo.text);
      for (const p of Array.isArray(data) ? data : []) {
        const url = p.permalink || new URL(`/product/${p.slug}/`, start.origin).toString();
        const cats = (p.categories || []).map((c) => c.name).join(' ');
        const tags = (p.tags || []).map((c) => c.name).join(' ');
        const attrs = (p.attributes || []).flatMap((a) => [a.name, ...(a.terms || []).map((t) => t.name)]).join(' ');
        const reason = exclusionReason(`${p.name} ${url} ${cats}`);
        if (reason) { addExcluded(url, p.name, reason); continue; }
        if (sourceType !== 'casa' && !brandMatches('', brand, `${p.name} ${cats} ${tags} ${attrs}`)) continue;
        const lines = [...htmlToLines(p.short_description || ''), ...htmlToLines(p.description || '')];
        const notes = parseNotes(lines);
        const concentrazione = concentrationFromText(`${p.name} ${attrs} ${htmlToLines(p.short_description || '').slice(0, 5).join(' ')}`);
        structured.push({
          brand, nome: cleanProductName(p.name, brand), concentrazione, fonte_url: url,
          sourceType, sourceHost: host, officialHost: sourceType === 'casa' ? host : null,
          sourceLabel: source.label || host, adapter: 'woocommerce-store-api', brandDeclared: null,
          evidenza: `catalogo strutturato${concentrazione ? ` · ${concentrazione}` : ''}`,
          fonti: [{ url, host, tipo: sourceType, label: source.label || host, adapter: 'woocommerce-store-api', evidenza: `catalogo strutturato: ${p.name}` }],
          ...notes, identityOnly: !(notes.note_testa || notes.note_cuore || notes.note_fondo || notes.note),
        });
      }
    } catch {}
  }

  // Sitemap con priorità prodotti, dedupe www/non-www. Solo casa: la
  // sitemap di un negozio elenca tutto il catalogo, altre maison incluse.
  const queue = [];
  if (sourceType !== 'casa') limits.push('sitemap non percorsa: solo collezione/pagina dichiarata');
  if (sourceType === 'casa') {
    const robots = await fetchPage(new URL('/robots.txt', start.origin).toString(), host).catch(() => null);
    if (robots?.ok) for (const m of robots.text.matchAll(/^Sitemap:\s*(\S+)/gim)) queue.push(m[1]);
    queue.push(new URL('/sitemap.xml', start.origin).toString(), new URL('/sitemap_index.xml', start.origin).toString());
  }
  const seenSitemaps = new Set();
  const sitemapKey = (url) => { try { const u = new URL(url); return `${hostOf(url)}${u.pathname}`; } catch { return url; } };
  while (queue.length && seenSitemaps.size < maxSitemaps && productUrls.size < maxProducts) {
    queue.sort((a, b) => (/product|prodott/i.test(b) ? 1 : 0) - (/product|prodott/i.test(a) ? 1 : 0));
    const sitemapUrl = queue.shift();
    const key = sitemapKey(sitemapUrl);
    if (!sitemapUrl || seenSitemaps.has(key) || !sameHost(sitemapUrl)) continue;
    seenSitemaps.add(key);
    const page = await fetchPage(sitemapUrl, host).catch(() => null);
    if (!page?.ok || !sameHost(page.finalUrl || sitemapUrl)) continue;
    for (const loc of parseSitemapLocs(page.text)) {
      if (/sitemap/i.test(loc) && /\.xml(\.gz)?($|\?)/i.test(loc)) queue.push(loc);
      else if (isProductUrl(loc)) addUrl(loc);
      if (productUrls.size >= maxProducts) break;
    }
  }
  if (queue.length) limits.push(`sitemap lette ${seenSitemaps.size}/${seenSitemaps.size + queue.length}`);

  const urls = [...productUrls.values()].map((x) => x.url).slice(0, maxProducts);
  if (productUrls.size > maxProducts) limits.push(`pagine prodotto lette ${maxProducts}/${productUrls.size}`);
  const fetched = await mapChunks(urls, 4, async (url) => {
    const page = await fetchPage(url, host).catch(() => null);
    if (!page?.ok || !sameHost(page.finalUrl || url)) return { error: { url, motivo: page?.status ? `HTTP ${page.status}` : 'lettura fallita', sourceType, sourceHost: host } };
    const candidate = parseProductPage(page.text, page.finalUrl || url, brand, { ...source, sourceType, adapter: 'pagina-prodotto' });
    if (candidate.excluded) return { excluded: { url, label: candidate.nome, motivo: candidate.excluded, sourceType, sourceHost: host } };
    return { candidate };
  });
  for (const item of fetched) {
    if (item.excluded) addExcluded(item.excluded.url, item.excluded.label, item.excluded.motivo);
    if (item.error) errors.push(item.error);
  }
  return {
    source: { url: source.url, finalUrl: finalInputUrl, host, tipo: sourceType, label: source.label || host },
    candidates: mergeCandidates([...structured, ...fetched.map((x) => x.candidate).filter(Boolean)]),
    excluded, errors, limits,
    caps: { maxProducts, maxSitemaps, maxCollections, productUrls: urls.length, sitemapsRead: seenSitemaps.size, collectionsRead: collections.length },
  };
}

export async function discoverBrand({ brand, inputUrl, sources, fetchPage, maxProducts = 120, maxSitemaps = 10, maxCollections = 12 }) {
  const declared = Array.isArray(sources) && sources.length
    ? sources
    : [{ url: inputUrl, sourceType: 'casa', label: hostOf(inputUrl) }];
  const uniqueSources = [];
  const seen = new Set();
  for (const s of declared) {
    if (!s?.url || seen.has(s.url)) continue;
    seen.add(s.url); uniqueSources.push(s);
  }
  const perSourceProducts = Math.max(30, Math.ceil(maxProducts / Math.max(1, uniqueSources.length)));
  const results = [];
  for (const source of uniqueSources) {
    try {
      results.push(await discoverSource({
        brand, source, fetchPage,
        maxProducts: perSourceProducts, maxSitemaps, maxCollections,
      }));
    } catch (e) {
      results.push({
        source: { url: source.url, host: hostOf(source.url), tipo: normalizeSourceType(source.sourceType), label: source.label || hostOf(source.url) },
        candidates: [], excluded: [], errors: [{ url: source.url, motivo: e?.message || 'lettura fallita' }],
        limits: ['fonte non letta: fallback su altre fonti'], caps: {},
      });
    }
  }
  const candidates = mergeCandidates(results.flatMap((r) => r.candidates)).slice(0, maxProducts);
  const excluded = results.flatMap((r) => r.excluded);
  const errors = results.flatMap((r) => r.errors);
  const limits = results.flatMap((r) => r.limits.map((x) => `${r.source.label}: ${x}`));
  if (!candidates.length && errors.length) {
    const first = errors[0];
    const detail = [...new Set(errors.map((e) => `${hostOf(e.url)}: ${e.motivo || 'rete'}`))].join('; ');
    throw new Error(`Nessuna fonte leggibile (${detail || first.motivo || 'rete'}). Aggiungi un link casa, negozio o collezione.`);
  }
  return {
    brand,
    officialHost: results.find((r) => r.source.tipo === 'casa')?.source.host || null,
    finalInputUrl: results[0]?.source.finalUrl || uniqueSources[0]?.url,
    sources: results.map((r) => ({ ...r.source, trovati: r.candidates.length, esclusi: r.excluded.length, errori: r.errors.length, limiti: r.limits, caps: r.caps })),
    candidates, excluded, errors, limits,
    caps: { maxProducts, maxSitemaps, maxCollections, productUrls: results.reduce((a, r) => a + (r.caps.productUrls || 0), 0), sitemapsRead: results.reduce((a, r) => a + (r.caps.sitemapsRead || 0), 0) },
  };
}
