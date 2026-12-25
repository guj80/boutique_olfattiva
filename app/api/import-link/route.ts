import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { fetchDeclaredPage } from '@/lib/import-fetch';
import { classifyReferenceLink, parseReferencePage } from '@/lib/reference-link.mjs';
import { fetchAllPages, hasDuplicateIdentity, noteGate, schedaChecklist } from '@/lib/scanner-contract.mjs';
export const runtime = 'nodejs'; export const dynamic = 'force-dynamic'; export const maxDuration = 20;

export async function POST(req: Request) {
  const auth = await requireUser(req); if (auth.error) return auth.error;
  let body: any; try { body = await req.json(); } catch { return NextResponse.json({ error: 'Richiesta non valida.' }, { status: 400 }); }
  const link = classifyReferenceLink(typeof body?.url === 'string' ? body.url.slice(0, 2048) : '');
  if (!link.ok || !link.domain || !link.url) return NextResponse.json({ error: link.reason || 'Link non valido.' }, { status: 422 });
  let preview = parseReferencePage(link, ''); let pageOk = false;
  try {
    const page = await fetchDeclaredPage(link.url, link.domain, 4500);
    pageOk = page.ok; preview = parseReferencePage(link, page.ok ? page.text : '');
  } catch { /* anteprima da slug, dichiarato sotto */ }
  if (!preview.brand || !preview.nome) return NextResponse.json({ error: 'Scheda non leggibile dal link.' }, { status: 422 });
  const checklist = schedaChecklist({ ...preview, url: link.url, host: link.host, sourceType: 'riferimento-personale' });
  const anteprima = { ...preview, paginaLetta: pageOk, richiedeConferma: true, autoAdd: false,
    scheda: { completa: checklist.completa, salvabile: checklist.salvabile, mancanti: checklist.mancanti, noteStato: checklist.noteStato },
    provenienza: checklist.provenienza };
  if (body?.conferma !== true) return NextResponse.json({ anteprima });

  // Gate note: anteprima da solo slug senza note non diventa bozza vuota.
  const gate = noteGate(preview);
  if (!gate.ok) return NextResponse.json({ error: gate.motivo, anteprima, mancanti: checklist.mancanti }, { status: 422 });
  const supabase = supabaseUserClient((auth as any).token);
  const brandPattern = preview.brand.replace(/[%_\\]/g, '\\$&');
  // Dedupe paginato completo come save-candidates: il taglio a 1000 righe
  // rendeva un duplicato oltre il taglio "assente" (fail-open).
  const [staging, catalogo] = await Promise.all([
    fetchAllPages((from, to) => supabase.from('profumi_staging').select('nome,concentrazione').ilike('brand_canonico', brandPattern).in('stato', ['pending','ready','needs_review','approved']).range(from, to)),
    fetchAllPages((from, to) => supabase.from('perfumes').select('name,concentration,top_notes,middle_notes,base_notes').ilike('brand', brandPattern).range(from, to)),
  ]);
  if (staging.error || catalogo.error) return NextResponse.json({ error: 'Verifica duplicati non riuscita: nessuna scrittura.' }, { status: 503 });
  if (hasDuplicateIdentity(staging.data, { nome: preview.nome!, concentrazione: preview.concentrazione })
    || hasDuplicateIdentity(catalogo.data, { nome: preview.nome!, concentrazione: preview.concentrazione, nameKey: 'name', concKey: 'concentration', requireNotes: true })) {
    return NextResponse.json({ error: 'Già presente o bozza esistente: nessun duplicato creato.', anteprima }, { status: 409 });
  }
  const ora = new Date().toISOString();
  const dettagli = [{
    url: link.url, tipo: 'riferimento_personale_dichiarato', fonte_tipo: 'riferimento',
    fonte_label: link.source, rilevata_il: ora, anno: preview.anno,
    diritti_quarantena: true, uso_personale: true, multiutente: 'quarantena',
    promuovibile: false, foto: preview.foto,
    foto_diritto: preview.foto?.diritto || 'nessuna foto importata',
    note_originali: preview.note_originali, note_stato: preview.noteStato,
    provenance: [
      ['note_testa', preview.note_testa, preview.note_originali.testa],
      ['note_cuore', preview.note_cuore, preview.note_originali.cuore],
      ['note_fondo', preview.note_fondo, preview.note_originali.fondo],
      ['note_olfattive', preview.note, preview.note_originali.lineari],
    ].filter(([, v]) => v).map(([campo, v, originale]) => ({
      campo, valori: String(v).split(',').map((x) => x.trim()).filter(Boolean),
      valori_originali: originale ? String(originale).split(',').map((x) => x.trim()).filter(Boolean) : [],
      url: link.url, tipo: 'riferimento_personale_dichiarato', rilevata_il: ora,
    })),
  }];
  const { data, error } = await supabase.from('profumi_staging').insert([{
    batch_id: randomUUID(), brand_input: preview.brand, brand_canonico: preview.brand,
    nome: preview.nome, concentrazione: preview.concentrazione,
    note_testa: preview.note_testa, note_cuore: preview.note_cuore, note_fondo: preview.note_fondo,
    fonte_dettagli: dettagli, stato: 'needs_review',
  }]).select('id,nome,stato').single();
  if (error) return NextResponse.json({ error: error.message, anteprima }, { status: 500 });
  return NextResponse.json({ anteprima, bozza: data, salvata: true });
}
