-- Boutique Olfattiva — sblocco lotti 2-10, UN solo passo, SOLA LETTURA.
-- Dove: Supabase dashboard del progetto Boutique -> SQL Editor -> incolla tutto -> Run.
-- Esegue parent/RAE con accesso gia' autorizzato: Luca nessun ruolo operativo.
-- Non scrive nulla: solo SELECT. Esporta la query [1] in JSON e passala a
-- node scripts/prepara-lotto.mjs <export.json> [verifiche.json] [lotto].
-- GATE: la query 1 deve dare 200 righe e lotto 1 = quota accordi con
-- 9198 Givenchy Pour Homme Blue Label, 26234 Rance Le Vainqueur + i 18 D del
-- report docs/campione-200-2026-12-22.md. Se non torna: fermarsi, lotti 2-10
-- NON validi (ipotesi round-robin sbagliata), non classificare nulla.
-- Numeri attesi catalogo: 59.324; completa 31.103, assente 17.209,
-- accordi 10.943, parziale 69.

-- [1] Rigenerazione campione 200 / lotti 1-10
-- SOLA LETTURA. Eseguire in Supabase SQL editor / psql con ruolo read-only o service role.
-- GATE OBBLIGATORIO: lotto=1 deve restituire esattamente i 20 del report (id 9198 Givenchy Pour Homme Blue Label, id 26234 Rance Le Vainqueur + 18 D nominati). Se non torna, l'ipotesi round-robin/esclusione e' sbagliata: fermarsi, non usare i lotti 2-10.
with base as (
  select p.id, p.brand, p.name, p.concentration, p.release_year, p.url,
         p.main_accords, p.top_notes, p.middle_notes, p.base_notes,
         md5('boutique-2026-12-22:' || p.id::text) as seed,
         (case when nullif(btrim(coalesce(p.top_notes,'')),'') is not null then 1 else 0 end
        + case when nullif(btrim(coalesce(p.middle_notes,'')),'') is not null then 1 else 0 end
        + case when nullif(btrim(coalesce(p.base_notes,'')),'') is not null then 1 else 0 end) as livelli,
         count(*) over (partition by lower(btrim(p.brand))) as maison_n
  from public.perfumes p
), stato as (
  select *,
    case when livelli = 3 then 'completa'
         when livelli between 1 and 2 then 'parziale'
         when nullif(btrim(coalesce(main_accords,'')),'') is not null then 'accordi'
         else 'assente' end as stato_note,
    case when maison_n >= 200 then 'grande' when maison_n >= 50 then 'media'
         when maison_n >= 10 then 'piccola' else 'micro' end as tier,
    case when maison_n >= 200 then 1 when maison_n >= 50 then 2
         when maison_n >= 10 then 3 else 4 end as tier_ord,
    exists (select 1 from public.profumi c
            where lower(btrim(c.brand)) = lower(btrim(base.brand))) as in_collezione,
    (lower(coalesce(top_notes,'') || ' ' || coalesce(middle_notes,'') || ' ' ||
           coalesce(base_notes,'') || ' ' || coalesce(main_accords,''))
       ~ '\m(blood|snow|sangue|neve)\M') as sangue_neve
  from base
),
-- pick sequenziali con esclusione degli gia' scelti; ordine round-robin per tier
pick_accordi as (
  select * from (select s.*, row_number() over (partition by tier order by seed) as rn_tier
                 from stato s where stato_note = 'accordi') x
  order by rn_tier, tier_ord, seed limit 30
),
pick_assente as (
  select * from (select s.*, row_number() over (partition by tier order by seed) as rn_tier
                 from stato s where stato_note = 'assente'
                   and id not in (select id from pick_accordi)) x
  order by rn_tier, tier_ord, seed limit 50
),
pick_completa as (
  select * from (select s.*, row_number() over (partition by tier order by seed) as rn_tier
                 from stato s where stato_note = 'completa'
                   and id not in (select id from pick_accordi)
                   and id not in (select id from pick_assente)) x
  order by rn_tier, tier_ord, seed limit 85
),
pick_parziale as (
  select * from (select s.*, row_number() over (partition by tier order by seed) as rn_tier
                 from stato s where stato_note = 'parziale'
                   and id not in (select id from pick_accordi)
                   and id not in (select id from pick_assente)
                   and id not in (select id from pick_completa)) x
  order by rn_tier, tier_ord, seed limit 5
),
pick_collezione as (
  select * from (select s.*, row_number() over (partition by tier order by seed) as rn_tier
                 from stato s where in_collezione
                   and id not in (select id from pick_accordi)
                   and id not in (select id from pick_assente)
                   and id not in (select id from pick_completa)
                   and id not in (select id from pick_parziale)) x
  order by rn_tier, tier_ord, seed limit 20
),
pick_sangue_neve as (
  select * from (select s.*, row_number() over (partition by tier order by seed) as rn_tier
                 from stato s where sangue_neve
                   and id not in (select id from pick_accordi)
                   and id not in (select id from pick_assente)
                   and id not in (select id from pick_completa)
                   and id not in (select id from pick_parziale)
                   and id not in (select id from pick_collezione)) x
  order by rn_tier, tier_ord, seed limit 10
),
campione as (
  select 1 as quota_ord, 'accordi' as quota, * from pick_accordi
  union all select 2, 'assente', * from pick_assente
  union all select 3, 'completa', * from pick_completa
  union all select 4, 'parziale', * from pick_parziale
  union all select 5, 'collezione', * from pick_collezione
  union all select 6, 'sangue_neve', * from pick_sangue_neve
), ordinato as (
  select *, row_number() over (order by quota_ord, rn_tier, tier_ord, seed) as posizione
  from campione
)
select posizione, ((posizione - 1) / 20) + 1 as lotto, quota, stato_note, tier, maison_n,
       id as perfumes_id, brand, name, concentration, release_year, url,
       main_accords, top_notes, middle_notes, base_notes, seed
from ordinato
order by posizione;
-- Controlli attesi: 200 righe; quote 30/50/85/5/20/10; lotto 1 = 20 accordi con id 9198 e 26234 presenti e gli altri 18 nomi D del report.

-- [2] Stato reale lotto A in staging (attese 2 righe needs_review, batch A)
select id, batch_id, brand_canonico, nome, concentrazione,
       note_testa, note_cuore, note_fondo, fonte_dettagli, stato, created_at
from public.profumi_staging
where batch_id = 'a2002026-1222-4000-8000-00000000000a'
order by nome;

-- [3] Valori correnti catalogo lotto A (attese note vuote, stato accordi)
select id, brand, name, concentration, main_accords,
       top_notes, middle_notes, base_notes, url
from public.perfumes
where id in (9198, 26234)
order by id;

-- [4] Conteggio stati note (atteso: completa 31103, assente 17209, accordi 10943, parziale 69)
select case
         when livelli = 3 then 'completa'
         when livelli between 1 and 2 then 'parziale'
         when nullif(btrim(coalesce(main_accords,'')),'') is not null then 'accordi'
         else 'assente' end as stato_note,
       count(*) as n
from (
  select main_accords,
    (case when nullif(btrim(coalesce(top_notes,'')),'') is not null then 1 else 0 end
   + case when nullif(btrim(coalesce(middle_notes,'')),'') is not null then 1 else 0 end
   + case when nullif(btrim(coalesce(base_notes,'')),'') is not null then 1 else 0 end) as livelli
  from public.perfumes
) x
group by 1
order by 1;
