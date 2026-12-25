// app/api/ultranicchia/save-candidates/route.ts
import { NextResponse } from 'next/server';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { randomUUID } from 'crypto';
import { foldPerfumeText, canonicalConcentration } from '@/lib/perfume-resolver';
import { classifyCandidate, validateCandidateNotes } from '@/lib/potenziamenti.mjs';
import { classifyImportSourceUrl, officialHostForBrand } from '@/lib/source-policy';
import { valutaFonteImport, isQuarantined } from '@/lib/provenienza.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const notesText = (v: unknown) => Array.isArray(v) ? v.map(text).filter(Boolean).join(', ') : text(v);
function officialHttps(v: unknown): string | null { try { const u = new URL(text(v)); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; } }

// Dedupe brand+nome+concentrazione: EDT ed EDP noti sono schede distinte;
// concentrazione sconosciuta non prova distinzione e blocca.
function dedupeKeys(nome: string, concentrazione: unknown) {
  const nameKey = foldPerfumeText(nome);
  const conc = foldPerfumeText(canonicalConcentration(concentrazione));
  return { nameKey, conc, key: `${nameKey}|${conc}` };
}
function isDuplicate(seen: Set<string>, seenNames: Set<string>, nome: string, concentrazione: unknown) {
  const { nameKey, conc, key } = dedupeKeys(nome, concentrazione);
  return seen.has(key) || (!conc && seenNames.has(nameKey)) || (Boolean(conc) && seen.has(`${nameKey}|`));
}
function remember(seen: Set<string>, seenNames: Set<string>, nome: string, concentrazione: unknown) {
  const { nameKey, key } = dedupeKeys(nome, concentrazione);
  seen.add(key); seenNames.add(nameKey);
}

