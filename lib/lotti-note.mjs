// Lotti note 2-10 del campione 200: strumento puro, nessuna credenziale,
// nessuna scrittura. Input = export JSON della SQL read-only
// scripts/lotti2-10-sblocco-readonly.sql (singola SELECT, colonna
// export_lotti). Gate obbligatorio ed esatto: se il campione rigenerato
// non coincide col report docs/campione-200-2026-12-22.md (200 righe,
// quote, blocchi quota per posizione, lotto 1 = 2 A con id+nome e 18 D),
// fermarsi: ipotesi round-robin sbagliata, lotti 2-10 non validi.
// Classificazione A/B/C/D solo da verifiche su pagina ufficiale aperta:
// verifica assente = non verificata, mai classificata per analogia.
import { normalizeIdentity, valutaFonteImport, isQuarantined } from './provenienza.mjs';

export const QUOTE_ATTESE = { accordi: 30, assente: 50, completa: 85, parziale: 5, collezione: 20, sangue_neve: 10 };
// Blocchi quota nell'ordine della SQL: posizioni 1-30 accordi, 31-80
// assente, 81-165 completa, 166-170 parziale, 171-190 collezione,
// 191-200 sangue_neve. Lotti sequenziali da 20 sulle posizioni.
export const BLOCCHI_QUOTA = [
  ['accordi', 1, 30], ['assente', 31, 80], ['completa', 81, 165],
  ['parziale', 166, 170], ['collezione', 171, 190], ['sangue_neve', 191, 200],
];
export const LOTTO1_A = [
  { perfumes_id: 9198, label: 'Givenchy Pour Homme Blue Label' },
  { perfumes_id: 26234, label: 'Rance Le Vainqueur' },
];
export const LOTTO1_A_IDS = LOTTO1_A.map((a) => a.perfumes_id);
export const LOTTO1_D = [
  'Strangers Parfumerie Yuzu Soda', 'Ralph Lauren Romance Silver', 'Rasasi Manal',
  'Roccobarocco Black Jeans', 'Rance Elisa', 'Roger & Gallet Eau de Gingembre',
  'Roberto Verino Platinum', 'Roja Dove Oligarch', 'Roccobarocco White Jeans',
  'Rouge Bunny Rouge Incognito', 'S.T. Dupont Noir', 'Sacratus Lux',
  'Salvador Dali Eau de Dali', 'Schiaparelli Shocking You', "Serge Lutens L'Eau",
  'Shiseido Murasaki', "Sisley Soir d'Orient", 'Stella McCartney Pop',
];

const rowId = (row) => Number(row.perfumes_id ?? row.id);
const rowLabel = (row) => normalizeIdentity(`${row.brand ?? ''} ${row.name ?? row.nome ?? ''}`);
const lottoDi = (posizione) => Math.floor((posizione - 1) / 20) + 1;

