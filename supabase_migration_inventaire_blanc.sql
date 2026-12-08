-- Historique des inventaires à blanc (onglet Contrôle > Stock > Inventaire)
create table if not exists public.inventaires_blancs (
  id              bigint generated always as identity primary key,
  created_at      timestamptz not null default now(),
  releve_jour     date,
  par             text,
  nb_emplacements integer,
  nb_scans        integer,
  ecarts          jsonb,
  scans           jsonb
);
alter table public.inventaires_blancs enable row level security;
drop policy if exists "inventaires_blancs_admin" on public.inventaires_blancs;
create policy "inventaires_blancs_admin" on public.inventaires_blancs for all using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
