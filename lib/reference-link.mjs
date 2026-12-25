// Import da link Fragrantica/Parfumo, uso personale dichiarato.
// Estrae identità, note dichiarate e URL foto bottiglia (og:image):
// nessun testo lungo, nessuna promozione automatica. Foto e note sono
// uso personale dichiarato, bozza needs_review, quarantena multiutente.
import { linesFromHtml, parseNotesFromLines, harmonizeNote } from './note-parser.mjs';

const FRAGRANTICA_DOMAIN = /^fragrantica\.(?:com|it|fr|es|de|pt|pl|ru|ae|com\.br)$/;
const PARFUMO_DOMAIN = /^parfumo\.(?:com|net)$/;
const CONCENTRATIONS = [
  ['extrait de parfum', 'Extrait de Parfum'],
  ['eau de parfum', 'Eau de Parfum'],
  ['eau de toilette', 'Eau de Toilette'],
  ['eau de cologne', 'Eau de Cologne'],
  ['body mist', 'Body Mist'],
  ['hair mist', 'Hair Mist'],
  ['parfum', 'Parfum'],
];
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const titleCase = (s) => clean(s).split(' ').filter(Boolean)
  .map((w) => (/^[a-z]{1,3}\d+$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
const slugWords = (s) => clean(decodeURIComponent(String(s || '')).replace(/[-_+]/g, ' '));

export function classifyReferenceLink(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch {
    return { ok: false, reason: 'Link non valido: incolla un indirizzo https completo.' };
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) {
    return { ok: false, reason: 'Serve un link https senza credenziali o porte non standard.' };
  }
  const labels = host.split('.');
  let domain = null; let source = null;
  for (let i = 0; i < labels.length - 1; i += 1) {
    const candidate = labels.slice(i).join('.');
    if (FRAGRANTICA_DOMAIN.test(candidate)) { domain = candidate; source = 'Fragrantica'; break; }
    if (PARFUMO_DOMAIN.test(candidate)) { domain = candidate; source = 'Parfumo'; break; }
  }
  if (!domain) return { ok: false, reason: 'Questo import accetta solo link Fragrantica o Parfumo.' };
  const segments = u.pathname.split('/').filter(Boolean);
  const lower = segments.map((s) => s.toLowerCase());
  if (lower.some((s) => ['statements', 'reviews', 'compare', 'search', 'brands', 'designers', 'news', 'blog'].includes(s))) {
    return { ok: false, reason: 'Serve il link della scheda profumo, non recensione, confronto o ricerca.' };
  }
  let brand = null; let nome = null;
  if (source === 'Fragrantica') {
    if (segments.length >= 3 && ['perfume', 'profumo', 'parfum', 'perfumes', 'profumi', 'parfums'].includes(lower[0])) {
      brand = titleCase(slugWords(segments[1]));
      nome = titleCase(slugWords(segments[2].replace(/\.html?$/i, '').replace(/-\d{3,}$/, '')));
    } else if (!(segments.length === 2 && lower[0] === 'p' && /^\d+$/.test(segments[1]))) {
      return { ok: false, reason: 'Serve il link della scheda profumo Fragrantica.' };
    }
  } else {
    if (segments.length !== 3 || !['perfumes', 'parfums', 'profumi'].includes(lower[0])) {
      return { ok: false, reason: 'Serve il link della scheda profumo Parfumo.' };
    }
    brand = titleCase(slugWords(segments[1]));
    nome = titleCase(slugWords(segments[2].replace(/\.html?$/i, '')));
  }
  const canonical = new URL(u.toString());
  canonical.search = ''; canonical.hash = '';
  return {
    ok: true, source, host, domain, url: canonical.toString(),
    brand: brand || null, nome: nome || null,
  };
}

function splitConcentration(nome, extraText = '') {
  let cleanName = clean(nome);
  let concentrazione = null;
  for (const [phrase, label] of CONCENTRATIONS) {
    const re = new RegExp(`\\s*\\(?${phrase.replace(/ /g, '\\s+')}\\)?\\s*$`, 'i');
    if (re.test(cleanName) && cleanName.replace(re, '').trim().length >= 2) {
      concentrazione = label;
      cleanName = cleanName.replace(re, '').trim();
      break;
    }
  }
  if (!concentrazione) {
    const hay = clean(extraText).toLowerCase();
    for (const [phrase, label] of CONCENTRATIONS.slice(0, 6)) {
      if (hay.includes(`(${phrase})`) || hay.includes(` ${phrase} `) || hay.endsWith(` ${phrase}`)) {
        concentrazione = label; break;
      }
    }
  }
  return { nome: cleanName, concentrazione };
}

function metaContent(html, names) {
  for (const name of names) {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']+)["']`, 'i');
    const alt = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${name}["']`, 'i');
    const m = String(html || '').match(re) || String(html || '').match(alt);
    if (m) return clean(m[1].replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"'));
  }
  return '';
}
function bottlePhoto(link, html) {
  const raw = metaContent(html, ['og:image', 'twitter:image', 'twitter:image:src']);
  if (!raw) return null;
  let u; try { u = new URL(raw, link.url); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const allowed = u.protocol === 'https:' && !u.username && !u.password && (!u.port || u.port === '443')
    && (host === 'fimgs.net' || host.endsWith('.fimgs.net')
      || host === link.domain || host.endsWith(`.${link.domain}`));
  if (!allowed) return null;
  return {
    url: u.toString(), fonte: link.source, fonteUrl: link.url, host,
    diritto: 'uso personale dichiarato; quarantena multiutente',
    registrata_il: new Date().toISOString(),
  };
}
function titleText(html) {
  const m = String(html || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? clean(m[1].replace(/<[^>]+>/g, ' ')) : '';
}
function identityFromTitle(source, title) {
  if (!title) return {};
  if (source === 'Parfumo') {
    const m = title.match(/^(.+?)\s+by\s+(.+?)(?:\s+\(([^)]+)\))?\s*(?:»|-|$)/i);
    if (m) return { nome: clean(m[1]), brand: clean(m[2]), concentrazione: clean(m[3]) || null };
  }
  const m = title.match(/^(.+?)\s+(.+?)\s+(?:perfume|profumo|parfum)\b/i);
  if (m) return { nome: clean(m[1]), brand: clean(m[2]) };
  return {};
}
function yearFrom(text) {
  const m = clean(text).match(/\b(?:launched|released|release year|anno di lancio|lanciato|uscito)(?:\s+in|\s+nel)?\s+((?:19|20)\d{2})\b/i)
    || clean(text).match(/\b((?:19|20)\d{2})\b\s*(?:Eau de Parfum|Eau de Toilette|Extrait de Parfum|Parfum)\b/i)
    || clean(text).match(/\b(?:perfume|fragrance|profumo)[^0-9]{0,40}\b((?:19|20)\d{2})\b/i);
  const year = m ? Number(m[1]) : null;
  return year && year >= 1900 && year <= 2100 ? year : null;
}

function sentenceNoteLines(lines) {
  const out = [];
  const patterns = [
    ['Top notes', /(?:top notes? (?:are|is)|note di testa (?:sono|è)|notes? de tête (?:sont|est))\s+([^.;]+)/i],
    ['Heart notes', /(?:middle notes? (?:are|is)|heart notes? (?:are|is)|note di cuore (?:sono|è)|notes? de cœur (?:sont|est))\s+([^.;]+)/i],
    ['Base notes', /(?:base notes? (?:are|is)|note di fondo (?:sono|è)|notes? de fond (?:sont|est))\s+([^.;]+)/i],
    ['Key notes', /(?:the fragrance features|fragrance notes? (?:are|include)|note olfattive (?:sono|includono))\s+([^.;]+)/i],
  ];
  for (const line of lines) {
    for (const [label, re] of patterns) {
      const m = line.match(re);
      if (m) out.push(`${label}: ${m[1].replace(/\s+and\s+/gi, ', ').replace(/\s+e\s+/gi, ', ')}`);
    }
  }
  return out;
}

function headingNoteLines(lines) {
  const labels = new Map([
    ['top notes', 'Top notes'], ['heart notes', 'Heart notes'], ['middle notes', 'Heart notes'],
    ['base notes', 'Base notes'], ['note di testa', 'Top notes'], ['note di cuore', 'Heart notes'],
    ['note di fondo', 'Base notes'], ['fragrance notes', 'Key notes'], ['note olfattive', 'Key notes'],
  ]);
  const stop = /^(ratings?|longevity|sillage|bottle|pricing|submitted|main accords|reviews?|statements?|smells similar|popular|log in|home|brands?)$/i;
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const label = labels.get(lines[i].toLowerCase().replace(/:$/, ''));
    if (!label) continue;
    const notes = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 16); j += 1) {
      const line = clean(lines[j]);
      if (!line || stop.test(line) || labels.has(line.toLowerCase().replace(/:$/, ''))) break;
      if (line.length > 55 || line.split(/\s+/).length > 6 || /\d/.test(line)) {
        if (notes.length) break;
        continue;
      }
      // Parfumo spesso elenca una nota per riga; Fragrantica può usare virgole.
      notes.push(...line.split(/\s*,\s*/).filter(Boolean));
      if (label === 'Key notes' && notes.length >= 14) break;
    }
    if (notes.length) out.push(`${label}: ${notes.join(', ')}`);
  }
  return out;
}