export async function POST(req: Request) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { brand, candidates, officialHost } = await req.json();
    const cleanBrand = text(brand);
    if (!cleanBrand || cleanBrand.length > 120 || !Array.isArray(candidates) || candidates.length === 0 || candidates.length > 200) return NextResponse.json({ error: 'Dati mancanti o non validi' }, { status: 400 });
    // Percorso autenticato RLS: la chiave server sb_secret_ non e' un JWT e
    // il client Supabase la invia anche come Bearer, causando 401/403 reali.
    // Staging/import/catalogo sono accessibili all'utente autenticato; la
    // verifica duplicati resta fail-closed prima di ogni scrittura.
    const supabase = supabaseUserClient((auth as any).token);
    const brandPattern = cleanBrand.replace(/[%_\\]/g, '\\$&');
    // Paginazione completa: PostgREST tronca a 1000 righe di default e un
    // duplicato oltre il taglio risulterebbe "assente" (fail-open).
    const fetchAll = async (build: (from: number, to: number) => any) => {
      const rows: any[] = []; const pageSize = 1000;
      for (let page = 0; page < 100; page += 1) {
        const { data, error } = await build(page * pageSize, page * pageSize + pageSize - 1);
        if (error) return { data: rows, error };
        rows.push(...(data || []));
        if (!data || data.length < pageSize) return { data: rows, error: null };
      }
      return { data: rows, error: new Error('verifica duplicati oltre 100000 righe: nessuna scrittura') };
    };
    const [existingStaging, existingGlobal, existingCatalog] = await Promise.all([
      fetchAll((from, to) => supabase.from('profumi_staging').select('nome,concentrazione').ilike('brand_canonico', brandPattern).in('stato', ['pending','ready','needs_review','approved']).range(from, to)),
      fetchAll((from, to) => supabase.from('ultranicchia_import').select('nome,concentrazione').ilike('brand', brandPattern).range(from, to)),
      fetchAll((from, to) => supabase.from('perfumes').select('name,concentration,top_notes,middle_notes,base_notes').ilike('brand', brandPattern).range(from, to)),
    ]);
    // Sconosciuto non e' assente: se la verifica duplicati fallisce, zero
    // scritture. Mai fail-open verso duplicati in staging.
    const queryError = existingStaging.error || existingGlobal.error || existingCatalog.error;
    if (queryError) {
      return NextResponse.json({ error: 'Verifica duplicati non riuscita: nessuna scrittura in staging.', dettaglio: queryError.message }, { status: 503 });
    }
    const seen = new Set<string>(); const seenNames = new Set<string>();
    for (const r of existingStaging.data) remember(seen, seenNames, r.nome || '', r.concentrazione);
    for (const r of existingGlobal.data) remember(seen, seenNames, r.nome || '', r.concentrazione);
    const catalogSeen = new Set<string>(); const catalogNames = new Set<string>();
    for (const r of existingCatalog.data) {
      if (text(r.top_notes) || text(r.middle_notes) || text(r.base_notes)) remember(catalogSeen, catalogNames, r.name || '', r.concentration);
    }
    // perfumes_id dichiarato deve corrispondere a brand/nome catalogo:
    // un id di altro profumo non entra, sconosciuto non e' assente.
    const declaredIds = Array.from(new Set(candidates
      .map((c: any) => (Number.isInteger(c?.perfumes_id) && c.perfumes_id > 0 ? c.perfumes_id : null))
      .filter((id: number | null): id is number => id !== null)));
    const catalogById = new Map<number, any>();
    if (declaredIds.length) {
      const { data, error } = await supabase.from('perfumes').select('id,brand,name,concentration').in('id', declaredIds);
      if (error) return NextResponse.json({ error: 'Verifica perfumes_id non riuscita: nessuna scrittura in staging.', dettaglio: error.message }, { status: 503 });
      for (const r of data || []) catalogById.set(Number(r.id), r);
    }
    const stagingId = randomUUID();
    const rows: any[] = [];
    const skipped: { nome: string; motivo: string }[] = [];
    const seenPerfumesIds = new Set<number>();
    for (const c of candidates) {
      const nome = text(c?.nome || c?.name);
      if (!nome) { skipped.push({ nome: '(senza nome)', motivo: 'nome mancante' }); continue; }
      if (isQuarantined({ brand: cleanBrand, nome })) { skipped.push({ nome, motivo: 'scheda in quarantena: nessuna correzione inventata' }); continue; }
      const concentrazione = canonicalConcentration(c?.concentrazione || c?.concentration || null) || null;
      if (isDuplicate(seen, seenNames, nome, concentrazione) || isDuplicate(catalogSeen, catalogNames, nome, concentrazione)) {
        skipped.push({ nome, motivo: 'duplicato staging/catalogo completo' }); continue;
      }
      const perfumesId = Number.isInteger(c?.perfumes_id) && c.perfumes_id > 0 ? c.perfumes_id : null;
      if (perfumesId !== null && seenPerfumesIds.has(perfumesId)) { skipped.push({ nome, motivo: `perfumes_id duplicato nel batch: ${perfumesId}` }); continue; }
      if (perfumesId !== null) {
        const catalogRow = catalogById.get(perfumesId);
        if (!catalogRow || foldPerfumeText(catalogRow.brand || '') !== foldPerfumeText(cleanBrand)
          || foldPerfumeText(catalogRow.name || '') !== foldPerfumeText(nome)) {
          skipped.push({ nome, motivo: `perfumes_id ${perfumesId} non corrisponde a brand/nome catalogo` }); continue;
        }
        const catalogConc = canonicalConcentration(catalogRow.concentration);
        if (concentrazione && catalogConc && foldPerfumeText(concentrazione) !== foldPerfumeText(catalogConc)) {
          skipped.push({ nome, motivo: `perfumes_id ${perfumesId} e' ${catalogConc}, candidato ${concentrazione}: concentrazione diversa` }); continue;
        }
      }
      const noteTesta = notesText(c?.note_testa || c?.top_notes);
      const noteCuore = notesText(c?.note_cuore || c?.middle_notes);
      const noteFondo = notesText(c?.note_fondo || c?.base_notes);
      const noteGeneriche = notesText(c?.note || c?.notes);
      const identityOnly = c?.identityOnly === true || (!noteTesta && !noteCuore && !noteFondo && !noteGeneriche);
      if (identityOnly && c?.identityOnly !== true && !text(c?.evidenza)) { skipped.push({ nome, motivo: 'note vuote: non inventare' }); continue; }
      const classe = identityOnly ? 'identita' : classifyCandidate({ note_testa: noteTesta, note_cuore: noteCuore, note_fondo: noteFondo, note_olfattive: noteGeneriche, descrizione: text(c?.descrizione) });
      if (!identityOnly && (classe === 'C' || classe === 'D')) { skipped.push({ nome, motivo: `classe ${classe}: note non dichiarate come piramide/note, non staging` }); continue; }
      if (!identityOnly) {
        const noteError = validateCandidateNotes({ note_testa: noteTesta, note_cuore: noteCuore, note_fondo: noteFondo, note_olfattive: noteGeneriche });
        if (noteError) { skipped.push({ nome, motivo: noteError }); continue; }
      }
      const rawFonti = Array.isArray(c?.fonti) && c.fonti.length
        ? c.fonti
        : [{ url: c?.fonte_url || c?.fonteUrl || c?.source_url, tipo: c?.sourceType, host: c?.sourceHost || c?.officialHost, label: c?.sourceLabel, adapter: c?.adapter, evidenza: c?.evidenza }];
      const fontiValide: any[] = [];
      let fonteErrore = '';
      for (const rawFonte of rawFonti.slice(0, 8)) {
        const url = officialHttps(rawFonte?.url || rawFonte?.fonte_url);
        if (!url) { fonteErrore = 'fonte https mancante'; continue; }
        const classified = classifyImportSourceUrl(url);
        if (!classified.ok) { fonteErrore = classified.reason; continue; }
        if (classified.brand && classified.brand.toLowerCase() !== cleanBrand.toLowerCase()) {
          fonteErrore = `fonte di altra maison: ${classified.brand}`; continue;
        }
        const declaredType = text(rawFonte?.tipo || rawFonte?.sourceType || c?.sourceType);
        const sourceType = classified.verified ? classified.sourceType : (declaredType || 'sconosciuta');
        const gate = valutaFonteImport({
          fonteUrl: url,
          officialHostServer: officialHostForBrand(cleanBrand),
          officialHostClient: text(officialHost) || null,
          sourceType,
          sourceHostClient: text(rawFonte?.host || c?.sourceHost || c?.officialHost) || classified.host,
        });
        if (!gate.ok) { fonteErrore = gate.motivo; continue; }
        fontiValide.push({
          url, host: classified.host, tipo: gate.fonte.tipo, label: text(rawFonte?.label) || classified.host,
          adapter: text(rawFonte?.adapter) || 'pagina-prodotto',
          evidenza: text(rawFonte?.evidenza) || text(c?.evidenza) || null,
          host_ufficiale_verificato_server: gate.host_ufficiale_verificato_server,
          diritti_quarantena: gate.diritti_quarantena === true,
          redirect_non_verificato: c?.redirectVerificato === true ? false : gate.redirect_non_verificato,
        });
      }
      if (!fontiValide.length) { skipped.push({ nome, motivo: fonteErrore || 'fonte https mancante' }); continue; }
      const rank = (tipo: string) => tipo === 'ufficiale' || tipo === 'casa' ? 0 : tipo === 'rivenditore' ? 1 : tipo === 'riferimento' ? 2 : 3;
      fontiValide.sort((a, b) => rank(a.tipo) - rank(b.tipo));
      const fonteUrl = fontiValide[0].url;
      const gate = {
        fonte: { tipo: fontiValide[0].tipo },
        host_ufficiale_verificato_server: fontiValide[0].host_ufficiale_verificato_server,
        redirect_non_verificato: fontiValide[0].redirect_non_verificato,
        diritti_quarantena: fontiValide.some((f) => f.diritti_quarantena),
      };
      remember(seen, seenNames, nome, concentrazione);
      if (perfumesId !== null) seenPerfumesIds.add(perfumesId);
      const ora = new Date().toISOString();
      const tipoLivello = classe === 'identita' ? 'identita_senza_note' : gate.fonte.tipo === 'ufficiale' ? (classe === 'A' ? 'piramide_ufficiale_dichiarata' : 'piramide_parziale_dichiarata') : 'note_dichiarate_fonte_da_confermare';
      // Faccia italiana armonizzata in valori; originale dichiarato
      // conservato in valori_originali, mai fuso o inventato.
      const originaliRaw = (c?.note_originali && typeof c.note_originali === 'object') ? c.note_originali : {};
      const originaleDi = (k: string) => notesText(originaliRaw[k]).slice(0, 400) || null;
      const noteOriginali = { testa: originaleDi('testa'), cuore: originaleDi('cuore'), fondo: originaleDi('fondo'), lineari: originaleDi('lineari') };
      const provenance = [['note_testa', noteTesta, tipoLivello, noteOriginali.testa], ['note_cuore', noteCuore, tipoLivello, noteOriginali.cuore], ['note_fondo', noteFondo, tipoLivello, noteOriginali.fondo], ['note_olfattive', noteGeneriche, 'note_dichiarate_senza_livelli', noteOriginali.lineari]]
        .filter(([, v]) => v).map(([campo, v, tipo, originale]) => ({ campo, valori: String(v).split(',').map((x) => x.trim()).filter(Boolean), valori_originali: originale ? String(originale).split(',').map((x) => x.trim()).filter(Boolean) : [], url: fonteUrl, tipo, rilevata_il: ora }));
      // fonte_dettagli lo costruisce il server: quello del client non entra
      // (provenance/classe/perfumes_id non sono autodichiarabili).
      const dettagli = [{
        url: fonteUrl, tipo: 'fonti_dichiarate_da_confermare', rilevata_il: ora, classe,
        perfumes_id: perfumesId, host_ufficiale_verificato_server: gate.host_ufficiale_verificato_server,
        fonte_tipo: gate.fonte.tipo, fonti: fontiValide, diritti_quarantena: gate.diritti_quarantena, redirect_non_verificato: gate.redirect_non_verificato,
        evidenza: text(c?.evidenza) || null, url_finale: officialHttps(c?.url_finale || c?.finalUrl) || fonteUrl,
        foto: (c?.foto?.url && officialHttps(c.foto.url) && text(c.foto.diritto))
          ? { url: officialHttps(c.foto.url), fonte: text(c.foto.fonte) || null, fonteUrl: officialHttps(c.foto.fonteUrl) || fonteUrl, diritto: text(c.foto.diritto), registrata_il: text(c.foto.registrata_il) || ora }
          : null,
        foto_diritto: (c?.foto?.url && text(c.foto.diritto)) ? text(c.foto.diritto) : 'nessuna foto importata senza diritto registrato',
        bozza_identita: identityOnly, promuovibile: false, provenance,
        note_originali: noteOriginali, note_stato: identityOnly ? 'mancanti' : 'verificate',
      }];
      rows.push({
        batch_id: stagingId, brand_input: cleanBrand, brand_canonico: cleanBrand, nome,
        concentrazione,
        // B lineare: note senza livelli mai travestite da testa; restano in
        // provenance come note_olfattive.
        note_testa: noteTesta || null, note_cuore: noteCuore || null, note_fondo: noteFondo || null,
        fonte_dettagli: dettagli, stato: 'needs_review',
      });
    }
    if (!rows.length) return NextResponse.json({ stagingId: null, salvati: 0, skipped }, { status: 422 });
    const { data: inserted, error } = await supabase.from('profumi_staging').insert(rows).select('id,nome');
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ stagingId, salvati: rows.length, skipped, records: inserted || [] });
  } catch (e: any) { return NextResponse.json({ error: e?.message || 'Errore interno' }, { status: 500 }); }
}
