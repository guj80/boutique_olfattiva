-- Coda privata segnalazioni errore al team Muse/RAE.
-- DA APPLICARE SOLO CON APPROVAZIONE ESATTA DI LUCA (schema DB).
-- Additiva: nuova tabella, nessuna modifica a dati esistenti.
-- Rollback: drop table public.segnalazioni_team;
create table if not exists public.segnalazioni_team (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  fingerprint text not null,
  tipo text not null check (tipo in ('nessun_candidato','candidato_sbagliato','link_rifiutato','errore_salvataggio','errore_app')),
  severita text not null check (severita in ('bassa','media','alta')),
  pagina text not null default '/scanner',
  azione text not null default '',
  query text not null default '',
  errore text not null default '',
  candidati jsonb not null default '[]'::jsonb,
  versione text not null default '',
  stato text not null default 'nuova' check (stato in ('nuova','in_triage','confermata','falso_positivo','risolta','ignorata')),
  created_at timestamptz not null default now()
);
alter table public.segnalazioni_team enable row level security;
revoke all on public.segnalazioni_team from anon;
-- Proprietario: inserisce e legge solo le proprie. Team legge via dashboard/SQL.
drop policy if exists "segnalazioni_proprie" on public.segnalazioni_team;
create policy "segnalazioni_proprie" on public.segnalazioni_team
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create index if not exists segnalazioni_user_created_idx
  on public.segnalazioni_team (user_id, created_at desc);
create index if not exists segnalazioni_fingerprint_idx
  on public.segnalazioni_team (fingerprint, created_at desc);
create index if not exists segnalazioni_stato_idx
  on public.segnalazioni_team (stato, created_at desc);
