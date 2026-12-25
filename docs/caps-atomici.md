# Caps atomici Boutique (web 100/giorno, IA 60/giorno)

Stato: **implementato su PR31 allineata a CAMILLA, migrazione NON
applicata.** Il tentativo del 25 dic 2026 si e' fermato al guard senza
scrivere: lo schema attuale di `ai_calls` e' `kind/scan_id/role/reason`
(20 colonne), coerente con codice in produzione e migrazioni Boutique.
Il precedente preflight `intent/session_id/context_hash` non e'
corroborato dal repo e va considerato non riferibile a questa tabella
finche' un nuovo preflight sola lettura sul progetto Boutique non lo
conferma; non risulta una rinomina intermedia. La migrazione ora accetta
solo lo schema attuale esatto, in transazione, senza creare/rinominare/
aggiungere/rimuovere colonne `ai_calls` e senza modificarne le righe.

## Cosa cambia

Prima: conteggi letti da `ai_calls` + contatori in memoria/`pending` per
istanza (due istanze serverless potevano entrambe passare), finestra
giorno UTC, Tavily/Jina conteggiati quasi sempre come IA, caps alzabili
da env, `OWNER_USER_ID` assente = qualsiasi utente loggato.

Ora: una sola RPC `reserve_boutique_cap` prima di ogni chiamata a
consumo. In una transazione DB, con advisory lock per scope+finestra,
conta e inserisce la riserva in `boutique_cap_reservations`:

- `web` (Tavily/Jina): 100/giorno per utente **e** 100/giorno globali;
- `ai` (Gemini/Groq): 60/giorno per utente **e** 60/giorno globali;
- finestra `[01:00, 01:00)` **Europe/Rome** (CET/CEST, DST gestito:
  finestre da 23/25 ore nei giorni di cambio ora);
- tetto per operazione (scan) per scope: identity foto 2 IA / 1 web,
  extract 2 web (Tavily+Jina) / 1 IA, enrich 2 web / 1 IA,
  import-brand 1 web. Prima extract/enrich avevano un tetto unico
  misto da 3: i percorsi reali fanno al massimo 2 web + 1 IA, quindi
  nessun percorso guadagna chiamate extra;
