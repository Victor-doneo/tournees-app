-- Demande d'ETA Kizeo (formulaire « 1 - Demande d'ETA ») : état par groupage
alter table public.groupages add column if not exists eta_statut text;          -- null | demande | en_cours | fait | erreur
alter table public.groupages add column if not exists eta_detail text;
alter table public.groupages add column if not exists eta_demandee_at timestamptz; -- moment du clic
alter table public.groupages add column if not exists eta_at timestamptz;          -- dernier traitement
