-- Date de complétion des heures (présentation + fin de déchargement) : date utilisée pour REFLEX et Kizeo
alter table public.groupages add column if not exists date_heures date;
-- Lignes déjà saisies : on part de la date de chargement (à corriger à la main si besoin)
update public.groupages set date_heures = date_chargement
 where date_heures is null and heure_presentation is not null and fin_dechargement is not null;
