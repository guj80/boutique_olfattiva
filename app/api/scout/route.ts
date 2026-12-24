import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser , supabaseUserClient} from '@/lib/api-auth';
import { getNoteSearchVariants, formatPerfumeNote } from '@/lib/dictionary';
import { PURE_FAMILIES } from '@/lib/families';
import { makeScoutPairKey, type ScoutCategory, type ScoutProposal } from '@/lib/scout-logic';
import { assessPerfumeSheet } from '@/lib/catalogo-qualita';
import { FAMILY_ACCORDS, selectExactCandidates, assessCompleteExact, familyDominance, expertShortlist, dataQualityFlags, selectContrastTrio } from '@/lib/trittico-exatto.mjs';
import { schedaProvenance, isQuarantined } from '@/lib/provenienza.mjs';
import { officialHostForBrand } from '@/lib/source-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Scout deterministico: selezione e motivi solo da catalogo/archivio,
// nessuna chiamata IA. Campo assente = null, mai default inventati
// (concentrazione e famiglia non vengono presunte).
const DESIGNER_BRANDS = new Set([
  'dior', 'christian dior', 'chanel', 'guerlain', 'hermes', 'tom ford',
  'yves saint laurent', 'ysl', 'giorgio armani', 'armani', 'prada', 'valentino',
  'givenchy', 'cartier', 'bulgari', 'bvlgari', 'versace', 'gucci', 'burberry',
  'loewe', 'celine', 'louis vuitton', 'maison margiela', 'jean paul gaultier',
  'paco rabanne', 'carolina herrera', 'hugo boss', 'calvin klein', 'kenzo', 'dolce gabbana', 'dolce and gabbana', 'ralph lauren', 'issey miyake', 'salvatore ferragamo', 'ferragamo', 'elie saab', 'jimmy choo', 'michael kors', 'marc jacobs', 'vera wang', 'donna karan', 'dkny',
  'narciso rodriguez', 'mugler', 'lancome', 'acqua di parma', 'jo malone',
  'jo malone london', 'lalique', 'montblanc', 'azzaro', 'chloe', 'coach',
]);
const ARTISTIC_BRANDS = new Set([
  'serge lutens', 'diptyque', 'frederic malle', 'byredo', 'le labo',
  'l artisan parfumeur', 'aesop', 'etat libre d orange', 'histoires de parfums',
  'penhaligon s', 'miller harris', 'goutal', 'vilhelm parfumerie',
  'juliette has a gun', 'escentric molecules', 'comme des garcons', 'nobile 1942',
  'profumum roma', 'santa maria novella', 'lorenzo villoresi', 'carthusia',
  'laboratorio olfattivo', 'masque milano', 'mendittorosa', 'heeley',
  'papillon artisan perfumes', 'zoologist', 'imaginary authors', 'kerosene',
  'slumberhouse', 'filippo sorcinelli', 'orto parisi', 'nasomatto',
  'francesca bianchi', 'meo fusciuni', 'bogue', 'baruti',
]);

