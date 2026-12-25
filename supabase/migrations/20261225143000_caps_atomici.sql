-- Caps atomici Boutique: riserva DB prima di ogni chiamata a consumo.
-- NON APPLICATA: versionata soltanto. Applicare a mano (SQL Editor o
-- supabase db push) DOPO le verifiche in docs/caps-atomici.md e PRIMA del
-- deploy del codice che chiama reserve_boutique_cap: senza questa
-- migrazione il nuovo codice blocca tutto (fail-closed, voluto).
-- Rieseguibile: oggetti if-not-exists / or-replace, backfill idempotente
-- su source_ai_call_id. Rieseguirla subito prima del deploy chiude il
-- buco di conteggio delle chiamate fatte dal vecchio codice nel frattempo.
--
-- Regole (autoritative qui, non nel client):
--   web = 100/giorno per utente E 100/giorno globali
--   ai  =  60/giorno per utente E  60/giorno globali
--   finestra: [01:00 Europe/Rome, 01:00 Europe/Rome del giorno dopo)
--   tetto per operazione (scan) per scope, dichiarato dal chiamante 1..10
-- La riserva conta subito e non viene mai rimborsata: chiamata fallita,
-- timeout o log mancante consumano comunque quota (il provider puo'
-- averla consumata; direzione sicura).
-- "web" = chiamate a consumo Tavily/Jina. I fetch diretti di pagine
-- dichiarate dall'utente (import-fetch, bottle-image) non passano di qui:
-- vedi limiti in docs/caps-atomici.md.

