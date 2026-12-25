// Arricchimento ultra-nicchia tagliato: una sola ricerca Tavily su domini
// ammessi (casa nota o rivenditori noti), al massimo una lettura pagina,
// una sola chiamata IA. Aggregatori tagliati, niente web aperto, niente
// immagini altrui. Ogni chiamata esterna passa prima da tetti e registro.
import { callAIWithFallback } from '@/lib/gemini-engine';
import { tavilySearch, tavilyExtract, hasTavilyKey } from '@/lib/web-search';
import { checkAiBudget, logAiCall } from '@/lib/ai-ledger';
import { classifyImportSourceUrl, officialHostForBrand, RETAILER_HOSTS, REFERENCE_HOSTS } from '@/lib/source-policy';
import { formatPerfumeNote } from '@/lib/dictionary';
import { normalizeFamily } from '@/lib/families';

export interface EnrichedPerfumeData {
  note_testa: string | null;
  note_cuore: string | null;
  note_fondo: string | null;
  naso: string | null;
  famiglia_originale: string | null;
  note_lineari?: string | null;
}

export interface EnrichContext {
  supabase: any;
  userId: string;
  scanId: string;
  fonteDettagli?: any;
}

function isEnrichedData(data: unknown): data is EnrichedPerfumeData {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  const ok = (v: unknown) => v === undefined || v === null || typeof v === 'string';
  return ok(d.note_testa) && ok(d.note_cuore) && ok(d.note_fondo) && ok(d.note_lineari) && ok(d.naso) && ok(d.famiglia_originale);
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
  return {
    note_testa: filterLayer(rawTesta),
    note_cuore: filterLayer(rawCuore),
    note_fondo: filterLayer(rawFondo),
  };
}

// Tetti per operazione per scope: web search+extract, IA una sola.
const MAX_SCAN_WEB_CALLS = 2;
const MAX_SCAN_AI_CALLS = 1;

