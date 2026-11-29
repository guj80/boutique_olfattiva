// lib/ultranicchia-enrich.ts
import { callAIWithFallback } from '@/lib/gemini-engine';
import { tavilySearch, tavilyExtract } from '@/lib/web-search';
import { formatPerfumeNote } from '@/lib/dictionary';
import { normalizeFamily } from '@/lib/families';

export interface EnrichedPerfumeData {
  note_testa: string | null;
  note_cuore: string | null;
  note_fondo: string | null;
  naso: string | null;
  famiglia_originale: string | null;
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

function isEnrichedData(data: unknown): data is EnrichedPerfumeData {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  const ok = (v: unknown) => v === undefined || v === null || typeof v === 'string';
  return (
    ok(d.note_testa) &&
    ok(d.note_cuore) &&
    ok(d.note_fondo) &&
    ok(d.naso) &&
    ok(d.famiglia_originale)
  );
}

function cleanField(v: string | null | undefined): string | null {
  if (!v) return null;
  const trimmed = v.replace(/\s+/g, ' ').trim();
  if (!trimmed || /^(null|n\/a|n\/d|sconosciuto|unknown|-)$/i.test(trimmed)) return null;
  return trimmed;
}

function foldKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitAndFormatNotes(raw: string | null | undefined): string[] {
  const cleaned = cleanField(raw);
  if (!cleaned) return [];
  return formatPerfumeNote(cleaned)
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n.length >= 2);
}

/**
 * Garantisce che nessuna nota compaia in più di uno strato (Testa, Cuore, Fondo).
 */
function deduplicatePyramid(
  rawTesta: string | null | undefined,
  rawCuore: string | null | undefined,
  rawFondo: string | null | undefined
): { note_testa: string | null; note_cuore: string | null; note_fondo: string | null } {
  const seen = new Set<string>();

  const filterLayer = (raw: string | null | undefined): string | null => {
    const unique: string[] = [];
    for (const note of splitAndFormatNotes(raw)) {
      const key = foldKey(note);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      unique.push(note);
    }
    return unique.length > 0 ? unique.join(', ') : null;
  };

  const note_testa = filterLayer(rawTesta);
  const note_cuore = filterLayer(rawCuore);
  const note_fondo = filterLayer(rawFondo);

  return { note_testa, note_cuore, note_fondo };
}

/**
 * Estrae l'immagine principale del flacone (og:image / twitter:image) da Parfumo o dal sito ufficiale.
 */