export function validaGateCampione(rows) {
  const errori = [];
  const list = Array.isArray(rows) ? rows : [];
  if (list.length !== 200) errori.push(`righe attese 200, trovate ${list.length}`);
  const quote = {};
  for (const row of list) quote[row.quota] = (quote[row.quota] || 0) + 1;
  for (const [quota, atteso] of Object.entries(QUOTE_ATTESE)) {
    if (quote[quota] !== atteso) errori.push(`quota ${quota}: attese ${atteso}, trovate ${quote[quota] || 0}`);
  }
  for (const quota of Object.keys(quote)) {
    if (!(quota in QUOTE_ATTESE)) errori.push(`quota sconosciuta: ${quota}`);
  }
  const ids = list.map(rowId);
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) errori.push('perfumes_id non intero positivo nel campione');
  if (new Set(ids).size !== ids.length) errori.push('perfumes_id duplicati nel campione');
  const posizioni = list.map((row) => Number(row.posizione));
  if (posizioni.some((p) => !Number.isInteger(p) || p < 1 || p > 200)
      || new Set(posizioni).size !== posizioni.length) {
    errori.push('posizioni non univoche 1-200 nel campione');
  }
  for (const row of list) {
    const posizione = Number(row.posizione);
    if (!Number.isInteger(posizione)) continue;
    if (row.lotto !== undefined && row.lotto !== null && Number(row.lotto) !== lottoDi(posizione)) {
      errori.push(`posizione ${posizione}: lotto ${row.lotto} incoerente con lotto derivato ${lottoDi(posizione)}`);
    }
    const blocco = BLOCCHI_QUOTA.find(([, da, a]) => posizione >= da && posizione <= a);
    if (blocco && row.quota !== blocco[0]) {
      errori.push(`posizione ${posizione}: quota ${row.quota} fuori blocco atteso ${blocco[0]}`);
    }
    // Le prime 4 quote sono stati note: stato_note deve coincidere.
    // collezione/sangue_neve possono avere qualunque stato.
    if (['accordi', 'assente', 'completa', 'parziale'].includes(row.quota)
        && row.stato_note !== row.quota) {
      errori.push(`posizione ${posizione}: stato_note ${row.stato_note} incoerente con quota ${row.quota}`);
    }
    if (!String(row.brand ?? '').trim() || !String(row.name ?? row.nome ?? '').trim()) {
      errori.push(`posizione ${posizione}: brand/nome mancanti`);
    }
  }
  const lotto1 = list.filter((row) => lottoDi(Number(row.posizione)) === 1);
  if (lotto1.length !== 20) errori.push(`lotto 1: attese 20 righe, trovate ${lotto1.length}`);
  for (const a of LOTTO1_A) {
    const row = lotto1.find((r) => rowId(r) === a.perfumes_id);
    if (!row) errori.push(`lotto 1: manca perfumes_id ${a.perfumes_id} (A del report)`);
    else if (rowLabel(row) !== normalizeIdentity(a.label)) {
      errori.push(`lotto 1: perfumes_id ${a.perfumes_id} e' "${row.brand} ${row.name ?? row.nome}", atteso "${a.label}"`);
    }
  }
  const labels = lotto1.map(rowLabel);
  for (const nome of LOTTO1_D) {
    if (!labels.includes(normalizeIdentity(nome))) errori.push(`lotto 1: manca D del report "${nome}"`);
  }
  if (new Set(labels).size !== labels.length) errori.push('lotto 1: etichette brand+nome duplicate');
  return { ok: errori.length === 0, errori, quote };
}

export function dividiLotti(rows) {
  const gate = validaGateCampione(rows);
  if (!gate.ok) return { ok: false, errori: gate.errori, lotti: [] };
  const ordinate = rows.slice().sort((a, b) => Number(a.posizione) - Number(b.posizione));
  const lotti = [];
  for (let lotto = 1; lotto <= 10; lotto++) {
    lotti.push({ lotto, righe: ordinate.filter((row) => lottoDi(Number(row.posizione)) === lotto) });
  }
  if (lotti.some((l) => l.righe.length !== 20)) {
    return { ok: false, errori: ['lotti non da 20 righe ciascuno'], lotti: [] };
  }
  return { ok: true, errori: [], lotti };
}

const noteText = (v) => (Array.isArray(v)
  ? v.map((x) => String(x ?? '').trim()).filter(Boolean).join(', ')
  : String(v ?? '').trim());
const dataValida = (v) => Boolean(v) && !Number.isNaN(new Date(v).getTime());

