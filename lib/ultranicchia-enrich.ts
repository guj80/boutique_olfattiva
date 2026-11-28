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
  // 1. Ricerca mirata sui database principali (incluso fragrantica.it)
  let webData = await tavilySearch(`"${brand}" "${nome}" perfume notes OR "contiene note di"`, {
    maxResults: 4,
    timeoutMs: 5000,
    includeDomains: [
      'fragrantica.it',
      'fragrantica.com',
      'parfumo.com',
      'parfumo.net',
      'basenotes.com',
    ],
  }).catch(() => null);

  // 2. Fallback su web aperto per brand ultra-nicchia/artigianali
  if (!webData || webData.results.length === 0) {
    webData = await tavilySearch(
      `"${brand}" "${nome}" perfume notes OR "note di" OR "top notes"`,
      {
        maxResults: 4,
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

  const fonteUrl = webData.results[0].url;
  let contextText = webData.contextText?.trim() || '';

  // 3. Lettura reale della pagina se lo snippet non contiene abbastanza testo o note
  const looksLikeHasNotes =
    /(note di|top notes|heart notes|base notes|contiene note|accordi|pyramid)/i.test(contextText);

  if (fonteUrl && (!looksLikeHasNotes || contextText.length < 600)) {
    const extractedPage = await tavilyExtract(fonteUrl, 6000).catch(() => null);
    if (extractedPage && extractedPage.trim().length > 150) {
      contextText = `${extractedPage.trim()}\n\n${contextText}`;
    }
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
${contextText.slice(0, 6500)}
---

REGOLE TASSATIVE:
1. PIRAMIDE DIVISA: se il testo divide già le note in Testa, Cuore e Fondo, rispetta esattamente quella divisione (in italiano, separate da virgola).
2. PIRAMIDE LINEARE: se il testo elenca le note senza dividerle in strati (es. "La fragranza contiene note di Miele, Cera d'Api, Ciliegia nera, Tabacco..."), prendi ESATTAMENTE quelle note (senza inventarne nessuna) e distribuiscile nei 3 strati per volatilità:
   - note_testa: agrumi, frutti, note fresche/verdi/acquatiche/alcoliche, spezie leggere.
   - note_cuore: fiori, miele, cera d'api, tabacco, erbe aromatiche, spezie calde, note gourmand.
   - note_fondo: legni (oud, sandalo, cedro), muschi, resine, ambra, vaniglia, cuoio, incenso, muschio vegetale.
3. ZERO DUPLICATI: ogni ingrediente deve comparire in UN SOLO strato. Non ripetere mai la stessa nota in Testa, Cuore e Fondo.
4. Estrai "naso" (profumiere) e "famiglia_originale" (es. "Orientale Speziato", "Legnosa", "Ambrata"). Se assenti, metti null.
5. NON inventare MAI ingredienti assenti dal testo e ignora profumi correlati presenti nella pagina.
6. Rispondi SOLO con JSON valido:
{"note_testa": null, "note_cuore": null, "note_fondo": null, "naso": null, "famiglia_originale": null}`;

  const aiResult = await callAIWithFallback<EnrichedPerfumeData>([{ text: prompt }], {
    jsonMode: true,
    validator: isEnrichedData,
    onlyGemini: false,
    temperature: 0.1,
    timeoutMs: 9000,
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

  return { status: 'success', updatePayload, data: normalized, fonteUrl };
}
