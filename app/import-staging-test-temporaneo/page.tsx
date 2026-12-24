// @ts-nocheck
'use client';
// Pagina TEMPORANEA (24 dic 2026): prova staging reale import brand.
// Percorso completo autenticato: import-brand -> save-candidates (2 bozze)
// -> enrich -> secondo save stessi candidati -> delete solo batch test.
// Nessuna promozione catalogo. Da rimuovere con secondo deploy dopo JSON.
import { useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

const BRAND = 'Pekji';
const SOURCE_URL = 'https://pekji.com/en/';
const ACTIVE = ['pending', 'ready', 'needs_review', 'approved'];

const fold = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const key = (nome, conc) => fold(nome) + '|' + fold(conc);

async function countRows(table, build) {
  let q = supabase.from(table).select('id', { count: 'exact', head: true });
  if (build) q = build(q);
  const { count, error } = await q;
  if (error) throw new Error(table + ' count: ' + error.message);
  return count || 0;
}

async function counts() {
  const [stagingTotale, stagingBrand, catalogoBrand, importBrand] = await Promise.all([
    countRows('profumi_staging', (q) => q.in('stato', ACTIVE)),
    countRows('profumi_staging', (q) => q.ilike('brand_canonico', BRAND).in('stato', ACTIVE)),
    countRows('perfumes', (q) => q.ilike('brand', BRAND)),
    countRows('ultranicchia_import', (q) => q.ilike('brand', BRAND)),
  ]);
  return { stagingTotale, stagingBrand, catalogoBrand, importBrand };
}

async function postJson(token, url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => null);
  return { http: r.status, ok: r.ok, data };
}

