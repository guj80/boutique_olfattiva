# Prossimi lotti staging Boutique 4×5.000 v1.7 ribilanciati — preparati, NON eseguiti

Nessun browser, nessuna scrittura DB, **nessuna promozione** in questo giro.
Import futuro solo in `public.boutique_note_staging`, mai update su
`public.perfumes`. Export reale ancora mancante: questo è l'oggetto pronto
da eseguire, con conteggi attesi e STOP fail-closed a ogni scostamento.

## Stato di partenza e aritmetica (da riverificare col preflight)

Catalogo 59.324 · staging 16.700 (pilota200 + canary500 + 3×2.000 +
2×5.000) · tassonomia `1.7.0-2026-12-25` · gate quarantena ≤5%,
svuotati_reali 0, duplicati_dopo 0 sui lotti già verdi.

Esclusi cumulativi nuovi **17.056** = 7.056 precedenti + 10.000 regime
2×5.000 (id reali dai CSV `regime1/2-5000.csv`, overlap assert 0 nel
generatore). Elenco con fonti: `id-esclusi-cumulativi.csv`, incorporato in
ogni SQL. Di questi, 16.700 attesi in staging e 356 campione non in staging.

Pool residui attesi (popolazioni export regime meno quote regime consumate;
somma 42.268 = 59.324 − 17.056):

| pool | residuo atteso | consumato dai 4 lotti | dopo |
|---|---|---|---|
| standard | 11.536 | 11.536 | 0 |
| speciali_lunghi | 5.146 | 5.146 | 0 |
| alias_sensibili | 120 | 120 | 0 |
| senza_note_null | 25.466 | 3.198 (2.198 + 1.000 sentinella) | 22.268 |
| identita_ambigue_parziali | **0** | 0 | 0 |

**Alias residuo / micro-lotto:** niente micro-lotto alias autonomo. Nel
regime il tasso di quarantena alias è 11,683% (1.085/9.287 occorrenze):
da solo violerebbe il gate ≤5% e il lotto nascerebbe rosso. Il residuo
120 è diluito **30/lotto** nei 4 lotti principali. Quarantena attesa
~3,6%/lotto (regime: standard 3,568%, speciali 3,439%, alias 11,683% su
quote piccole) — stima dai tassi regime, non un gate: il gate resta il
≤5% misurato sull'export reale.

