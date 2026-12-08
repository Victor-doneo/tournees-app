-- Aperçu (lecture seule) : lignes vides qui seraient complétées, avec la ligne source
select g.groupage, g.date_chargement as ligne_vide_chargement, s.date_chargement as source_chargement,
       coalesce(s.date_heures, s.date_chargement) as date_reception, s.heure_presentation, s.fin_dechargement, g.colis_attendus, g.manquants_nb
from public.groupages g
join lateral (select s.* from public.groupages s
  where s.groupage = g.groupage and s.id <> g.id and s.heure_presentation is not null and s.fin_dechargement is not null
    and abs(s.date_chargement - g.date_chargement) <= 10
  order by abs(s.date_chargement - g.date_chargement), s.date_chargement limit 1) s on true
where g.heure_presentation is null and g.fin_dechargement is null and g.date_heures is null
order by g.date_chargement desc, g.groupage;
