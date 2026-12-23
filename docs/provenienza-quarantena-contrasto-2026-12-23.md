# Provenienza, quarantena, contrasto Trittico — 23 dic 2026

Base: `main` post-PR4 (`9c71dfa`). Nessuna scrittura DB, nessuna promozione
staging, nessuna credenziale letta o esposta. Luca nessun ruolo operativo:
prove automatiche di Muse, a Luca solo eventuale giudizio in mano.

## Cosa cambia
1. **Provenienza per scheda** (`lib/provenienza.mjs`, usata da Trittico,
   Ultra-Nicchia e scheda collezione): fonte ufficiale solo se host noto al
   server per quella maison; aggregatore (catalogo: Parfumo), rivenditore,
   sconosciuta, sospetta e assente dichiarate come tali. Piramide dichiarata
   completa/parziale/lineare/assente dai livelli presenti, mai completata.
   Data di rilevazione solo se registrata, altrimenti "non registrata"
   (la data di creazione scheda non e' data della fonte). `promuovibile`
   falso con motivi di blocco espliciti.
2. **Quarantena** schede dubbie segnalate 2026-12-23: Guerlain Sillage e
   Paradise Soil (maison non dichiarata nella segnalazione: match nome
   esatto, dichiarato in codice invece di inventare una maison). Escluse da
   Trittico, Ultra-Nicchia e gate import; nessuna correzione inventata.
   Rimozione solo con identita' e piramide verificate su fonte ufficiale.
   Omonimi esatti rispettati (Sillage di altra maison non e' in quarantena).
3. **Contrasto nel Trittico** (`selectContrastTrio`): a parita' di tier di
   dominanza (fascia alta del tier migliore per categoria) vince la
   combinazione a massimo contrasto dichiarato — piramide (note canoniche
   condivise), epoca (anno dichiarato), naso (profumiere dichiarato).
   Campo assente = componente non confrontata e dichiarata, mai stimata.
   Motivi di contrasto in scheda. Quarantena e bandiere gravi
   (note eccessive, nota ripetuta su tre livelli) fuori dal Trittico
   esperto senza ripiego silenzioso: categoria mancante dichiarata.
4. **Gate import indurito** (`save-candidates`, `buildStagingPayload`,
   `source-policy`): host sconosciuto senza `officialHost` dichiarato
   respinto; aggregatore/rivenditore/marketplace mai fonte di piramide;
   match host esatto (sephora.evil.com respinto), https obbligatorio,
   userinfo e porta non standard respinti; errore query duplicati = 503 e
   zero scritture (prima fail-open, e la query ultranicchia leggeva la
   colonna inesistente `name` invece di `nome`); dedupe
   brand+nome+concentrazione (EDT/EDP distinti, concentrazione sconosciuta
   blocca); `perfumes_id` dedupato e verificato contro brand/nome
   catalogo; B lineare con `note_testa` null (note senza livelli mai
   travestite da testa, restano in provenance); `redirect_non_verificato`
   e `promuovibile: false` in `fonte_dettagli` finche' revisione umana non
   conferma dominio e URL finale.

## Lotti note 2-10: non sbloccati, strumento pronto
Non sbloccabili da qui senza credenziali: lista 180 non nel repo, nessun
connector Supabase, service key su Vercel da non leggere/esporre. Pronto:
- `scripts/lotti2-10-sblocco-readonly.sql` — solo SELECT, gate lotto 1
  (200 righe, quote 30/50/85/5/20/10, id 9198 e 26234 + 18 D del report,
  conteggi 31.103/17.209/10.943/69).
- `lib/lotti-note.mjs` + `scripts/prepara-lotto.mjs` — valida il gate
  (mismatch = fermarsi, lotti non validi), divide i lotti da 20, prepara
  A/B `needs_review` solo da verifiche su pagina ufficiale aperta;
  C/D/non verificate restano report, nessuna classificazione per analogia.
Istruzioni esatte per parent/RAE con accesso gia' autorizzato:
1. Supabase dashboard progetto Boutique → SQL Editor → eseguire
   `scripts/lotti2-10-sblocco-readonly.sql` (sola lettura).
2. Esportare il risultato della query [1] in JSON.
3. `node scripts/prepara-lotto.mjs <export.json>` — se il gate fallisce,
   fermarsi e riferire gli errori, non classificare nulla.
4. Per il lotto scelto: aprire ogni pagina ufficiale, registrare verifiche
   JSON (classe, fonte_url, official_host, note per livello, rilevata_il),
   poi `node scripts/prepara-lotto.mjs <export.json> <verifiche.json> <lotto>`.
5. Solo A/B pronti vanno in staging `needs_review` via gate import;
   promozione solo con revisione umana e via separato.

## Test
`npm test` → 31/31 (21 preesistenti + 10 nuovi: provenienza
aggregatore/ufficiale/sconosciuta, spoofing host/userinfo/porta/http, gate
sconosciuto/rivenditore/aggregatore, quarantena e omonimi, B lineare e
EDT/EDP, contrasto piramide/epoca/naso e assenti non stimati, trio a
parita' di dominanza senza "presente", gate lotti e classificazione solo
da verifica ufficiale). `tsc --noEmit` verde. `next build` verde con env
Supabase dummy locale.

## Limiti veri
- Telefono vero e anteprima Vercel non verificati in questo giro.
- Provenienza catalogo resta aggregatore Parfumo finche' le schede non
  vengono verificate casa per casa (lotti): l'etichetta lo dichiara, non
  lo nasconde.
- Paradise Soil in quarantena per nome esatto qualunque maison finche' la
  segnalazione non dichiara la maison o la verifica ufficiale non chiude.
- Redirect delle fonti import non seguito dal server (niente fetch
  arbitrario/SSRF): dichiarato `redirect_non_verificato`, URL finale da
  registrare in revisione umana prima di qualsiasi promozione.
- Lotti 2-10 fermi al gate read-only sopra; Givenchy IT vs EN e Rance'
  staging restano decisioni aperte fuori da questo giro.

## Rollback
Solo codice, nessun DB/env/flag: revert del merge o rollback Vercel al
deployment precedente READY; verifica login, scheda, Trittico. Staging
`needs_review` eventualmente creati restano quarantena, nessuna
promozione da annullare.
