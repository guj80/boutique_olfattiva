# Scanner arricchente — copia isolata 25 dic 2026

Base: `~/workspace/boutique-copy-work` a `de6788a`. Audit:
`concilio-2026-12-25/revisione-totale/boutique.md` e
`svolta-app-2026-12-25/AUDIT-PERCORSI-REALI.md`.
Nessuna produzione, nessun DB toccato: solo questa copia
(`node_modules` è un symlink alla base, usato in sola lettura).

## Contratto unico applicato

Identità confermata → catalogo + web in parallelo → candidati con note
IT/originale/provenienza oppure mancanti dichiarati (`scheda.mancanti`)
→ conferma → salvataggio senza doppioni, con gate note.

- `lib/scanner-contract.mjs` (+ `.d.mts`): modulo puro testabile —
  `noteGate`, `schedaChecklist`, `mergeCatalogWebCandidates`,
  `fetchAllPages`, `hasDuplicateIdentity`, `enrichOutcome`, `validateEan`.
- `app/api/identity/route.ts`: un solo `enrichIdentity` per nome, foto e
  link casa/rivenditore. Prima foto e link si fermavano al catalogo
  (fuori catalogo o riga senza note = vicolo cieco). La pagina link
  incollata viene letta (note dalla pagina) e il candidato conserva
  URL/tipo/provenienza; miss catalogo non lo azzera. Link riferimento
  (Fragrantica/Parfumo) annotato con la stessa checklist.
- `app/scanner/page.tsx`: conferma candidato con note = scheda diretta
  (niente extract IA, niente doppia scrittura bozza staging + draft);
  candidato senza note con pagina casa/rivenditore = extract da quella
  URL; candidato catalogo senza note = scheda con mancanti dichiarati,
  niente extract-per-nome a vuoto (miss 422 sulla stessa riga).
  Gate note al salvataggio Collezione/Radar; banner mancanti in scheda;
  formato ml letto in foto e anno conservati nel draft e nel payload.
- `app/api/import-link/route.ts`: dedupe paginato completo
  (`fetchAllPages`, fail-closed oltre 100.000 righe) come
  save-candidates — prima taglio a 1.000 righe per brand, duplicato
  oltre il taglio risultava assente. Gate note: anteprima da solo slug
  senza note non diventa bozza vuota (422 con mancanti). Anteprima con
  checklist/provenienza.
- `app/api/ultranicchia/enrich/route.ts` + `components/UltranicchiaDrafts.tsx`:
  esito tipizzato (`aggiornata` 200 / `budget` 429 / `non-trovata` 404 /
  `dati-invalidi` 422, più `quarantena`/`approvata`), mai più HTTP 200
  con `error`; la UI dichiara successo solo con `updated === true`.
- Barcode: nessuna libreria presente e patch fotocamera rischiosa senza
  telefono reale → oggetto separato in `BARCODE-SPEC.md`
  (BarcodeDetector nativo free + fallback manuale, `validateEan` già
  pronto e testato).

## Prove eseguite in questa copia

- `npm test`: **95/95 verdi** (88 esistenti + 7 nuovi in
  `scripts/scanner-contract.test.mjs`, aggiunto alla suite).
- `npx tsc --noEmit`: verde.
- `npm run build`: verde con env Supabase dummy locale
  (`127.0.0.1:54321`, nessuna connessione reale); senza env si ferma a
  "supabaseUrl is required" in raccolta page-data, come la base.

## Limiti dichiarati

- Nessuna prova autenticata su telefono reale e nessuna chiamata
  web/IA/DB reale in questo giro: i 4 casi di accettazione svolta
  (foto in catalogo incompleto, foto fuori catalogo, link maison, solo
  nome) restano da provare in mano prima di dichiarare lo scanner a
  posto.
- Foto ora consuma anche il tetto web (100/giorno) oltre all'IA foto:
  a tetto esaurito lo stato è `sconosciuto` dichiarato, non assente.
- Provenienza/note originali/diritti foto non hanno colonne in
  `profumi`: al salvataggio restano solo i link fonte
  (`url_sito_ufficiale/parfumo/fragrantica`); persistenza per campo
  richiede migrazione DB, fuori da questo giro.
- La rotta `import-link` non è più chiamata dalla conferma scanner
  (un solo esito salvataggio); resta disponibile e corretta per altri
  chiamanti.
- Allowlist domini link casa/rivenditore invariata (~37 maison):
  dominio ignoto resta rifiutato con invito a cercare per nome.
- Gate note: piramide parziale (1-2 livelli) e note lineari sono
  salvabili ma dichiarate parziali; senza alcuna nota non si salva.

## Rollback

Copia isolata: per annullare basta scartare questa cartella; la base
`boutique-copy-work` è intatta (verificato `git status` pulito).
Se promossa in repo: revert del singolo commit che la introduce —
nessuna migrazione DB, nessuna variabile d'ambiente nuova, nessuna
dipendenza aggiunta. File toccati: `app/api/identity/route.ts`,
`app/api/import-link/route.ts`, `app/api/ultranicchia/enrich/route.ts`,
`app/scanner/page.tsx`, `components/UltranicchiaDrafts.tsx`,
`package.json` (solo riga test); nuovi: `lib/scanner-contract.mjs`,
`lib/scanner-contract.d.mts`, `scripts/scanner-contract.test.mjs`,
`BARCODE-SPEC.md`, questo file.
