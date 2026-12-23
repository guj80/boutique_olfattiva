-- Sola lettura, dopo migrazione trittico_pool. Verde senza note incluse/escluse:
select public.trittico_pool_count('Verde') as verde_complete_esatte_totali;
select brand, name, main_accords, top_notes, middle_notes, base_notes
from public.trittico_pool('Verde', null, '[]'::jsonb, '[]'::jsonb, 10, 0);
-- Tutte le famiglie, conteggi totali veri:
select f.famiglia, public.trittico_pool_count(f.famiglia) as complete_esatte_totali
from unnest(array['Agrumata','Aromatica','Marina','Floreale','Fruttata','Verde','Speziata','Legnosa','Ambrata','Gourmand','Cuoiata','Muschiata']) f(famiglia)
order by f.famiglia;
