#!/bin/sh
# Test caps su Postgres EFFIMERO. Mai puntarlo a un DB reale:
# richiede conferma esplicita e rifiuta host Supabase.
# Uso: CAPS_TEST_DATABASE_URL=postgres://.../caps_test \
#      CAPS_TEST_CONFIRM_DISPOSABLE=1 sh scripts/caps-pg-test.sh
set -eu
: "${CAPS_TEST_DATABASE_URL:?serve CAPS_TEST_DATABASE_URL di un DB effimero}"
[ "${CAPS_TEST_CONFIRM_DISPOSABLE:-}" = "1" ] || { echo "manca CAPS_TEST_CONFIRM_DISPOSABLE=1" >&2; exit 2; }
case "$CAPS_TEST_DATABASE_URL" in *supabase*) echo "rifiuto: URL Supabase" >&2; exit 2;; esac
command -v psql >/dev/null || { echo "psql assente" >&2; exit 2; }
PSQL="psql $CAPS_TEST_DATABASE_URL -v ON_ERROR_STOP=1 -qAt"
UA=11111111-1111-4111-8111-111111111111

# Negativo: schema intent/session_id/context_hash deve fermarsi prima
# di scrivere, lasciando tabella e riga intatte e senza oggetti caps.
$PSQL >/dev/null <<'SQL'
drop table if exists public.boutique_cap_reservations;
drop function if exists public.complete_boutique_cap(uuid);
drop function if exists public.reserve_boutique_cap(text,uuid,integer,text,text,numeric,numeric);
drop function if exists public.boutique_cap_window(timestamptz);
drop table if exists public.ai_calls;
create table public.ai_calls (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  session_id text,
  intent text not null,
  step text,
  context_hash text,
  provider text not null,
  model text not null,
  latency_ms integer,
  ok boolean not null default false,
  error text,
  input_tokens integer,
  output_tokens integer,
  tokens_available boolean not null default false,
  estimated_cost numeric,
  price_table_version text,
  state_before text,
  state_after text,
  user_choice text,
  created_at timestamptz not null default now()
);
insert into public.ai_calls (user_id, session_id, intent, provider, model)
values ('11111111-1111-4111-8111-111111111111','sess','extract','gemini','m');
SQL
if $PSQL -f supabase/migrations/20261225143000_caps_atomici.sql >/dev/null 2>&1; then
  echo "FAIL schema intent accettato" >&2; exit 1
fi
neg=$($PSQL -c "select (select count(*) from public.ai_calls)=1
  and to_regclass('public.boutique_cap_reservations') is null
  and to_regprocedure('public.reserve_boutique_cap(text,uuid,integer,text,text,numeric,numeric)') is null;")
[ "$neg" = t ] || { echo "FAIL negativo intent ha scritto" >&2; exit 1; }
$PSQL -c "drop table public.ai_calls;" >/dev/null
echo "PASS negativo schema intent/session_id senza scritture"

$PSQL -f scripts/caps-atomici.pg.sql >/dev/null
echo "PASS sql (schema attuale/backfill/finestra/scan/cost/RLS)"

# Concorrenza: quota residua 1, 10 concorrenti -> esattamente 1 passa.
concurrent() { # scope, uid_mode(same|distinct)
  out=$(mktemp -d)
  i=1
  while [ $i -le 10 ]; do
    uid=$UA
    [ "$2" = distinct ] && uid=$(printf '00000000-0000-4000-8000-%012d' $i)
    scan=$(cat /proc/sys/kernel/random/uuid)
    ( $PSQL -c "select set_config('test.uid','$uid',false);
                select (public.reserve_boutique_cap('$1','$scan',10,'k','p')->>'ok');" \
        | tail -1 > "$out/$i" ) &
    i=$((i+1))
  done
  wait
  grep -l '^true$' "$out"/* | wc -l
  rm -rf "$out"
}
seed() { # scope, n, uid_mode
  $PSQL >/dev/null <<SQL
delete from public.boutique_cap_reservations;
insert into public.boutique_cap_reservations
  (user_id,scope,scan_id,bucket_date,window_start,window_end,max_scan_calls)
select case when '$3'='same' then '$UA'::uuid
            else ('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid end,
       '$1', gen_random_uuid(), w.bucket_date, w.window_start, w.window_end, 10
from generate_series(1,$2) g cross join public.boutique_cap_window(now()) w;
SQL
}
seed ai 59 same;    n=$(concurrent ai same);       [ "$n" = 1 ] || { echo "FAIL ai utente: $n ok" >&2; exit 1; }
echo "PASS concorrenza ai utente 59+10 -> 1"
# Globale ai pieno (60) blocca anche un altro utente.
r=$($PSQL -c "select set_config('test.uid','99999999-9999-4999-8999-999999999999',false);
               select public.reserve_boutique_cap('ai','55555555-5555-4555-8555-555555555555',1)->>'reason_code';" | tail -1)
[ "$r" = global_day_cap ] || { echo "FAIL globale ai: $r" >&2; exit 1; }
echo "PASS globale ai"
seed web 99 distinct; n=$(concurrent web distinct); [ "$n" = 1 ] || { echo "FAIL web globale: $n ok" >&2; exit 1; }
echo "PASS concorrenza web globale 99+10 -> 1"

# Rollback e re-apply, con ai_calls integralmente conservata.
ai_hash_sql="select count(*) || ':' || md5(coalesce(string_agg(md5(to_jsonb(c)::text), ',' order by c.id), '')) from public.ai_calls c;"
ai_before=$($PSQL -c "$ai_hash_sql")
$PSQL -f supabase/rollback/20261225143000_caps_atomici_down.sql >/dev/null
gone=$($PSQL -c "select to_regclass('public.boutique_cap_reservations') is null
                   and to_regclass('public.ai_calls') is not null;")
[ "$gone" = t ] || { echo "FAIL rollback" >&2; exit 1; }
[ "$($PSQL -c "$ai_hash_sql")" = "$ai_before" ] || { echo "FAIL rollback ha modificato ai_calls" >&2; exit 1; }
$PSQL -f supabase/migrations/20261225143000_caps_atomici.sql >/dev/null
[ "$($PSQL -c "$ai_hash_sql")" = "$ai_before" ] || { echo "FAIL re-apply ha modificato ai_calls" >&2; exit 1; }
echo "PASS rollback + re-apply, ai_calls conservata"
echo "ALL CAPS PG PASS"
