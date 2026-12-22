# Bonifica catalogo e integrazione brand giornaliera

## Diagnosi
Il trittico Scout selezionava dai candidati per rating richiedendo solo marca/nome, non posseduto e non escluso. Note, famiglia e accordi non erano un gate: una scheda senza note poteva entrare con motivo "note non dichiarate".

## Criterio non negoziabile
Suggeribile solo con scheda completa: marca+nome, almeno 3 note distinte su almeno 2 livelli, famiglia presente o derivabile da accordi, almeno 1 accordo. Se poche, fallback dichiarato e meno proposte: mai riempire con profumi senza note. Vale per trittico, ultranicchia, simili e suggerimenti.

## Sangue e Neve
Note canoniche nei suggerimenti. Alias: blood/blood accord/metallic blood -> Sangue; snow/snow accord/fresh snow -> Neve. Varianti ricerca IT/EN collegate. Priorita alta in bonifica se scheda incompleta.

## Numeri
GET /api/catalogo/qualita (autenticato, sola lettura): totale, senza_note, note_insufficienti, senza_famiglia, senza_accordi, eleggibili, non_eleggibili, con_nota_sangue, con_nota_neve.

## Pipeline link brand/ufficiale
1. Selezione giornaliera incompleti: priorita senza note, Sangue/Neve, rating, suggeribili. Limiti: 20 profumi/run, 5 brand/run, 4/brand.
2. Solo link brand/ufficiale (lib/source-policy.ts), host coerente col brand. Stop se fonte debole, aggregatore, social, rivenditore, pagina senza piramide.
3. Staging separato dal DB: brand, nome, source_url, retrieved_at, note/famiglia/accordi, stato. Provenienza obbligatoria.
4. validateBrandStaging rifiuta note vuote, scheda incompleta, fonte non brand, host incoerente, data mancante.
5. Revisione umana prima di promuovere. Niente invenzioni, copie massa o cancellazioni massa senza evidenza.
6. Promozione graduale: solo campi mancanti, valore precedente e provenienza conservati, batch piccoli, report prima/dopo, rollback.
7. Verifica: ricontare qualita, riprovare Scout e Sangue/Neve, nessun suggerimento con note vuote.

## Intervento giornaliero
- vercel.json: cron 17 3 * * * UTC verso /api/cron/brand-daily.
- Richiede CRON_SECRET: senza, 503 bloccato dichiarato, cron non attivo.
- V1 dry-run/report staging: nessuna scrittura DB, nessun fetch esterno, nessun costo AI. BRAND_DAILY_ENABLED=1 abilita solo report per revisione umana.
- Limiti futuri fetch: 20/run, almeno 2s tra fetch, stop su rate limit/fonte debole/errori ripetuti.
- Report: data, campione, qualita, staging priorita/missing/host, prossime azioni.

## Fasi
0 fatta: gate, numeri, alias, cron dry-run. 1: CRON_SECRET su Vercel, 7 report, taratura. 2: tabella staging+revisione, 20 schede/giorno da link brand. 3: promozione semi-automatica post-revisione con audit/rollback. 4: nuovi profumi solo da link brand con scheda completa all'inserimento.

## Blocchi
Senza CRON_SECRET cron bloccato in sicurezza. Senza staging/revisione nessuna scrittura DB. Foto/link personali esclusi salvo auth comune.
