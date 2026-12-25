// Parser note deterministico condiviso: candidati web fuori DB e import
// staging usano la stessa regola. Casa/rivenditore: note dichiarate in
// pagina, tradotte e armonizzate in italiano; originale conservato in
// note_originali/differenze. Riferimento personale: note non copiate.
// Nessuna nota inventata, nessuna fusione di varianti che la fonte
// distingue (Cashmere ≠ Cashmeran ≠ legno di cashmere), piramide distinta
// e lineari restano lineari.

const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');

// Tassonomia Boutique: varianti EN/FR/IT -> faccia italiana armonizzata.
// Solo equivalenze lessicali certe; sconosciuta resta originale dichiarato.
const HARMONIZED = {
  // Fugazzi / molecole e accordi distinti
  'pepper': 'Pepe', 'black pepper': 'Pepe nero', 'pink pepper': 'Pepe rosa',
  'pink peppercorn': 'Bacca di pepe rosa', 'pink peppercorns': 'Bacche di pepe rosa',
  'sichuan pepper': 'Pepe di Sichuan', 'white pepper': 'Pepe bianco',
  'poivre': 'Pepe', 'poivre noir': 'Pepe nero', 'poivre rose': 'Pepe rosa',
  'pepe': 'Pepe', 'pepe nero': 'Pepe nero', 'pepe rosa': 'Pepe rosa',
  'cashmeran': 'Cashmeran', 'cashmere': 'Cashmere', 'cashmere wood': 'Legno di cashmere',
  'bois de cachemire': 'Legno di cashmere', 'cachemire': 'Cashmere',
  'white amber': 'Ambra bianca', 'ambre blanc': 'Ambra bianca', 'ambra bianca': 'Ambra bianca',
  'white amber crystals': 'Cristalli di ambra bianca',
  'dark wood': 'Legno scuro', 'dark woods': 'Legni scuri', 'bois sombre': 'Legno scuro',
  'legno scuro': 'Legno scuro', 'calabrian bergamot': 'Bergamotto calabrese',
  'bergamotto calabrese': 'Bergamotto calabrese', 'bergamotto di calabria': 'Bergamotto calabrese',
  'bergamote de calabre': 'Bergamotto calabrese',
  // Agrumi
  'bergamot': 'Bergamotto', 'bergamote': 'Bergamotto', 'bergamotto': 'Bergamotto',
  'italian bergamot': 'Bergamotto italiano', 'sicilian bergamot': 'Bergamotto siciliano',
  'lemon': 'Limone', 'citron': 'Cedro', 'limone': 'Limone', 'lemon zest': 'Scorza di limone',
  'sicilian lemon': 'Limone siciliano', 'amalfi lemon': 'Limone di Amalfi',
  'orange': 'Arancia', 'arancia': 'Arancia', 'blood orange': 'Arancia rossa',
  'bitter orange': 'Arancia amara', 'sweet orange': 'Arancia dolce',
  'orange blossom': "Fiore d'arancio", 'fleur d oranger': "Fiore d'arancio",
  'fiore d arancio': "Fiore d'arancio", 'neroli': 'Neroli', 'petitgrain': 'Petitgrain',
  'mandarin': 'Mandarino', 'mandarin orange': 'Mandarino', 'mandarine': 'Mandarino',
  'green mandarin': 'Mandarino verde', 'grapefruit': 'Pompelmo', 'pamplemousse': 'Pompelmo',
  'pink grapefruit': 'Pompelmo rosa', 'lime': 'Lime', 'yuzu': 'Yuzu',
  'citrus': 'Agrumi', 'citrus notes': 'Note agrumate', 'agrumi': 'Agrumi',
  // Fiori
  'rose': 'Rosa', 'rosa': 'Rosa', 'damask rose': 'Rosa damascena',
  'turkish rose': 'Rosa turca', 'bulgarian rose': 'Rosa bulgara', 'may rose': 'Rosa di maggio',
  'white rose': 'Rosa bianca', 'rose de mai': 'Rosa di maggio',
  'jasmine': 'Gelsomino', 'jasmin': 'Gelsomino', 'gelsomino': 'Gelsomino',
  'jasmine sambac': 'Gelsomino sambac', 'egyptian jasmine': 'Gelsomino egiziano',
  'iris': 'Iris', 'iris butter': "Burro d'iris", 'orris': "Burro d'iris",
  'orris butter': "Burro d'iris", 'orris root': "Radice d'iris",
  'violet': 'Violetta', 'violette': 'Violetta', 'violet leaf': 'Foglia di violetta',
  'lavender': 'Lavanda', 'lavande': 'Lavanda', 'lavanda': 'Lavanda',
  'tuberose': 'Tuberosa', 'tubereuse': 'Tuberosa', 'ylang ylang': 'Ylang-ylang',
  'ylang-ylang': 'Ylang-ylang', 'osmanthus': 'Osmanto', 'mimosa': 'Mimosa',
  'peony': 'Peonia', 'pivoine': 'Peonia', 'freesia': 'Fresia', 'gardenia': 'Gardenia',
  'magnolia': 'Magnolia', 'lily of the valley': 'Mughetto', 'muguet': 'Mughetto',
  'lily': 'Giglio', 'lilac': 'Lillà', 'narcissus': 'Narciso', 'carnation': 'Garofano',
  'geranium': 'Geranio', 'heliotrope': 'Eliotropio', 'orchid': 'Orchidea',
  'white flowers': 'Fiori bianchi', 'fleurs blanches': 'Fiori bianchi',
  'floral notes': 'Note floreali', 'fiori bianchi': 'Fiori bianchi',
  // Legni, muschi, resine
  'sandalwood': 'Sandalo', 'bois de santal': 'Sandalo', 'sandalo': 'Sandalo',
  'cedar': 'Legno di cedro', 'cedarwood': 'Legno di cedro', 'cedre': 'Legno di cedro',
  'atlas cedar': "Cedro dell'Atlante", 'virginia cedar': 'Cedro della Virginia',
  'oud': 'Oud', 'agarwood': 'Oud', 'bois de oud': 'Oud',
  'patchouli': 'Patchouli', 'vetiver': 'Vetiver', 'vetiver d haiti': 'Vetiver di Haiti',
  'haitian vetiver': 'Vetiver di Haiti', 'oakmoss': 'Muschio di quercia',
  'mousse de chene': 'Muschio di quercia', 'musk': 'Muschio', 'musc': 'Muschio',
  'white musk': 'Muschio bianco', 'musc blanc': 'Muschio bianco',
  'muschio bianco': 'Muschio bianco', 'muschio': 'Muschio',
  'amber': 'Ambra', 'ambre': 'Ambra', 'ambra': 'Ambra', 'ambergris': 'Ambra grigia',
  'ambre gris': 'Ambra grigia', 'amberwood': "Legno d'ambra",
  'incense': 'Incenso', 'frankincense': 'Incenso', 'olibanum': 'Olibano',
  'encens': 'Incenso', 'incenso': 'Incenso', 'myrrh': 'Mirra', 'myrrhe': 'Mirra',
  'labdanum': 'Labdano', 'benzoin': 'Benzoino', 'benjoin': 'Benzoino',
  'elemi': 'Elemi', 'galbanum': 'Galbano', 'styrax': 'Storace',
  'wood': 'Legno', 'woods': 'Legni', 'bois': 'Legno', 'woody notes': 'Note legnose',
  'blond woods': 'Legni chiari', 'driftwood': 'Legno alla deriva',
  'ebony': 'Ebano', 'rosewood': 'Palissandro', 'birch': 'Betulla',
  'juniper': 'Ginepro', 'juniper berry': 'Bacca di ginepro',
  'cypress': 'Cipresso', 'pine': 'Pino', 'ambroxan': 'Ambroxan',
  'iso e super': 'Iso E Super', 'ambrette': 'Ambretta', 'civet': 'Zibetto',
  'castoreum': 'Castoreo', 'leather': 'Cuoio', 'cuir': 'Cuoio', 'cuoio': 'Cuoio',
  'suede': 'Pelle scamosciata', 'tobacco': 'Tabacco', 'tabac': 'Tabacco',
  // Spezie, erbe, frutta, gourmand
  'saffron': 'Zafferano', 'safran': 'Zafferano', 'cardamom': 'Cardamomo',
  'cardamome': 'Cardamomo', 'cinnamon': 'Cannella', 'cannelle': 'Cannella',
  'nutmeg': 'Noce moscata', 'clove': 'Chiodi di garofano', 'cloves': 'Chiodi di garofano',
  'ginger': 'Zenzero', 'gingembre': 'Zenzero', 'coriander': 'Coriandolo',
  'cumin': 'Cumino', 'anise': 'Anice', 'star anise': 'Anice stellato',
  'basil': 'Basilico', 'rosemary': 'Rosmarino', 'thyme': 'Timo', 'sage': 'Salvia',
  'clary sage': 'Salvia sclarea', 'artemisia': 'Artemisia', 'wormwood': 'Assenzio',
  'absinthe': 'Assenzio', 'davana': 'Davana', 'immortelle': 'Elicriso',
  'blackcurrant': 'Ribes nero', 'cassis': 'Ribes nero', 'raspberry': 'Lampone',
  'strawberry': 'Fragola', 'cherry': 'Ciliegia', 'plum': 'Prugna', 'prune': 'Prugna',
  'peach': 'Pesca', 'peche': 'Pesca', 'apricot': 'Albicocca', 'pear': 'Pera',
  'apple': 'Mela', 'green apple': 'Mela verde', 'fig': 'Fico', 'figue': 'Fico',
  'fig leaf': 'Foglia di fico', 'pineapple': 'Ananas', 'mango': 'Mango',
  'vanilla': 'Vaniglia', 'vanille': 'Vaniglia', 'vaniglia': 'Vaniglia',
  'bourbon vanilla': 'Vaniglia bourbon', 'madagascar vanilla': 'Vaniglia del Madagascar',
  'tonka bean': 'Fava tonka', 'feve tonka': 'Fava tonka', 'fava tonka': 'Fava tonka',
  'honey': 'Miele', 'miel': 'Miele', 'coffee': 'Caffè', 'cafe': 'Caffè',
  'cacao': 'Cacao', 'cocoa': 'Cacao', 'chocolate': 'Cioccolato',
  'caramel': 'Caramello', 'almond': 'Mandorla', 'amande': 'Mandorla',
  'hazelnut': 'Nocciola', 'coconut': 'Cocco', 'rum': 'Rum', 'cognac': 'Cognac',
  'tea': 'Tè', 'green tea': 'Tè verde', 'black tea': 'Tè nero',
  'marine notes': 'Note marine', 'sea salt': 'Sale marino', 'salt': 'Sale',
  'aldehydes': 'Aldeidi', 'aldehyde': 'Aldeidi', 'heliotropin': 'Eliotropina',
  'coumarin': 'Cumarina', 'moss': 'Muschio vegetale', 'hay': 'Fieno',
  'green leaves': 'Foglie verdi', 'green notes': 'Note verdi',
  'spices': 'Spezie', 'epices': 'Spezie', 'resins': 'Resine', 'resin': 'Resina',
};