-- ---------------------------------------------------------------- ai_calls
-- Registro di audit post-chiamata (conteggi NON piu' da qui).
create table if not exists public.ai_calls (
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
alter table public.ai_calls add column if not exists scan_id uuid;
alter table public.ai_calls add column if not exists role text;
alter table public.ai_calls add column if not exists reason text;
alter table public.ai_calls add column if not exists input_tokens integer;
alter table public.ai_calls add column if not exists output_tokens integer;
alter table public.ai_calls add column if not exists tokens_available boolean not null default false;
alter table public.ai_calls add column if not exists estimated_cost numeric(12,6);
alter table public.ai_calls add column if not exists price_table_version text;
alter table public.ai_calls add column if not exists state_before text;
alter table public.ai_calls add column if not exists state_after text;
alter table public.ai_calls add column if not exists user_choice text;

alter table public.ai_calls enable row level security;
drop policy if exists "ai_calls_solo_autenticati" on public.ai_calls;
drop policy if exists "ai_calls_proprietario" on public.ai_calls;
create policy "ai_calls_proprietario" on public.ai_calls
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on public.ai_calls from anon;
grant select, insert on public.ai_calls to authenticated;
do $$ declare seq text := pg_get_serial_sequence('public.ai_calls', 'id');
begin
  if seq is not null then
    execute format('grant usage, select on sequence %s to authenticated', seq);
  end if;
end $$;
create index if not exists ai_calls_user_created_idx
  on public.ai_calls (user_id, created_at desc);
create index if not exists ai_calls_scan_idx on public.ai_calls (scan_id);

-- ------------------------------------------------------- tabella riserve
create table if not exists public.boutique_cap_reservations (
  id uuid primary key default gen_random_uuid(),
  -- null solo per righe legacy da backfill senza utente: contano nel
  -- globale, in nessun conteggio per-utente.
  user_id uuid,
  scope text not null check (scope in ('web', 'ai')),
  scan_id uuid not null,
  bucket_date date not null,
  window_start timestamptz not null,
  window_end timestamptz not null,
  max_scan_calls integer not null check (max_scan_calls between 1 and 10),
  status text not null default 'reserved'
    check (status in ('reserved', 'completed')),
  kind text,
  provider text,
  source_ai_call_id text unique,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check (window_end > window_start)
);
create index if not exists boutique_cap_res_scope_window_user_idx
  on public.boutique_cap_reservations (scope, window_start, user_id);
create index if not exists boutique_cap_res_user_scan_idx
  on public.boutique_cap_reservations (user_id, scan_id, scope);

-- Nessun accesso diretto: solo le due funzioni security definer sotto.
alter table public.boutique_cap_reservations enable row level security;
revoke all on public.boutique_cap_reservations from anon, authenticated;

comment on table public.boutique_cap_reservations is
  'Riserve atomiche caps Boutique (web 100/g, ai 60/g, utente+globale, reset 01:00 Europe/Rome). Scrittura solo via reserve_boutique_cap.';

-- ------------------------------------------------------------ finestra
-- bucket_date = data Europe/Rome dell'inizio finestra. Alle 00:30 locali
-- la finestra e' quella iniziata ieri alle 01:00. Le 01:00 esistono e
-- sono univoche anche nei giorni di cambio ora (salto 02->03, ritorno
-- 03->02), quindi niente ambiguita' DST.
create or replace function public.boutique_cap_window(p_at timestamptz)
returns table (bucket_date date, window_start timestamptz, window_end timestamptz)
language sql
stable
set search_path = ''
as $$
  select
    ((p_at at time zone 'Europe/Rome') - interval '1 hour')::date,
    ((((p_at at time zone 'Europe/Rome') - interval '1 hour')::date
        + time '01:00') at time zone 'Europe/Rome'),
    (((((p_at at time zone 'Europe/Rome') - interval '1 hour')::date + 1)
        + time '01:00') at time zone 'Europe/Rome')
$$;
revoke all on function public.boutique_cap_window(timestamptz)
  from public, anon, authenticated;

-- ------------------------------------------------------------- riserva
-- Unica porta: utente da auth.uid() (mai un parametro, non falsificabile),
-- caps costanti qui dentro (mai dal client/env). Advisory lock
-- transazionale per scope+finestra: serializza conteggio+inserimento tra
-- istanze e utenti, cosi' con quota residua 1 su 10 concorrenti passa
-- esattamente 1. Volume massimo 160 riserve/giorno: contesa irrilevante.
create or replace function public.reserve_boutique_cap(
  p_scope text,
  p_scan_id uuid,
  p_max_scan_calls integer,
  p_kind text default null,
  p_provider text default null,
  p_day_cost_cap numeric default null,
  p_month_cost_cap numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_cap integer;
  v_bucket date;
  v_start timestamptz;
  v_end timestamptz;
  v_scan integer;
  v_user_day integer;
  v_global_day integer;
  v_id uuid;
  v_cost numeric;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason_code', 'unauthenticated',
      'reason', 'Sessione non valida: chiamata bloccata.');
  end if;
  if p_scope not in ('web', 'ai')
     or p_scan_id is null
     or p_max_scan_calls is null
     or p_max_scan_calls < 1 or p_max_scan_calls > 10
     or (p_day_cost_cap is not null and p_day_cost_cap <= 0)
     or (p_month_cost_cap is not null and p_month_cost_cap <= 0) then
    return jsonb_build_object('ok', false, 'reason_code', 'invalid',
      'reason', 'Richiesta di riserva non valida: chiamata bloccata.');
  end if;

  v_cap := case p_scope when 'web' then 100 else 60 end;
  select w.bucket_date, w.window_start, w.window_end
    into v_bucket, v_start, v_end
    from public.boutique_cap_window(now()) w;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'boutique-cap:' || p_scope || ':' || v_start::text, 0));

  select
    count(*) filter (where r.user_id = v_uid and r.scan_id = p_scan_id),
    count(*) filter (where r.user_id = v_uid),
    count(*)
  into v_scan, v_user_day, v_global_day
  from public.boutique_cap_reservations r
  where r.scope = p_scope and r.window_start = v_start;

  -- Tetti costo opzionali (solo ai): estimated_cost oggi sempre null
  -- (prezzi non verificati), quindi somma 0 finche' non esistono prezzi.
  if p_scope = 'ai' and p_day_cost_cap is not null then
    select coalesce(sum(c.estimated_cost), 0) into v_cost
    from public.ai_calls c
    where c.user_id = v_uid
      and c.created_at >= v_start and c.created_at < v_end;
    if v_cost >= p_day_cost_cap then
      return jsonb_build_object('ok', false, 'reason_code', 'cost_day_cap',
        'reason', 'Tetto costo giornaliero raggiunto.',
        'scan_calls', v_scan, 'day_calls', v_user_day,
        'global_day_calls', v_global_day, 'cap', v_cap,
        'window_start', v_start, 'window_end', v_end);
    end if;
  end if;
  if p_scope = 'ai' and p_month_cost_cap is not null then
    select coalesce(sum(c.estimated_cost), 0) into v_cost
    from public.ai_calls c
    where c.user_id = v_uid
      and c.created_at >= (date_trunc('month', v_bucket::timestamp)
                             at time zone 'Europe/Rome')
      and c.created_at < v_end;
    if v_cost >= p_month_cost_cap then
      return jsonb_build_object('ok', false, 'reason_code', 'cost_month_cap',
        'reason', 'Tetto costo mensile raggiunto.',
        'scan_calls', v_scan, 'day_calls', v_user_day,
        'global_day_calls', v_global_day, 'cap', v_cap,
        'window_start', v_start, 'window_end', v_end);
    end if;
  end if;

  if v_scan >= p_max_scan_calls then
    return jsonb_build_object('ok', false, 'reason_code', 'scan_cap',
      'reason', 'Tetto di chiamate per questa operazione raggiunto.',
      'scan_calls', v_scan, 'day_calls', v_user_day,
      'global_day_calls', v_global_day, 'cap', v_cap,
      'window_start', v_start, 'window_end', v_end);
  end if;
  if v_user_day >= v_cap then
    return jsonb_build_object('ok', false, 'reason_code', 'user_day_cap',
      'reason', 'Tetto giornaliero di chiamate raggiunto.',
      'scan_calls', v_scan, 'day_calls', v_user_day,
      'global_day_calls', v_global_day, 'cap', v_cap,
      'window_start', v_start, 'window_end', v_end);
  end if;
  if v_global_day >= v_cap then
    return jsonb_build_object('ok', false, 'reason_code', 'global_day_cap',
      'reason', 'Tetto giornaliero globale di chiamate raggiunto.',
      'scan_calls', v_scan, 'day_calls', v_user_day,
      'global_day_calls', v_global_day, 'cap', v_cap,
      'window_start', v_start, 'window_end', v_end);
  end if;

  insert into public.boutique_cap_reservations
    (user_id, scope, scan_id, bucket_date, window_start, window_end,
     max_scan_calls, kind, provider)
  values
    (v_uid, p_scope, p_scan_id, v_bucket, v_start, v_end,
     p_max_scan_calls, left(p_kind, 80), left(p_provider, 80))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'reservation_id', v_id,
    'scan_calls', v_scan, 'day_calls', v_user_day,
    'global_day_calls', v_global_day, 'cap', v_cap,
    'window_start', v_start, 'window_end', v_end);
