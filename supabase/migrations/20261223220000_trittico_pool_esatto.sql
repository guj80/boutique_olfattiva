-- Trittico su catalogo ~59k: pool mirato lato DB, criteri esatti.
-- Nessuna approssimazione famiglia: solo accordi che nominano la famiglia.
-- Scheda completa: brand+nome+accordi, >=3 note distinte, >=2 livelli.
create index if not exists perfumes_rating_count_idx on public.perfumes (rating_count desc nulls last, id);

create or replace function public.trittico_norm(p_text text)
returns text language sql immutable set search_path = '' as $$
  select trim(regexp_replace(
    translate(lower(coalesce(p_text,'')),
      'àáâäèéêëìíîïòóôöùúûüçñ’&',
      'aaaaeeeeiiiioooouuuucn  '),
    '[^a-z0-9]+', ' ', 'g'))
$$;

create or replace function public.trittico_tokens(p_text text)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct t), '{}')
  from (
    select public.trittico_norm(trim(both ' ''"[]' from x)) as t
    from regexp_split_to_table(coalesce(p_text,''), '[,;|•·/]|\s+and\s+', 'i') as x
  ) s
  where t <> '' and t not in ('top notes','middle notes','base notes','heart notes','head notes','note di testa','note di cuore','note di fondo','notes','note','unknown','n a','na','none','null','non dichiarate','non dichiarato')
$$;

create or replace function public.trittico_family_accords(p_famiglia text)
returns text[] language sql immutable set search_path = '' as $$
  select case p_famiglia
    when 'Agrumata' then array['citrus','citrusy']
    when 'Aromatica' then array['aromatic','herbal','fougere']
    when 'Marina' then array['marine','aquatic','ozonic','salty']
    when 'Floreale' then array['floral','floral notes','white floral','yellow floral']
    when 'Fruttata' then array['fruity','tropical']
    when 'Verde' then array['green','green notes']
    when 'Speziata' then array['warm spicy','fresh spicy','soft spicy','spicy']
    when 'Legnosa' then array['woody','woody notes']
    when 'Ambrata' then array['amber','ambery','oriental']
    when 'Gourmand' then array['gourmand']
    when 'Cuoiata' then array['leather','leathery']
    when 'Muschiata' then array['musky','musky notes','musk']
    else '{}'::text[] end
$$;