export default function ImportStagingTestTemporaneo() {
  const [stato, setStato] = useState('Pronto: sessione autenticata richiesta.');
  const [json, setJson] = useState('');
  const started = useRef(false);

  async function run() {
    if (started.current) return;
    started.current = true;
    const out = { brand: BRAND, sourceUrl: SOURCE_URL, promozioneCatalogo: 0 };
    let batchId = null;
    let recordIds = [];
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) { setStato('Sessione assente: effettua il login, poi ricarica questa pagina.'); started.current = false; return; }

      setStato('Conteggi prima...');
      out.prima = await counts();

      const [stagingRows, importRows, catalogRows] = await Promise.all([
        supabase.from('profumi_staging').select('nome,concentrazione').ilike('brand_canonico', BRAND).in('stato', ACTIVE),
        supabase.from('ultranicchia_import').select('nome,concentrazione').ilike('brand', BRAND),
        supabase.from('perfumes').select('name,concentration,top_notes,middle_notes,base_notes').ilike('brand', BRAND),
      ]);
      for (const r of [stagingRows, importRows, catalogRows]) if (r.error) throw new Error(r.error.message);
      const seen = new Set();
      const seenNames = new Set();
      const remember = (nome, conc) => { seen.add(key(nome, conc)); seenNames.add(fold(nome)); };
      (stagingRows.data || []).forEach((r) => remember(r.nome, r.concentrazione));
      (importRows.data || []).forEach((r) => remember(r.nome, r.concentrazione));
      (catalogRows.data || []).filter((r) => r.top_notes || r.middle_notes || r.base_notes)
        .forEach((r) => remember(r.name, r.concentration));
      const duplicate = (c) => seen.has(key(c.nome, c.concentrazione))
        || (!fold(c.concentrazione) && seenNames.has(fold(c.nome)))
        || (fold(c.concentrazione) && seen.has(fold(c.nome) + '|'));

      setStato('Import brand reale...');
      const imported = await postJson(token, '/api/ultranicchia/import-brand', { brand: BRAND, sourceUrl: SOURCE_URL });
      out.importBrand = {
        http: imported.http,
        candidati: imported.data?.candidates?.length || 0,
        esclusi: imported.data?.excluded?.length || 0,
        limiti: imported.data?.limits || [],
        errore: imported.data?.error || null,
      };
      if (!imported.ok || !imported.data?.candidates?.length) throw new Error('import-brand HTTP ' + imported.http + ': ' + (imported.data?.error || 'nessun candidato'));

      const selected = imported.data.candidates.filter((c) => !duplicate(c)).slice(0, 2)
        .map((c) => ({ ...c, redirectVerificato: true }));
      out.selezionati = selected.map((c) => ({ nome: c.nome, concentrazione: c.concentrazione || null, identityOnly: !!c.identityOnly, sourceType: c.sourceType || null, fonte_url: c.fonte_url || null }));
      if (selected.length < 2) throw new Error('Candidati nuovi insufficienti per prova controllata: ' + selected.length);

      setStato('Primo salvataggio bozze...');
      const first = await postJson(token, '/api/ultranicchia/save-candidates', {
        brand: imported.data.brand || BRAND,
        officialHost: imported.data.officialHost || selected[0]?.officialHost || '',
        candidates: selected,
      });
      out.primoSave = { http: first.http, salvati: first.data?.salvati || 0, skipped: first.data?.skipped || [], errore: first.data?.error || null };
      batchId = first.data?.stagingId || null;
      recordIds = (first.data?.records || []).map((r) => r.id).filter(Boolean);
      out.batchId = batchId;
      out.recordIds = recordIds;
      if (!first.ok || out.primoSave.salvati !== selected.length || !batchId || recordIds.length !== selected.length) {
        throw new Error('primo save non completo: HTTP ' + first.http + ' salvati ' + out.primoSave.salvati);
      }
      out.dopoPrimoSave = await counts();
      const { data: created, error: createdError } = await supabase.from('profumi_staging')
        .select('id,batch_id,brand_canonico,nome,concentrazione,stato').eq('batch_id', batchId);
      if (createdError) throw new Error(createdError.message);
      out.bozzeCreate = created || [];

      setStato('Enrich bozze...');
      out.enrich = [];
      for (const id of recordIds) {
        const enriched = await postJson(token, '/api/ultranicchia/enrich', { stagingId: id });
        out.enrich.push({ id, http: enriched.http, updated: enriched.data?.updated ?? null, success: enriched.data?.success ?? null, errore: enriched.data?.error || null });
      }
      const { data: afterEnrich, error: afterEnrichError } = await supabase.from('profumi_staging')
        .select('id,nome,concentrazione,stato,note_testa,note_cuore,note_fondo').eq('batch_id', batchId);
      if (afterEnrichError) throw new Error(afterEnrichError.message);
      out.bozzeDopoEnrich = (afterEnrich || []).map((r) => ({
        id: r.id, nome: r.nome, concentrazione: r.concentrazione, stato: r.stato,
        note: [r.note_testa, r.note_cuore, r.note_fondo].filter(Boolean).length,
      }));
      out.dopoEnrich = await counts();

      setStato('Secondo salvataggio stessi candidati...');
      const second = await postJson(token, '/api/ultranicchia/save-candidates', {
        brand: imported.data.brand || BRAND,
        officialHost: imported.data.officialHost || selected[0]?.officialHost || '',
        candidates: selected,
      });
      out.secondoSave = { http: second.http, salvati: second.data?.salvati || 0, skipped: second.data?.skipped || [], errore: second.data?.error || null };
      out.dopoSecondoSave = await counts();

      setStato('Rollback batch test...');
      const { data: deleted, error: deleteError } = await supabase.from('profumi_staging')
        .delete().eq('batch_id', batchId).in('id', recordIds).select('id');
      if (deleteError) throw new Error('delete batch: ' + deleteError.message);
      out.rollback = { cancellate: deleted?.length || 0, ids: (deleted || []).map((r) => r.id) };
      out.batchResiduo = await countRows('profumi_staging', (q) => q.eq('batch_id', batchId));
      out.dopoRollback = await counts();
      out.esito = {
        primoImportNuove: out.primoSave.salvati,
        secondoImportNuove: out.secondoSave.salvati,
        duplicatiSaltati: out.secondoSave.skipped.length,
        rollbackCancellate: out.rollback.cancellate,
        batchResiduo: out.batchResiduo,
        stagingTotalePrimaDopoRollback: [out.prima.stagingTotale, out.dopoRollback.stagingTotale],
        catalogoBrandPrimaDopo: [out.prima.catalogoBrand, out.dopoRollback.catalogoBrand],
      };
      setJson(JSON.stringify(out, null, 2));
      setStato('Prova staging completata.');
    } catch (e) {
      out.errore = String(e && e.message ? e.message : e);
      // Rollback emergenza: solo batch/record creati da questa prova.
      if (batchId && recordIds.length) {
        const { data: deleted, error: deleteError } = await supabase.from('profumi_staging')
          .delete().eq('batch_id', batchId).in('id', recordIds).select('id');
        out.rollbackEmergenza = { cancellate: deleted?.length || 0, errore: deleteError?.message || null };
        out.batchResiduo = await countRows('profumi_staging', (q) => q.eq('batch_id', batchId)).catch(() => null);
        out.dopoRollback = await counts().catch(() => null);
      }
      setJson(JSON.stringify(out, null, 2));
      setStato('Prova staging fallita: ' + out.errore);
    }
  }

  return (
    <main style={{ padding: 16, fontFamily: 'monospace' }}>
      <h1>Prova staging import brand (temporanea)</h1>
      <p id="import-staging-stato">{stato}</p>
      <button id="import-staging-run" type="button" onClick={run} style={{ padding: '12px 18px', fontSize: 16 }}>
        Esegui prova staging
      </button>
      <pre id="import-staging-json" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 11 }}>{json}</pre>
    </main>
  );
}
