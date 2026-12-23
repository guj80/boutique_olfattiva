-- Sola lettura, dopo migrazione trittico_pool. Verde senza note incluse/escluse:
select count(*) as verde_complete_esatte
from public.trittico_pool('Verde', null, '[]'::jsonb, '[]'::jsonb, 1000, 0);
select brand, name, main_accords, top_notes, middle_notes, base_notes
from public.trittico_pool('Verde', null, '[]'::jsonb, '[]'::jsonb, 10, 0);
-- Tutte le famiglie (pool primi 1000 per famiglia):
select f.famiglia, count(p.id) as pool_complete_esatte
from unnest(array['Agrumata','Aromatica','Marina','Floreale','Fruttata','Verde','Speziata','Legnosa','Ambrata','Gourmand','Cuoiata','Muschiata']) f(famiglia)
left join lateral public.trittico_pool(f.famiglia, null, '[]'::jsonb, '[]'::jsonb, 1000, 0) p on true
group by f.famiglia order by f.famiglia;
