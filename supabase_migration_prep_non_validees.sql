-- Références non validées des chargements REFLEX à icône violette (robot reflex-chargements.mjs), affichées dans Anomalies de préparation
create table if not exists public.reflex_prep_non_validees (
  id            bigint generated always as identity primary key,
  jour_livraison date not null,
  tour_code     text,
  chargement    text,
  reference     text not null,
  destinataire  text,
  releve_at     timestamptz not null default now()
);
create index if not exists reflex_prep_non_validees_jour_idx on public.reflex_prep_non_validees (jour_livraison);
create index if not exists reflex_prep_non_validees_ref_idx on public.reflex_prep_non_validees (reference);
alter table public.reflex_prep_non_validees enable row level security;
drop policy if exists "reflex_prep_non_validees_admin" on public.reflex_prep_non_validees;
create policy "reflex_prep_non_validees_admin" on public.reflex_prep_non_validees for select using (public.current_user_role() = 'admin');
