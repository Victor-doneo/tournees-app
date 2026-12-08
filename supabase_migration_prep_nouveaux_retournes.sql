-- Colis à préparer : séparer les NOUVEAUX colis (première préparation) des colis RETOURNÉS (déjà préparés dans une tournée d'un jour de livraison antérieur : livraison impossible puis nouvelle tentative).
-- Reprises exclues (excluded = true) ; les livraisons contre reprise restent comptées.
alter table public.dashboard_history add column if not exists colis_nouveaux integer;
alter table public.dashboard_history add column if not exists colis_retournes integer;

create index if not exists parcels_barcode_idx on public.parcels (barcode);

create or replace function public.prep_split(p_dates date[])
returns table (nouveaux bigint, retournes bigint) language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then raise exception 'Accès refusé'; end if;
  return query
  with cur as (
    select p.barcode, dd.delivery_date
    from public.parcels p
    join public.tours t on t.id = p.tour_id
    join public.delivery_dates dd on dd.id = t.delivery_date_id
    where dd.delivery_date = any (p_dates) and coalesce(p.excluded, false) = false
  )
  select count(*) filter (where not exists (
           select 1 from public.parcels q join public.tours t2 on t2.id = q.tour_id join public.delivery_dates d2 on d2.id = t2.delivery_date_id
           where q.barcode = cur.barcode and d2.delivery_date < cur.delivery_date and coalesce(q.excluded, false) = false))::bigint,
         count(*) filter (where exists (
           select 1 from public.parcels q join public.tours t2 on t2.id = q.tour_id join public.delivery_dates d2 on d2.id = t2.delivery_date_id
           where q.barcode = cur.barcode and d2.delivery_date < cur.delivery_date and coalesce(q.excluded, false) = false))::bigint
  from cur;
end $$;
revoke all on function public.prep_split(date[]) from public;
grant execute on function public.prep_split(date[]) to authenticated;

-- Instantané : ajoute la répartition nouveaux / retournés
create or replace function public.snapshot_dashboard(p_jour date default null)
returns void language plpgsql security definer set search_path = public as $$
declare j date := coalesce(p_jour, (now() at time zone 'Europe/Paris')::date);
        d date; t record; g record; s record;
begin
  if auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then raise exception 'Accès refusé'; end if;
  if extract(dow from j) = 0 then return; end if;
  d := case when extract(dow from j) = 6 then j + 2 else j + 1 end;
  select count(*) as n, count(*) filter (where status = 'completed') as term,
         coalesce(sum(total_parcels), 0) as prep, coalesce(sum(scanned_count), 0) as scan,
         coalesce(sum(wrong_tour_count), 0) as wrong, coalesce(sum(unknown_count), 0) as unk
    into t from public.tour_scan_summary where delivery_date = d;
  select count(*) as n, count(*) filter (where heure_presentation is not null and fin_dechargement is not null) as comp,
         coalesce(sum(greatest(0, coalesce(colis_attendus, 0) - coalesce(manquants_nb, 0))) filter (where heure_presentation is not null and fin_dechargement is not null), 0) as recus
    into g from public.groupages where coalesce(date_heures, date_chargement) = j;
  if t.n = 0 and g.n = 0 then return; end if;
  select * into s from public.prep_split(array[d]);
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

-- Reprise de l'historique existant (recalcule chaque jour déjà présent ; peut prendre quelques secondes)
do $$ declare x date; begin
  for x in select jour from public.dashboard_history order by jour loop perform public.snapshot_dashboard(x); end loop;
end $$;

select jour, colis_a_preparer, colis_nouveaux, colis_retournes from public.dashboard_history order by jour desc limit 12;
