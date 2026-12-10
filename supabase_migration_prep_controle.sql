-- Contrôles des références non validées : réception REFLEX (robot reflex-prep-controle.mjs) et statut Urbantz
alter table public.reflex_prep_non_validees
  add column if not exists reflex_statut text,        -- receptionne / manquant / introuvable
  add column if not exists reflex_reception text,
  add column if not exists reflex_date text,
  add column if not exists reflex_controle_at timestamptz,
  add column if not exists urbantz_statut text,       -- DELIVERED / NOT_DELIVERED / … / absent
  add column if not exists urbantz_client text,
  add column if not exists urbantz_date text,
  add column if not exists urbantz_controle_at timestamptz;
alter table public.reflex_prep_non_validees add column if not exists urbantz_retour_date text;
