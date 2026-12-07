-- Déclencheur du relevé de stock : enregistré quand le mail de fin de journée est envoyé (validation du contrôle).
create table if not exists public.stock_triggers (
  jour    date primary key,
  sent_at timestamptz not null default now()
);
alter table public.stock_triggers enable row level security;
drop policy if exists "stock_triggers_write" on public.stock_triggers;
create policy "stock_triggers_write" on public.stock_triggers for all to authenticated using (true) with check (true);
