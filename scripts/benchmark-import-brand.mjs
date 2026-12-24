// Benchmark reale import brand multi-fonte: nessuna scrittura DB.
// Strutture diverse: WooCommerce casa, negozio collezione, Shopify,
// casa JS/bloccata con rivenditori e riferimento dichiarati.
// Uso: node scripts/benchmark-import-brand.mjs
import { discoverBrand } from '../lib/import-brand.mjs';

async function fetchPage(url, declaredHost) {
  let current = url;
  const host = declaredHost || new URL(url).hostname.replace(/^www\./, '');
  for (let hop = 0; hop <= 4; hop += 1) {
    const u = new URL(current);
    const h = u.hostname.replace(/^www\./, '');
    if (u.protocol !== 'https:' || !(h === host || h.endsWith(`.${host}`))) {
      return { ok: false, status: 0, text: '', finalUrl: current };
    }
    const res = await fetch(u, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (res.status >= 300 && res.status < 400) {
      current = new URL(res.headers.get('location'), u).toString();
      continue;
    }
    return { ok: res.ok, status: res.status, text: (await res.text()).slice(0, 2_000_000), finalUrl: u.toString() };
  }
  return { ok: false, status: 508, text: '', finalUrl: current };
}

const cases = [
  {
    brand: 'Francesca Bianchi', attesi: 29,
    nota: 'WooCommerce casa + collezione negozio; Sublime Oils/candele/set esclusi',
    sources: [
      { url: 'https://francescabianchiperfumes.com/', sourceType: 'casa', label: 'francescabianchiperfumes.com' },
      { url: 'https://www.luckyscent.com/brands/francesca-bianchi', sourceType: 'rivenditore', label: 'luckyscent.com' },
    ],
  },
  {
    brand: 'Pekji', attesi: 10, nota: 'casa WooCommerce/custom, discovery set escluso',
    sources: [{ url: 'https://pekji.com/en/', sourceType: 'casa', label: 'pekji.com' }],
  },
  {
    brand: 'Fugazzi', attesi: null, nota: 'Shopify casa, Angel Dust EDP/Extrait distinti',
    sources: [{ url: 'https://fugazzifragrances.com/collections/eau-de-parfume', sourceType: 'casa', label: 'fugazzifragrances.com' }],
  },
  {
    brand: 'Guerlain', attesi: 3,
    nota: 'Shalimar EDP/EDT/Extract; casa può rispondere 403, fallback negozi/riferimento',
    sources: [
      { url: 'https://www.guerlain.com/ca/en-ca/fragance/women-fragrances/shalimar/', sourceType: 'casa', label: 'guerlain.com' },
      { url: 'https://www.kalista-parfums.com/it/shalimar/guerlain-shalimar-extrait-14783.html', sourceType: 'rivenditore', label: 'kalista-parfums.com' },
      { url: 'https://www.fragrantica.com/perfume/Guerlain/Shalimar-Extrait-34339.html', sourceType: 'riferimento', label: 'fragrantica.com' },
    ],
  },
];

for (const c of cases) {
  const t0 = Date.now();
  try {
    const r = await discoverBrand({
      brand: c.brand, sources: c.sources, fetchPage,
      maxProducts: 160, maxSitemaps: 10, maxCollections: 12,
    });
    const subset = c.brand === 'Guerlain'
      ? r.candidates.filter((x) => /^shalimar$/i.test(x.nome))
      : c.brand === 'Fugazzi'
        ? r.candidates.filter((x) => /angel dust/i.test(x.nome))
        : r.candidates;
    console.log(JSON.stringify({
      brand: c.brand, attesiAudit: c.attesi, nota: c.nota,
      trovati: r.candidates.length,
      conNote: r.candidates.filter((x) => !x.identityOnly).length,
      bozzeIdentita: r.candidates.filter((x) => x.identityOnly).length,
      esclusi: r.excluded.length, errori: r.errors.length,
      fonti: r.sources, limiti: r.limits, caps: r.caps, ms: Date.now() - t0,
      subset: subset.map((x) => ({
        nome: x.nome, concentrazione: x.concentrazione, identityOnly: x.identityOnly,
        sourceType: x.sourceType, fonti: x.fonti?.map((f) => `${f.tipo}:${f.host}`),
      })),
      candidati: r.candidates.map((x) => ({
        nome: x.nome, concentrazione: x.concentrazione, identityOnly: x.identityOnly,
        sourceType: x.sourceType, fonte_url: x.fonte_url,
      })),
      motiviEsclusione: Object.entries(r.excluded.reduce((a, x) => { const k = `${x.sourceHost}: ${x.motivo}`; a[k] = (a[k] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]),
      esclusiDettaglio: r.excluded.slice(0, 25),
      erroriDettaglio: r.errors.slice(0, 25),
    }, null, 2));
  } catch (e) {
    console.log(JSON.stringify({ brand: c.brand, attesiAudit: c.attesi, errore: String(e?.message || e), ms: Date.now() - t0 }, null, 2));
  }
}
