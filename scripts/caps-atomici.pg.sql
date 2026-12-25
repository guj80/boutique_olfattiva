-- Test SQL caps atomici su Postgres EFFIMERO (mai DB reale).
-- Eseguito da scripts/caps-pg-test.sh dalla root repo.
\set ON_ERROR_STOP on

-- Stub Supabase: ruoli + auth.uid() da setting di sessione.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
grant usage on schema public to anon, authenticated;

-- Legacy: schema ai_calls ATTUALE esatto (20 colonne kind/scan_id),
-- con consumi finestra corrente e una riga sentinella completa.
create table public.ai_calls (
  id bigint generated always as identity primary key,
  user_id uuid,
  scan_id uuid,
  kind text not null,
  role text,
  reason text,
  provider text not null,
  model text not null,
  latency_ms integer,
  ok boolean not null default false,
  error text,
  input_tokens integer,
  output_tokens integer,
  tokens_available boolean not null default false,
  estimated_cost numeric(12,6),
  price_table_version text,
  state_before text,
  state_after text,
  user_choice text,
  created_at timestamptz not null default now()
);
alter table public.ai_calls enable row level security;
create policy ai_calls_proprietario on public.ai_calls
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on public.ai_calls from anon;
grant select, insert on public.ai_calls to authenticated;
grant usage, select on sequence public.ai_calls_id_seq to authenticated;
insert into public.ai_calls
  (user_id, scan_id, kind, role, reason, provider, model, latency_ms,
   ok, error, input_tokens, output_tokens, tokens_available,
   estimated_cost, price_table_version, state_before, state_after,
   user_choice)
values
  ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','identity-web-fallback','altro','sentinella','tavily','search',123,true,null,11,22,true,1.234567,'v-test','nessuno','plausibile','scelta'),
  ('11111111-1111-4111-8111-111111111111',null,'extract-page','altro',null,'tavily','extract',null,false,'errore',null,null,false,null,null,null,null,null),
  ('11111111-1111-4111-8111-111111111111',null,'enrich-search','altro',null,'tavily','search',null,false,null,null,null,false,null,null,null,null,null),
  ('11111111-1111-4111-8111-111111111111',null,'extract','estrazione',null,'gemini','m',null,false,null,null,null,false,null,null,null,null,null),
  ('11111111-1111-4111-8111-111111111111',null,'identity-photo','primario',null,'gemini','m',null,false,null,null,null,false,null,null,null,null,null),
  ('11111111-1111-4111-8111-111111111111',null,'identity-web-benchmark','altro',null,'tavily','search',null,false,null,null,null,false,null,null,null,null,null);
create temp table ai_calls_before as
select count(*) as n,
       md5(coalesce(string_agg(md5(to_jsonb(c)::text), ',' order by c.id), '')) as hash
from public.ai_calls c;

\i supabase/migrations/20261225143000_caps_atomici.sql
-- Riesecuzione idempotente: backfill non deve doppiare.
\i supabase/migrations/20261225143000_caps_atomici.sql

do $$
declare n_web int; n_ai int; w record;
begin
  select count(*) filter (where scope='web'), count(*) filter (where scope='ai')
    into n_web, n_ai from public.boutique_cap_reservations;
  assert n_web = 3 and n_ai = 2, format('backfill web=%s ai=%s attesi 3/2', n_web, n_ai);
  assert exists (
    select 1 from ai_calls_before b
    where b.n = (select count(*) from public.ai_calls)
      and b.hash = (select md5(coalesce(string_agg(md5(to_jsonb(c)::text), ',' order by c.id), ''))
                    from public.ai_calls c)
  ), 'righe ai_calls modificate o perse';
  assert (select array_agg(column_name::text order by column_name)
          from information_schema.columns
          where table_schema='public' and table_name='ai_calls')
       = array['created_at','error','estimated_cost','id','input_tokens','kind',
               'latency_ms','model','ok','output_tokens','price_table_version',
               'provider','reason','role','scan_id','state_after','state_before',
               'tokens_available','user_choice','user_id'],
    'colonne ai_calls modificate';
  assert (select count(*) from pg_policies
          where schemaname='public' and tablename='ai_calls'
            and policyname='ai_calls_proprietario'
            and qual like '%auth.uid()%user_id%') = 1,
    'policy proprietario ai_calls';
  assert not has_table_privilege('anon','public.ai_calls','select')
     and not has_table_privilege('anon','public.ai_calls','insert')
     and has_table_privilege('authenticated','public.ai_calls','select')
     and has_table_privilege('authenticated','public.ai_calls','insert'),
    'grant ai_calls';

  -- Finestra 01:00 Europe/Rome, prima/dopo, DST.
  select * into w from public.boutique_cap_window('2026-12-25 00:30 Europe/Rome'::timestamptz);
  assert w.bucket_date = '2026-12-24' and w.window_start = '2026-12-24 01:00 Europe/Rome'::timestamptz, 'pre-01:00';
  select * into w from public.boutique_cap_window('2026-12-25 01:00 Europe/Rome'::timestamptz);
  assert w.bucket_date = '2026-12-25', 'alle 01:00 nuova finestra';
  select * into w from public.boutique_cap_window('2026-03-29 12:00 Europe/Rome'::timestamptz);
  assert w.window_end - w.window_start = interval '23 hours', 'DST primavera 23h';
  select * into w from public.boutique_cap_window('2026-10-25 12:00 Europe/Rome'::timestamptz);
  assert w.window_end - w.window_start = interval '25 hours', 'DST autunno 25h';
  raise notice 'PASS backfill + finestra/DST';
