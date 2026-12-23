// app/api/ultranicchia/save-candidates/route.ts
import { NextResponse } from 'next/server';
import { requireUser, supabaseAdminClient } from '@/lib/api-auth';
import { randomUUID } from 'crypto';
import { foldPerfumeText, canonicalConcentration } from '@/lib/perfume-resolver';
import { classifyCandidate } from '@/lib/potenziamenti.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const notesText = (v: unknown) => Array.isArray(v) ? v.map(text).filter(Boolean).join(', ') : text(v);
function officialHttps(v: unknown): string | null { try { const u = new URL(text(v)); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; } }
export async function POST(req: Request) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;
    const { brand, candidates, officialHost } = await req.json();
    const cleanBrand = text(brand);
    if (!cleanBrand || !Array.isArray(candidates) || candidates.length === 0) return NextResponse.json({ error: 'Dati mancanti o non validi' }, { status: 400 });
    const supabaseAdmin = supabaseAdminClient();
    const [existingStaging, existingGlobal, existingCatalog] = await Promise.all([
      supabaseAdmin.from('profumi_staging').select('nome').ilike('brand_canonico', cleanBrand).in('stato', ['pending','ready','needs_review','approved']),
      supabaseAdmin.from('ultranicchia_import').select('name').ilike('brand', cleanBrand),
      supabaseAdmin.from('perfumes').select('name,top_notes,middle_notes,base_notes').ilike('brand', cleanBrand),
    ]);
    const existingNames = new Set<string>();
    for (const r of existingStaging.data || []) existingNames.add(foldPerfumeText(r.nome || ''));
    for (const r of existingGlobal.data || []) existingNames.add(foldPerfumeText(r.name || ''));
    const catalogComplete = new Set<string>();
    for (const r of existingCatalog.data || []) if (text(r.top_notes) || text(r.middle_notes) || text(r.base_notes)) catalogComplete.add(foldPerfumeText(r.name || ''));
    const stagingId = randomUUID();
    const rows: any[] = [];
    const skipped: { nome: string; motivo: string }[] = [];
    for (const c of candidates) {
      const nome = text(c?.nome || c?.name);
      if (!nome) { skipped.push({ nome: '(senza nome)', motivo: 'nome mancante' }); continue; }
      const key = foldPerfumeText(nome);
      if (existingNames.has(key) || catalogComplete.has(key)) { skipped.push({ nome, motivo: 'duplicato staging/catalogo completo' }); continue; }
      const fonteUrl = officialHttps(c?.fonte_url || c?.fonteUrl || c?.source_url);
      if (!fonteUrl) { skipped.push({ nome, motivo: 'fonte_url https ufficiale mancante' }); continue; }
      const noteTesta = notesText(c?.note_testa || c?.top_notes);
      const noteCuore = notesText(c?.note_cuore || c?.middle_notes);
      const noteFondo = notesText(c?.note_fondo || c?.base_notes);
      const noteGeneriche = notesText(c?.note || c?.notes);
      if (!noteTesta && !noteCuore && !noteFondo && !noteGeneriche) { skipped.push({ nome, motivo: 'note vuote: non inventare' }); continue; }
      // Gate provenance: solo A (piramide dichiarata) o B (note senza livelli)
      // entrano in staging needs_review; C (solo descrizione) e D (non dichiarate)
      // restano report, mai staging. Dominio ufficiale verificato se dichiarato.
      const classe = classifyCandidate({ note_testa: noteTesta, note_cuore: noteCuore, note_fondo: noteFondo, note_olfattive: noteGeneriche, descrizione: text(c?.descrizione) });
      if (classe === 'C' || classe === 'D') { skipped.push({ nome, motivo: `classe ${classe}: note non dichiarate come piramide/note, non staging` }); continue; }
      if (text(officialHost)) {
        const host = new URL(fonteUrl).hostname; const atteso = text(officialHost).toLowerCase();
        if (!(host === atteso || host.endsWith('.' + atteso))) { skipped.push({ nome, motivo: `dominio non ufficiale: ${host} (atteso ${atteso})` }); continue; }
      }
      existingNames.add(key);
      const ora = new Date().toISOString();
      const provenance = [['note_testa', noteTesta || noteGeneriche], ['note_cuore', noteCuore], ['note_fondo', noteFondo]]
        .filter(([, v]) => v).map(([campo, v]) => ({ campo, valori: String(v).split(',').map((x) => x.trim()).filter(Boolean), url: fonteUrl, tipo: 'piramide_ufficiale_dichiarata', rilevata_il: ora }));
      const dettagli = Array.isArray(c?.fonte_dettagli) && c.fonte_dettagli.length ? c.fonte_dettagli : [{ url: fonteUrl, tipo: 'fonte_ufficiale_da_revisionare', rilevata_il: ora, classe, perfumes_id: c?.perfumes_id ?? null, provenance }];
      rows.push({ batch_id: stagingId, brand_input: cleanBrand, brand_canonico: cleanBrand, nome, concentrazione: canonicalConcentration(c?.concentrazione || c?.concentration || null), note_testa: noteTesta || noteGeneriche || null, note_cuore: noteCuore || null, note_fondo: noteFondo || null, fonte_dettagli: dettagli, stato: 'needs_review' });
    }
    if (!rows.length) return NextResponse.json({ stagingId: null, salvati: 0, skipped }, { status: 422 });
    const { error } = await supabaseAdmin.from('profumi_staging').insert(rows);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ stagingId, salvati: rows.length, skipped });
  } catch (e: any) { return NextResponse.json({ error: e?.message || 'Errore interno' }, { status: 500 }); }
}
