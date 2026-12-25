-- Boutique lotti3-6 v1.7: SOLA LETTURA, export unico 20000 righe.
-- Esclusi = staging attuale UNION campione356 (concilio+indipendente non
-- in staging). Uguaglianza con i 17056 esclusi del pacchetto provata da
-- md5(string_agg(id ordinati)) nel gate: diverso = gate_ok=false, STOP.
-- Nessun import, nessuna promozione, mai update su public.perfumes.
begin transaction read only;
with campione(id) as (values
(15),(123),(305),(421),(458),(547),(712),(726),(1107),(1302),(1441),(1515),
(1608),(1923),(2379),(2394),(2453),(2526),(2555),(2812),(2841),(2876),(2941),(3351),
(3414),(3465),(3829),(4008),(4050),(4119),(4125),(4146),(4364),(4417),(4683),(4807),
(4896),(5011),(5075),(5255),(5376),(5408),(5416),(5595),(5752),(5812),(6155),(6249),
(6545),(6618),(6679),(6705),(6857),(6916),(7075),(7328),(8039),(8453),(8641),(8807),
(9099),(9156),(9218),(9463),(9507),(9575),(9592),(9629),(9955),(10058),(10118),(10149),
(10182),(10446),(10814),(10947),(11219),(11444),(11620),(11689),(12094),(12100),(12272),(12450),
(12566),(12625),(12753),(12897),(13111),(13348),(13443),(13748),(13954),(14174),(14185),(14261),
(14476),(14502),(14693),(14950),(15262),(15327),(15558),(16838),(16934),(16938),(16987),(17102),
(17112),(17344),(17685),(17739),(18022),(18098),(18157),(18286),(18323),(18343),(18385),(18596),
(18706),(18735),(19096),(19280),(19510),(19524),(19645),(19661),(19702),(19907),(19953),(20103),
(20252),(20861),(21315),(21426),(21516),(21598),(21866),(22119),(22322),(22672),(22973),(23108),
(23522),(23758),(23856),(24154),(24250),(24397),(24615),(24673),(25159),(25205),(25447),(25577),
(25901),(26133),(27008),(27089),(27184),(27693),(27701),(28083),(28124),(28206),(28360),(28435),
(28514),(28537),(28650),(28764),(28909),(29036),(29137),(29161),(29265),(29365),(29461),(29627),
(29740),(29779),(29960),(30016),(30627),(31109),(31171),(31210),(31211),(31310),(31422),(31538),
(31875),(31981),(31993),(32030),(32299),(32816),(32938),(33016),(33044),(33139),(33531),(33784),
(33821),(33998),(34030),(34279),(34513),(34525),(34977),(35001),(35336),(35545),(35598),(36156),
(36182),(36268),(36272),(36278),(36302),(36331),(36595),(36846),(37368),(37392),(37433),(37467),
(37575),(37620),(38488),(38512),(38524),(38671),(38698),(38766),(38842),(38928),(39580),(39605),
(40097),(40295),(40771),(40824),(40864),(40921),(41123),(41466),(41485),(41509),(41860),(41890),
(42080),(42189),(42865),(42892),(42920),(42937),(43910),(44058),(44069),(44119),(44169),(44295),
(44733),(44769),(44862),(45041),(45232),(45285),(45321),(45335),(45378),(45438),(45777),(46010),
(46289),(46399),(46441),(46505),(46555),(46588),(47060),(47069),(47317),(47412),(47448),(47591),
(48062),(48189),(48207),(48265),(48364),(48377),(48656),(48732),(48757),(49033),(49415),(49608),
(49638),(49805),(50398),(50452),(50567),(50738),(50929),(51202),(51247),(51372),(51509),(51669),
(51798),(51896),(52005),(52220),(52274),(52470),(52487),(52555),(52780),(52793),(53228),(53409),
(54031),(54547),(54597),(54636),(54909),(54994),(55033),(55170),(55276),(55325),(55671),(55762),
(55829),(56332),(56375),(56387),(56709),(56870),(57108),(57232),(57329),(57390),(57524),(57531),
(57555),(58662),(58678),(58806),(58914),(58985),(59086),(59118)
),
esclusi as (
  select perfume_id as id from public.boutique_note_staging
  union select id from campione
),
livelli as (
  select id, 'testa' as livello, top_notes as testo from public.perfumes
  union all select id, 'cuore', middle_notes from public.perfumes
  union all select id, 'fondo', base_notes from public.perfumes
), termini as (
  select id, livello, btrim(grezzo, E' \t\r\n.') as termine,
    btrim(regexp_replace(
        translate(lower(btrim(grezzo, E' \t\r\n.')),
                  'àáâäèéêëìíîïòóôöùúûüçñ','aaaaeeeeiiiioooouuuucn'),
        '[^a-z0-9''() -]+', ' ', 'g'), ' -') as chiave
  from livelli,
       lateral regexp_split_to_table(coalesce(testo,''), E'[,;|•·\n\r]') as grezzo
  where btrim(grezzo, E' \t\r\n.') <> ''
), per_profumo as (
  select id, count(*) as n_termini, count(distinct livello) as livelli_pieni,
    bool_or(chiave in ('ambra','ash','cassia','cedro','currant','garofano',
                       'maple','marigold','muschio','pepe','pepper',
                       'peppercorn','peppercorns')) as alias_sensibile,
    string_agg(termine,' ' order by livello,termine) as termini_testo
  from termini group by id
), base as (
  select p.id,p.brand,p.name,p.concentration,p.release_year,
    p.main_accords::text as main_accords,p.top_notes,p.middle_notes,
    p.base_notes,p.url, coalesce(t.n_termini,0) as n_termini,
    coalesce(t.livelli_pieni,0) as livelli_pieni,
    coalesce(t.alias_sensibile,false) as alias_sensibile,
    coalesce(p.brand,'')||' '||coalesce(p.name,'')||' '||
      coalesce(t.termini_testo,'') as grezzo,
    (select count(*) from public.perfumes) as catalogo_righe
  from public.perfumes p left join per_profumo t on t.id=p.id
), classificato as (
  select *, case
      when n_termini=0 then 'senza_note_null'
      when alias_sensibile then 'alias_sensibili'
      when octet_length(grezzo)>length(grezzo) or length(grezzo)>220
        then 'speciali_lunghi'
      when livelli_pieni<3 then 'identita_ambigue_parziali'
      else 'standard' end as strato_pool
  from base
), numerato as (
  select *, count(*) over (partition by strato_pool) as popolazione_strato_pool,
    row_number() over (partition by strato_pool
      order by md5('boutique-prossimi4x5000-v17-20261225:'||id::text)) as rn
  from classificato c
  where not exists (select 1 from esclusi e where e.id=c.id)

),
controlli as (
  select
    (select count(*) from public.perfumes) as catalogo,
    (select count(*) from public.boutique_note_staging) as staging_righe,
    (select count(distinct perfume_id)
       from public.boutique_note_staging) as staging_id,
    (select count(*) from campione) as campione_righe,
    (select count(distinct id) from campione) as campione_id,
    (select count(*) from campione c
       join public.boutique_note_staging s on s.perfume_id=c.id)
      as overlap_campione_staging,
    (select count(*) from esclusi) as esclusi_righe,
    (select md5(string_agg(id::text,',' order by id)) from esclusi)
      as esclusi_md5,
    (select md5(string_agg(id::text,',' order by id)) from campione)
      as campione_md5,
    (select count(*) from numerato
       where strato_pool='identita_ambigue_parziali') as identita_residue
),
selezionati as (
  select *,
    case strato_pool
      when 'standard' then case when rn<=2845 then 3 when rn<=5690 then 4
                                when rn<=8534 then 5 else 6 end
      when 'speciali_lunghi' then case when rn<=1326 then 3
                                when rn<=2652 then 4 when rn<=3978 then 5
                                else 6 end
      when 'alias_sensibili' then case when rn<=30 then 3 when rn<=60 then 4
                                when rn<=90 then 5 else 6 end
      when 'senza_note_null' then case when rn<=799 then 3 when rn<=1598 then 4
                                when rn<=2398 then 5 else 6 end
    end as lotto_num,
    case when strato_pool='senza_note_null' and (
           (rn<=799 and rn>549) or (rn>799 and rn<=1598 and rn>1348)
        or (rn>1598 and rn<=2398 and rn>2148)
        or (rn>2398 and rn<=3198 and rn>2948))
         then 'sentinella' else strato_pool end as strato
  from numerato
  where (strato_pool='standard' and rn<=11379)
     or (strato_pool='speciali_lunghi' and rn<=5303)
     or (strato_pool='alias_sensibili' and rn<=120)
     or (strato_pool='senza_note_null' and rn<=3198)
),
con_quote as (
  select *,
    case strato
      when 'standard' then case lotto_num when 5 then 2844 else 2845 end
      when 'speciali_lunghi' then case lotto_num when 6 then 1325 else 1326 end
      when 'alias_sensibili' then 30
      when 'senza_note_null' then case when lotto_num in (3,4) then 549 else 550 end
      when 'sentinella' then 250 end as quota_attesa,
    case strato_pool when 'standard' then 11379
      when 'speciali_lunghi' then 5303 when 'alias_sensibili' then 120
      when 'senza_note_null' then 25466 end as popolazione_attesa,
    case strato when 'standard' then 1 when 'speciali_lunghi' then 2
      when 'alias_sensibili' then 3 when 'senza_note_null' then 4
      when 'sentinella' then 5 end as quota_ord,
    count(*) over (partition by lotto_num, strato) as selezionati_strato,
    count(*) over (partition by lotto_num) as selezionati_lotto,
    count(*) over () as selezionati_totale
  from selezionati
)
select row_number() over (partition by lotto_num order by quota_ord, rn)
         as posizione_lotto,
  'lotto'||lotto_num||'-5000-v17-20261225' as lotto_atteso,
  id, brand, name, concentration, release_year, main_accords,
  top_notes, middle_notes, base_notes, url,
  strato_pool, strato, quota_attesa, selezionati_strato,
  popolazione_strato_pool, catalogo_righe,
  (selezionati_totale=20000 and selezionati_lotto=5000
   and selezionati_strato=quota_attesa
   and popolazione_strato_pool=popolazione_attesa
   and catalogo_righe=59324
   and c.catalogo=59324 and c.staging_righe=16700 and c.staging_id=16700
   and c.campione_righe=356 and c.campione_id=356
   and c.overlap_campione_staging=0 and c.esclusi_righe=17056
   and c.esclusi_md5='559395e45b8f61eee8ae1e0d38d387c3' and c.campione_md5='4d74665c3b6615c671da1a6092b7d32b'
   and c.identita_residue=0) as gate_ok
from con_quote cross join controlli c
order by lotto_num, quota_ord, rn;
rollback;