end $$;

-- Riserve: scan cap, invalidi, non autenticato, complete proprio/altrui.
select set_config('test.uid','11111111-1111-4111-8111-111111111111',false);
do $$
declare r jsonb; rid uuid;
begin
  r := public.reserve_boutique_cap('web','22222222-2222-4222-8222-222222222222',1,'k','tavily');
  assert (r->>'ok')::boolean, 'prima riserva web';
  rid := (r->>'reservation_id')::uuid;
  r := public.reserve_boutique_cap('web','22222222-2222-4222-8222-222222222222',1,'k','tavily');
  assert not (r->>'ok')::boolean and r->>'reason_code'='scan_cap', 'scan cap';
  r := public.reserve_boutique_cap('bogus','22222222-2222-4222-8222-222222222222',1);
  assert not (r->>'ok')::boolean and r->>'reason_code'='invalid', 'scope invalido';
  assert public.complete_boutique_cap(rid), 'complete proprio';
  assert not public.complete_boutique_cap(rid), 'complete due volte';
  perform set_config('test.uid','99999999-9999-4999-8999-999999999999',false);
  assert not public.complete_boutique_cap(rid), 'complete altrui';
  perform set_config('test.uid','',false);
  r := public.reserve_boutique_cap('ai','22222222-2222-4222-8222-222222222222',1);
  assert not (r->>'ok')::boolean and r->>'reason_code'='unauthenticated', 'non autenticato';
  raise notice 'PASS scan/invalidi/complete/unauth';
end $$;

-- Tetto costo: estimated_cost legacy nella finestra.
update public.ai_calls set estimated_cost = 10
 where kind='extract';
select set_config('test.uid','11111111-1111-4111-8111-111111111111',false);
do $$
declare r jsonb;
begin
  r := public.reserve_boutique_cap('ai','33333333-3333-4333-8333-333333333333',1,'k','gemini',5,null);
  assert not (r->>'ok')::boolean and r->>'reason_code'='cost_day_cap', 'cost cap';
  raise notice 'PASS cost cap';
end $$;

-- Accesso diretto negato ad authenticated; RPC consentita; RLS ai_calls.
set role authenticated;
select set_config('test.uid','11111111-1111-4111-8111-111111111111',false);
do $$
declare r jsonb; denied boolean := false;
begin
  begin
    perform count(*) from public.boutique_cap_reservations;
  exception when insufficient_privilege then denied := true;
  end;
  assert denied, 'select diretto riserve deve essere negato';
  r := public.reserve_boutique_cap('ai','44444444-4444-4444-8444-444444444444',1,'k','gemini');
  assert (r->>'ok')::boolean, 'rpc da authenticated';
  insert into public.ai_calls (user_id,kind,provider,model)
    values ('11111111-1111-4111-8111-111111111111','extract','gemini','m');
  denied := false;
  begin
    insert into public.ai_calls (user_id,kind,provider,model)
      values ('99999999-9999-4999-8999-999999999999','extract','gemini','m');
  exception when insufficient_privilege then denied := true;
  end;
  assert denied, 'insert ai_calls altrui deve essere negato da RLS';
  raise notice 'PASS grant/RLS';
end $$;
reset role;
