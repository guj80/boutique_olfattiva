import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverBrand, parseProductPage, exclusionReason, dedupeCandidates, mergeCandidates } from '../lib/import-brand.mjs';

test('esclude set, campioni, tester, refill, candele e oli separati', () => {
  for (const x of ['Discovery Set','Sample 1.5 ml','Tester 100 ml','Refill','Gift Set','Scented Candle','Sublime Oil']) assert.ok(exclusionReason(x), x);
  assert.equal(exclusionReason('Angel Dust Extrait de Parfum'), null);
});

test('piramide dichiarata resta piramide, note lineari restano lineari', () => {
  const a = parseProductPage('<h1>Voluptuous Oud</h1><p>Extrait de parfum</p><h2>Description</h2><p>Pyramid:</p><p>Bergamot, Green Mandarin</p><p>Plum, Heliotropin</p><p>Oud, Leather, Vetiver</p>', 'https://francescabianchiperfumes.com/product/voluptuous-oud/', 'Francesca Bianchi');
  assert.equal(a.concentrazione, 'Extrait de Parfum');
  assert.match(a.note_testa, /Bergamotto/); assert.match(a.note_fondo, /Oud/); assert.match(a.note_originali.testa, /Bergamot/); assert.equal(a.note, null);
  const b = parseProductPage('<h1>Sticky Fingers</h1><p>Notes: Coriander, cinnamon, iris butter, patchouli.</p><p>This is an extrait de parfum.</p>', 'https://francescabianchiperfumes.com/product/sticky-fingers/', 'Francesca Bianchi');
  assert.match(b.note, /Coriandolo/); assert.match(b.note_originali.lineari, /Coriander/); assert.equal(b.note_testa, null);
});

test('concentrazioni stesso nome restano distinte, duplicato esatto no', () => {
  const rows = dedupeCandidates([
    { brand:'Guerlain', nome:'Shalimar', concentrazione:'Eau de Parfum' },
    { brand:'Guerlain', nome:'Shalimar', concentrazione:'Eau de Toilette' },
    { brand:'Guerlain', nome:'Shalimar', concentrazione:'Extrait de Parfum' },
    { brand:'Guerlain', nome:'Shalimar', concentrazione:'Eau de Parfum' },
  ]);
  assert.equal(rows.length, 3);
});

test('discovery sitemap + pagine prodotto, redirect fuori host scartato', async () => {
  const pages = new Map([
    ['https://nuovabrand.example/', '<a href="/product/uno/">Uno</a>'],
    ['https://nuovabrand.example/robots.txt', 'Sitemap: https://nuovabrand.example/sitemap.xml'],
    ['https://nuovabrand.example/sitemap.xml', '<urlset><url><loc>https://nuovabrand.example/product/uno/</loc></url><url><loc>https://nuovabrand.example/product/due/</loc></url><url><loc>https://nuovabrand.example/product/discovery-set/</loc></url></urlset>'],
    ['https://nuovabrand.example/sitemap_index.xml', ''],
    ['https://nuovabrand.example/products.json?limit=250', 'not json'],
    ['https://nuovabrand.example/product/uno/', '<h1>Uno</h1><p>Eau de Parfum</p><p>Notes: Bergamot, Iris, Musk</p>'],
    ['https://nuovabrand.example/product/due/', '<h1>Due</h1><p>Eau de Toilette</p>'],
  ]);
  const result = await discoverBrand({
    brand: 'Nuova Brand', inputUrl: 'https://nuovabrand.example/',
    fetchPage: async (url) => pages.has(url) ? { ok:true, status:200, text:pages.get(url), finalUrl:url } : { ok:false, status:404, text:'', finalUrl:url },
  });
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates.find((c) => c.nome === 'Uno').fonte_url, 'https://nuovabrand.example/product/uno/');
  assert.equal(result.candidates.find((c) => c.nome === 'Due').identityOnly, true);
  assert.ok(result.excluded.some((x) => x.motivo === 'discovery set'));
});


test('merge multi-fonte: casa preferita, fonti conservate, note completate', () => {
  const rows = mergeCandidates([
    { brand:'Nuova', nome:'Uno', concentrazione:null, fonte_url:'https://negozio.example/nuova-uno', sourceType:'rivenditore', sourceHost:'negozio.example', note:'Iris, Musk', identityOnly:false },
    { brand:'Nuova', nome:'Uno', concentrazione:'Eau de Parfum', fonte_url:'https://nuova.example/product/uno', sourceType:'casa', sourceHost:'nuova.example', identityOnly:true },
    { brand:'Nuova', nome:'Uno', concentrazione:'Eau de Toilette', fonte_url:'https://nuova.example/product/uno-edt', sourceType:'casa', sourceHost:'nuova.example', identityOnly:true },
  ]);
  assert.equal(rows.length, 3); // concentrazione ignota con due varianti note: non assegnata
  const edp = rows.find((c) => c.concentrazione === 'Eau de Parfum');
  assert.equal(edp.sourceType, 'casa');
  assert.equal(edp.fonti.length, 1);
  assert.match(rows.find((c) => !c.concentrazione).note, /Iris/);
});