export async function enrichStagingPerfume(
  brand: string,
  nome: string,
  ctx: EnrichContext
): Promise<{
  status: 'success' | 'not_found' | 'ai_failed' | 'budget';
  updatePayload: Record<string, any>;
  data?: EnrichedPerfumeData;
  fonteUrl?: string;
  error?: string;
}> {
  const notFound = (motivo: string) => ({
    status: 'not_found' as const,
    updatePayload: { stato: 'needs_review', motivo_review: [motivo] },
  });
  if (!hasTavilyKey()) return notFound('ricerca_non_configurata');
  const declaredDetails = Array.isArray(ctx.fonteDettagli) ? ctx.fonteDettagli : [];
  const declaredUrls = declaredDetails.flatMap((d: any) => [
    d?.url,
    ...(Array.isArray(d?.fonti) ? d.fonti.map((f: any) => f?.url) : []),
  ]).filter(Boolean);
  const declaredHosts = Array.from(new Set(declaredUrls.map((url: string) => {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
  }).filter(Boolean)));
  const officialHost = officialHostForBrand(brand);
  const domains = Array.from(new Set([officialHost, ...declaredHosts, ...RETAILER_HOSTS, ...REFERENCE_HOSTS].filter(Boolean))) as string[];

  // 1. Una sola ricerca multi-fonte: casa preferita, poi fonti dichiarate.
  const budget1 = await checkAiBudget(ctx.supabase, ctx.userId, ctx.scanId, {
    scope: 'web', maxScanCalls: MAX_SCAN_WEB_CALLS, kind: 'enrich-search', provider: 'tavily',
  });
  if (!budget1.ok) {
    return { status: 'budget', error: budget1.reason, updatePayload: { stato: 'needs_review', motivo_review: ['tetto_chiamate'] } };
  }
  const tSearch = Date.now();
  const webData = await tavilySearch(`"${brand}" "${nome}" perfume notes`, {
    maxResults: 5,
    timeoutMs: 5500,
    includeDomains: domains,
  }).catch(() => null);
  await logAiCall(ctx.supabase, {
    userId: ctx.userId, scanId: ctx.scanId, kind: 'enrich-search', role: 'altro',
    reason: 'una ricerca su domini ammessi', provider: 'tavily', model: 'search',
    ms: Date.now() - tSearch, ok: Boolean(webData),
    error: webData ? null : 'nessun risultato su fonti ammesse',
    reservationId: budget1.reservationId || null,
  });
  if (!webData || webData.results.length === 0) return notFound('nessuna_fonte_ammessa');

  // Solo fonti ammesse che nominano davvero brand e creazione.
  const brandKey = foldKey(brand);
  const nomeKey = foldKey(nome);
  const rank = (tipo: string) => tipo === 'casa' ? 0 : tipo === 'rivenditore' ? 1 : tipo === 'riferimento' ? 2 : 3;
  const admitted = webData.results
    .map((r) => ({ ...r, source: classifyImportSourceUrl(r.url) }))
    .filter((r) => r.source.ok)
    .filter((r) => {
      const hay = foldKey(`${r.title} ${r.url} ${r.content}`);
      return hay.includes(nomeKey) && (hay.includes(brandKey) || r.source.sourceType === 'casa');
    })
    .sort((a, b) => rank(a.source.sourceType) - rank(b.source.sourceType));
  if (admitted.length === 0) return notFound('nessuna_fonte_ammessa');

  const fonte = admitted[0];
  let contextText = `${fonte.title}\n${fonte.content}`.trim();

  // 2. Al massimo una lettura pagina, solo se lo snippet non basta.
  let budget2Reason = '';
  if (contextText.length < 600) {
    const budget2 = await checkAiBudget(ctx.supabase, ctx.userId, ctx.scanId, {
      scope: 'web', maxScanCalls: MAX_SCAN_WEB_CALLS, kind: 'enrich-extract', provider: 'tavily',
    });
    if (!budget2.ok) budget2Reason = budget2.reason || 'Tetto chiamate raggiunto.';
    if (budget2.ok) {
      const tExtract = Date.now();
      const pageText = await tavilyExtract(fonte.url, 5500).catch(() => null);
      await logAiCall(ctx.supabase, {
        userId: ctx.userId, scanId: ctx.scanId, kind: 'enrich-extract', role: 'altro',
        reason: 'una lettura pagina fonte ammessa', provider: 'tavily', model: 'extract',
        ms: Date.now() - tExtract, ok: Boolean(pageText),
        error: pageText ? null : 'lettura pagina fallita',
        reservationId: budget2.reservationId || null,
      });
      if (pageText && pageText.trim().length > 150) {
        contextText = pageText.trim().slice(0, 6000);
      }
    }
  }
  if (contextText.length < 120) {
    // Snippet insufficiente e lettura bloccata dai tetti: sconosciuto
    // (status budget), non "fonte assente/insufficiente" accertata.
    if (budget2Reason)
      return { status: 'budget', error: budget2Reason, updatePayload: { stato: 'needs_review', motivo_review: ['tetto_chiamate'] } };
    return notFound('fonte_insufficiente');
  }

  const prompt = `Sei un catalogatore tecnico di profumeria ultra-nicchia.
Estrai i dati tecnici SOLO per questo profumo, SOLO dal testo fonte:
Brand: "${brand}"
Nome: "${nome}"

Testo fonte (${fonte.source.sourceType === 'casa' ? 'sito della casa' : fonte.source.sourceType === 'rivenditore' ? 'rivenditore' : fonte.source.sourceType === 'riferimento' ? 'riferimento dichiarato non ufficiale' : 'fonte dichiarata da confermare'}):
---
${contextText.slice(0, 6000)}
---

REGOLE TASSATIVE:
1. Se la fonte divide le note in Testa, Cuore e Fondo, rispetta quella divisione (in italiano, separate da virgola).
2. Se la fonte elenca le note senza dividerle, mettile in note_lineari e lascia testa/cuore/fondo null: mai distribuire per volatilita.
3. Ogni ingrediente in un solo strato. Niente note assenti dal testo, niente profumi correlati.
4. "naso" e "famiglia_originale" solo se scritti nella fonte, altrimenti null.
5. Rispondi SOLO con JSON valido:
{"note_testa": null, "note_cuore": null, "note_fondo": null, "note_lineari": null, "naso": null, "famiglia_originale": null}`;

  // 3. Una sola chiamata IA, tetto controllato prima.
  let budgetReason = '';
  let aiReservationId: string | null = null;
  try {
    const aiResult = await callAIWithFallback<EnrichedPerfumeData>([{ text: prompt }], {
      jsonMode: true,
      validator: isEnrichedData,
      temperature: 0.1,
      timeoutMs: 9500,
      maxAttempts: 1,
      beforeAttempt: async () => {
        const b = await checkAiBudget(ctx.supabase, ctx.userId, ctx.scanId, {
          scope: 'ai', maxScanCalls: MAX_SCAN_AI_CALLS, kind: 'enrich', provider: 'gemini',
        });
        budgetReason = b.reason || '';
        if (b.ok && b.reservationId) aiReservationId = b.reservationId;
        return b.ok;
      },
    });
    for (let i = 0; i < aiResult.attempts.length; i++) { const a = aiResult.attempts[i];
      await logAiCall(ctx.supabase, {
        userId: ctx.userId, scanId: ctx.scanId, kind: 'enrich', role: 'estrazione',
        reason: 'scheda da fonte ammessa', provider: a.provider, model: a.model,
        ms: a.latencyMs, ok: a.ok, error: a.error || null,
        inputTokens: a.inputTokens, outputTokens: a.outputTokens,
        reservationId: i === 0 ? aiReservationId : null,
      });
    }
    if (!aiResult.data) {
      return { status: 'ai_failed', updatePayload: { stato: 'needs_review', motivo_review: ['ai_estrazione_fallita'] } };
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
    const srcFold = foldKey(contextText);
    const inSource = (v: string | null) => v ? v.split(',').map((n)=>n.trim()).filter((n)=>srcFold.includes(foldKey(n))).join(', ') || null : null;
    normalized.note_testa = inSource(normalized.note_testa);
    normalized.note_cuore = inSource(normalized.note_cuore);
    normalized.note_fondo = inSource(normalized.note_fondo);
    const lineari = inSource(cleanField(aiResult.data.note_lineari));
    if (lineari) { normalized.note_lineari = lineari; }
    if (normalized.naso && !srcFold.includes(foldKey(normalized.naso))) normalized.naso = null;
    const noteCount = [normalized.note_testa, normalized.note_cuore, normalized.note_fondo].filter(Boolean).join(',').split(',').filter((x)=>x.trim()).length;
    const levels = [normalized.note_testa, normalized.note_cuore, normalized.note_fondo].filter(Boolean).length;
    const hasAnyNote = noteCount > 0;
    const hasFullPyramid = levels === 3 && noteCount >= 3;
    return {
      status: 'success',
      data: normalized,
      fonteUrl: fonte.url,
      updatePayload: {
        note_testa: normalized.note_testa,
        note_cuore: normalized.note_cuore,
        note_fondo: normalized.note_fondo,
        naso: normalized.naso,
        famiglia_originale: normalized.famiglia_originale,
        dati_completi: hasFullPyramid,
        stato: hasFullPyramid ? 'pending' : 'needs_review',
        motivo_review: hasFullPyramid ? [] : [lineari ? 'note_lineari_non_piramide' : hasAnyNote ? 'piramide_parziale' : 'note_non_trovate_in_fonte'],
        fonte_dettagli: [
          {
            fonte: fonte.source.sourceType, diritti_quarantena: fonte.source.sourceType === 'riferimento', promuovibile: false,
            url: fonte.url,
            data_estrazione: new Date().toISOString(),
          },
        ],
      },
    };
  } catch (err: any) {
    for (let i = 0; i < (err?.attempts || []).length; i++) { const a = err.attempts[i];
      await logAiCall(ctx.supabase, {
        userId: ctx.userId, scanId: ctx.scanId, kind: 'enrich', role: 'estrazione',
        reason: 'scheda da fonte ammessa', provider: a.provider, model: a.model,
        ms: a.latencyMs, ok: a.ok, error: a.error || null,
        inputTokens: a.inputTokens, outputTokens: a.outputTokens,
        reservationId: i === 0 ? aiReservationId : null,
      });
    }
    if (err?.budgetBlocked) {
      return { status: 'budget', error: budgetReason || 'Tetto chiamate raggiunto.', updatePayload: { stato: 'needs_review', motivo_review: ['tetto_chiamate'] } };
    }
    return { status: 'ai_failed', updatePayload: { stato: 'needs_review', motivo_review: ['ai_estrazione_fallita'] } };
  }
}
