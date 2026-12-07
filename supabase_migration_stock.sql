-- Stock REFLEX : un relevé par jour (le soir, après l'envoi du mail de fin de journée), conservé pour suivre l'évolution.
create table if not exists public.stock_snapshots (
  id          bigint generated always as identity primary key,
  jour        date not null,
  reference   text,            -- n° d'article / BP
  designation text,
  quantite    numeric,
  emplacement text,
  extra       jsonb,           -- autres colonnes lues dans REFLEX
  created_at  timestamptz not null default now()
);
create index if not exists stock_snapshots_jour_idx on public.stock_snapshots (jour);
create table if not exists public.stock_runs (
  jour       date primary key,
  lignes     integer not null default 0,
  colonnes   text[],
  updated_at timestamptz not null default now()
);
alter table public.stock_snapshots enable row level security;
alter table public.stock_runs enable row level security;
drop policy if exists "stock_snapshots_admin_read" on public.stock_snapshots;
create policy "stock_snapshots_admin_read" on public.stock_snapshots for select using (public.current_user_role() = 'admin');
drop policy if exists "stock_runs_admin_read" on public.stock_runs;
create policy "stock_runs_admin_read" on public.stock_runs for select using (public.current_user_role() = 'admin');
