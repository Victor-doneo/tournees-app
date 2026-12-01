-- Nom sous lequel Urbantz désigne une tournée de référence (ex. Urbantz « SO04 » = application « AD06 »)
-- Plusieurs alias possibles, séparés par des virgules.
alter table public.tours_references add column if not exists urbantz_alias text;
update public.tours_references set urbantz_alias = 'SO04' where name = 'AD06';
