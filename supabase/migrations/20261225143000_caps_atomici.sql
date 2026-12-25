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
-- Schema REALE verificato (preflight 25 dic 2026): ai_calls esiste gia'
-- con intent/session_id; NON esistono kind/scan_id/role/reason.
-- Questa migrazione NON crea ne' altera ai_calls, policy o grant:
-- se lo schema non e' quello reale si ferma (STOP) senza scrivere.
do $$
declare
  v_cols text[];
begin
  if to_regclass('public.ai_calls') is null then
    raise exception 'STOP caps: public.ai_calls assente (schema reale atteso intent/session_id)';
  end if;
  select array_agg(column_name order by column_name) into v_cols
  from information_schema.columns
  where table_schema='public' and table_name='ai_calls';
  if not (v_cols @> array['id','user_id','intent','session_id','created_at']) then
    raise exception 'STOP caps: ai_calls senza colonne reali id/user_id/intent/session_id/created_at: %', v_cols;
  end if;
  if v_cols && array['kind','scan_id','role','reason'] then
    raise exception 'STOP caps: ai_calls con colonne non reali kind/scan_id/role/reason: %', v_cols;
  end if;
end $$;

-- ------------------------------------------------------- tabella riserve
create table if not exists public.boutique_cap_reservations (
  id uuid primary key default gen_random_uuid(),
  -- null solo per righe legacy da backfill senza utente: contano nel
  -- globale, in nessun conteggio per-utente.
  user_id uuid,
  scope text not null check (scope in ('web', 'ai')),
  session_id uuid not null,
  bucket_date date not null,
  window_start timestamptz not null,
  window_end timestamptz not null,
  max_scan_calls integer not null check (max_scan_calls between 1 and 10),
  status text not null default 'reserved'
    check (status in ('reserved', 'completed')),
  intent text,
  provider text,
  source_ai_call_id text unique,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  check (window_end > window_start)
);
create index if not exists boutique_cap_res_scope_window_user_idx
  on public.boutique_cap_reservations (scope, window_start, user_id);
create index if not exists boutique_cap_res_user_session_idx
  on public.boutique_cap_reservations (user_id, session_id, scope);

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
  p_session_id uuid,
  p_max_scan_calls integer,
  p_intent text default null,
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
     or p_session_id is null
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
    count(*) filter (where r.user_id = v_uid and r.session_id = p_session_id),
    count(*) filter (where r.user_id = v_uid),
    count(*)
  into v_scan, v_user_day, v_global_day
  from public.boutique_cap_reservations r
  where r.scope = p_scope and r.window_start = v_start;

  -- Tetti costo opzionali: ai_calls reale non espone estimated_cost
  -- verificato, quindi un tetto costo configurato NON e' verificabile:
  -- blocco fail-closed invece di sommare una colonna inesistente.
  if p_scope = 'ai' and (p_day_cost_cap is not null or p_month_cost_cap is not null) then
    return jsonb_build_object('ok', false, 'reason_code', 'cost_unverifiable',
      'reason', 'Tetto costo non verificabile: chiamata bloccata.',
      'scan_calls', v_scan, 'day_calls', v_user_day,
      'global_day_calls', v_global_day, 'cap', v_cap,
      'window_start', v_start, 'window_end', v_end);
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
    (user_id, scope, session_id, bucket_date, window_start, window_end,
     max_scan_calls, intent, provider)
  values
    (v_uid, p_scope, p_session_id, v_bucket, v_start, v_end,
     p_max_scan_calls, left(p_intent, 80), left(p_provider, 80))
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
-- giorno della migrazione la quota ripartirebbe da zero. Riclassifica per intent
-- web (identity-web-fallback/extract-page/enrich-*/import-brand-*);
-- storico benchmark escluso come prima. Idempotente.
insert into public.boutique_cap_reservations
  (user_id, scope, session_id, bucket_date, window_start, window_end,
   max_scan_calls, status, intent, provider, source_ai_call_id,
   created_at, completed_at)
select
  c.user_id,
  case when c.intent in ('identity-web-fallback', 'extract-page',
                       'enrich-search', 'enrich-extract',
                       'import-brand-source-search')
       then 'web' else 'ai' end,
  -- session_id reale puo' non essere uuid: chiave deterministica per
  -- sessione (stessa sessione = stessa chiave), fallback sulla riga.
  md5(coalesce(nullif(btrim(c.session_id::text), ''), c.id::text))::uuid,
  w.bucket_date, w.window_start, w.window_end,
  10, 'completed', left(c.intent, 80), null, c.id::text,
  c.created_at, c.created_at
from public.ai_calls c
cross join public.boutique_cap_window(now()) w
where c.created_at >= w.window_start and c.created_at < w.window_end
  and coalesce(c.intent, '') <> 'identity-web-benchmark'
  and not exists (
    select 1 from public.boutique_cap_reservations r
    where r.source_ai_call_id = c.id::text);
