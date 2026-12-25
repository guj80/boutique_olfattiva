#!/usr/bin/env python3
"""Prossimi lotti staging Boutique v1.7 ribilanciati: 4x5000, nessuna promozione.

Stato di partenza (dichiarato, da riverificare col preflight sola lettura):
catalogo 59.324, staging 16.700 (pilota200+canary500+3x2000+2x5000),
tassonomia 1.7.0-2026-12-25, gate quarantena <=5%, svuotati_reali=0,
duplicati_dopo=0 sui lotti gia' verdi.

Esclusi cumulativi nuovi = 7.056 precedenti + 10.000 regime 2x5000
(id reali dai CSV regime1/2-5000.csv) = 17.056, overlap assert 0.
Residuo atteso 42.268 = 59.324-17.056, dai pool dell'export regime
(17.129/7.303/870/26.966 dopo i 7.056) meno le quote regime consumate:
standard 11.379, speciali_lunghi 5.303, alias_sensibili 120,
senza_note_null 25.466, identita_ambigue_parziali 0.
CORREZIONE 25 dic sera, export reale gate STOP: righe 19.843/20.000,
pool standard reale 11.536 (+157) e selezione corta di 157: il pool
speciali_lunghi reale e' quindi 5.146 (-157), alias 120 e
senza_note_null 25.466 invariati, somma residuo 42.268 invariata.
Quote rigenerate su questi pool reali; gate esatto resta giudice:
popolazioni diverse = gate_ok=false, STOP, nessuna importazione.

Ribilanciamento: i 4 lotti esauriscono standard+speciali+alias.
Alias residuo 120 NON come micro-lotto autonomo: nel regime il suo
tasso di quarantena e' 11,683% (1.085/9.287 occ), da solo violerebbe
il gate <=5%. Diluito 30/lotto: quarantena attesa ~3,6%/lotto
(standard 3,568%, speciali 3,439% nel regime), gate resta giudice.
Dopo i 4 lotti restano attesi 22.268 solo senza_note: decisione
separata, nessun lotto vuoto automatico. Import solo in
public.boutique_note_staging, mai update su public.perfumes.
"""
import base64
import csv
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONCILIO = HERE.parent.parent / "concilio-2026-12-25"
REGIME = CONCILIO / "lotti-staging-regime-5000-v17"
SEED = "boutique-prossimi4x5000-v17-20261225"
CATALOGO = 59324
STAGING_PRIMA = 16700

# quote strato per lotto; senza_pool = senza_note_null + sentinella
LOTTI = [
    {"n": 3, "standard": 2884, "speciali_lunghi": 1287, "alias_sensibili": 30,
     "senza_note_null": 549, "sentinella": 250},
    {"n": 4, "standard": 2884, "speciali_lunghi": 1287, "alias_sensibili": 30,
     "senza_note_null": 549, "sentinella": 250},
    {"n": 5, "standard": 2884, "speciali_lunghi": 1286, "alias_sensibili": 30,
     "senza_note_null": 550, "sentinella": 250},
    {"n": 6, "standard": 2884, "speciali_lunghi": 1286, "alias_sensibili": 30,
     "senza_note_null": 550, "sentinella": 250},
]
POOL_ATTESI = {"standard": 11536, "speciali_lunghi": 5146,
               "alias_sensibili": 120, "senza_note_null": 25466,
               "identita_ambigue_parziali": 0}


def nome_lotto(n):
    return f"lotto{n}-5000-v17-20261225"


def quote_pool(lotto):
    return {"standard": lotto["standard"],
            "speciali_lunghi": lotto["speciali_lunghi"],
            "alias_sensibili": lotto["alias_sensibili"],
            "senza_note_null": lotto["senza_note_null"] + lotto["sentinella"]}



