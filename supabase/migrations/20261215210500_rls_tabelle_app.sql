-- ============================================================================
-- RLS SU TUTTE LE TABELLE DELL'APP — BOUTIQUE OLFATTIVA
-- Registra nel repo la correzione applicata a mano nel SQL Editor
-- il 15 dicembre 2026 dopo l'avviso critico Supabase
-- (rls_disabled_in_public): senza RLS, chiunque avesse URL del progetto
-- e chiave anonima poteva leggere, modificare e cancellare i dati.
--
-- Idempotente e tollerante alle tabelle assenti: puo' essere rieseguita
-- senza danni e non fallisce se una tabella non esiste in quell'ambiente
-- (es. public.flaconi, citata nel codice ma inesistente nel database).
-- ============================================================================

do $$
declare
  t text;
begin
  -- Dati personali / di lavoro: solo utente autenticato
  foreach t in array array['profumi', 'indossi', 'profumi_staging', 'ultranicchia_import']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('drop policy if exists %I on public.%I', t || '_solo_autenticati', t);
      -- nomi policy gia' in produzione per staging/import
      if t = 'profumi_staging' then
        execute 'drop policy if exists "staging_solo_autenticati" on public.profumi_staging';
        execute 'create policy "staging_solo_autenticati" on public.profumi_staging
                   for all to authenticated using (true) with check (true)';
      elsif t = 'ultranicchia_import' then
        execute 'drop policy if exists "import_solo_autenticati" on public.ultranicchia_import';
        execute 'create policy "import_solo_autenticati" on public.ultranicchia_import
                   for all to authenticated using (true) with check (true)';
      else
        execute format(
          'create policy %I on public.%I for all to authenticated using (true) with check (true)',
          t || '_solo_autenticati', t);
      end if;
    end if;
  end loop;

  -- Catalogo perfumes: sola lettura pubblica
  if to_regclass('public.perfumes') is not null then
    execute 'alter table public.perfumes enable row level security';
    execute 'drop policy if exists "perfumes_lettura_catalogo" on public.perfumes';
    execute 'create policy "perfumes_lettura_catalogo" on public.perfumes
               for select to anon, authenticated using (true)';
  end if;
end $$;
