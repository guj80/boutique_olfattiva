// app/api/ultranicicchia/enrich/route.ts
import { NextResponse } from 'next/server';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { enrichStagingPerfume } from '@/lib/ultranicchia-enrich';
import { isQuarantined } from '@/lib/provenienza.mjs';
import { enrichOutcome } from '@/lib/scanner-contract.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: Request) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return auth.error;

    const { stagingId } = await req.json();
    if (!stagingId) {
      return NextResponse.json({ error: 'stagingId mancante' }, { status: 400 });
    }

    // Percorso autenticato RLS: la chiave server sb_secret_ non e' un JWT e
    // il client Supabase la invia anche come Bearer, causando 401/403 reali.
    // Staging/import/catalogo sono accessibili all'utente autenticato; la
    // verifica duplicati resta fail-closed prima di ogni scrittura.
    const supabase = supabaseUserClient((auth as any).token);

    const { data: record, error: fetchError } = await supabase
      .from('profumi_staging')
      .select('brand_canonico, nome, concentrazione, stato, note_testa, note_cuore, note_fondo, naso, famiglia_originale, fonte_dettagli')
      .eq('id', stagingId)
      .single();

    if (fetchError || !record) {
      return NextResponse.json({ success: false, updated: false, esito: 'non-trovata', error: 'Record non trovato' }, { status: 404 });
    }

    if (isQuarantined({ brand: record.brand_canonico, nome: record.nome })) return NextResponse.json({ success: false, updated: false, esito: 'quarantena', error: 'Scheda in quarantena: nessuna correzione inventata.' }, { status: 422 });
    if (record.stato === 'approved') return NextResponse.json({ success: false, updated: false, esito: 'approvata', error: 'Scheda approvata: enrich non sovrascrive.' }, { status: 422 });
    const result = await enrichStagingPerfume(record.brand_canonico, record.nome, {
      supabase: supabase,
      userId: (auth as any).user?.id || 'utente',
      scanId: crypto.randomUUID(),
      fonteDettagli: record.fonte_dettagli,
    });

    // Merge non distruttivo: mai null sopra valore presente, provenance append.
    const payload: Record<string, any> = { ...result.updatePayload };
    for (const k of ['note_testa','note_cuore','note_fondo','naso','famiglia_originale']) if (!payload[k] && (record as any)[k]) delete payload[k];
    if (Array.isArray(payload.fonte_dettagli) && Array.isArray(record.fonte_dettagli)) payload.fonte_dettagli = [...record.fonte_dettagli, ...payload.fonte_dettagli];
    if (result.status !== 'success' && record.note_testa && record.note_cuore && record.note_fondo) { delete payload.stato; delete payload.motivo_review; }
    const { error: updateError } = await supabase
      .from('profumi_staging')
      .update(payload)
      .eq('id', stagingId);

    if (updateError) throw new Error(updateError.message);

    // Esito tipizzato: mai HTTP 200 con error (falso successo in UI).
    // budget=429, non-trovata=404, dati-invalidi=422, aggiornata=200.
    const outcome = enrichOutcome(result);
    if (!outcome.updated) {
      return NextResponse.json(
        { success: false, updated: false, esito: outcome.esito, error: outcome.error },
        { status: outcome.httpStatus },
      );
    }
    return NextResponse.json({
      success: true,
      updated: true,
      esito: outcome.esito,
      data: result.data,
      fonte: result.fonteUrl,
    });
  } catch (error) {
    console.error('[AtelierLG:Enrich]', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Errore durante l'arricchimento" },
      { status: 500 }
    );
  }
}
