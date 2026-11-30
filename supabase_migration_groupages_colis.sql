-- Nombre de colis attendu d'un groupage (colonne « Attendus » de la réception REFLEX)
alter table public.groupages add column if not exists colis_attendus integer;
