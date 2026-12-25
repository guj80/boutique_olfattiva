// Provenienza per scheda e quarantena: nessuna invenzione, nessuna
// promozione silenziosa. Sconosciuto non diventa ufficiale, aggregatore
// non diventa casa, data assente resta "non registrata", note lineari
// non diventano piramide. Logica pura, testata in scripts/provenienza.test.mjs.

export const normalizeIdentity = (value) => String(value ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');

// Match host esatto o sottodominio vero: mai sottostringa
// (sephora.evil.com non e' Sephora, fragrantica.evil.com non e' Fragrantica
// ma resta sospetto, vedi classifySourceHost).
export function hostMatchesDomain(host, domain) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const d = String(domain || '').toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  return Boolean(h && d && (h === d || h.endsWith(`.${d}`)));
}

const AGGREGATOR_DOMAINS = [
  'parfumo.com', 'parfumo.net', 'fragrantica.com', 'fragrantica.it', 'fragrantica.fr', 'fragrantica.es', 'fragrantica.de', 'fragrantica.pt', 'fragrantica.pl', 'basenotes.net', 'basenotes.com',
  'wikipedia.org', 'reddit.com', 'youtube.com', 'instagram.com',
  'facebook.com', 'tiktok.com', 'massoedition.com', 'ginembassy.com',
];
const RETAILER_DOMAINS = [
  'sephora.it', 'sephora.fr', 'sephora.com', 'sephora.de', 'sephora.es',
  'douglas.it', 'douglas.de', 'douglas.fr', 'pinalli.it',
  'luckyscent.com', 'jovoyparis.com', 'noseparis.com', 'bloomperfume.co.uk',
  'mazzolari.com', 'olfattorio.com', 'profumix.com', '50-ml.com',
  'ausliebezumduft.de', 'essenza-nobile.de', 'firstinfragrance.com',
  'notino.it', 'notino.com', 'notino.de', 'notino.fr', 'notino.es',
  'amazon.it', 'amazon.com', 'amazon.de', 'amazon.fr', 'amazon.es', 'amazon.co.uk',
  'ebay.it', 'ebay.com', 'ebay.de', 'ebay.fr', 'ebay.es', 'ebay.co.uk',
];
// Etichette che, se compaiono come sottodominio di un dominio altrui
// (sephora.evil.com), rendono la fonte sospetta: mai ufficiale.
const KNOWN_LABELS = new Set([
  'parfumo', 'fragrantica', 'basenotes', 'wikipedia', 'sephora', 'douglas',
  'pinalli', 'notino', 'amazon', 'ebay', 'luckyscent',
]);