create or replace function public.trittico_candidates(
  p_famiglia text,
  p_brands text[] default null,
  p_includi jsonb default '[]'::jsonb,
  p_escludi jsonb default '[]'::jsonb
)
returns table (
  id bigint, name text, brand text, release_year integer, concentration text,
  rating_count integer, main_accords text, top_notes text, middle_notes text,
  base_notes text, perfumers text, url text
)
language sql stable security invoker set search_path = public as $$
  with base as (
    select p.id, p.name, p.brand, p.release_year, p.concentration, p.rating_count, p.main_accords, p.top_notes, p.middle_notes, p.base_notes, p.perfumers, p.url,
      public.trittico_tokens(p.main_accords) as accords,
      public.trittico_tokens(p.top_notes) as testa,
      public.trittico_tokens(p.middle_notes) as cuore,
      public.trittico_tokens(p.base_notes) as fondo
    from public.perfumes p
    where coalesce(trim(p.brand),'') <> '' and coalesce(trim(p.name),'') <> ''
      and (p_brands is null or public.trittico_norm(p.brand) = any (select public.trittico_norm(b) from unnest(p_brands) b))
      and (
        public.trittico_tokens(p.main_accords) && (case when p_famiglia is null
          then array['citrus','citrusy','aromatic','herbal','fougere','marine','aquatic','ozonic','salty','floral','floral notes','white floral','yellow floral','fruity','tropical','green','green notes','warm spicy','fresh spicy','soft spicy','spicy','woody','woody notes','amber','ambery','oriental','gourmand','leather','leathery','musky','musky notes','musk']
          else public.trittico_family_accords(p_famiglia) end)
        -- Muschiata/Ambrata lessicali da nota dichiarata (catalogo reale:
        -- nessun accordo musky/amber/oriental). Parola intera, esclusioni prima.
        or (coalesce(p_famiglia,'Muschiata') = 'Muschiata' and exists (
          select 1 from unnest(public.trittico_tokens(p.top_notes) || public.trittico_tokens(p.middle_notes) || public.trittico_tokens(p.base_notes)) n
          where n not in ('oakmoss','oak moss','muschio di quercia','muschio vegetale','tree moss','moss','muscat grape')
            and ((' ' || n || ' ') like '% musk %' or (' ' || n || ' ') like '% muschio %')))
        or (coalesce(p_famiglia,'Ambrata') = 'Ambrata' and exists (
          select 1 from unnest(public.trittico_tokens(p.top_notes) || public.trittico_tokens(p.middle_notes) || public.trittico_tokens(p.base_notes)) n
          where (' ' || n || ' ') like '% amber %' or (' ' || n || ' ') like '% ambra %' or n in ('ambergris','amberwood')))
      )
  ), complete as (
    select * from base
    where cardinality(accords) > 0
      and (case when cardinality(testa)>0 then 1 else 0 end
         + case when cardinality(cuore)>0 then 1 else 0 end
         + case when cardinality(fondo)>0 then 1 else 0 end) >= 2
      and (select count(distinct case n
             when 'rosa' then 'rose' when 'muschio' then 'musk'
             when 'legno di cedro' then 'cedarwood' when 'cedar' then 'cedarwood'
             when 'sandalo' then 'sandalwood' when 'vaniglia' then 'vanilla'
             when 'bergamotto' then 'bergamot' when 'gelsomino' then 'jasmine'
             when 'lavanda' then 'lavender' else n end)
           from unnest(testa || cuore || fondo) n) >= 3
  )
  select id, name, brand, release_year, concentration,
         rating_count, main_accords, top_notes, middle_notes, base_notes,
         perfumers, url
  from complete c
  where not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(p_includi)='array' then p_includi else '[]'::jsonb end) grp
    where not exists (
      select 1 from jsonb_array_elements_text(grp) v(variant)
      join unnest(c.testa || c.cuore || c.fondo) n on
        (public.trittico_norm(v.variant) in ('blood','sangue','snow','neve') and n = public.trittico_norm(v.variant))
        or (public.trittico_norm(v.variant) not in ('blood','sangue','snow','neve')
            and (' ' || n || ' ') like ('% ' || replace(replace(replace(public.trittico_norm(v.variant),'\','\\'),'%','\%'),'_','\_') || ' %') escape '\'
            and not (public.trittico_norm(v.variant) in ('muschio','musk') and n in ('muschio di quercia','oakmoss')))
    )
  )
  and not exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(p_escludi)='array' then p_escludi else '[]'::jsonb end) grp
    join jsonb_array_elements_text(grp) v(variant) on true
    join unnest(c.testa || c.cuore || c.fondo) n on
      (public.trittico_norm(v.variant) in ('blood','sangue','snow','neve') and n = public.trittico_norm(v.variant))
      or (public.trittico_norm(v.variant) not in ('blood','sangue','snow','neve')
          and (' ' || n || ' ') like ('% ' || replace(replace(replace(public.trittico_norm(v.variant),'\','\\'),'%','\%'),'_','\_') || ' %') escape '\'
          and not (public.trittico_norm(v.variant) in ('muschio','musk') and n in ('muschio di quercia','oakmoss')))
  )
  order by rating_count desc nulls last, id
$$;

-- Pool app: tetto 1000. Count audit: stessa logica senza tetto.
create or replace function public.trittico_pool(
  p_famiglia text,
  p_brands text[] default null,
  p_includi jsonb default '[]'::jsonb,
  p_escludi jsonb default '[]'::jsonb,
  p_limite integer default 300,
  p_offset integer default 0
)
returns table (
  id bigint, name text, brand text, release_year integer, concentration text,
  rating_count integer, main_accords text, top_notes text, middle_notes text,
  base_notes text, perfumers text, url text
)
language sql stable security invoker set search_path = public as $$
  select * from public.trittico_candidates(p_famiglia, p_brands, p_includi, p_escludi)
  limit least(greatest(coalesce(p_limite,300),1),1000)
  offset least(greatest(coalesce(p_offset,0),0),10000)
$$;

create or replace function public.trittico_pool_count(p_famiglia text)
returns bigint language sql stable security invoker set search_path = public as $$
  select count(*)::bigint from public.trittico_candidates(p_famiglia, null, '[]'::jsonb, '[]'::jsonb)
$$;

revoke all on function public.trittico_candidates(text,text[],jsonb,jsonb) from public, anon;
grant execute on function public.trittico_candidates(text,text[],jsonb,jsonb) to authenticated;
revoke all on function public.trittico_pool(text,text[],jsonb,jsonb,integer,integer) from public, anon;
grant execute on function public.trittico_pool(text,text[],jsonb,jsonb,integer,integer) to authenticated;
revoke all on function public.trittico_pool_count(text) from public, anon;
grant execute on function public.trittico_pool_count(text) to authenticated;
revoke all on function public.trittico_norm(text) from public, anon;
grant execute on function public.trittico_norm(text) to authenticated;
revoke all on function public.trittico_tokens(text) from public, anon;
grant execute on function public.trittico_tokens(text) to authenticated;
revoke all on function public.trittico_family_accords(text) from public, anon;
grant execute on function public.trittico_family_accords(text) to authenticated;
