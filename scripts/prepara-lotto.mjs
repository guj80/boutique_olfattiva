#!/usr/bin/env node
// Uso: node scripts/prepara-lotto.mjs <export-campione.json> [verifiche.json] [lotto]
// export-campione.json = risultato query [1] di scripts/lotti2-10-sblocco-readonly.sql
// (array di righe, o oggetto con chiave rows/data). verifiche.json = mappa
// perfumes_id -> verifica su pagina ufficiale aperta (vedi lib/lotti-note.mjs).
// Nessuna rete, nessuna credenziale, nessuna scrittura DB: solo gate,
// divisione lotti e preparazione needs_review/report su stdout.
import { readFileSync } from 'node:fs';
import { dividiLotti, preparaLotto } from '../lib/lotti-note.mjs';

const [exportPath, verifichePath, lottoArg] = process.argv.slice(2);
if (!exportPath) {
  console.error('Uso: node scripts/prepara-lotto.mjs <export-campione.json> [verifiche.json] [lotto 2-10]');
  process.exit(2);
}
const parsed = JSON.parse(readFileSync(exportPath, 'utf8'));
const rows = Array.isArray(parsed) ? parsed : (parsed.rows || parsed.data || []);
const { ok, errori, lotti } = dividiLotti(rows);
if (!ok) {
  console.error('GATE LOTTO 1 FALLITO: fermarsi, lotti 2-10 non validi.');
  for (const errore of errori) console.error(`- ${errore}`);
  process.exit(1);
}
console.log('Gate lotto 1 superato: 200 righe, quote e lotto 1 coincidono col report.');
for (const { lotto, righe } of lotti) {
  console.log(`Lotto ${lotto}: ${righe.length} schede (${righe.map((r) => r.perfumes_id ?? r.id).join(', ')})`);
}
const lottoScelto = Number(lottoArg || 2);
if (verifichePath) {
  const verifiche = JSON.parse(readFileSync(verifichePath, 'utf8'));
  const target = lotti.find((l) => l.lotto === lottoScelto);
  if (!target) { console.error(`Lotto non valido: ${lottoArg}`); process.exit(2); }
  const { pronti, report } = preparaLotto(target.righe, verifiche);
  console.log(JSON.stringify({ lotto: lottoScelto, pronti_needs_review: pronti, report }, null, 2));
}