function parseHttpsUrl(raw) {
  let url;
  try { url = new URL(String(raw ?? '').trim()); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  return url;
}

// Classifica una fonte senza autodichiarazioni: ufficiale solo se l'host
// corrisponde all'host ufficiale noto al server per quella maison
// (officialHost, da lib/source-policy) o a un host ufficiale dichiarato
// e gia' verificato da revisione umana (verifiedOfficialHost).
export function classifySourceHost(rawUrl, { officialHost = null, verifiedOfficialHost = null } = {}) {
  const text = String(rawUrl ?? '').trim();
  if (!text) return { tipo: 'assente', host: null, url: null, motivo: 'fonte non registrata' };
  const url = parseHttpsUrl(text);
  if (!url) return { tipo: 'sconosciuta', host: null, url: null, motivo: 'fonte non https o non valida' };
  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (url.username || url.password) return { tipo: 'sospetta', host, url: null, motivo: 'URL con credenziali incorporate (userinfo)' };
  if (url.port && url.port !== '443') return { tipo: 'sospetta', host, url: null, motivo: `porta non standard ${url.port}` };
  if (AGGREGATOR_DOMAINS.some((d) => hostMatchesDomain(host, d))) {
    return { tipo: 'aggregatore', host, url: url.toString(), motivo: 'aggregatore/database di terzi, non la casa' };
  }
  if (RETAILER_DOMAINS.some((d) => hostMatchesDomain(host, d))) {
    return { tipo: 'rivenditore', host, url: url.toString(), motivo: 'rivenditore, non la casa' };
  }
  const labels = host.split('.');
  if (labels.slice(0, -2).some((label) => KNOWN_LABELS.has(label))) {
    return { tipo: 'sospetta', host, url: null, motivo: 'nome noto usato come sottodominio di altro dominio' };
  }
  if (officialHost && hostMatchesDomain(host, officialHost)) {
    return { tipo: 'ufficiale', host, url: url.toString(), motivo: 'host ufficiale della maison verificato dal server' };
  }
  if (verifiedOfficialHost && hostMatchesDomain(host, verifiedOfficialHost)) {
    return { tipo: 'ufficiale', host, url: url.toString(), motivo: 'host ufficiale confermato in revisione umana' };
  }
  return { tipo: 'sconosciuta', host, url: url.toString(), motivo: 'dominio non riconosciuto come casa, rivenditore o aggregatore' };
}

const PLACEHOLDER_NOTES = new Set(['unknown','n a','na','none','null','-','non dichiarate','non dichiarato','notes','note','top notes','middle notes','base notes','heart notes']);
const noteItems = (value) => (Array.isArray(value) ? value : String(value ?? '').split(/[,;|]/))
  .map((x) => String(x ?? '').trim()).filter((x) => x && !PLACEHOLDER_NOTES.has(x.toLowerCase()) && !PLACEHOLDER_NOTES.has(normalizeIdentity(x)));
const hasText = (value) => noteItems(value).length > 0;
// Vuoto non e' assente dichiarato: '' / [] non devono bloccare il fallback
// sul campo gemello (note_testa '' + top_notes pieno = livello presente).
const firstNonEmpty = (...values) => values.find((v) => hasText(v)) ?? null;

// Piramide come dichiarata nella scheda: livelli presenti, mai completati.
// Note senza livelli = lineare, mai travestite da testa.
export function declaredPyramid(row = {}) {
  const livelli = [
    ['testa', firstNonEmpty(row.note_testa, row.top_notes)],
    ['cuore', firstNonEmpty(row.note_cuore, row.middle_notes)],
    ['fondo', firstNonEmpty(row.note_fondo, row.base_notes)],
  ].filter(([, value]) => hasText(value)).map(([name]) => name);
  const lineari = hasText(firstNonEmpty(row.note_olfattive, row.note_lineari, row.linear_notes));
  const tipo = livelli.length === 3 ? 'completa'
    : livelli.length >= 1 ? 'parziale'
    : lineari ? 'lineare_senza_livelli' : 'assente';
  return { tipo, livelli_dichiarati: livelli, note_lineari: lineari };
}

function validDateOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const FONTE_LABEL = {
  ufficiale: 'fonte ufficiale della maison',
  aggregatore: 'aggregatore (non la casa)',
  rivenditore: 'rivenditore (non la casa)',
  sconosciuta: 'fonte sconosciuta',
  sospetta: 'fonte sospetta',
  assente: 'fonte non registrata',
};
const PIRAMIDE_LABEL = {
  completa: 'piramide dichiarata completa (testa, cuore, fondo)',
  parziale: 'piramide dichiarata parziale',
  lineare_senza_livelli: 'note dichiarate senza livelli (lineare, non piramide)',
  assente: 'note non dichiarate',
};

// Provenienza completa di una scheda catalogo/collezione/staging.
// row: campi note + url/fonte_url + eventuale data rilevazione registrata.
// La data di creazione scheda NON e' data della fonte: non viene usata.
export function schedaProvenance(row = {}, { officialHost = null, verifiedOfficialHost = null } = {}) {
  const fonte = classifySourceHost([row.fonte_url, row.source_url, row.url].find((v) => String(v ?? '').trim()) ?? null, { officialHost, verifiedOfficialHost });
  const piramide = declaredPyramid(row);
  const dataRilevazione = validDateOrNull(row.fonte_rilevata_il ?? row.rilevata_il ?? row.retrieved_at ?? null);
  const quarantena = quarantineFor(row);
  const motiviBlocco = [];
  if (quarantena) motiviBlocco.push('scheda in quarantena');
  if (fonte.tipo !== 'ufficiale') motiviBlocco.push(`fonte ${fonte.tipo}: promozione richiede pagina ufficiale verificata`);
  if (piramide.tipo === 'parziale') motiviBlocco.push('piramide parziale: non promuovibile come completa');
  if (piramide.tipo === 'lineare_senza_livelli') motiviBlocco.push('note senza livelli: non promuovibile come piramide');
  if (piramide.tipo === 'assente') motiviBlocco.push('note non dichiarate');
  const etichetta = [
    `${PIRAMIDE_LABEL[piramide.tipo]}${piramide.tipo === 'parziale' ? ` (${piramide.livelli_dichiarati.join(', ')})` : ''}`,
    `${FONTE_LABEL[fonte.tipo]}${fonte.host ? ` ${fonte.host}` : ''}`,
    dataRilevazione ? `rilevata il ${dataRilevazione.slice(0, 10)}` : 'data di rilevazione non registrata',
  ].join(' · ');
  return {
    fonte_tipo: fonte.tipo,
    fonte_host: fonte.host,
    fonte_url: fonte.url,
    fonte_motivo: fonte.motivo,
    data_rilevazione: dataRilevazione,
    piramide_dichiarata: piramide.tipo,
    livelli_dichiarati: piramide.livelli_dichiarati,
    quarantena: quarantena ? { motivo: quarantena.motivo, segnalata_il: quarantena.segnalata_il } : null,
    promuovibile: motiviBlocco.length === 0,
    motivi_blocco: motiviBlocco,
    etichetta,
  };
}

// --- Quarantena schede dubbie -------------------------------------------
// Segnalate il 2026-12-23. Nessuna correzione inventata: escluse da
// Trittico e suggerimenti finche' identita' e piramide non sono verificate
// su fonte ufficiale e la quarantena non viene rimossa con quella evidenza.
// Match esatto normalizzato: "Sillage" di altra maison non e' in quarantena,
// "Paradise" da solo nemmeno. Per Paradise Soil la maison non e' stata
// dichiarata nella segnalazione: match sul nome esatto, qualunque maison,
// dichiarato qui invece di inventare una maison.
export const QUARANTINE = [
  {
    brand: 'Guerlain', nome: 'Sillage', segnalata_il: '2026-12-23',
    motivo: 'scheda dubbia segnalata: identita e piramide da verificare su fonte ufficiale Guerlain, nessuna correzione inventata',
  },
  {
    brand: null, nome: 'Paradise Soil', segnalata_il: '2026-12-23',
    motivo: 'scheda dubbia segnalata (maison non dichiarata): identita e piramide da verificare su fonte ufficiale, nessuna correzione inventata',
  },
];

export function quarantineFor(row = {}) {
  const brand = normalizeIdentity(row.brand ?? '');
  const nome = normalizeIdentity(row.nome ?? row.name ?? '');
  if (!nome) return null;
  return QUARANTINE.find((entry) => {
    if (normalizeIdentity(entry.nome) !== nome) return false;
    if (entry.brand === null) return true;
    const entryBrand = normalizeIdentity(entry.brand);
    // Variante maison ("Guerlain Paris", "Maison Guerlain") non aggira la
    // quarantena; omonimo di altra maison resta libero: match a token interi.
    return brand === entryBrand || ` ${brand} `.includes(` ${entryBrand} `);
  }) || null;
}
export function isQuarantined(row) { return quarantineFor(row) !== null; }

// --- Gate import: decisione pura sulla fonte -----------------------------
// Ufficiale noto al server: deve corrispondere. Maison fuori allowlist:
// serve officialHost dichiarato dal client che corrisponda all'host della
// fonte, e la riga resta needs_review non promuovibile finche' una
// revisione umana non conferma il dominio. Aggregatore/rivenditore/
// sospetta: mai fonte di piramide. Redirect non verificato dichiarato:
// la revisione umana registra URL finale prima di qualsiasi promozione.
export function valutaFonteImport({ fonteUrl, officialHostServer = null, officialHostClient = null, sourceType = null, sourceHostClient = null, requireOfficial = false } = {}) {
  const fonte = classifySourceHost(fonteUrl, { officialHost: officialHostServer });
  if (fonte.tipo === 'assente') return { ok: false, motivo: 'fonte_url https mancante', fonte };
  if (fonte.tipo === 'sospetta') return { ok: false, motivo: `fonte sospetta: ${fonte.motivo}`, fonte };
  const declaredType = String(sourceType || '').toLowerCase();
  const declaredHost = String(sourceHostClient || officialHostClient || '').trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const hostDeclaredMatches = declaredHost && hostMatchesDomain(fonte.host, declaredHost);
  // Casa nota: deve corrispondere. Altre fonti note/dichiarate possono
  // alimentare staging needs_review, mai promozione automatica.
  if (officialHostServer && fonte.tipo === 'ufficiale') {
    return {
      ok: true, fonte, host_ufficiale_verificato_server: true,
      promuovibile_senza_revisione_dominio: false, redirect_non_verificato: true,
      diritti_quarantena: false,
    };
  }
  if (requireOfficial && (fonte.tipo === 'rivenditore' || fonte.tipo === 'aggregatore')) return { ok:false, motivo: fonte.tipo === 'aggregatore' ? `fonte aggregatore non ufficiale: ${fonte.host}` : `rivenditore non ufficiale: ${fonte.host}`, fonte };
  if (fonte.tipo === 'rivenditore' || fonte.tipo === 'aggregatore') {
    const tipo = fonte.tipo === 'aggregatore' ? 'riferimento' : 'rivenditore';
    return {
      ok: true,
      fonte: { ...fonte, tipo, motivo: tipo === 'riferimento' ? 'riferimento dichiarato, non ufficiale' : 'rivenditore dichiarato, non la casa' },
      host_ufficiale_verificato_server: false,
      promuovibile_senza_revisione_dominio: false, redirect_non_verificato: true,
      diritti_quarantena: tipo === 'riferimento',
    };
  }
  if (officialHostServer && declaredType === 'casa' && !hostDeclaredMatches) {
    return { ok: false, motivo: `dominio non ufficiale: ${fonte.host} (atteso ${officialHostServer})`, fonte };
  }
  const clientHost = declaredHost;
  if (!clientHost) {
    return { ok: false, motivo: 'host fonte non dichiarato: serve il dominio della fonte', fonte };
  }
  const PUBLIC_SUFFIXES = new Set(['co.uk','org.uk','com.br','com.au','co.jp','co.nz','com.mx','com.tr','co.in','github.io','gitlab.io','vercel.app','netlify.app','blogspot.com','wordpress.com','myshopify.com','squarespace.com','wixsite.com','web.app','firebaseapp.com','pages.dev','workers.dev','amazonaws.com','cloudfront.net','azurewebsites.net','herokuapp.com','localhost','local','internal','example','test','invalid']);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(clientHost)
      || /^\d+(\.\d+){3}$/.test(clientHost)
      || PUBLIC_SUFFIXES.has(clientHost)) {
    return { ok: false, motivo: 'host fonte non valido: serve un dominio, non suffisso pubblico, hosting o IP', fonte };
  }
  if (!hostMatchesDomain(fonte.host, clientHost)) {
    return { ok: false, motivo: `dominio fonte diverso: ${fonte.host} (dichiarato ${clientHost})`, fonte };
  }
  const tipo = ['casa','rivenditore','riferimento'].includes(declaredType) ? declaredType : 'sconosciuta';
  return {
    ok: true,
    fonte: { ...fonte, tipo, motivo: 'host dichiarato, non verificato dal server' },
    host_ufficiale_verificato_server: false,
    promuovibile_senza_revisione_dominio: false, redirect_non_verificato: true,
    diritti_quarantena: tipo === 'riferimento',
  };
}
