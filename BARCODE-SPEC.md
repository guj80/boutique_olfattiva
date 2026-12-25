# Barcode — oggetto separato (non implementato in questo giro)

Stato verificato sulla base `de6788a`: nessuna libreria barcode in
`package.json`, nessuna rotta/componente EAN. La patch fotocamera è
rischiosa senza prova su telefono reale (permessi, focus, iOS), quindi
resta oggetto separato con specifica implementabile a costo zero.

## Già pronto in questo giro

- `lib/scanner-contract.mjs` → `validateEan(raw)`: normalizzazione e
  checksum EAN-13/EAN-8, testato in `scripts/scanner-contract.test.mjs`.
  Un codice con checksum sbagliato è una lettura errata, mai un'identità.

## Implementazione proposta (free, nessuna nuova dipendenza)

1. **Lettura**: `BarcodeDetector` nativo del browser (Chrome/Android,
   formati `ean_13`/`ean_8`) su stream `getUserMedia` posteriore.
   Feature-detect: se assente (Safari/iOS), fallback dichiarato =
   inserimento manuale del codice con `validateEan`, mai fotocamera
   finta. Solo se il fallback manuale si rivela insufficiente in mano,
   valutare `@zxing/browser` (MIT, free) come dipendenza separata con
   via esplicito: è un'installazione, non entra in silenzio.
2. **Identità**: EAN valido → lookup Open Food Facts (API gratuita,
   come Still Room) solo come ipotesi brand/nome da confermare, con
   match identità prima di proporre dati: OFF è debole sui profumi,
   quindi il risultato è un candidato `plausibile`, mai auto-add.
   Nessun riscontro OFF = stato `sconosciuto` dichiarato (non assente),
   uscita ricerca per nome con codice conservato.
3. **Contratto unico**: identità confermata dal barcode entra nello
   stesso `enrichIdentity` di foto/link/nome (catalogo + web paralleli,
   note IT/originale/provenienza o mancanti, gate note, dedupe).
   Nessun percorso barcode parallelo.
4. **Prova di accettazione** (telefono reale, prima di dichiararlo
   fatto): 5 EAN veri in catalogo, 2 fuori catalogo, 1 codice letto
   male (checksum), 1 senza permesso fotocamera, iOS fallback manuale.

## Limiti noti

- BarcodeDetector non esiste su Safari: su iPhone resterebbe il
  manuale finché non si approva la dipendenza ZXing.
- OFF può restituire varianti/formati diversi: concentrazione e
  formato restano da confermare, dentro l'identità.
