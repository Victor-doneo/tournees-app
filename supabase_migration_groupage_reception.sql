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

-- Les opérateurs peuvent lire les groupages, scanner (lire + ajouter) et envoyer les photos de réception ; seul l'admin modifie/supprime.
drop policy if exists groupages_operator_read on public.groupages;
create policy groupages_operator_read on public.groupages for select to authenticated using (public.my_active_role() = 'operator');
drop policy if exists grs_operator_read on public.groupage_reception_scans;
create policy grs_operator_read on public.groupage_reception_scans for select to authenticated using (public.my_active_role() = 'operator');
drop policy if exists grs_operator_insert on public.groupage_reception_scans;
create policy grs_operator_insert on public.groupage_reception_scans for insert to authenticated with check (public.my_active_role() = 'operator');
drop policy if exists cmr_photos_operator_reception_read on storage.objects;
create policy cmr_photos_operator_reception_read on storage.objects for select to authenticated using (bucket_id = 'cmr-photos' and name like 'reception/%' and public.my_active_role() = 'operator');
drop policy if exists cmr_photos_operator_reception_insert on storage.objects;
create policy cmr_photos_operator_reception_insert on storage.objects for insert to authenticated with check (bucket_id = 'cmr-photos' and name like 'reception/%' and public.my_active_role() = 'operator');

alter table public.groupage_reception_scans add column if not exists photo_paths text[] not null default '{}';
update public.groupage_reception_scans set photo_paths = array[photo_path] where photo_path is not null and photo_paths = '{}';
