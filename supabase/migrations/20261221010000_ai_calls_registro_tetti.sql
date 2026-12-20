-- Fase 1 Boutique: registro costi completo. NON applicata.
-- Prerequisito: verificare se ai_calls esiste gia (migrazione 20261219160000
-- versionata, policy using(true) da NON applicare cosi com'e).
create extension if not exists pg_trgm;
create table if not exists public.ai_calls (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  scan_id uuid,
  kind text not null,
  role text not null check (role in ('primario','arbitro','groq_ripiego','estrazione','altro')),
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
  state_before text check (state_before in ('forte','plausibile','nessuno')),
  state_after text check (state_after in ('forte','plausibile','nessuno')),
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
-- Proprietario-solo. Il backend service_role bypassa RLS: il controllo
-- proprietario lato server resta obbligatorio prima di ogni chiamata.
create policy "ai_calls_proprietario" on public.ai_calls
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke all on public.ai_calls from anon;
create index if not exists ai_calls_user_created_idx on public.ai_calls (user_id, created_at desc);
create index if not exists ai_calls_scan_idx on public.ai_calls (scan_id);
-- Verifica post-applicazione: policy deve mostrare auth.uid() = user_id,
-- mai using(true). Tetti applicativi controllati PRIMA della chiamata
-- leggendo count/sum(estimated_cost) di giorno e mese da questa tabella.
create index if not exists ai_calls_user_created_idx on public.ai_calls (user_id, created_at desc);
do $$ begin
  if to_regclass('public.ultranicchia_import') is not null then
    execute 'create index if not exists ultranicchia_brand_trgm_idx on public.ultranicchia_import using gin (brand gin_trgm_ops)';
    execute 'create index if not exists ultranicchia_nome_trgm_idx on public.ultranicchia_import using gin (nome gin_trgm_ops)';
  end if;
  if to_regclass('public.perfumes') is not null then
    execute 'create index if not exists perfumes_brand_trgm_idx on public.perfumes using gin (brand gin_trgm_ops)';
    execute 'create index if not exists perfumes_name_trgm_idx on public.perfumes using gin (name gin_trgm_ops)';
  end if;
  if to_regclass('public.profumi') is not null then
    execute 'create index if not exists profumi_brand_trgm_idx on public.profumi using gin (brand gin_trgm_ops)';
    execute 'create index if not exists profumi_nome_trgm_idx on public.profumi using gin (nome gin_trgm_ops)';
  end if;
end $$;