end;
$$;
revoke all on function public.reserve_boutique_cap(
  text, uuid, integer, text, text, numeric, numeric)
  from public, anon;
grant execute on function public.reserve_boutique_cap(
  text, uuid, integer, text, text, numeric, numeric)
  to authenticated;

-- Chiusura audit della riserva dopo la chiamata. Non libera quota.
create or replace function public.complete_boutique_cap(p_reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_rows integer;
begin
  if v_uid is null or p_reservation_id is null then
    return false;
  end if;
  update public.boutique_cap_reservations
     set status = 'completed', completed_at = now()
   where id = p_reservation_id and user_id = v_uid
     and status = 'reserved';
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;
revoke all on function public.complete_boutique_cap(uuid) from public, anon;
grant execute on function public.complete_boutique_cap(uuid) to authenticated;

-- ------------------------------------------------------------- backfill
-- Finestra corrente gia' consumata dal vecchio codice: senza questo, il
-- giorno della migrazione la quota ripartirebbe da zero. Riclassifica
-- Tavily/Jina come web (il vecchio codice li contava quasi tutti come ai);
-- storico benchmark escluso come prima. Idempotente.
insert into public.boutique_cap_reservations
  (user_id, scope, scan_id, bucket_date, window_start, window_end,
   max_scan_calls, status, kind, provider, source_ai_call_id,
   created_at, completed_at)
select
  c.user_id,
  case when c.provider in ('tavily', 'jina')
         or c.kind in ('identity-web-fallback', 'extract-page',
                       'enrich-search', 'enrich-extract',
                       'import-brand-source-search')
       then 'web' else 'ai' end,
  coalesce(c.scan_id, md5(c.id::text)::uuid),
  w.bucket_date, w.window_start, w.window_end,
  10, 'completed', left(c.kind, 80), left(c.provider, 80), c.id::text,
  c.created_at, c.created_at
from public.ai_calls c
cross join public.boutique_cap_window(now()) w
where c.created_at >= w.window_start and c.created_at < w.window_end
  and c.kind <> 'identity-web-benchmark'
  and not exists (
    select 1 from public.boutique_cap_reservations r
    where r.source_ai_call_id = c.id::text);
