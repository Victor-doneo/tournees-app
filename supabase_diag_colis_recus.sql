-- Colis reçus : ce que contient l'historique vs ce que disent les groupages (2 au 4 décembre)
select h.jour, h.colis_recus as historique, h.groupages as grp_hist, h.groupages_completes as comp_hist, h.updated_at
from public.dashboard_history h where h.jour between '2026-11-30' and '2026-12-05' order by h.jour;

select coalesce(date_heures, date_chargement) as jour_retenu, date_chargement, date_heures,
       groupage, colis_attendus, manquants_nb, heure_presentation, fin_dechargement,
       (heure_presentation is not null and fin_dechargement is not null) as complet
from public.groupages
where date_chargement between '2026-11-30' and '2026-12-05' or date_heures between '2026-11-30' and '2026-12-05'
order by coalesce(date_heures, date_chargement), groupage;