test('discovery rivenditore + JSON incorporato sito JS, altra maison esclusa', async () => {
  const pages = new Map([
    ['https://negozio.example/brand/nuova', `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({props:{products:[
      {name:'Nuova Uno Eau de Parfum', url:'/nuova-uno-edp', brand:{name:'Nuova'}, description:'Notes: Bergamot, Iris, Musk'},
      {name:'Altra Due Eau de Parfum', url:'/altra-due-edp', brand:{name:'Altra'}},
      {name:'Nuova Discovery Set', url:'/nuova-discovery-set', brand:{name:'Nuova'}},
    ]}})}</script>`],
    ['https://negozio.example/robots.txt', ''],
    ['https://negozio.example/sitemap.xml', ''],
    ['https://negozio.example/sitemap_index.xml', ''],
    ['https://negozio.example/products.json?limit=250', 'not json'],
    ['https://negozio.example/wp-json/wc/store/v1/products?per_page=100&search=Nuova', '[]'],
    ['https://negozio.example/nuova-uno-edp', '<h1>Nuova Uno</h1><p>Eau de Parfum</p><p>Notes: Bergamot, Iris, Musk</p>'],
  ]);
  const result = await discoverBrand({
    brand:'Nuova',
    sources:[{ url:'https://negozio.example/brand/nuova', sourceType:'rivenditore', label:'negozio.example' }],
    fetchPage: async (url) => pages.has(url) ? { ok:true, status:200, text:pages.get(url), finalUrl:url } : { ok:false, status:404, text:'', finalUrl:url },
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].nome, 'Uno');
  assert.equal(result.candidates[0].sourceType, 'rivenditore');
  assert.ok(result.excluded.some((x) => /altra maison/.test(x.motivo)));
  assert.ok(result.excluded.some((x) => x.motivo === 'discovery set'));
});

test('fonte casa bloccata non blocca rivenditore', async () => {
  const pages = new Map([
    ['https://negozio.example/collezione/nuova', '<a href="/prodotto/nuova-uno">Nuova Uno Eau de Parfum</a>'],
    ['https://negozio.example/prodotto/nuova-uno', '<h1>Nuova Uno</h1><p>Eau de Parfum</p>'],
  ]);
  const result = await discoverBrand({
    brand:'Nuova',
    sources:[
      { url:'https://casa.example/', sourceType:'casa', label:'casa.example' },
      { url:'https://negozio.example/collezione/nuova', sourceType:'rivenditore', label:'negozio.example' },
    ],
    fetchPage: async (url) => pages.has(url) ? { ok:true, status:200, text:pages.get(url), finalUrl:url } : { ok:false, status:403, text:'', finalUrl:url },
  });
  assert.equal(result.candidates.length, 1);
  assert.ok(result.limits.some((x) => /pagina iniziale non leggibile/.test(x)));
});

test('regressioni benchmark: set turco, corpo, bundle, gift card, accessori esclusi', () => {
  for (const x of ['RESET Keşif Seti','Angel Dust Body Mist','Angel Dust Bundle','Angel Dust Duo','Gift Card','Shopper bag','Booklet','Laundry Detergent','Mini Angel Dust Set']) {
    assert.ok(exclusionReason(x), x);
  }
});

test('negozio: collezione altra maison e sitemap generica non percorse', async () => {
  const fetched = [];
  const pages = new Map([
    ['https://negozio.example/brands/nuova', '<a href="/products/uno-by-nuova">Uno</a><a href="/brands/altra">Altra</a><a href="/collections/tutto">Tutto</a>'],
    ['https://negozio.example/products/uno-by-nuova', '<h1>Uno by Nuova</h1><p>Eau de Parfum</p><p>Notes: Iris, Musk, Cedar</p>'],
    ['https://negozio.example/products.json?limit=250', 'not json'],
  ]);
  const result = await discoverBrand({
    brand: 'Nuova',
    sources: [{ url: 'https://negozio.example/brands/nuova', sourceType: 'rivenditore', label: 'negozio.example' }],
    fetchPage: async (url) => { fetched.push(url); return pages.has(url) ? { ok:true, status:200, text:pages.get(url), finalUrl:url } : { ok:false, status:404, text:'', finalUrl:url }; },
  });
  assert.equal(result.candidates.length, 1);
  assert.ok(!fetched.some((u) => /brands\/altra|collections\/tutto|sitemap/.test(u)), fetched.join(' '));
  assert.ok(result.limits.some((x) => /sitemap non percorsa/.test(x)));
});

test('pagina generica e blog casa non diventano profumi; Parfum generico non duplica', async () => {
  const pages = new Map([
    ['https://casa.example/', '<a href="/en/category/casa/">Perfumes</a><a href="/es/perche-costa-meno/">Perché questo profumo costa meno? - Casa</a><a href="/product/ruh/">Ruh</a>'],
    ['https://casa.example/product/ruh/', '<h1>RUH</h1><p>Eau de Parfum</p><p>Notes: Rose, Iris, Musk</p>'],
    ['https://casa.example/products.json?limit=250', 'not json'],
  ]);
  const result = await discoverBrand({
    brand: 'Casa', inputUrl: 'https://casa.example/',
    fetchPage: async (url) => pages.has(url) ? { ok:true, status:200, text:pages.get(url), finalUrl:url } : { ok:false, status:404, text:'', finalUrl:url },
  });
  assert.deepEqual(result.candidates.map((c) => [c.nome, c.concentrazione]), [['RUH', 'Eau de Parfum']]);
  const merged = mergeCandidates([
    { brand:'Pekji', nome:'RUH', concentrazione:'Eau de Parfum', fonte_url:'https://pekji.com/en/product/ruh/', sourceType:'casa' },
    { brand:'Pekji', nome:'RUH', concentrazione:'Parfum', fonte_url:'https://pekji.com/tr/product/ruh-tr/', sourceType:'casa' },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].concentrazione, 'Eau de Parfum');
});