- utente da `auth.uid()` nella funzione `security definer`: nessun
  `user_id` dal client, caps costanti nella funzione (env
  `WEB_*_CALL_CAP`/`AI_*_CALL_CAP` **rimosse**: non alzano piu' nulla);
- tabella riserve senza accesso diretto (RLS on, nessuna policy, grant
  revocati): solo `reserve_boutique_cap`/`complete_boutique_cap` per
  `authenticated`;
- riserva **mai rimborsata**: fallimento, timeout, log audit mancante
  consumano quota (il provider puo' averla consumata). Dopo la chiamata
  `logAiCall` scrive audit in `ai_calls` e chiude la riserva
  (`reserved -> completed`, solo audit);
- fail-closed ovunque: migrazione non applicata, RPC in errore/timeout
  (5s), risposta malformata, utente/scan non UUID, tetto costo env
  invalido = chiamata bloccata. I chiamanti rispondono `sconosciuto` /
  "Non verificabile ora." (429 o status `budget`), mai `nessuno`/
  assente: identity web e foto, extract pagina+IA, enrich
  search/extract/IA, import-brand fallback;
- tetti costo env `AI_DAILY_COST_CAP`/`AI_MONTHLY_COST_CAP` restano,
  controllati dentro la stessa transazione (finestra/mese Europe/Rome);
  `estimated_cost` e' sempre null (prezzi non verificati), quindi oggi
  non scattano mai;
- backfill in migrazione: consumi `ai_calls` della finestra corrente
  riclassificati (provider tavily/jina o kind web = `web`, benchmark
  storico escluso), idempotente su `source_ai_call_id`. Senza, il giorno
  della migrazione la quota ripartirebbe da zero;
- risposta identity: campo `ledger` ora vale `caps_db` (prima
  `ai_calls`/`memoria`).

## OWNER_USER_ID fail-closed

`requireUser` (tutte le API utente): variabile assente o non UUID =
503 per tutti; UUID diverso dall'utente = 403. Coerente con l'app
mono-utente attuale e con i caps (utente+globale uguali). **Prima di
aprire ad amici** va sostituito con allowlist/multiutente esplicito:
togliere la variabile non apre nulla, blocca tutto. Con piu' utenti il
tetto globale (100/60 totali) lega prima di quello per-utente: e' la
regola chiesta, da ridiscutere all'apertura.

## Ordine di deploy (quando Luca lo approva)

1. Verifiche pre-applicazione (sola lettura):
   ```sql
   select to_regclass('public.ai_calls'), to_regclass('public.boutique_cap_reservations');
   select column_name, data_type from information_schema.columns
    where table_schema='public' and table_name='ai_calls' order by 1;
   select policyname, qual, with_check from pg_policies
    where schemaname='public' and tablename='ai_calls';  -- mai using(true)
   ```
   Attese esattamente le 20 colonne attuali `id,user_id,scan_id,kind,
   role,reason,provider,model,latency_ms,ok,error,input_tokens,
   output_tokens,tokens_available,estimated_cost,price_table_version,
   state_before,state_after,user_choice,created_at`, policy solo
   `ai_calls_proprietario` (o legacy nota) e nessuna tabella riserve
   divergente. Qualunque divergenza: STOP prima di scrivere.
2. `OWNER_USER_ID` impostata su Vercel con l'UUID del proprietario
   (senza, al deploy le API rispondono 503 a tutti).
3. Applica `supabase/migrations/20261225143000_caps_atomici.sql`.
4. Deploy codice subito dopo; se passa tempo, **riesegui la migrazione**
   (idempotente) subito prima del deploy: il backfill recupera le
   chiamate fatte dal vecchio codice nel frattempo.
5. Verifica: una ricerca manuale e una foto reali; poi
   ```sql
   select scope, count(*) from public.boutique_cap_reservations
    where window_start = (select window_start from public.boutique_cap_window(now()))
    group by scope;
   ```

Tra migrazione e deploy il vecchio codice continua a funzionare
(conta da `ai_calls`); tra deploy codice e migrazione tutto si blocca
(fail-closed): l'ordine sopra non e' invertibile.

## Rollback

1. Redeploy codice precedente (il codice nuovo senza RPC blocca tutto).
2. Se serve sapere la quota consumata, esportala prima del drop
   (query al punto 5 sopra): il drop la perde e un re-apply
   ricostruisce solo cio' che e' in `ai_calls` (riserve con audit
   fallito/in volo non tornano: quota sottostimata per il resto della
   finestra).
3. Esegui a mano `supabase/rollback/20261225143000_caps_atomici_down.sql`
   (fuori da `migrations/` apposta). `ai_calls`, policy proprietario e
   grant select/insert restano: sono il registro preesistente.
   Attenzione: il vecchio codice riconta Tavily/Jina come IA e usa il
   giorno UTC; e senza `OWNER_USER_ID` riapre a ogni utente loggato.

## Limiti dichiarati

- **Fetch diretti non conteggiati**: pagine dichiarate dall'utente via
  `import-fetch` (identity da link, discovery import-brand fino ai suoi
  caps prodotti/sitemap/collezioni, arricchimento candidati web),
  fetch diretto in extract, proxy `bottle-image`. `web` = chiamate a
  consumo Tavily/Jina, come il tetto preesistente. Se "web 100" deve
  coprire ogni egress, serve un secondo intervento su quei percorsi
  (discovery brand da sola puo' fare decine di fetch per operazione).
- Cache web identity: un hit cache consuma comunque la riserva web
  (conservativo, come prima consumava il log).
- Timeout RPC: la riserva puo' committare dopo il timeout client:
  quota consumata senza chiamata, direzione sicura.
- Advisory lock per scope+finestra serializza le riserve (max
  160/giorno): contesa irrilevante, ma una transazione lunga che
  chiama la RPC terrebbe il lock fino al commit. PostgREST usa una
  transazione per RPC; non chiamarla dentro transazioni lunghe.
- Chiusura riserva abbinata ai tentativi per posizione: se un provider
  fallisse senza registrare il tentativo, la chiusura audit potrebbe
  marcare la riserva sbagliata. I conteggi non ne risentono.
- Righe legacy `ai_calls` con `user_id` null nel backfill contano solo
  nel globale.
- Nessuna pulizia storica: `boutique_cap_reservations` cresce di
  max ~160 righe/giorno; eventuale retention da decidere a parte.

## Test

- `node --test scripts/web-cap.test.mjs`: logica TS fail-closed,
  scope/sconosciuto nei chiamanti, OWNER, costanti migrazione.
- `scripts/caps-pg-test.sh` + `scripts/caps-atomici.pg.sql`: Postgres
  effimero (backfill, finestra/DST, scan/cost cap, grant/RLS,
  concorrenza 10 con quota residua 1 utente e globale, rollback e
  re-apply). Richiede `psql` e un DB usa-e-getta:
  `CAPS_TEST_DATABASE_URL=... CAPS_TEST_CONFIRM_DISPOSABLE=1 sh scripts/caps-pg-test.sh`
  (rifiuta URL Supabase). **Eseguito il 25 dic 2026** su Postgres
  effimero 16.2 con schema attuale esatto: negativo
  `intent/session_id` senza scritture, backfill/finestra/scan/cost/RLS,
  concorrenza utente e globale, rollback + re-apply con `ai_calls`
  conservata: `ALL CAPS PG PASS`.
