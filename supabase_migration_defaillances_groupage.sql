-- Défaillances rattachées à un groupage (déclarées depuis « Suivi des groupages »)
alter table public.defaillances
  add column if not exists groupage text,
  add column if not exists groupage_date date;
create index if not exists defaillances_groupage_idx on public.defaillances (groupage, groupage_date);