**Identità parziali:** attese **0**. Le popolazioni dell'export regime
dopo i 7.056 esclusi (17.129+7.303+870+26.966) sommano già a tutto il
residuo 52.268, quindi sotto la stessa classificazione non resta nessuna
identità parziale fuori dagli esclusi (il «residuo ≤4» dei documenti v1.6
precedeva la contabilità dell'overlap pilota). Il preflight la conta
esplicitamente: se risulta >0, catalogo o classificazione sono cambiati
→ **STOP**, micro-lotto separato da decidere, non riempire né forzare in
standard.

**Orizzonte onesto:** i 4 lotti esauriscono tutto il residuo con note
(standard+speciali+alias). Dopo: staging atteso 36.700, residuo catalogo
22.268 **solo senza_note_null**. Lotti vuoti successivi non sono
preparati né automatici: decisione separata (valore armonizzazione nullo,
solo completezza/sentinella).

## Quote per lotto (5.000 esatte, `quote.json`)

| lotto | standard | speciali | alias | senza | sentinella |
|---|---|---|---|---|---|
| lotto3-5000-v17-20261225 | 2.884 | 1.287 | 30 | 549 | 250 |
| lotto4-5000-v17-20261225 | 2.884 | 1.287 | 30 | 549 | 250 |
| lotto5-5000-v17-20261225 | 2.884 | 1.286 | 30 | 550 | 250 |
| lotto6-5000-v17-20261225 | 2.884 | 1.286 | 30 | 550 | 250 |

Disgiunti per costruzione: seed `boutique-prossimi4x5000-v17-20261225`,
`rn` deterministico per pool dopo gli esclusi 17.056, blocchi rn contigui
per lotto (offset espliciti in ogni SQL di selezione). Classificazione
strati identica al generatore regime v1.7: cambiarla sposterebbe le
popolazioni e il preflight deve fermare.

## Ordine di esecuzione (parent/browser autenticato + locale)

1. `sql/00-preflight-pool-readonly.sql` — atteso `gate_pool_ok=true` su
   tutte le righe pool (11.536/5.146/120/25.466/0, catalogo 59.324) e
   `gate_staging_ok=true` (staging 16.700 righe/id, 0 fuori esclusi).
   Diverso = **STOP**, riferire i numeri, rigenerare il pacchetto.
2. `sql/01..04-selezione-lottoN-5000-readonly.sql` — export con
   intestazioni `export-lottoN-5000.csv` in questa cartella, 5.000 righe,
   `gate_ok=true` su tutte (quote, popolazioni e catalogo nel gate).
   Editor tronca → blocchi `posizione_lotto` 1-1000/…/4001-5000, unire
   (seed idempotente, stessi id a ogni riesecuzione).
3. Locale: `python3 esegui-locale.py` — armonizzatore ufficiale v1.7
   (`concilio-2026-12-25/espansione-v17/armonizza-lotto-v17.py`) per lotto
   con quote esatte ed esclusi 17.056, poi validatore incrociato regime.
   STOP exit 3 senza CSV del lotto se quarantena >5%, svuotati_reali /
   duplicati_dopo / mojibake >0, overlap esclusi, quote/gate/catalogo non
   verdi, tassonomia ≠ v1.7. Un lotto rosso = STOP pacchetto, validatore
   non eseguito, nessun import parziale.
4. Import CSV verdi (`lottoN-5000.csv`, 10 colonne
   `public.boutique_note_staging`: lotto, perfume_id, brand, name,
   note_prima, note_dopo, hash_prima, hash_dopo, quarantena,
   tassonomia_versione) **un lotto alla volta**, solo dopo 4/4 verdi +
   validatore verde.
5. `sql/05-verifica-staging-prossimi-readonly.sql` dopo **ogni** import —
   atteso/lotto: 5.000 righe/id, versione unica 1.7.0-2026-12-25,
   hash_errati/svuotati_reali/overlap esclusi e altri lotti 0,
   quarantena_pct ≤5 e uguale al rapporto locale, `gate_lotto_ok=true`.
   Totale staging atteso: 21.700 → 26.700 → 31.700 → 36.700, catalogo
   invariato 59.324. Scostamento = STOP, rollback del lotto.
6. `sql/06-rollback-prossimi-staging.sql` — delete staging per lotto,
   interamente commentato, solo via separato di Luca, poi riverifica 05.

## Gate e limiti dichiarati

- Fail-closed ovunque: popolazioni/quote/catalogo diversi dagli attesi
  fermano selezione (`gate_ok=false`), armonizzatore (exit 3, nessun CSV)
  e verifica post-import. Nessun riempimento, nessuna quota aggiustata a
  mano, gate quarantena non allentato per il residuo alias.
- Conteggi attesi derivati dall'aritmetica degli export regime reali, non
  da una lettura DB di questo giro: il preflight sola lettura è il
  giudice. Se il catalogo è cambiato dopo il regime, il pacchetto va
  rigenerato (`genera-pacchetto.py`, deterministico), non rattoppato.
- Occorrenze/quarantena per lotto non prevedibili in assoluto: attesa
  ~42-43k occorrenze e ~3,6% dai tassi regime, dichiarata come stima.
  Invariate attese ≈ senza+sentinella (799/799/800/800), non un gate.
- Promozione catalogo vietata senza snapshot/restore provato, journal
  before/after e via esplicito separato di Luca.

## Prove locali

`python3 test-pacchetto.py` → **16/16**: esclusi 17.056 unici con regime
dentro, quote/pool/orizzonte coerenti, SQL 00-05 sola lettura senza
scritture, rollback solo commentato, fixture sintetica dichiarata con
alias diluito verde + validatore verde, negativi micro-lotto alias
(quarantena >5%), overlap esclusi e svuotato reale tutti STOP senza CSV.
La fixture prova gli strumenti, non il catalogo.
`python3 esegui-locale.py` senza export reali → STOP exit 3 dichiarato
(export mancante), come deve essere prima del passo browser.
`genera-pacchetto.py` rigenera esclusi, `quote.json` e SQL in modo
deterministico dalle fonti reali regime.
SQL leggeri 25 dic sera: gli stessi 17.056 esclusi sono codificati come bitmask base64 (`get_bit`, bit=perfume_id, equivalenza verificata localmente); file 00–05 da 13–25 KB, incollabili in Supabase. Quote/seed/gate invariati.

## Correzione pool 25 dic sera

Export reale gate STOP: 19.843/20.000, standard reale 11.536 (+157),
speciali reali 5.146 (-157), alias 120, senza 25.466, residuo 42.268.
Quote rigenerate (standard 2.884/lotto; speciali 1.287/1.287/1.286/1.286;
alias 30; senza+sentinella 799/799/800/800), gate esatto invariato.
