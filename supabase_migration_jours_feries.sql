-- Jour de préparation = dernier jour travaillé avant la livraison : le dimanche et les jours fériés sont sautés
-- (ex. livraison du 12/11 -> préparation du 10/11 car le 11/11 est férié ; livraison du lundi -> préparation du samedi).
create table if not exists public.jours_feries (jour date primary key, libelle text);
insert into public.jours_feries (jour, libelle) values
  ('2026-01-01','Jour de l''an'),('2026-04-06','Lundi de Pâques'),('2026-05-01','Fête du travail'),('2026-05-08','Victoire 1945'),
  ('2026-05-14','Ascension'),('2026-05-25','Lundi de Pentecôte'),('2026-07-14','Fête nationale'),('2026-08-15','Assomption'),
  ('2026-11-01','Toussaint'),('2026-11-11','Armistice'),('2026-12-25','Noël'),
  ('2027-01-01','Jour de l''an'),('2027-03-29','Lundi de Pâques'),('2027-05-01','Fête du travail'),('2027-05-06','Ascension'),
  ('2027-05-08','Victoire 1945'),('2027-05-17','Lundi de Pentecôte'),('2027-07-14','Fête nationale'),('2027-08-15','Assomption'),
  ('2027-11-01','Toussaint'),('2027-11-11','Armistice'),('2027-12-25','Noël')
on conflict (jour) do nothing;
alter table public.jours_feries enable row level security;
drop policy if exists "jours_feries_lecture" on public.jours_feries;
create policy "jours_feries_lecture" on public.jours_feries for select to authenticated using (true);

create or replace function public.jour_prepa(p_livraison date) returns date language plpgsql stable as $$
declare j date := p_livraison - 1;
begin
  while extract(dow from j) = 0 or exists (select 1 from public.jours_feries f where f.jour = j) loop j := j - 1; end loop;
  return j;
end $$;

create or replace function public.snapshot_dashboard(p_jour date default null)
returns void language plpgsql security definer set search_path = public as $$
declare j date := coalesce(p_jour, (now() at time zone 'Europe/Paris')::date);
        da date[]; t record; g record; s record;
begin
  if auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then raise exception 'Accès refusé'; end if;
  if extract(dow from j) = 0 or exists (select 1 from public.jours_feries f where f.jour = j) then return; end if;  -- pas de préparation ces jours-là
  select coalesce(array_agg(distinct dd.delivery_date), '{}') into da from public.delivery_dates dd where public.jour_prepa(dd.delivery_date) = j;
  select count(*) as n, count(*) filter (where status = 'completed') as term,
         coalesce(sum(total_parcels), 0) as prep, coalesce(sum(scanned_count), 0) as scan,
         coalesce(sum(wrong_tour_count), 0) as wrong, coalesce(sum(unknown_count), 0) as unk
    into t from public.tour_scan_summary where delivery_date = any (da);
  select count(*) as n, count(*) filter (where heure_presentation is not null and fin_dechargement is not null) as comp,
         coalesce(sum(greatest(0, coalesce(colis_attendus, 0) - coalesce(manquants_nb, 0))) filter (where heure_presentation is not null and fin_dechargement is not null), 0) as recus
    into g from public.groupages where coalesce(date_heures, date_chargement) = j;
  if t.n = 0 and g.n = 0 then return; end if;
  select null::bigint as nouveaux, null::bigint as retournes into s;
  if t.n > 0 then select * into s from public.prep_split(da); end if;
  insert into public.dashboard_history (jour, tournees, tournees_terminees, colis_a_preparer, colis_nouveaux, colis_retournes, colis_controles, anomalies_mauvaise_tournee, anomalies_inconnus, colis_recus, groupages, groupages_completes, updated_at)
  values (j, t.n, t.term, t.prep, s.nouveaux, s.retournes, t.scan, t.wrong, t.unk, g.recus, g.n, g.comp, now())
  on conflict (jour) do update set
    tournees = case when t.n > 0 then excluded.tournees else dashboard_history.tournees end,
    tournees_terminees = case when t.n > 0 then excluded.tournees_terminees else dashboard_history.tournees_terminees end,
    colis_a_preparer = case when t.n > 0 then excluded.colis_a_preparer else dashboard_history.colis_a_preparer end,
    colis_nouveaux = case when t.n > 0 then excluded.colis_nouveaux else dashboard_history.colis_nouveaux end,
    colis_retournes = case when t.n > 0 then excluded.colis_retournes else dashboard_history.colis_retournes end,
    colis_controles = case when t.n > 0 then excluded.colis_controles else dashboard_history.colis_controles end,
    anomalies_mauvaise_tournee = case when t.n > 0 then excluded.anomalies_mauvaise_tournee else dashboard_history.anomalies_mauvaise_tournee end,
    anomalies_inconnus = case when t.n > 0 then excluded.anomalies_inconnus else dashboard_history.anomalies_inconnus end,
    colis_recus = case when dashboard_history.recus_manuel then dashboard_history.colis_recus when g.n > 0 then excluded.colis_recus else dashboard_history.colis_recus end,
    groupages = case when dashboard_history.recus_manuel then dashboard_history.groupages when g.n > 0 then excluded.groupages else dashboard_history.groupages end,
    groupages_completes = case when dashboard_history.recus_manuel then dashboard_history.groupages_completes when g.n > 0 then excluded.groupages_completes else dashboard_history.groupages_completes end,
    updated_at = now();
end $$;
revoke all on function public.snapshot_dashboard(date) from public;
grant execute on function public.snapshot_dashboard(date) to authenticated;

-- Lignes d'historique posées un dimanche ou un jour férié (ancienne règle) : supprimées (sauf saisie manuelle), puis tout est recalculé depuis le 09/11
delete from public.dashboard_history h where not h.recus_manuel and (extract(dow from h.jour) = 0 or exists (select 1 from public.jours_feries f where f.jour = h.jour));
do $$ declare x date; begin
  for x in
    select jour from public.dashboard_history where jour >= '2026-11-09'
    union select public.jour_prepa(delivery_date) from public.delivery_dates where delivery_date >= '2026-11-10'
    order by 1
  loop perform public.snapshot_dashboard(x); end loop;
end $$;

select jour, tournees, colis_a_preparer, colis_nouveaux, colis_retournes, colis_recus, recus_manuel from public.dashboard_history where jour >= '2026-11-05' order by jour;