// verifiche: { [perfumes_id]: { classe:'A'|'B'|'C'|'D', fonte_url,
// official_host?, note_testa?, note_cuore?, note_fondo?, note_olfattive?,
// rilevata_il (obbligatoria), brand?, nome? } } — solo da pagina
// ufficiale aperta e letta. A piramide 3 livelli; B piramide parziale
// (1-2 livelli) o note senza livelli, mai entrambe; C solo descrizione
// ufficiale (fonte obbligatoria); D nessuna pagina/note ufficiali
// verificata (fonte assente ammessa, aggregatore mai).
// Output: pronti per staging needs_review (A/B con fonte ufficiale) e
// report (C/D/non verificate/respinte). Nessuna promozione qui.
export function preparaLotto(righe, verifiche = {}) {
  const pronti = []; const report = []; const visti = new Set();
  for (const row of righe || []) {
    const id = rowId(row);
    const base = { perfumes_id: id, brand: row.brand, nome: row.name ?? row.nome };
    if (!Number.isInteger(id) || id <= 0) { report.push({ ...base, stato: 'respinta', motivo: 'perfumes_id non valido' }); continue; }
    if (visti.has(id)) { report.push({ ...base, stato: 'respinta', motivo: `perfumes_id duplicato nel lotto: ${id}` }); continue; }
    visti.add(id);
    if (isQuarantined(base)) { report.push({ ...base, stato: 'quarantena', motivo: 'scheda in quarantena' }); continue; }
    const verifica = verifiche[id] ?? verifiche[String(id)];
    if (!verifica) { report.push({ ...base, stato: 'non_verificata', motivo: 'pagina ufficiale non ancora aperta: nessuna classificazione' }); continue; }
    const classe = String(verifica.classe || '').toUpperCase();
    if (!['A', 'B', 'C', 'D'].includes(classe)) {
      report.push({ ...base, stato: 'respinta', motivo: `classe non valida: ${verifica.classe}` });
      continue;
    }
    if (!dataValida(verifica.rilevata_il)) {
      report.push({ ...base, stato: 'respinta', motivo: 'rilevata_il mancante o non valida: classificazione senza data non auditabile' });
      continue;
    }
    if ((verifica.brand && normalizeIdentity(verifica.brand) !== normalizeIdentity(row.brand))
        || ((verifica.nome ?? verifica.name)
          && normalizeIdentity(verifica.nome ?? verifica.name) !== normalizeIdentity(row.name ?? row.nome))) {
      report.push({ ...base, stato: 'respinta', motivo: 'verifica di altra scheda: brand/nome non corrispondono alla riga' });
      continue;
    }
    const fontePresente = Boolean(String(verifica.fonte_url ?? '').trim());
    const gate = fontePresente || classe !== 'D'
      ? valutaFonteImport({ fonteUrl: verifica.fonte_url, officialHostClient: verifica.official_host || null, requireOfficial: true })
      : null;
    if (gate && !gate.ok) { report.push({ ...base, stato: 'respinta', motivo: gate.motivo }); continue; }
    if (classe === 'C' || classe === 'D') {
      report.push({
        ...base, stato: classe,
        fonte_url: gate ? gate.fonte.url : null, rilevata_il: verifica.rilevata_il,
        motivo: classe === 'C'
          ? 'solo descrizione ufficiale, note non dichiarate'
          : 'nessuna pagina/note ufficiali verificata: note non dichiarate',
      });
      continue;
    }
    const note = {
      note_testa: noteText(verifica.note_testa) || null,
      note_cuore: noteText(verifica.note_cuore) || null,
      note_fondo: noteText(verifica.note_fondo) || null,
      note_olfattive: noteText(verifica.note_olfattive) || null,
    };
    const livelli = ['note_testa', 'note_cuore', 'note_fondo'].filter((k) => note[k]);
    if (classe === 'A' && livelli.length !== 3) {
      report.push({ ...base, stato: 'respinta', motivo: `classe A richiede piramide dichiarata su 3 livelli, trovati ${livelli.length}` });
      continue;
    }
    const noteUniche = new Set([note.note_testa, note.note_cuore, note.note_fondo]
      .filter(Boolean).flatMap((v) => v.split(',').map((x) => normalizeIdentity(x)).filter(Boolean)));
    if (classe === 'A' && noteUniche.size < 3) {
      report.push({ ...base, stato: 'respinta', motivo: `classe A con ${noteUniche.size} note uniche: servono almeno 3 note distinte dichiarate` });
      continue;
    }
    if (classe === 'A' && note.note_olfattive) {
      report.push({ ...base, stato: 'respinta', motivo: 'classe A con note_olfattive extra: trascrizione ambigua' });
      continue;
    }
    if (classe === 'B' && livelli.length === 3) {
      report.push({ ...base, stato: 'respinta', motivo: 'classe B con piramide su 3 livelli: riclassificare A' });
      continue;
    }
    if (classe === 'B' && livelli.length > 0 && note.note_olfattive) {
      report.push({ ...base, stato: 'respinta', motivo: 'classe B con livelli e note senza livelli insieme: trascrizione ambigua' });
      continue;
    }
    if (classe === 'B' && livelli.length === 0 && !note.note_olfattive) {
      report.push({ ...base, stato: 'respinta', motivo: 'classe B senza note dichiarate' });
      continue;
    }
    pronti.push({
      ...base, classe, fonte_url: gate.fonte.url,
      host_ufficiale_verificato_server: gate.host_ufficiale_verificato_server,
      concentrazione: row.concentration ?? row.concentrazione ?? null,
      ...note,
      rilevata_il: verifica.rilevata_il,
      stato: 'needs_review', promuovibile: false,
    });
  }
  return { pronti, report };
}
