-- Colis reçus saisis à la main (journées anciennes, avant le suivi des groupages) : l'instantané automatique ne les écrase plus.
alter table public.dashboard_history add column if not exists recus_manuel boolean not null default false;

drop policy if exists "dashboard_history_admin_write" on public.dashboard_history;
create policy "dashboard_history_admin_write" on public.dashboard_history for all using (public.current_user_role() = 'admin') with check (public.current_user_role() = 'admin');

create or replace function public.snapshot_dashboard(p_jour date default null)
returns void language plpgsql security definer set search_path = public as $$
declare j date := coalesce(p_jour, (now() at time zone 'Europe/Paris')::date);
        d date; t record; g record;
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
  insert into public.dashboard_history (jour, tournees, tournees_terminees, colis_a_preparer, colis_controles, anomalies_mauvaise_tournee, anomalies_inconnus, colis_recus, groupages, groupages_completes, updated_at)
  values (j, t.n, t.term, t.prep, t.scan, t.wrong, t.unk, g.recus, g.n, g.comp, now())
  on conflict (jour) do update set
    tournees = case when t.n > 0 then excluded.tournees else dashboard_history.tournees end,
    tournees_terminees = case when t.n > 0 then excluded.tournees_terminees else dashboard_history.tournees_terminees end,
    colis_a_preparer = case when t.n > 0 then excluded.colis_a_preparer else dashboard_history.colis_a_preparer end,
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
