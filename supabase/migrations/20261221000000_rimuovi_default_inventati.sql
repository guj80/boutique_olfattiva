-- ============================================================================
-- RIMOZIONE DEFAULT INVENTATI — BOUTIQUE OLFATTIVA
-- Da applicare SOLO su via esplicito di Luca (SQL Editor / supabase db push),
-- dopo diagnostica-dati-esistenti.sql. Non applicata in questa consegna.
--
-- Problema (baseline_schema_reale.sql righe 27-36): ogni INSERT in
-- public.profumi che omette queste colonne riceve valori mai dichiarati da
-- nessuna fonte: 5 stelle, complessita 8, Extrait de Parfum, 50 ml.
-- Un NULL esplicito in INSERT NON attiva il default; il default scatta solo
-- quando la colonna e' omessa (percorsi secondari: Oracolo/CAMILLA,
-- scheda dettaglio da anteprima, stelle in Scanner e Scout->Radar).
--
-- Questa migrazione rimuove SOLO i default. NON tocca i dati esistenti:
-- un 5 stelle / 50 ml / Extrait / 8 gia' in tabella puo' essere un dato vero
-- inserito da Luca e non e' distinguibile da uno inventato (nessuna colonna
-- di provenienza). La pulizia dei dati esistenti richiede la sua decisione
-- dopo la diagnostica (vedi diagnostica-dati-esistenti.sql, sezione 3).
-- ============================================================================

alter table public.profumi alter column voto_complessita   drop default;
alter table public.profumi alter column valutazione_stelle drop default;
alter table public.profumi alter column concentrazione     drop default;
alter table public.profumi alter column formato_ml         drop default;

-- Cache schede IA (perfumes.cached_ai_data): stagione/occasione/voti/
-- descrizione in cache sono per costruzione giudizi IA, mai dati di fonte
-- (il payload attuale di /api/extract gia' li azzera; cache piu' vecchie
-- possono contenerli e vengono restituite tali e quali). Azzeramento sicuro:
-- nessuna scheda perde dati di catalogo.
update public.perfumes
set cached_ai_data = cached_ai_data
  || '{"stagione_ideale":"","occasione_ideale":"","descrizione_ai":"",
       "voto_longevita":null,"voto_scia":null,
       "voto_proiezione":null,"voto_complessita":null}'::jsonb
where cached_ai_data is not null
  and (
    coalesce(cached_ai_data->>'stagione_ideale','') <> ''
    or coalesce(cached_ai_data->>'occasione_ideale','') <> ''
    or coalesce(cached_ai_data->>'descrizione_ai','') <> ''
    or cached_ai_data->'voto_longevita'   is not null
    or cached_ai_data->'voto_scia'        is not null
    or cached_ai_data->'voto_proiezione'  is not null
    or cached_ai_data->'voto_complessita' is not null
  );

-- Verifica post-applicazione (deve restituire 0 righe):
-- select column_name, column_default
-- from information_schema.columns
-- where table_schema='public' and table_name='profumi'
--   and column_name in ('voto_complessita','valutazione_stelle',
--                       'concentrazione','formato_ml')
--   and column_default is not null;