async function extractBottleImageFromPage(pageUrl: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3800);
  try {
    const res = await fetch(pageUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'it-IT,it;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const html = (await res.text()).slice(0, 120_000);
    const patterns = [
      /<meta[^>]+property=["']og:image:secure_url["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image:secure_url["']/i,
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i,
    ];

    for (const regex of patterns) {
      const m = html.match(regex);
      const raw = m?.[1]?.replace(/&amp;/g, '&').trim();
      if (!raw || raw.startsWith('data:')) continue;
      if (/(logo|favicon|avatar|placeholder|banner|default)/i.test(raw)) continue;

      try {
        const resolved = new URL(raw, pageUrl);
        if (resolved.protocol === 'http:') resolved.protocol = 'https:';
        return resolved.toString();
      } catch {
        continue;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichStagingPerfume(
  brand: string,
  nome: string,
  sourceLabel: 'web_search_ai' | 'batch_web_ai'
): Promise<{
  status: 'success' | 'not_found' | 'ai_failed';
  updatePayload: Record<string, any>;
  data?: EnrichedPerfumeData;
  fonteUrl?: string;
}> {
  // 1. Ricerca mirata su Parfumo, Fragrantica e Basenotes
  let webData = await tavilySearch(
    `"${brand}" "${nome}" perfume OR profumo notes OR "note di"`,
    {
      maxResults: 5,
      timeoutMs: 5500,
      includeDomains: [
        'parfumo.com',
        'parfumo.net',
        'fragrantica.it',
        'fragrantica.com',
        'basenotes.com',
      ],
    }
  ).catch(() => null);

  // 2. Fallback su web aperto (siti ufficiali e profumerie artistiche)
  if (!webData || webData.results.length === 0) {
    webData = await tavilySearch(
      `"${brand}" "${nome}" perfume OR profumo notes OR descrizione`,
      {
        maxResults: 5,
        timeoutMs: 5500,
      }
    ).catch(() => null);
  }

  if (!webData || webData.results.length === 0) {
    return {
      status: 'not_found',
      updatePayload: {
        stato: 'needs_review',
        motivo_review: ['nessuna_fonte_trovata'],
      },
    };
  }

  // Ordina dando priorità a Parfumo (più pulito per testo e boccette)
  const sortedResults = [...webData.results].sort((a, b) => {
    const score = (u: string) =>
      u.includes('parfumo.') ? 3 : u.includes('fragrantica.') ? 2 : 1;
    return score(b.url) - score(a.url);
  });

  const fonteUrl = sortedResults[0].url;
  const parfumoUrl =
    sortedResults.find((r) => /parfumo\.(com|net)\/perfumes\//i.test(r.url))?.url || null;

  let contextText = webData.contextText?.trim() || '';

  // 3. Lettura reale delle prime 2 pagine + estrazione automatica boccetta da Parfumo/fonte
  const urlsToExtract = sortedResults.slice(0, 2).map((r) => r.url);
  const imageTargetUrl = parfumoUrl || fonteUrl;

  const [extractedPages, bottleImageUrl] = await Promise.all([
    Promise.all(
      urlsToExtract.map((u) => tavilyExtract(u, 5500).catch(() => null))
    ),
    imageTargetUrl
      ? extractBottleImageFromPage(imageTargetUrl).catch(() => null)
      : Promise.resolve(null),
  ]);

  const fullPagesText = extractedPages
    .filter((t): t is string => Boolean(t && t.trim().length > 150))
    .map((t) => t.trim().slice(0, 4200))
    .join('\n\n---\n\n');

  if (fullPagesText) {
    contextText = `${fullPagesText}\n\n${contextText}`;
  }

  if (!contextText) {
    return {
      status: 'not_found',
      updatePayload: {
        stato: 'needs_review',
        motivo_review: ['nessuna_fonte_trovata'],
      },
    };
  }

  const prompt = `Sei un catalogatore tecnico di profumeria ultra-nicchia.
Estrai i dati tecnici SOLO per questo profumo:
Brand: "${brand}"
Nome: "${nome}"

Testo web:
---
${contextText.slice(0, 7500)}
---

REGOLE TASSATIVE:
1. PIRAMIDE DIVISA: se il testo divide già le note in Testa, Cuore e Fondo, rispetta esattamente quella divisione (in italiano, separate da virgola).
2. PIRAMIDE LINEARE: se il testo elenca le note in un unico elenco senza dividerle in strati (es. "La fragranza contiene note di Miele, Cera d'Api, Tabacco..."), prendi ESATTAMENTE quelle note e distribuiscile nei 3 strati per volatilità.
3. NOTE NEL TESTO DESCRITTIVO / NARRATIVO: se non esiste né una piramide né un elenco puntato, ma gli ingredienti o gli accordi sono raccontati dentro la descrizione testuale del profumo (es. "un accordo freddo di giglio bianco, incenso, terra umida e resine..." oppure "con sentori di sangue, ferro, rosa appassita e muschio"), estrai ESATTAMENTE quegli ingredienti/materie prime citati nel testo narrativo e distribuiscili per volatilità:
   - note_testa: agrumi, frutti, note fresche/verdi/acquatiche/alcoliche/metalliche, spezie leggere.
   - note_cuore: fiori, miele, cera d'api, tabacco, erbe aromatiche, spezie calde, note gourmand.
   - note_fondo: legni (oud, sandalo, cedro), muschi, resine, ambra, vaniglia, cuoio, incenso, terra, muschio vegetale.
4. ZERO DUPLICATI: ogni ingrediente deve comparire in UN SOLO strato.
5. Estrai "naso" (profumiere) e "famiglia_originale" (es. "Orientale Speziato", "Legnosa", "Ambrata"). Se assenti, metti null.
6. NON inventare MAI ingredienti assenti dal testo e ignora profumi correlati di altri brand.
7. Rispondi SOLO con JSON valido:
{"note_testa": null, "note_cuore": null, "note_fondo": null, "naso": null, "famiglia_originale": null}`;

  const aiResult = await callAIWithFallback<EnrichedPerfumeData>([{ text: prompt }], {
    jsonMode: true,
    validator: isEnrichedData,
    onlyGemini: false,
    temperature: 0.1,
    timeoutMs: 9500,
  });

  if (!aiResult.data) {
    return {
      status: 'ai_failed',
      updatePayload: {
        stato: 'needs_review',
        motivo_review: ['ai_estrazione_fallita'],
      },
    };
  }

  const deduped = deduplicatePyramid(
    aiResult.data.note_testa,
    aiResult.data.note_cuore,
    aiResult.data.note_fondo
  );

  const normalized: EnrichedPerfumeData = {
    note_testa: deduped.note_testa,
    note_cuore: deduped.note_cuore,
    note_fondo: deduped.note_fondo,
    naso: cleanField(aiResult.data.naso),
    famiglia_originale:
      normalizeFamily(cleanField(aiResult.data.famiglia_originale)) ||
      cleanField(aiResult.data.famiglia_originale),
  };

  const hasAnyNote = Boolean(
    normalized.note_testa || normalized.note_cuore || normalized.note_fondo
  );
  const hasFullPyramid = Boolean(
    normalized.note_testa && normalized.note_cuore && normalized.note_fondo
  );

  const updatePayload: Record<string, any> = {
    note_testa: normalized.note_testa,
    note_cuore: normalized.note_cuore,
    note_fondo: normalized.note_fondo,
    naso: normalized.naso,
    famiglia_originale: normalized.famiglia_originale,
    dati_completi: hasFullPyramid,
    stato: hasAnyNote ? 'pending' : 'needs_review',
    motivo_review: hasAnyNote ? [] : ['note_non_trovate_in_fonte'],
    fonte_dettagli: [
      {
        fonte: sourceLabel,
        url: fonteUrl,
        data_estrazione: new Date().toISOString(),
      },
    ],
  };

  if (bottleImageUrl) {
    updatePayload.immagine_url = bottleImageUrl;
  }

  return { status: 'success', updatePayload, data: normalized, fonteUrl };
}
