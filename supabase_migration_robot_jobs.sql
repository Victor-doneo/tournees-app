-- File de tâches des robots du droplet : l'application (ou Claude) inscrit une demande, le droplet l'exécute et renvoie l'état et le journal.
-- Seules les tâches de la liste ci-dessous sont possibles (aucune commande libre).
create table if not exists public.robot_jobs (
  id          bigint generated always as identity primary key,
  job         text not null check (job in ('chargements', 'urbantz_prep', 'reflex_prep', 'prep_full')),
  jour        date not null,                       -- jour de livraison visé
  status      text not null default 'pending' check (status in ('pending', 'running', 'done', 'error')),
  log         text,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz
);
create index if not exists robot_jobs_status_idx on public.robot_jobs (status, created_at);
alter table public.robot_jobs enable row level security;
drop policy if exists "robot_jobs_admin_select" on public.robot_jobs;
create policy "robot_jobs_admin_select" on public.robot_jobs for select using (public.current_user_role() = 'admin');
drop policy if exists "robot_jobs_admin_insert" on public.robot_jobs;
create policy "robot_jobs_admin_insert" on public.robot_jobs for insert with check (public.current_user_role() = 'admin' and status = 'pending');
