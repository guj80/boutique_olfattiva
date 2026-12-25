-- Rollback caps atomici. NON e' una migrazione: sta fuori da
-- supabase/migrations apposta, va eseguito a mano solo se serve.
--
-- Ordine obbligatorio (dettaglio in docs/caps-atomici.md):
--   1. prima redeploy del codice precedente (il codice nuovo senza RPC
--      blocca tutto: fail-closed);
--   2. esporta i conteggi finestra corrente (query in docs) se vuoi
--      sapere quanta quota era consumata: drop della tabella li perde e
--      un successivo re-apply ricostruisce solo cio' che e' in ai_calls
--      (riserve con log fallito o in volo non tornano: quota sottostimata
--      per il resto della finestra);
--   3. esegui questo file.
--
-- ai_calls resta intatta: schema reale intent/session_id, mai creata
-- ne' alterata dalla migrazione (niente kind/scan_id/role/reason).

drop function if exists public.complete_boutique_cap(uuid);
drop function if exists public.reserve_boutique_cap(
  text, uuid, integer, text, text, numeric, numeric);
drop function if exists public.boutique_cap_window(timestamptz);
drop table if exists public.boutique_cap_reservations;
