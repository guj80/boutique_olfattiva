-- Registro chiamate IA e indici trigram per confronto catalogo.
-- VERSIONATA nel repo il 19 dic 2026, NON ancora applicata al database:
-- il codice tollera l'assenza di ai_calls (ledger dichiarato in risposta)
-- e la ricerca candidati funziona con ilike sull'ancora.
-- Da applicare in SQL Editor / supabase db push con verifica prima/dopo.

create extension if not exists pg_trgm;

create table if not exists public.ai_calls (
  id bigint generated always as identity primary key,
  user_id uuid,
  kind text not null,
  provider text not null,
  model text not null,
  latency_ms integer,
  ok boolean not null default false,
  error text,
  created_at timestamptz not null default now()
);

alter table public.ai_calls enable row level security;
drop policy if exists "ai_calls_solo_autenticati" on public.ai_calls;
create policy "ai_calls_solo_autenticati" on public.ai_calls
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists ai_calls_created_at_idx on public.ai_calls (created_at desc);
create index if not exists ai_calls_kind_idx on public.ai_calls (kind, created_at desc);

do $$
begin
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
