-- Le n° de réception n'est plus calculé (groupage + JJMM) : il sera récupéré dans REFLEX.
-- La colonne devient une colonne ordinaire, remplie par l'extraction REFLEX.
alter table public.groupages drop column if exists numero_reception;
alter table public.groupages add column numero_reception text;