def main():
    # --- esclusi cumulativi: 7.056 precedenti + 10.000 regime, disgiunti ---
    fonti = {}
    with (REGIME / "id-esclusi-cumulativi.csv").open(
            newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            fonti[int(r["perfume_id"])] = r["fonti"]
    assert len(fonti) == 7056, len(fonti)
    for k in (1, 2):
        with (REGIME / f"regime{k}-5000.csv").open(
                newline="", encoding="utf-8-sig") as f:
            righe = list(csv.DictReader(f))
        assert len(righe) == 5000
        assert {r["lotto"] for r in righe} == {f"lotto{k}-5000-v17-20261225"}
        for r in righe:
            i = int(r["perfume_id"])
            assert i not in fonti, f"overlap esclusi/regime{k}: {i}"
            fonti[i] = f"lotto{k}_5000_v17"
    esclusi = sorted(fonti)
    assert len(esclusi) == 17056, len(esclusi)
    with (HERE / "id-esclusi-cumulativi.csv").open(
            "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["perfume_id", "fonti"])
        for i in esclusi:
            w.writerow([i, fonti[i]])

    # --- aritmetica quote/pool, assert fail-closed ---
    for lotto in LOTTI:
        totale = sum(v for k, v in lotto.items() if k != "n")
        assert totale == 5000, (lotto, totale)
    for pool, atteso in POOL_ATTESI.items():
        if pool == "identita_ambigue_parziali":
            consumato = 0
        elif pool == "senza_note_null":
            consumato = sum(quote_pool(l)[pool] for l in LOTTI)
        else:
            consumato = sum(l[pool] for l in LOTTI)
        assert consumato <= atteso, (pool, consumato, atteso)
    assert sum(l["standard"] for l in LOTTI) == POOL_ATTESI["standard"]
    assert sum(l["speciali_lunghi"] for l in LOTTI) == POOL_ATTESI["speciali_lunghi"]
    assert sum(l["alias_sensibili"] for l in LOTTI) == POOL_ATTESI["alias_sensibili"]
    assert sum(POOL_ATTESI.values()) == CATALOGO - len(esclusi) == 42268
    senza_residuo = POOL_ATTESI["senza_note_null"] - sum(
        quote_pool(l)["senza_note_null"] for l in LOTTI)
    assert senza_residuo == 22268

    piano = {
        "stato_partenza": {"catalogo": CATALOGO, "staging": STAGING_PRIMA,
                           "esclusi_cumulativi": len(esclusi),
                           "tassonomia": "1.7.0-2026-12-25"},
        "pool_residui_attesi": POOL_ATTESI,
        "lotti": [{"lotto": nome_lotto(l["n"]),
                   "quote": {k: v for k, v in l.items() if k != "n"},
                   "righe": 5000,
                   "staging_totale_dopo_import": STAGING_PRIMA + 5000 * (i + 1)}
                  for i, l in enumerate(LOTTI)],
        "dopo_i_4_lotti": {"staging_totale": STAGING_PRIMA + 20000,
                           "residuo_catalogo_atteso": senza_residuo,
                           "residuo_solo_senza_note": True,
                           "alias_residuo": 0, "identita_residuo_atteso": 0},
        "gate": {"quarantena_pct_max": 5, "svuotati_reali": 0,
                 "duplicati_dopo": 0, "mojibake": 0, "overlap_esclusi": 0,
                 "promozione": "VIETATA senza via separato"},
        "seed": SEED,
    }
    (HERE / "quote.json").write_text(
        json.dumps(piano, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Bitmask compatta (bit = perfume_id): stessi 17056 esclusi, SQL
    # incollabile nell'editor Supabase (~12 KB invece di 126-368 KB).
    bitmask = bytearray((CATALOGO + 8) // 8)
    for i in esclusi:
        bitmask[i // 8] |= 1 << (7 - i % 8)
    esclusi_sql = ("select g as id from generate_series(1,59324) as g "
                   "where get_bit(decode('" +
                   base64.b64encode(bytes(bitmask)).decode() +
                   "','base64'), g)=1")
    cte = CTE.replace("__ESCLUSI_SQL__", esclusi_sql).replace("__SEED__", SEED)
    (HERE / "sql").mkdir(exist_ok=True)
    (HERE / "sql/00-preflight-pool-readonly.sql").write_text(
        PREFLIGHT.replace("__CTE__", cte).replace("__ESCLUSI_SQL__", esclusi_sql),
        encoding="utf-8")

    offset = {p: 0 for p in quote_pool(LOTTI[0])}
    for idx, lotto in enumerate(LOTTI):
        qp = quote_pool(lotto)
        blocchi = []
        for pool in ("standard", "speciali_lunghi", "alias_sensibili",
                     "senza_note_null"):
            blocchi.append(
                f"      when strato_pool='{pool}' and rn > {offset[pool]} "
                f"and rn <= {offset[pool] + qp[pool]} then true")
        sql = (SELEZIONE.replace("__CTE__", cte)
               .replace("__N__", str(lotto["n"]))
               .replace("__LOTTO__", nome_lotto(lotto["n"]))
               .replace("__BLOCCHI__", "\n".join(blocchi))
               .replace("__Q_STANDARD__", str(lotto["standard"]))
               .replace("__Q_SPECIALI__", str(lotto["speciali_lunghi"]))
               .replace("__Q_ALIAS__", str(lotto["alias_sensibili"]))
               .replace("__Q_SENZA__", str(lotto["senza_note_null"]))
               .replace("__Q_SENTINELLA__", str(lotto["sentinella"]))
               .replace("__OFFSET_SENZA__", str(offset["senza_note_null"])))
        (HERE / f"sql/0{idx + 1}-selezione-lotto{lotto['n']}-5000-readonly.sql"
         ).write_text(sql, encoding="utf-8")
        for pool in offset:
            offset[pool] += qp[pool]
    assert offset == {"standard": 11536, "speciali_lunghi": 5146,
                      "alias_sensibili": 120, "senza_note_null": 3198}, offset

    (HERE / "sql/05-verifica-staging-prossimi-readonly.sql").write_text(
        VERIFICA.replace("__ESCLUSI_SQL__", esclusi_sql), encoding="utf-8")
    (HERE / "sql/06-rollback-prossimi-staging.sql").write_text(
        ROLLBACK, encoding="utf-8")
    print(f"esclusi_cumulativi={len(esclusi)} lotti=4x5000 "
          f"pool_attesi={POOL_ATTESI} senza_residuo_dopo={senza_residuo}")


# Classificazione IDENTICA al generatore regime v1.7 (stessi pool attesi):
# cambiarla qui sposterebbe le popolazioni e il preflight deve fermare.
CTE = """esclusi as materialized (__ESCLUSI_SQL__),
livelli as (
  select id, 'testa' as livello, top_notes as testo from public.perfumes
  union all select id, 'cuore', middle_notes from public.perfumes
  union all select id, 'fondo', base_notes from public.perfumes
), termini as (
  select id, livello, btrim(grezzo, E' \\t\\r\\n.') as termine,
    btrim(regexp_replace(
        translate(lower(btrim(grezzo, E' \\t\\r\\n.')),
                  'àáâäèéêëìíîïòóôöùúûüçñ','aaaaeeeeiiiioooouuuucn'),
        '[^a-z0-9''() -]+', ' ', 'g'), ' -') as chiave
  from livelli,
       lateral regexp_split_to_table(coalesce(testo,''), E'[,;|•·\\n\\r]') as grezzo
  where btrim(grezzo, E' \\t\\r\\n.') <> ''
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
      order by md5('__SEED__:'||id::text)) as rn
  from classificato c
  where not exists (select 1 from esclusi e where e.id=c.id)
)"""

INTESTAZIONE = """-- Boutique prossimi lotti staging 4x5000 v1.7 ribilanciati: SOLA LETTURA.
-- Nessuna promozione, mai update su public.perfumes.
-- Esclusi cumulativi 17056 id: 7056 precedenti + 10000 regime 2x5000.
-- Quote/lotto ~ standard 2884, speciali_lunghi 1286-1287, alias 30
-- (residuo 120 diluito: da solo quarantena attesa ~11,7% > gate 5%),
-- senza_note_null 549/550, sentinella 250. Identita' parziali attese 0.
-- Pool residui attesi: standard 11536, speciali 5146, alias 120,
-- senza 25466, identita 0; catalogo 59324. Diverso = STOP, non riempire.
"""

PREFLIGHT = INTESTAZIONE + """-- PREFLIGHT: atteso gate_pool_ok=true su OGNI riga e gate_staging_ok=true.
-- staging atteso 16700 righe/id, tutti dentro gli esclusi 17056
-- (356 esclusi campione non in staging). Qualsiasi scostamento = STOP:
-- riferire i numeri, rigenerare il pacchetto, non aggiustare a mano.
begin transaction read only;
with __CTE__,
attesi(strato_pool, popolazione_attesa) as (values
  ('standard',11536),('speciali_lunghi',5146),('alias_sensibili',120),
  ('senza_note_null',25466),('identita_ambigue_parziali',0)
), reali as (
  select strato_pool, max(popolazione_strato_pool) as popolazione,
    max(catalogo_righe) as catalogo_righe
  from numerato group by strato_pool
)
select a.strato_pool, coalesce(r.popolazione,0) as popolazione_reale,
  a.popolazione_attesa, coalesce(r.catalogo_righe,59324) as catalogo_righe,
  (coalesce(r.popolazione,0)=a.popolazione_attesa
   and coalesce(r.catalogo_righe,59324)=59324) as gate_pool_ok
from attesi a left join reali r on r.strato_pool=a.strato_pool
order by a.strato_pool;
select count(*) as staging_righe,
  count(distinct s.perfume_id) as staging_id_distinti,
  count(*) filter (where e.id is null) as staging_fuori_esclusi,
  (count(*)=16700 and count(distinct s.perfume_id)=16700
   and count(*) filter (where e.id is null)=0) as gate_staging_ok
from public.boutique_note_staging s
left join (select * from (__ESCLUSI_SQL__) as x(id)) e
  on e.id=s.perfume_id;
select lotto, count(*) as righe, count(distinct perfume_id) as id_distinti,
  min(tassonomia_versione) as versione
from public.boutique_note_staging group by lotto order by lotto;
select column_name, data_type from information_schema.columns
where table_schema='public' and table_name='boutique_note_staging'
order by ordinal_position;
rollback;
"""

SELEZIONE = INTESTAZIONE + """-- SELEZIONE lotto __N__ di 4 (lotto3..lotto6). Esportare TUTTO con
-- intestazioni come export-lotto__N__-5000.csv (5000 righe, gate_ok=true).
-- Editor tronca -> blocchi posizione_lotto 1-1000/.../4001-5000, unire
-- (seed deterministico, riesecuzione = stessi id). gate_ok=false = STOP.
begin transaction read only;
with __CTE__, selezionati as (
  select *,
    case when strato_pool='senza_note_null'
          and rn - __OFFSET_SENZA__ > __Q_SENZA__ then 'sentinella'
         else strato_pool end as strato
  from numerato
  where case
__BLOCCHI__
      else false end
), con_quote as (
  select *,
    case strato when 'standard' then __Q_STANDARD__
      when 'speciali_lunghi' then __Q_SPECIALI__
      when 'alias_sensibili' then __Q_ALIAS__
      when 'senza_note_null' then __Q_SENZA__
      when 'sentinella' then __Q_SENTINELLA__ end as quota_attesa,
    case strato_pool when 'standard' then 11536
      when 'speciali_lunghi' then 5146 when 'alias_sensibili' then 120
      when 'senza_note_null' then 25466 end as popolazione_attesa,
    case strato when 'standard' then 1 when 'speciali_lunghi' then 2
      when 'alias_sensibili' then 3 when 'senza_note_null' then 4
      when 'sentinella' then 5 end as quota_ord,
    count(*) over (partition by strato) as selezionati_strato,
    count(*) over () as selezionati_totale
  from selezionati
)
select row_number() over (order by quota_ord, rn) as posizione_lotto,
  '__LOTTO__' as lotto_atteso,
  id, brand, name, concentration, release_year, main_accords,
  top_notes, middle_notes, base_notes, url,
  strato_pool, strato, quota_attesa, selezionati_strato,
  popolazione_strato_pool, catalogo_righe,
  (selezionati_totale=5000 and selezionati_strato=quota_attesa
   and popolazione_strato_pool=popolazione_attesa
   and catalogo_righe=59324) as gate_ok
from con_quote order by quota_ord, rn;
rollback;
"""

VERIFICA = """-- Verifica post-import prossimi 4x5000 v1.7: SOLA LETTURA, no promozione.
-- Eseguire dopo OGNI import. Atteso/lotto presente: righe/id 5000,
-- versione unica 1.7.0-2026-12-25, hash_errati/svuotati_reali/overlap 0,
-- quarantena_pct <=5 e uguale al rapporto locale, gate_lotto_ok=true.
-- Totale staging atteso: 21700 dopo lotto3, 26700 lotto4, 31700 lotto5,
-- 36700 lotto6. Scostamento = STOP, rollback del lotto (06, via separato).
-- SVUOTATO REALE: termini reali prima>0 e dopo=0, quarantena NON scusa.
begin transaction read only;
with esclusi as materialized (__ESCLUSI_SQL__),
lotti as (
  select * from public.boutique_note_staging
  where lotto in ('lotto3-5000-v17-20261225','lotto4-5000-v17-20261225',
                  'lotto5-5000-v17-20261225','lotto6-5000-v17-20261225')
), conteggi as (
  select lotto, perfume_id,
    (select count(*) from jsonb_array_elements_text(
       coalesce(note_prima->'testa','[]'::jsonb)
       || coalesce(note_prima->'cuore','[]'::jsonb)
       || coalesce(note_prima->'fondo','[]'::jsonb)
       || coalesce(note_prima->'lineari','[]'::jsonb)) as t(termine)
     where lower(btrim(t.termine)) not in
       ('top notes','middle notes','base notes','head notes','heart notes',
        'note di testa','note di cuore','note di fondo','notes','note',
        'unknown','n/a','na','none','null','-','non dichiarate',
        'non dichiarato','not declared')) as reali_prima,
    jsonb_array_length(coalesce(note_prima->'testa','[]'::jsonb))
    + jsonb_array_length(coalesce(note_prima->'cuore','[]'::jsonb))
    + jsonb_array_length(coalesce(note_prima->'fondo','[]'::jsonb))
    + jsonb_array_length(coalesce(note_prima->'lineari','[]'::jsonb)) as occ_prima,
    jsonb_array_length(coalesce(note_dopo->'testa','[]'::jsonb))
    + jsonb_array_length(coalesce(note_dopo->'cuore','[]'::jsonb))
    + jsonb_array_length(coalesce(note_dopo->'fondo','[]'::jsonb))
    + jsonb_array_length(coalesce(note_dopo->'lineari','[]'::jsonb)) as occ_dopo,
    jsonb_array_length(coalesce(quarantena,'[]'::jsonb)) as occ_quarantena,
    hash_prima, hash_dopo, tassonomia_versione
  from lotti
)
select lotto, count(*) as righe, count(distinct perfume_id) as id_distinti,
  count(distinct tassonomia_versione) as versioni_tassonomia,
  min(tassonomia_versione) as versione,
  sum(occ_prima) as occ_prima, sum(occ_dopo) as occ_dopo,
  sum(occ_quarantena) as occ_quarantena,
  count(*) filter (where occ_quarantena>0) as righe_con_quarantena,
  round(100.0*sum(occ_quarantena)/nullif(sum(occ_prima),0),3) as quarantena_pct,
  count(*) filter (where reali_prima>0 and occ_dopo=0) as svuotati_reali,
  count(*) filter (where hash_prima !~ '^[0-9a-f]{64}$'
                      or hash_dopo !~ '^[0-9a-f]{64}$') as hash_errati,
  (select count(*) from conteggi c2 join esclusi e on e.id=c2.perfume_id
    where c2.lotto=conteggi.lotto) as overlap_esclusi,
  (select count(*) from public.boutique_note_staging s
    where s.lotto<>conteggi.lotto
      and s.perfume_id in (select perfume_id from conteggi c4
                           where c4.lotto=conteggi.lotto)) as overlap_altri_lotti,
  (count(*)=5000 and count(distinct perfume_id)=5000
   and count(distinct tassonomia_versione)=1
   and min(tassonomia_versione)='1.7.0-2026-12-25'
   and count(*) filter (where reali_prima>0 and occ_dopo=0)=0
   and 100.0*sum(occ_quarantena)/nullif(sum(occ_prima),0) <= 5) as gate_lotto_ok
from conteggi group by lotto order by lotto;
select count(*) as staging_totale_righe,
  count(distinct perfume_id) as staging_totale_id,
  (select count(*) from public.perfumes) as catalogo_righe
from public.boutique_note_staging;
rollback;
"""

ROLLBACK = """-- Rollback prossimi lotti staging 4x5000 v1.7: SOLO via separato di Luca.
-- Cancella solo righe staging del lotto indicato; public.perfumes mai
-- toccata. Un lotto alla volta, atteso 5000 cancellate, poi rieseguire
-- 05-verifica-staging-prossimi-readonly.sql. Non scommentare in blocco.
-- begin;
-- delete from public.boutique_note_staging
--  where lotto='lotto3-5000-v17-20261225';
-- commit;
-- begin;
-- delete from public.boutique_note_staging
--  where lotto='lotto4-5000-v17-20261225';
-- commit;
-- begin;
-- delete from public.boutique_note_staging
--  where lotto='lotto5-5000-v17-20261225';
-- commit;
-- begin;
-- delete from public.boutique_note_staging
--  where lotto='lotto6-5000-v17-20261225';
-- commit;
"""

if __name__ == "__main__":
    main()
