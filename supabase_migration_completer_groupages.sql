-- Lignes de groupage créées pour expliquer des manquants REFLEX : elles portent le même n° de groupage qu'une ligne déjà complétée
-- (autre date de chargement) mais n'ont ni heures ni date de réception. Cette fonction les complète avec la réception de la ligne
-- du même groupage (date + heure de présentation + fin de déchargement). Seules les lignes entièrement vides sont touchées.
create or replace function public.completer_groupages_manquants()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  with cible as (
    select g.id,
      (select s.id from public.groupages s
        where s.groupage = g.groupage and s.id <> g.id
          and s.heure_presentation is not null and s.fin_dechargement is not null
          and abs(s.date_chargement - g.date_chargement) <= 10          -- même groupage, réception proche (numéros réutilisés plus tard : ignorés)
        order by abs(s.date_chargement - g.date_chargement), s.date_chargement limit 1) as src
    from public.groupages g
    where g.heure_presentation is null and g.fin_dechargement is null and g.date_heures is null
  )
  update public.groupages g set
    heure_presentation = s.heure_presentation,
    fin_dechargement = s.fin_dechargement,
    date_heures = coalesce(s.date_heures, s.date_chargement),
    updated_at = now()
  from cible c join public.groupages s on s.id = c.src
  where g.id = c.id and c.src is not null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.completer_groupages_manquants() from public;
grant execute on function public.completer_groupages_manquants() to authenticated;

-- Passage tous les soirs à 20h30 UTC (21h30 ou 22h30 à Paris selon la saison)
create extension if not exists pg_cron;
select cron.unschedule('completer_groupages_manquants') where exists (select 1 from cron.job where jobname = 'completer_groupages_manquants');
select cron.schedule('completer_groupages_manquants', '30 20 * * *', $$select public.completer_groupages_manquants()$$);
