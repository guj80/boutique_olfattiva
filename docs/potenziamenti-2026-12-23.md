# Potenziamenti 23 dic 2026 — cosa cambia, cosa no

Trapianto dell'anteprima provata fuori repo. Nessuna scrittura DB, nessuna
promozione staging, merge solo su via di Luca.

## Cablato in questa PR
1. **Ricerca collezione vera** (`lib/potenziamenti.mjs` + `app/collezione/page.tsx`):
   prima solo nome/brand/`note_olfattive`; ora piramide testa/cuore/fondo, accordi,
   famiglia, `note_pelle`, `note_mouche`, stagione, occasione, naso.
   Alias IT/EN minimi e Sangue/Neve (`sangue`→blood, `neve`→snow).
2. **Filtri nel drawer esistente**: chips nota includi/escludi (tocco/secondo
   tocco/terzo), livello nota, stagione, stelle minime, solo schede complete
   (≥3 note, ≥2 livelli, accordi/famiglia). Reset completo, conteggio filtri.
3. **Gate provenance import** (`app/api/ultranicchia/save-candidates/route.ts`):
   classe A (piramide dichiarata) e B (note senza livelli) → staging
   `needs_review` con provenance per campo; C (solo descrizione) e D (note non
   dichiarate) respinte con motivo; `officialHost` opzionale verifica il dominio
   ufficiale (sottodomini ammessi), aggregatori respinti. Pilota di riferimento:
   Rancé 1795, Le Vainqueur con piramide ufficiale corretta (Tangerine, Nutmeg,
   Sandalwood/Cedarwood), non la trascrizione della descrizione.

## Pronto ma non cablato (scelta UX di Luca)
- `similarHonest`: similarità deterministica spiegata (Jaccard pesato
  testa .25/cuore .35/fondo .40/accordi .20), solo schede complete, incomplete
  escluse e contate. Il motore attuale `lib/simili-engine.ts` già esclude le
  schede non eleggibili (`isEligibleForSuggestion`); sostituire il punteggio
  cambia l'ordine dei simili mostrati, quindi va deciso dopo prova, non di nascosto.

## Test
`node --test scripts/potenziamenti.test.mjs` → 11/11 (ricerca piramide, note
personali, alias sangue/neve, filtri livello/esclusione/stagione/stelle, solo
complete, similarità deterministica solo-complete, gate Rancé A/D/duplicato/
aggregatore, gate C/http/B, alias in esclusione).
`tsc --noEmit` verde; `next build` verde con env Supabase dummy locale
(senza env locali la build si ferma a `supabaseUrl is required`, preesistente).

## Revisione avversariale 23 dic (stesso branch, prima del merge)
Corretti difetti reali trovati rileggendo il diff: ricerca per sottostringa
(`sangue` matchava anche Blood Orange, `rosa` dentro altre parole) → prefisso
di parola + alias su voce intera; ordine collezione riordinato alfabeticamente
→ ordine originale preservato; facets nota senza note lineari e conteggiati su
tutta la collezione anche in tab Radar → lineari incluse, conteggio per tab;
chips filtro ~24px → target tocco 36px. Gate import: `officialHost` era
autodichiarato dal client (un aggregatore poteva dichiararsi ufficiale) e
`fonte_dettagli`/provenance del client entravano tal quali → host ufficiale
noto deciso dal server (`lib/source-policy`), aggregatori bloccati sempre,
fonte di altra maison respinta, provenance costruita dal server con tipo
onesto (piramide / piramide parziale / note senza livelli, prima tutto
"piramide dichiarata" anche per B), `perfumes_id` validato intero, cap 200
candidati, wildcard `ilike` neutralizzati. `similarHonest` con target
incompleto restituiva comunque simili → ora nessuno. Resta: maison fuori
allowlist con officialHost dichiarato dal client entra solo needs_review con
`host_ufficiale_verificato_server: false`; requireUser/OWNER_USER_ID e
service_role invariati (staging needs_review, nessuna promozione).

## Limiti veri
- Lotti 2–10 del campione 200 restano bloccati: lista 180 non nel repo, nessun
  connector Supabase, service key su Vercel da non leggere/esporre. Sblocco:
  SQL read-only già pronta fuori repo con gate lotto 1 (id 9198, 26234 + 18 D),
  eseguita da Luca in SQL editor o da browser loggato Supabase.
- Givenchy Blue Label: note IT verbatim vs catalogo EN, decisione aperta.
- Rancé in staging dichiarato va corretto alla piramide ufficiale prima di
  qualsiasi promozione; questa PR non promuove nulla.
- Prova sul telefono vero mancante: drawer filtri e chips da giudicare in mano.