export function harmonizeNote(original) {
  const clean = String(original ?? '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  if (!clean) return '';
  const mapped = HARMONIZED[fold(clean)];
  if (mapped) return mapped;
  // Sconosciuta: originale dichiarato, solo maiuscola iniziale.
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

const INCI = new Set(['alcohol','aqua','parfum','fragrance','limonene','linalool',
  'benzyl benzoate','benzyl salicylate','alpha isomethyl ionone',
  'hydroxycitronellal','butylphenyl methylpropional','denat','alcohol denat']);
const GENERIC_ITEM = /^(notes?|note|pyramid|piramide|description|descrizione|ingredients?|ingredienti|key notes?|scent information|discover the ingredients|top|heart|base|testa|cuore|fondo)$/i;

export function splitNoteList(value) {
  const raw = String(value ?? '')
    .replace(/\.\s+(this is|it is|longevity|sillage|concentration|size|available|shop|add to).*$/i, '')
    .replace(/\s+\((?:\d+(?:[.,]\d+)?\s*(?:ml|%))\)\s*$/i, '')
    .trim();
  if (!raw) return [];
  const items = raw.split(/\s*(?:,|;|•|·|\||\/(?!\s*or\b))\s*/i)
    .flatMap((x) => x.split(/\s+(?:and|e|et)\s+/i))
    .map((x) => x.replace(/^(and|e|et)\s+/i, '').replace(/[\s.]+$/, '').trim())
    .filter((x) => x.length >= 2 && x.length <= 60 && x.split(/\s+/).length <= 6
      && !GENERIC_ITEM.test(x) && !/^\d+(?:[.,]\d+)?\s*(ml|cl|oz|%)$/i.test(x)
      && !/[€$£]/.test(x) && !/\b(add to cart|buy now|free shipping|reviews?)\b/i.test(x));
  // Lista INCI cosmetica non e' piramide olfattiva.
  if (items.some((x) => INCI.has(fold(x))) && items.length >= 3) return [];
  if (items.length && items.every((x) => INCI.has(fold(x)))) return [];
  const seen = new Set(); const out = [];
  for (const item of items) {
    const k = fold(item);
    if (!seen.has(k)) { seen.add(k); out.push(item); }
  }
  return out;
}

function harmonizedList(originals) {
  const seen = new Set(); const out = [];
  for (const original of originals) {
    const it = harmonizeNote(original);
    const k = fold(it);
    if (it && !seen.has(k)) { seen.add(k); out.push(it); }
  }
  return out;
}

const LABELS = [
  ['testa', /^(?:top notes?|head notes?|opening notes?|note di testa|note di apertura|notes? de t[êe]te|notes? d['’]ouverture|testa|top|t[êe]te)\s*(?:[:\-–—]\s*(.*))?$/i],
  ['cuore', /^(?:heart notes?|middle notes?|note di cuore|notes? de c(?:œ|oe)ur|cuore|heart|middle|c(?:œ|oe)ur)\s*(?:[:\-–—]\s*(.*))?$/i],
  ['fondo', /^(?:base notes?|dry ?down notes?|note di fondo|notes? de fond|fondo|base|fond)\s*(?:[:\-–—]\s*(.*))?$/i],
  ['lineari', /^(?:key notes?|main notes?|olfactory notes?|scent notes?|fragrance notes?|note chiave|note principali|note olfattive|notes? principales?|notes? olfactives?|notes?|note)\s*(?:[:\-–—]\s*(.*))?$/i],
];
const HEADING = /^(?:discover the ingredients|scopri gli ingredienti|d[ée]couvrez les ingr[ée]dients|scent information|informazioni olfattive|informations olfactives|key notes?|note chiave|olfactory pyramid|piramide olfattiva|pyramide olfactive|notes? pyramid|the notes|le note|les notes)\s*:?$/i;
const STOP_LINE = /^(?:description|descrizione|reviews?|recensioni|avis|ingredients?|ingredienti|ingr[ée]dients|how to|shipping|spedizione|returns?|resi|size|formato|concentration|concentrazione|sillage|longevity|longevita|add to cart|aggiungi|buy|acquista|€|\$)/i;

function cleanLines(lines) {
  return (Array.isArray(lines) ? lines : String(lines ?? '').split('\n'))
    .map((x) => String(x ?? '').replace(/\*\*/g, '').replace(/^[-•·]\s*/, '')
      .replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function valueAfter(lines, i, inline) {
  if (inline && inline.trim()) return splitNoteList(inline);
  const next = lines[i + 1] || '';
  if (!next || HEADING.test(next) || LABELS.some(([, re]) => re.test(next)) || STOP_LINE.test(next)) return [];
  const list = splitNoteList(next);
  // Singola nota dichiarata ammessa (es. Base notes: Cashmere).
  return list.length && next.length <= 240 ? list : [];
}

function ingredientCards(lines, from = 0, to = lines.length) {
  const cards = [];
  for (let i = from; i < Math.min(to, lines.length - 1); i += 1) {
    const title = lines[i];
    const desc = lines[i + 1] || '';
    if (title.length < 2 || title.length > 42 || title.split(/\s+/).length > 4) continue;
    if (GENERIC_ITEM.test(title) || STOP_LINE.test(title) || HEADING.test(title)) continue;
    if (/[€$£]|\d+\s*(ml|%)|reviews?|verified|rated/i.test(title)) continue;
    if (desc.length < 45 || !fold(desc).startsWith(`${fold(title)} `)) continue;
    if (!cards.some((c) => fold(c) === fold(title))) cards.push(title);
  }
  return cards;
}

export function parseNotesFromLines(inputLines) {
  const lines = cleanLines(inputLines);
  const originali = { testa: [], cuore: [], fondo: [], lineari: [] };
  let evidenzaNote = null;

  const joined = lines.join('\n');
  const pyramid = joined.match(/(?:pyramid|piramide|pyramide)\s*:?\s*\n([^\n]+)\n([^\n]+)\n([^\n]+)/i);
  if (pyramid) {
    const [t, c, f] = [splitNoteList(pyramid[1]), splitNoteList(pyramid[2]), splitNoteList(pyramid[3])];
    if (t.length && c.length && f.length) {
      originali.testa = t; originali.cuore = c; originali.fondo = f;
      evidenzaNote = 'piramide dichiarata';
    }
  }

  if (!evidenzaNote) {
    lines.forEach((line, i) => {
      for (const [field, re] of LABELS) {
        const m = line.match(re);
        if (!m || originali[field].length) continue;
        // Etichetta nuda senza valore e senza lista sotto: non e' evidenza.
        const list = valueAfter(lines, i, m[1]);
        if (list.length) originali[field] = list;
      }
    });
    if (originali.testa.length || originali.cuore.length || originali.fondo.length) {
      evidenzaNote = 'livelli dichiarati';
      originali.lineari = [];
    } else if (originali.lineari.length) {
      evidenzaNote = 'note dichiarate senza livelli';
    }
  }

  if (!evidenzaNote) {
    // Heading ingredienti/scent/key: card titolo+descrizione o lista sotto.
    for (let i = 0; i < lines.length; i += 1) {
      if (!HEADING.test(lines[i])) continue;
      const cards = ingredientCards(lines, i + 1, Math.min(lines.length, i + 22));
      if (cards.length) { originali.lineari = cards; evidenzaNote = 'ingredienti dichiarati senza livelli'; break; }
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j += 1) {
        if (STOP_LINE.test(lines[j])) break;
        const list = splitNoteList(lines[j]);
        if (list.length >= 2) { originali.lineari = list; evidenzaNote = 'note dichiarate senza livelli'; break; }
      }
      if (evidenzaNote) break;
    }
  }

  if (!evidenzaNote) {
    // Card ingredienti anche senza heading leggibile: titolo breve seguito
    // da descrizione che inizia col titolo, almeno due card in sequenza.
    const cards = ingredientCards(lines);
    if (cards.length >= 2) {
      originali.lineari = cards;
      evidenzaNote = 'ingredienti dichiarati senza livelli';
    }
  }

  if (!evidenzaNote) {
    // Pekji e simili: riga elenco vicino a concentrazione/formato.
    for (let i = 0; i < Math.min(lines.length, 90); i += 1) {
      const cleaned = lines[i].replace(/\b\d+(?:[.,]\d+)?\s*(ml|fl\.?\s*oz\.?).*$/i, '').trim();
      const notes = splitNoteList(cleaned);
      const near = `${lines[i]} ${lines[i + 1] || ''} ${lines[i + 2] || ''}`;
      if (notes.length >= 4 && lines[i].length < 320
        && /\b(extrait|eau de parfum|eau de toilette|eau de cologne|edp|edt|parfum)\b|\b\d+\s*ml\b/i.test(near)
        && !/discovery set|add to cart/i.test(lines[i])) {
        originali.lineari = notes;
        evidenzaNote = 'note dichiarate senza livelli';
        break;
      }
    }
  }

  const it = {
    testa: harmonizedList(originali.testa), cuore: harmonizedList(originali.cuore),
    fondo: harmonizedList(originali.fondo), lineari: harmonizedList(originali.lineari),
  };
  const has = it.testa.length || it.cuore.length || it.fondo.length || it.lineari.length;
  return {
    note_testa: it.testa.join(', ') || null,
    note_cuore: it.cuore.join(', ') || null,
    note_fondo: it.fondo.join(', ') || null,
    note: it.lineari.join(', ') || null,
    note_originali: {
      testa: originali.testa.join(', ') || null,
      cuore: originali.cuore.join(', ') || null,
      fondo: originali.fondo.join(', ') || null,
      lineari: originali.lineari.join(', ') || null,
    },
    noteStato: has ? 'verificate' : 'mancanti',
    evidenzaNote: has ? evidenzaNote : null,
  };
}

const decodeHtml = (s) => String(s ?? '')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

export function linesFromHtml(html) {
  return decodeHtml(String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[\s\S]*?<\/style>/gi, '\n')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/span|\/td)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export function parseNotesFromHtml(html) {
  return parseNotesFromLines(linesFromHtml(html));
}

export function originaliBreve(noteOriginali) {
  if (!noteOriginali) return '';
  const parts = [
    noteOriginali.testa ? `Testa: ${noteOriginali.testa}` : null,
    noteOriginali.cuore ? `Cuore: ${noteOriginali.cuore}` : null,
    noteOriginali.fondo ? `Fondo: ${noteOriginali.fondo}` : null,
    noteOriginali.lineari ? noteOriginali.lineari : null,
  ].filter(Boolean);
  return parts.join(' · ').slice(0, 280);
}

/**
 * Arricchisce un candidato web prima della conferma. Riferimento
 * personale: pagina mai letta per le note, mancanti dichiarate.
 */
export function applyCandidateNotes(candidate, html) {
  const sourceType = candidate?.sourceType || candidate?.tipo || '';
  const host = candidate?.host || candidate?.sourceHost || '';
  const tipoLabel = sourceType === 'casa' ? 'casa'
    : sourceType === 'rivenditore' ? 'rivenditore' : 'riferimento personale';
  const baseDifferenze = (candidate?.differenze || [])
    .filter((d) => !/note non copiate|scheda dalla pagina fonte/i.test(d));
  if (sourceType === 'riferimento-personale' || sourceType === 'riferimento') {
    return {
      ...candidate,
      note_testa: null, note_cuore: null, note_fondo: null, note: null,
      note_originali: { testa: null, cuore: null, fondo: null, lineari: null },
      noteStato: 'mancanti',
      noteFonte: { host, tipo: sourceType },
      differenze: [...baseDifferenze,
        'Note mancanti — da verificare: riferimento personale, note non copiate'],
    };
  }
  const parsed = html ? parseNotesFromHtml(html) : parseNotesFromLines([]);
  const originale = originaliBreve(parsed.note_originali);
  return {
    ...candidate,
    note_testa: parsed.note_testa, note_cuore: parsed.note_cuore,
    note_fondo: parsed.note_fondo, note: parsed.note,
    note_originali: parsed.note_originali,
    noteStato: parsed.noteStato,
    noteFonte: { host, tipo: sourceType },
    differenze: parsed.noteStato === 'verificate'
      ? [...baseDifferenze, `note verificate da ${tipoLabel} ${host}${originale ? ` · originale: ${originale}` : ''}`]
      : [...baseDifferenze, `Note mancanti — da verificare (${tipoLabel} ${host}: nessuna nota dichiarata leggibile)`],
  };
}
