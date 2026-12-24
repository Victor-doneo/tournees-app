-- Mode réception d'un groupage : scan des BP (13 chiffres), tournée de destination ou « à mettre en stock », réserve + photo.
create table if not exists public.groupage_reception_scans (
  id uuid primary key default gen_random_uuid(),
  groupage_id uuid not null references public.groupages(id) on delete cascade,
  barcode text not null,
  statut text not null check (statut in ('tournee', 'stock')),
  tour_name text,
  delivery_date date,
  reserve text check (reserve in ('Produit abîmé', 'Emballage abîmé')),
  photo_path text,
  scanned_by uuid,
  scanned_at timestamptz not null default now(),
  unique (groupage_id, barcode)
);
create index if not exists groupage_reception_scans_g on public.groupage_reception_scans (groupage_id);
alter table public.groupage_reception_scans enable row level security;
drop policy if exists grs_admin on public.groupage_reception_scans;
create policy grs_admin on public.groupage_reception_scans for all to authenticated
  using (public.my_active_role() = 'admin') with check (public.my_active_role() = 'admin');
