// Contratto unico scanner (25 dic 2026): foto, link e nome passano dalla
// stessa forma. Identità confermata -> catalogo + web -> scheda con note
// IT/originale/provenienza oppure mancanti dichiarati -> conferma ->
// salvataggio senza doppioni. Modulo puro: nessuna rete, nessun DB, così
// gate/merge/paginazione sono testabili senza produzione.

const text = (v) => (typeof v === 'string' ? v.trim() : '');

export function foldScannerText(v) {
  return String(v || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function scannerConcentrationBucket(raw) {
  const f = foldScannerText(raw);
  if (!f) return '';
  if (f.includes('extrait') || f.includes('pure perfume')) return 'extrait';
  if (f.includes('elixir')) return 'elixir';
  if (f.includes('eau de parfum') || f === 'edp') return 'edp';
  if (f.includes('eau de toilette') || f === 'edt') return 'edt';
  if (f.includes('cologne') || f === 'edc') return 'edc';
  if (f.includes('parfum')) return 'parfum';
  return f;
}

const noteList = (v) => text(v).split(',').map((x) => x.trim()).filter(Boolean);

/**
 * Gate note: un profumo senza note non è salvabile in Collezione/Radar.
 * Piramide completa = testa+cuore+fondo con almeno 3 note distinte.
 * Piramide parziale (1-2 livelli dichiarati) e note lineari dichiarate
 * sono salvabili ma dichiarate parziali: i livelli assenti restano
 * mancanti, mai riempiti a inventare. `lineari` va passato solo quando
 * non c'è piramide (nel draft note_olfattive è la copia unificata).
 */
export function noteGate(input = {}) {
  const testa = noteList(input.note_testa ?? input.testa);
  const cuore = noteList(input.note_cuore ?? input.cuore);
  const fondo = noteList(input.note_fondo ?? input.fondo);
  const livelli = [['testa', testa], ['cuore', cuore], ['fondo', fondo]];
  const presenti = livelli.filter(([, v]) => v.length).map(([k]) => k);
  const mancantiLivelli = livelli.filter(([, v]) => !v.length).map(([k]) => `note_${k}`);
  if (presenti.length === 3) {
    const uniche = new Set([...testa, ...cuore, ...fondo].map(foldScannerText));
    if (uniche.size < 3) {
      return { ok: false, stato: 'mancanti', mancanti: ['note_distinte'],
        motivo: 'Piramide con meno di 3 note distinte: non salvabile come completa.' };
    }
    return { ok: true, stato: 'piramide-completa', mancanti: [], motivo: 'Note complete.' };
  }
  if (presenti.length >= 1) {
    return { ok: true, stato: 'piramide-parziale', mancanti: mancantiLivelli,
      motivo: `Note parziali: mancano ${mancantiLivelli.join(', ')}.` };
  }
  const lineari = noteList(input.note_lineari ?? input.note ?? input.lineari);
  if (lineari.length) {
    return { ok: true, stato: 'lineari', mancanti: ['note_testa', 'note_cuore', 'note_fondo'],
      motivo: 'Note dichiarate senza livelli: piramide mancante.' };
  }
  return { ok: false, stato: 'mancanti', mancanti: ['note'],
    motivo: 'Note mancanti: scheda non salvabile finché non arrivano da una fonte o le scrivi tu.' };
}

/** Checklist scheda proposta: identità, concentrazione, note, provenienza. */
export function schedaChecklist(s = {}) {
  const piramide = Boolean(text(s.note_testa) || text(s.note_cuore) || text(s.note_fondo));
  const gate = noteGate({
    note_testa: s.note_testa, note_cuore: s.note_cuore, note_fondo: s.note_fondo,
    note: piramide ? null : (s.note ?? s.note_olfattive ?? s.note_lineari),
  });
  const mancanti = [];
  if (!text(s.brand)) mancanti.push('brand');
  if (!text(s.nome)) mancanti.push('nome');
  if (!text(s.concentrazione)) mancanti.push('concentrazione');
  mancanti.push(...gate.mancanti);
  const provenienza = s.provenienza || (s.url || s.host || s.noteFonte
    ? { tipo: s.sourceType || s.noteFonte?.tipo || s.source || 'sconosciuta',
        host: s.host || s.noteFonte?.host || null, url: s.url || null }
    : null);
  if (!provenienza) mancanti.push('provenienza');
  return {
    completa: mancanti.length === 0,
    // Salvabile = identità + gate note. Concentrazione/provenienza
    // mancanti si dichiarano, non bloccano da sole (ignoto ≠ inventato).
    salvabile: Boolean(text(s.brand) && text(s.nome) && gate.ok),
    mancanti,
    noteStato: gate.stato,
    gateNote: gate,
    provenienza,
  };
}

export function samePerfumeIdentity(a, b) {
  if (!a || !b) return false;
  if (foldScannerText(a.brand) !== foldScannerText(b.brand)) return false;
  if (foldScannerText(a.nome) !== foldScannerText(b.nome)) return false;
  const ba = scannerConcentrationBucket(a.concentrazione || '');
  const bb = scannerConcentrationBucket(b.concentrazione || '');
  return !ba || !bb || ba === bb;
}

/**
 * Merge catalogo + web dello stesso contratto per ogni ingresso:
 * il candidato catalogo assorbe note IT/originale/foto/provenienza del
 * candidato web con stessa identità (concentrazione distinta = identità
 * distinta, mai fusa); i web senza riscontro restano candidati propri.
 * Ogni candidato esce con checklist e provenienza esplicite.
 */
export function mergeCatalogWebCandidates(catalogo = [], web = []) {
  const merged = (catalogo || []).map((c) => {
    const matches = (web || []).filter((w) => samePerfumeIdentity(c, w));
    const match = matches.find((w) => w.noteStato === 'verificate' || w.foto) || matches[0];
    if (!match) return { ...c };
    return {
      ...c,
      concentrazione: c.concentrazione || match.concentrazione || null,
      anno: c.anno || match.anno || null,
      note_testa: match.note_testa ?? null,
      note_cuore: match.note_cuore ?? null,
      note_fondo: match.note_fondo ?? null,
      note: match.note ?? null,
      note_originali: match.note_originali,
      noteStato: match.noteStato,
      noteFonte: match.noteFonte,
      foto: match.foto || null,
      url: match.url, host: match.host, sourceType: match.sourceType,
      differenze: [...(c.differenze || []), ...(match.differenze || [])],
    };
  });
  for (const w of web || []) {
    if (!merged.some((c) => samePerfumeIdentity(c, w))) merged.push({ ...w });
  }
  return merged
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .map((c) => {
      const checklist = schedaChecklist(c);
      return { ...c, provenienza: checklist.provenienza, scheda: {
        completa: checklist.completa, salvabile: checklist.salvabile,
        mancanti: checklist.mancanti, noteStato: checklist.noteStato,
      } };
    });
}

/**
 * Paginazione completa fail-closed (dedupe import-link): PostgREST tronca
 * a 1000 righe; un duplicato oltre il taglio non deve risultare assente.
 * Oltre maxPages pagine è errore dichiarato, nessuna scrittura a valle.
 */
export async function fetchAllPages(build, { pageSize = 1000, maxPages = 100 } = {}) {
  const rows = [];
  for (let page = 0; page < maxPages; page += 1) {
    const { data, error } = await build(page * pageSize, page * pageSize + pageSize - 1);
    if (error) return { data: rows, error };
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return { data: rows, error: null };
  }
  return { data: rows, error: new Error(`verifica oltre ${pageSize * maxPages} righe: nessuna scrittura`) };
}

/** Duplicato identità nelle righe lette (nome + concentrazione compatibile). */
export function hasDuplicateIdentity(rows, { nome, concentrazione, nameKey = 'nome', concKey = 'concentrazione', requireNotes = false } = {}) {
  const bucket = scannerConcentrationBucket(concentrazione || '');
  return (rows || []).some((r) =>
    foldScannerText(r?.[nameKey] || '') === foldScannerText(nome)
    && (!bucket || !scannerConcentrationBucket(r?.[concKey] || '')
      || scannerConcentrationBucket(r?.[concKey] || '') === bucket)
    && (!requireNotes || r.top_notes || r.middle_notes || r.base_notes));
}

/**
 * Esito enrich tipizzato: mai HTTP 200 con errore (falso successo).
 * success=200 aggiornata; budget=429; not_found=404; altro=422.
 */
export function enrichOutcome(result = {}) {
  if (result.status === 'success') {
    return { esito: 'aggiornata', httpStatus: 200, updated: true, error: null };
  }
  if (result.status === 'budget') {
    return { esito: 'budget', httpStatus: 429, updated: false,
      error: result.error || 'Tetto giornaliero di chiamate raggiunto.' };
  }
  if (result.status === 'not_found') {
    return { esito: 'non-trovata', httpStatus: 404, updated: false,
      error: 'Nessuna fonte ammessa trovata: serve casa o rivenditore autorizzato.' };
  }
  return { esito: 'dati-invalidi', httpStatus: 422, updated: false,
    error: result.error || "L'AI non ha restituito dati validi." };
}

/** EAN-13/EAN-8: normalizzazione e checksum, pronti per il barcode. */
export function validateEan(raw) {
  const code = String(raw || '').replace(/[\s-]/g, '');
  if (!/^\d{8}$|^\d{13}$/.test(code)) return { ok: false, code: null, motivo: 'Codice non EAN-8/EAN-13.' };
  const digits = code.split('').map(Number);
  const check = digits.pop();
  const sum = digits.reduce((acc, d, i) => {
    // Pesi dalla destra: EAN-13 alterna 3,1 partendo da 3; EAN-8 da 3.
    const fromRight = digits.length - i;
    return acc + d * (fromRight % 2 === 1 ? 3 : 1);
  }, 0);
  const expected = (10 - (sum % 10)) % 10;
  return expected === check
    ? { ok: true, code, motivo: 'Checksum valido.' }
    : { ok: false, code: null, motivo: 'Checksum EAN non valido: codice letto male.' };
}
