#!/usr/bin/env node
// Uso: node scripts/prepara-lotto.mjs <export.json> [verifiche.json] [lotto 2-10]
// export.json = cella export_lotti della SQL read-only
// scripts/lotti2-10-sblocco-readonly.sql (oggetto con chiave campione),
// oppure array di righe / {rows|data:[...]}. Se il file contiene la riga
// Supabase [{export_lotti:{...}}] viene srotolata. verifiche.json = mappa
// perfumes_id -> verifica su pagina ufficiale aperta (vedi lib/lotti-note.mjs).
// Nessuna rete, nessuna credenziale, nessuna scrittura DB: solo gate,
// divisione lotti e preparazione needs_review/report su stdout.
import { readFileSync } from 'node:fs';
import { dividiLotti, preparaLotto } from '../lib/lotti-note.mjs';

const [exportPath, verifichePath, lottoArg] = process.argv.slice(2);
if (!exportPath) {
  console.error('Uso: node scripts/prepara-lotto.mjs <export.json> [verifiche.json] [lotto 2-10]');
  process.exit(2);
}
const lottoScelto = lottoArg === undefined ? 2 : Number(lottoArg);
if (!Number.isInteger(lottoScelto) || lottoScelto < 2 || lottoScelto > 10) {
  console.error(`Lotto non valido: ${lottoArg} (atteso intero 2-10)`);
  process.exit(2);
}
function leggiJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch (e) {
    console.error(`JSON non leggibile in ${path}: ${e.message}`);
    process.exit(2);
  }
}
let parsed = leggiJson(exportPath);
if (Array.isArray(parsed) && parsed.length === 1 && parsed[0]?.export_lotti) parsed = parsed[0].export_lotti;
if (parsed && !Array.isArray(parsed) && parsed.export_lotti) parsed = parsed.export_lotti;
const rows = Array.isArray(parsed) ? parsed : (parsed.campione || parsed.rows || parsed.data || []);
const { ok, errori, lotti } = dividiLotti(rows);
if (!ok) {
  console.error('GATE LOTTO 1 FALLITO: fermarsi, lotti 2-10 non validi.');
  for (const errore of errori) console.error(`- ${errore}`);
  process.exit(1);
}
console.log('Gate lotto 1 superato: 200 righe, quote, blocchi e lotto 1 coincidono col report.');
for (const { lotto, righe } of lotti) {
  console.log(`Lotto ${lotto}: ${righe.length} schede (${righe.map((r) => r.perfumes_id ?? r.id).join(', ')})`);
}
if (verifichePath) {
  const verifiche = leggiJson(verifichePath);
  const target = lotti.find((l) => l.lotto === lottoScelto);
  const { pronti, report } = preparaLotto(target.righe, verifiche);
  console.log(JSON.stringify({ lotto: lottoScelto, pronti_needs_review: pronti, report }, null, 2));
}
