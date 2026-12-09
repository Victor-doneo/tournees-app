-- Extraction « spot » du stock : demandée à la main depuis l'onglet Stock, remplacée à chaque nouvelle demande,
-- supprimée le soir par le relevé officiel. Tables séparées : elle ne touche ni l'historique ni les indicateurs.
create table if not exists public.stock_spot (
  id          int primary key default 1 check (id = 1),
  demandee_at timestamptz,
  releve_at   timestamptz,
  lignes      integer not null default 0
);
create table if not exists public.stock_spot_snapshots (
  id          bigint generated always as identity primary key,
  reference   text,
  designation text,
  quantite    numeric,
  emplacement text,
  extra       jsonb
);
alter table public.stock_spot enable row level security;
alter table public.stock_spot_snapshots enable row level security;
drop policy if exists "stock_spot_admin" on public.stock_spot;
create policy "stock_spot_admin" on public.stock_spot for all using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
drop policy if exists "stock_spot_snapshots_admin" on public.stock_spot_snapshots;
create policy "stock_spot_snapshots_admin" on public.stock_spot_snapshots for all using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');
insert into public.stock_spot (id) values (1) on conflict do nothing;
