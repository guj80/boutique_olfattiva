// Lotti note 2-10 del campione 200: strumento puro, nessuna credenziale,
// nessuna scrittura. Input = export JSON della SQL read-only
// scripts/lotti2-10-sblocco-readonly.sql. Gate obbligatorio: se il lotto 1
// rigenerato non coincide col report docs/campione-200-2026-12-22.md,
// fermarsi: ipotesi round-robin sbagliata, lotti 2-10 non validi.
// Classificazione A/B/C/D solo da verifiche su pagina ufficiale aperta:
// verifica assente = non verificata, mai classificata per analogia.
import { normalizeIdentity, valutaFonteImport, isQuarantined } from './provenienza.mjs';

export const QUOTE_ATTESE = { accordi: 30, assente: 50, completa: 85, parziale: 5, collezione: 20, sangue_neve: 10 };
export const LOTTO1_A_IDS = [9198, 26234];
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

export function validaGateCampione(rows) {
  const errori = [];
  const list = Array.isArray(rows) ? rows : [];
  if (list.length !== 200) errori.push(`righe attese 200, trovate ${list.length}`);
  const quote = {};
  for (const row of list) quote[row.quota] = (quote[row.quota] || 0) + 1;
  for (const [quota, atteso] of Object.entries(QUOTE_ATTESE)) {
    if (quote[quota] !== atteso) errori.push(`quota ${quota}: attese ${atteso}, trovate ${quote[quota] || 0}`);
  }
  const ids = list.map(rowId);
  if (new Set(ids).size !== ids.length) errori.push('perfumes_id duplicati nel campione');
  const lotto1 = list.filter((row) => Number(row.lotto ?? (Math.floor((Number(row.posizione) - 1) / 20) + 1)) === 1);
  if (lotto1.length !== 20) errori.push(`lotto 1: attese 20 righe, trovate ${lotto1.length}`);
  for (const id of LOTTO1_A_IDS) {
    if (!lotto1.some((row) => rowId(row) === id)) errori.push(`lotto 1: manca perfumes_id ${id} (A del report)`);
  }
  const labels = new Set(lotto1.map(rowLabel));
  for (const nome of LOTTO1_D) {
    if (!labels.has(normalizeIdentity(nome))) errori.push(`lotto 1: manca D del report "${nome}"`);
  }
  return { ok: errori.length === 0, errori, quote };
}

export function dividiLotti(rows) {
  const gate = validaGateCampione(rows);
  if (!gate.ok) return { ok: false, errori: gate.errori, lotti: [] };
  const ordinate = rows.slice().sort((a, b) => Number(a.posizione) - Number(b.posizione));
  const lotti = [];
  for (let lotto = 1; lotto <= 10; lotto++) {
    lotti.push({ lotto, righe: ordinate.filter((row) => Number(row.lotto ?? (Math.floor((Number(row.posizione) - 1) / 20) + 1)) === lotto) });
  }
  if (lotti.some((l) => l.righe.length !== 20)) {
    return { ok: false, errori: ['lotti non da 20 righe ciascuno'], lotti: [] };
  }
  return { ok: true, errori: [], lotti };
}

// verifiche: { [perfumes_id]: { classe:'A'|'B'|'C'|'D', fonte_url,
// official_host?, note_testa?, note_cuore?, note_fondo?, note_olfattive?,
// rilevata_il } } — solo da pagina ufficiale aperta e letta.
// Output: pronti per staging needs_review (A/B con fonte ufficiale) e
// report (C/D/non verificate/respinte). Nessuna promozione qui.
export function preparaLotto(righe, verifiche = {}) {
  const pronti = []; const report = [];
  for (const row of righe || []) {
    const id = rowId(row);
    const base = { perfumes_id: id, brand: row.brand, nome: row.name ?? row.nome };
    if (isQuarantined(base)) { report.push({ ...base, stato: 'quarantena', motivo: 'scheda in quarantena' }); continue; }
    const verifica = verifiche[id] ?? verifiche[String(id)];
    if (!verifica) { report.push({ ...base, stato: 'non_verificata', motivo: 'pagina ufficiale non ancora aperta: nessuna classificazione' }); continue; }
    const classe = String(verifica.classe || '').toUpperCase();
    if (classe === 'C' || classe === 'D') {
      report.push({ ...base, stato: classe, motivo: classe === 'C' ? 'solo descrizione ufficiale, note non dichiarate' : 'note non dichiarate su fonte ufficiale verificata' });
      continue;
    }
    if (classe !== 'A' && classe !== 'B') {
      report.push({ ...base, stato: 'respinta', motivo: `classe non valida: ${verifica.classe}` });
      continue;
    }
    const gate = valutaFonteImport({ fonteUrl: verifica.fonte_url, officialHostClient: verifica.official_host || null });
    if (!gate.ok) { report.push({ ...base, stato: 'respinta', motivo: gate.motivo }); continue; }
    const livelli = ['note_testa', 'note_cuore', 'note_fondo'].filter((k) => String(verifica[k] || '').trim());
    if (classe === 'A' && livelli.length !== 3) {
      report.push({ ...base, stato: 'respinta', motivo: `classe A richiede piramide dichiarata su 3 livelli, trovati ${livelli.length}` });
      continue;
    }
    if (classe === 'B' && livelli.length === 0 && !String(verifica.note_olfattive || '').trim()) {
      report.push({ ...base, stato: 'respinta', motivo: 'classe B senza note dichiarate' });
      continue;
    }
    pronti.push({
      ...base, classe, fonte_url: gate.fonte.url,
      concentrazione: row.concentration ?? row.concentrazione ?? null,
      note_testa: verifica.note_testa || null,
      note_cuore: verifica.note_cuore || null,
      note_fondo: verifica.note_fondo || null,
      note_olfattive: verifica.note_olfattive || null,
      rilevata_il: verifica.rilevata_il || null,
      stato: 'needs_review', promuovibile: false,
    });
  }
  return { pronti, report };
}