export function parseReferencePage(link, html = '') {
  const title = metaContent(html, ['og:title', 'twitter:title']) || titleText(html);
  const description = metaContent(html, ['og:description', 'description', 'twitter:description']);
  const fromTitle = identityFromTitle(link.source, title);
  let brand = link.brand || fromTitle.brand || null;
  let nome = link.nome || fromTitle.nome || null;
  const split = splitConcentration(nome || '', `${title} ${fromTitle.concentrazione || ''}`);
  nome = split.nome || nome;
  const titleConc = fromTitle.concentrazione
    ? (CONCENTRATIONS.find(([phrase]) => phrase === clean(fromTitle.concentrazione).toLowerCase())?.[1]
      || splitConcentration(`Profumo ${fromTitle.concentrazione}`).concentrazione
      || fromTitle.concentrazione)
    : null;
  const concentrazione = split.concentrazione || titleConc;
  const lines = html ? linesFromHtml(html) : [];
  const noteLines = [...sentenceNoteLines([...lines, description]), ...headingNoteLines(lines)];
  let parsed = parseNotesFromLines(noteLines);
  if (parsed.noteStato !== 'verificate' && html) parsed = parseNotesFromLines(lines);
  const anno = yearFrom(`${title} ${description} ${lines.slice(0, 80).join(' ')}`);
  const hasNotes = parsed.noteStato === 'verificate';
  const foto = bottlePhoto(link, html);
  return {
    brand, nome, concentrazione: concentrazione || null, anno,
    note_testa: parsed.note_testa, note_cuore: parsed.note_cuore,
    note_fondo: parsed.note_fondo, note: parsed.note,
    note_originali: parsed.note_originali,
    noteStato: hasNotes ? 'verificate' : 'mancanti',
    foto,
    fonte: {
      tipo: 'riferimento-personale', label: link.source, host: link.host,
      url: link.url, diritti: 'uso personale dichiarato; quarantena multiutente',
    },
    differenze: [
      `${link.source}: riferimento personale, non fonte ufficiale`,
      hasNotes ? 'note tradotte e armonizzate in italiano; originale conservato' : 'Note mancanti — da verificare',
      foto ? 'foto bottiglia: uso personale dichiarato, quarantena multiutente' : 'foto bottiglia non trovata',
      'nessun testo lungo importato',
    ],
  };
}

export { harmonizeNote };