function brandKey(brand?: string | null): string {
  return (brand || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, ' ').replace(/[^a-z0-9&\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function classifyBrand(brand?: string | null): 'Designer' | 'Nicchia' | 'Artistico' {
  const b = brandKey(brand);
  if (!b) return 'Nicchia';
  if (ARTISTIC_BRANDS.has(b)) return 'Artistico';
  if (DESIGNER_BRANDS.has(b)) return 'Designer';
  if (NICHE_BRANDS.has(b)) return 'Nicchia';
  for (const d of Array.from(DESIGNER_BRANDS)) if (b.startsWith(`${d} `)) return 'Designer';
  for (const a of Array.from(ARTISTIC_BRANDS)) if (b === a || b.startsWith(`${a} `)) return 'Artistico';
  return 'Nicchia';
}

// Nicchia da lista editoriale dichiarata. Chi non e' in nessuna lista resta
// Nicchia per esclusione, ma dichiarato tale e mai preferito a una maison
// nicchia riconosciuta: un esperto distingue le due cose.
const NICHE_BRANDS = new Set([
  'amouage', 'creed', 'xerjoff', 'maison francis kurkdjian', 'initio',
  'parfums de marly', 'memo paris', 'memo', 'by kilian', 'kilian',
  'bond no 9', 'roja parfums', 'roja dove', 'clive christian',
  'henry jacques', 'robert piguet', 'areej le dore', 'bortnikoff',
  'sultan pasha', 'ensar oud', 'tauer perfumes', 'andy tauer',
  'atelier des ors', 'jul et mad', 'puredistance', 'stephane humbert lucas',
  'liquides imaginaires', 'atelier cologne', 'ex nihilo', 'mizensir',
  'parfum d empire', 'nishane', 'bois 1920', 'casamorati', 'sospiro',
  'tiziana terenzi', 'v canto', 'gissah', 'lattafa', 'armaf',
]);
function categorySource(brand?: string | null): 'lista' | 'esclusione' {
  const b = brandKey(brand);
  if (DESIGNER_BRANDS.has(b) || ARTISTIC_BRANDS.has(b) || NICHE_BRANDS.has(b)) return 'lista';
  for (const set of [DESIGNER_BRANDS, ARTISTIC_BRANDS, NICHE_BRANDS]) for (const x of Array.from(set)) if (b.startsWith(`${x} `)) return 'lista';
  return 'esclusione';
}

function shuffle<T>(items: T[]): T[] {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function sanitizeToken(token: string): string {
  return token
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim();
}
function noteGroups(rawNotes: string[]): string[][] {
  return rawNotes
    .map((raw) =>
      Array.from(new Set([raw.trim().toLowerCase(), ...getNoteSearchVariants(raw)].flatMap((v) => [v, sanitizeToken(v)]).filter((v) => v.length >= 2))).slice(0, 8)
    )
    .filter((g) => g.length > 0);
}
function motivoPiramide(nome: string, testa: string | null, cuore: string | null, fondo: string | null): string {
  const parts = [
    testa ? `testa ${testa}` : null,
    cuore ? `cuore ${cuore}` : null,
    fondo ? `fondo ${fondo}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `${nome}: ${parts.join('; ')}.` : `${nome}: note non dichiarate nel catalogo.`;
}

function avvisoEsatto(count: number, family: string | null, includeNotes: string[], excludeNotes: string[]): string | null {
  if (count >= 3) return null;
  const criteri = [family ? `famiglia ${family}` : 'qualsiasi famiglia', includeNotes.length ? `includere ${includeNotes.join(', ')}` : null, excludeNotes.length ? `escludere ${excludeNotes.join(', ')}` : null].filter(Boolean).join('; ');
  return `Schede complete verificate insufficienti per criteri esatti (${criteri}): trovate ${count}. Nessun profumo senza note, incompleto o fuori criterio aggiunto.`;
}
export async function POST(req: Request) {
  const auth = await requireUser(req);
  if (auth.error) return auth.error;
  try {
    const body = await req.json();
    const mode = body.mode === 'ultranicchia' ? 'ultranicchia' : 'trittico';
    const requestedFamily = typeof body.scoutFamily === 'string' ? body.scoutFamily : 'Qualsiasi';
    const lastFamily = typeof body.lastFamily === 'string' ? body.lastFamily : null;
    const rawInclude = Array.isArray(body.includeNotes) ? body.includeNotes : [];
    const rawExclude = Array.isArray(body.excludeNotes) ? body.excludeNotes : [];
    if (rawInclude.length > 10 || rawExclude.length > 10 || [...rawInclude, ...rawExclude].some((x: any) => typeof x !== 'string' || x.length > 80)) return NextResponse.json({ error: 'Note includi/escludi non valide: massimo 10, testo breve.' }, { status: 400 });
    const includeNotes: string[] = rawInclude; const excludeNotes: string[] = rawExclude;
    const ownedKeys = new Set<string>((Array.isArray(body.ownedKeys) ? body.ownedKeys : []).filter((x:any)=>typeof x==='string'&&x.length<=200).slice(0,2000));
    const excludedKeys = new Set<string>([...(Array.isArray(body.excludedKeys) ? body.excludedKeys : []), ...(Array.isArray(body.excludeKeys) ? body.excludeKeys : [])].filter((x:any)=>typeof x==='string'&&x.length<=200).slice(0,2000));

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json({ error: 'Configurazione Supabase mancante.' }, { status: 500 });
    }
    const supabase = supabaseUserClient(auth.token!);

    const canonicalFamily = PURE_FAMILIES.find((f) => f.toLowerCase() === requestedFamily.trim().toLowerCase());
    if (requestedFamily.trim() !== 'Qualsiasi' && !canonicalFamily) return NextResponse.json({ error: `Famiglia non valida: ${requestedFamily}.` }, { status: 400 });
    let resolvedFamily: string | null = canonicalFamily ?? null;
    if (!resolvedFamily && mode === 'trittico') {
      const pool = PURE_FAMILIES.filter((f) => f !== lastFamily);
      resolvedFamily = pool[Math.floor(Math.random() * pool.length)] || null;
    }
    const includeGroups = noteGroups(includeNotes);
    const excludeGroups = noteGroups(excludeNotes);
    if ((includeNotes.some((x) => x.trim()) && includeGroups.length !== includeNotes.filter((x) => x.trim()).length) || (excludeNotes.some((x) => x.trim()) && excludeGroups.length !== excludeNotes.filter((x) => x.trim()).length)) return NextResponse.json({ error: 'Nota includi/escludi non valida o troppo generica.' }, { status: 400 });
    const includeVariants = new Set(includeGroups.flat()); if (excludeGroups.flat().some((v) => includeVariants.has(v))) return NextResponse.json({ error: 'Conflitto criteri esatti: stessa nota da includere ed escludere.' }, { status: 400 });

    if (mode === 'ultranicchia') {
      const rows: any[] = []; const valid: any[] = []; const pageSize = 400;
      for (let page = 0; page < 20 && valid.length < 30; page += 1) {
        let query = supabase.from('ultranicchia_import')
          .select('id, brand, nome, concentrazione, famiglia_originale, famiglia_tags, naso, note_testa, note_cuore, note_fondo, immagine_url, dati_completi')
          .order('id', { ascending: true }).range(page * pageSize, page * pageSize + pageSize - 1);
        if (includeGroups.length > 0) query = query.or(includeGroups[0].map((v) => v.replace(/[,()"%_\\]/g, ' ').trim()).filter(Boolean).flatMap((v) => [`note_testa.ilike.%${v}%`, `note_cuore.ilike.%${v}%`, `note_fondo.ilike.%${v}%`]).join(','));
        const { data, error } = await query;
        if (error) throw new Error(`Errore query ultranicchia: ${error.message}`);
        const batch = data || []; rows.push(...batch);
        valid.push(...selectExactCandidates(batch.map((r: any) => ({ ...r, name: r.nome, accordi: r.famiglia_tags })), { family: resolvedFamily ?? undefined, includeGroups, excludeGroups, ownedKeys, excludedKeys, pairKey: makeScoutPairKey }));
        if (batch.length < pageSize) break;
      }
      const severeUltra = new Set(['note_eccessive_possibile_scraping','nota_ripetuta_tre_livelli']);
      const ultraPool = valid.filter((r:any)=>r.dati_completi !== false && !dataQualityFlags(r).some((f:string)=>severeUltra.has(f)));
      const ultraPicked = resolvedFamily ? expertShortlist(ultraPool, resolvedFamily, 3) : shuffle(ultraPool).slice(0,3);
      const proposals: ScoutProposal[] = ultraPicked.map((r: any) => ({
        brand: r.brand, nome: r.nome, concentrazione: r.concentrazione || null,
        famiglia_olfattiva: resolvedFamily ?? assessCompleteExact(r).families[0] ?? null,
        naso: r.naso || null, note_testa: r.note_testa || null, note_cuore: r.note_cuore || null, note_fondo: r.note_fondo || null,
        accordi: r.famiglia_tags || null, dominanza: resolvedFamily ? familyDominance(r, resolvedFamily).tier : null, evidenza_famiglia: resolvedFamily ? familyDominance(r, resolvedFamily).evidence : null, qualita_dati: dataQualityFlags(r),
        categoria: 'Ultra-Nicchia' as ScoutCategory, fonte: 'ultranicchia' as const,
        anno: null,
        provenienza: schedaProvenance(r, { officialHost: officialHostForBrand(r.brand) }),
        contrasto: null,
        motivo: motivoPiramide(r.nome, r.note_testa || null, r.note_cuore || null, r.note_fondo || null),
        url_foto_vetrina: r.immagine_url || null,
      }));
      return NextResponse.json({ proposals, resolvedFamily, totalMatches: valid.length, avviso: avvisoEsatto(proposals.length, resolvedFamily, includeNotes, excludeNotes), qualita: { candidati: rows.length, eleggibili: valid.length } });
    }

    // Trittico ripensato per 59k righe: niente scansione sequenziale del
    // catalogo a ogni click. Tre pool mirati in parallelo (Designer,
    // Artistico, generale per Nicchia), prefiltro DB su accordo famiglia e
    // prima nota inclusa, poi verifica esatta in app. Pagine extra solo
    // per la categoria ancora scoperta. Criteri mai rilassati.
    const rows: any[] = []; const candidates: any[] = []; const seenIds = new Set<any>(); const seenPairs = new Set<string>();
    const addBatch = (batch: any[]) => {
      for (const row of batch) {
        if (seenIds.has(row.id)) continue;
        seenIds.add(row.id); rows.push(row);
      }
      for (const row of selectExactCandidates(batch, { family: resolvedFamily ?? undefined, includeGroups, excludeGroups, ownedKeys, excludedKeys, pairKey: makeScoutPairKey })) {
        const pair = makeScoutPairKey(row.brand, row.name);
        if (!seenPairs.has(pair)) { seenPairs.add(pair); candidates.push(row); }
      }
    };
    const categoryCounts = () => {
      const counts: Record<string, number> = { Designer: 0, Nicchia: 0, Artistico: 0 };
      for (const row of candidates) counts[classifyBrand(row.brand)] += 1;
      return counts;
    };
    const fetchPool = async (brands: Set<string> | null, page: number, pageSize: number) => {
      // RPC indicizzata quando la migrazione e' applicata; fallback mirato
      // sotto finche' il DB non la ha. Errori RPC non mascherano criteri.
      const rpc = await supabase.rpc('trittico_pool', {
        p_famiglia: resolvedFamily,
        p_brands: brands ? Array.from(brands) : null,
        p_includi: includeGroups,
        p_escludi: excludeGroups,
        p_limite: pageSize,
        p_offset: page * pageSize,
      });
      if (!rpc.error && Array.isArray(rpc.data)) return rpc.data;
      if (rpc.error && !['PGRST202','42883'].includes(String(rpc.error.code || '')) && !/trittico_pool|function.*does not exist|schema cache/i.test(rpc.error.message || '')) throw new Error(`Errore RPC Trittico: ${rpc.error.message}`);
      let query = supabase.from('perfumes')
        .select('id, name, brand, release_year, concentration, rating_count, main_accords, top_notes, middle_notes, base_notes, perfumers, url')
        .not('main_accords', 'is', null)
        .order('rating_count', { ascending: false, nullsFirst: false }).order('id', { ascending: true })
        .range(page * pageSize, page * pageSize + pageSize - 1);
      if (resolvedFamily && (FAMILY_ACCORDS as Record<string,string[]>)[resolvedFamily]) {
        const accordOr = (FAMILY_ACCORDS as Record<string,string[]>)[resolvedFamily].map((a: string) => `main_accords.ilike.%${a}%`);
        // Muschiata/Ambrata lessicali da nota: prefiltro largo, verifica esatta in app.
        const noteTerms = resolvedFamily === 'Muschiata' ? ['musk','muschio'] : resolvedFamily === 'Ambrata' ? ['amber','ambra'] : [];
        const noteOr = noteTerms.flatMap((v) => [`top_notes.ilike.%${v}%`, `middle_notes.ilike.%${v}%`, `base_notes.ilike.%${v}%`]);
        query = query.or([...accordOr, ...noteOr].join(','));
      }
      if (includeGroups.length > 0) query = query.or(includeGroups[0].map((v) => v.replace(/[,()"%_\\]/g, ' ').trim()).filter(Boolean).flatMap((v) => [`top_notes.ilike.%${v}%`, `middle_notes.ilike.%${v}%`, `base_notes.ilike.%${v}%`]).join(','));
      if (brands) query = query.or([...Array.from(brands), "Penhaligon's", "L'Artisan Parfumeur", 'Hermès', 'Chloé', 'Lancôme', 'Frédéric Malle', "État Libre d'Orange"].map((b) => `brand.ilike.${b}`).join(','));
      const { data, error } = await query;
      if (error) throw new Error(`Errore query catalogo: ${error.message}`);
      return data || [];
    };
    const pools = [
      { key: 'Designer', brands: DESIGNER_BRANDS as Set<string> | null, pageSize: 300, page: 0, exhausted: false },
      { key: 'Artistico', brands: ARTISTIC_BRANDS as Set<string> | null, pageSize: 300, page: 0, exhausted: false },
      { key: 'Generale', brands: null as Set<string> | null, pageSize: 1000, page: 0, exhausted: false },
    ];
    const first = await Promise.all(pools.map(async (pool) => {
      const batch = await fetchPool(pool.brands, pool.page, pool.pageSize);
      pool.page += 1; pool.exhausted = batch.length < pool.pageSize;
      return batch;
    }));
    first.forEach(addBatch);
    for (let round = 0; round < 5; round += 1) {
      const counts = categoryCounts();
      if (counts.Designer >= 3 && counts.Nicchia >= 3 && counts.Artistico >= 3) break;
      const needed = pools.filter((pool) => !pool.exhausted && (pool.key === 'Generale' ? counts.Nicchia < 3 : counts[pool.key] < 3));
      if (!needed.length) break;
      const batches = await Promise.all(needed.map(async (pool) => {
        const batch = await fetchPool(pool.brands, pool.page, pool.pageSize);
        pool.page += 1; pool.exhausted = batch.length < pool.pageSize;
        return batch;
      }));
      batches.forEach(addBatch);
    }

    const byCategory: Record<string, any[]> = { Designer: [], Nicchia: [], Artistico: [] };
    for (const row of candidates) byCategory[classifyBrand(row.brand)].push(row);
    // A parita' di dominanza vince il contrasto dichiarato (piramide,
    // epoca, naso): una scheda per categoria dalla fascia alta del tier
    // migliore, combinazione a massimo contrasto. In Nicchia le maison da
    // lista battono l'esclusione, salvo che siano tutte in quarantena o
    // con bandiere gravi: allora si allarga e la categoria resta onesta.
    const groups = (['Designer', 'Nicchia', 'Artistico'] as const).map((cat) => {
      let pool = byCategory[cat];
      if (cat === 'Nicchia' && resolvedFamily) {
        const listed = pool.filter((r: any) => categorySource(r.brand) === 'lista');
        if (listed.length && expertShortlist(listed, resolvedFamily, 10).length) pool = listed;
      }
      return { categoria: cat, rows: pool };
    });
    const picked: Array<{ row: any; category: ScoutCategory; contrasto?: { score: number | null; motivi: string[] } | null }> = [];
    const used = new Set<string>();
    if (resolvedFamily) {
      const trio = selectContrastTrio(groups, resolvedFamily, { seed: Math.floor(Math.random() * 2147483647) });
      for (const pick of trio.picks) {
        used.add(makeScoutPairKey(pick.row.brand, pick.row.name));
        picked.push({ row: pick.row, category: pick.categoria as ScoutCategory, contrasto: pick.contrasto });
      }
    }
    if (picked.length < 3) {
      // Ripiego dichiarato, mai silenzioso sui criteri: solo schede gia'
      // eleggibili esatte, fuori quarantena e senza bandiere gravi.
      const severe = new Set(['note_eccessive_possibile_scraping', 'nota_ripetuta_tre_livelli']);
      const fillers = candidates.filter((row: any) => !isQuarantined(row)
        && !dataQualityFlags(row).some((flag: string) => severe.has(flag)))
        .sort((a:any,b:any)=> resolvedFamily ? (familyDominance(b,resolvedFamily).score||0)-(familyDominance(a,resolvedFamily).score||0) : 0);
      for (const row of fillers) {
        if (picked.length >= 3) break;
        const pair = makeScoutPairKey(row.brand, row.name);
        if (used.has(pair)) continue;
        used.add(pair);
        picked.push({ row, category: classifyBrand(row.brand), contrasto: null });
      }
    }

    const proposals: ScoutProposal[] = picked.map(({ row, category, contrasto }) => {
      const testa = formatPerfumeNote(row.top_notes) || null;
      const cuore = formatPerfumeNote(row.middle_notes) || null;
      const fondo = formatPerfumeNote(row.base_notes) || null;
      const fam = resolvedFamily ?? assessCompleteExact(row).families[0] ?? null;
      return {
        brand: row.brand,
        nome: row.name,
        concentrazione: row.concentration || null,
        famiglia_olfattiva: fam,
        accordi: row.main_accords || null,
        naso: row.perfumers || null,
        note_testa: testa,
        note_cuore: cuore,
        note_fondo: fondo,
        categoria: category,
        fonte: 'catalogo' as const,
        dominanza: fam ? familyDominance(row, fam).tier : null,
        evidenza_famiglia: fam ? familyDominance(row, fam).evidence : null,
        categoria_fonte: categorySource(row.brand),
        qualita_dati: dataQualityFlags(row),
        anno: row.release_year || null,
        provenienza: schedaProvenance(row, { officialHost: officialHostForBrand(row.brand) }),
        contrasto: contrasto ?? null,
        motivo: fam ? `${fam} ${familyDominance(row, fam).tier}: ${familyDominance(row, fam).evidence}. ${motivoPiramide(row.name, testa, cuore, fondo)}` : motivoPiramide(row.name, testa, cuore, fondo),
        url_foto_vetrina: null,
      };
    });
    return NextResponse.json({ proposals, resolvedFamily, totalMatches: candidates.length, avviso: (() => { const cats = new Set(picked.map((x) => x.category)); const missingCats = ['Designer','Nicchia','Artistico'].filter((c) => !cats.has(c as ScoutCategory)); const base = avvisoEsatto(proposals.length, resolvedFamily, includeNotes, excludeNotes); const bounded = pools.some((pool) => !pool.exhausted); return missingCats.length ? `${base ? `${base} ` : ''}Categorie mancanti per criteri esatti: ${missingCats.join(', ')}.${bounded ? ' Ricerca mirata non esaustiva: tetto pool raggiunto, non dichiaro assenza nel catalogo.' : ''}` : base; })(), qualita: { candidati: rows.length, eleggibili: candidates.length, esclusi_scheda_incompleta: rows.filter((r: any) => !assessPerfumeSheet(r).eligible).length } });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Errore interno durante la ricerca.' }, { status: 500 });
  }
}
