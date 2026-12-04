-- Historique quotidien des indicateurs du Dashboard logistique : conservé même quand les tournées sont archivées (ou supprimées).
-- Une ligne par jour de livraison ; recalculée toutes les 15 min pendant la journée tant que les tournées du jour existent,
-- puis figée : si les tournées disparaissent, la dernière valeur est conservée.
create table if not exists public.dashboard_history (
  jour                       date primary key,
  tournees                   integer not null default 0,
  tournees_terminees         integer not null default 0,
  colis_a_preparer           integer not null default 0,   -- imports PDF
  colis_controles            integer not null default 0,   -- scans
  anomalies_mauvaise_tournee integer not null default 0,
  anomalies_inconnus         integer not null default 0,
  colis_recus                integer not null default 0,   -- groupages complétés : colis attendus - manquants
  groupages                  integer not null default 0,
  groupages_completes        integer not null default 0,
  updated_at                 timestamptz not null default now()
);
alter table public.dashboard_history enable row level security;
drop policy if exists "dashboard_history_admin_read" on public.dashboard_history;
create policy "dashboard_history_admin_read" on public.dashboard_history for select using (public.current_user_role() = 'admin');

create or replace function public.snapshot_dashboard(p_jour date default null)
returns void language plpgsql security definer set search_path = public as $$
declare j date := coalesce(p_jour, (now() at time zone 'Europe/Paris')::date); t record; g record;
begin
  -- appelée par pg_cron (pas d'utilisateur) ou par un administrateur
  if auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then raise exception 'Accès refusé'; end if;
  select count(*) as n, count(*) filter (where status = 'completed') as term,
         coalesce(sum(total_parcels), 0) as prep, coalesce(sum(scanned_count), 0) as scan,
         coalesce(sum(wrong_tour_count), 0) as wrong, coalesce(sum(unknown_count), 0) as unk
    into t from public.tour_scan_summary where delivery_date = j;
  select count(*) as n, count(*) filter (where heure_presentation is not null and fin_dechargement is not null) as comp,
         coalesce(sum(greatest(0, coalesce(colis_attendus, 0) - coalesce(manquants_nb, 0))) filter (where heure_presentation is not null and fin_dechargement is not null), 0) as recus
    into g from public.groupages where date_chargement = j or date_heures = j;
  if t.n = 0 and g.n = 0 then return; end if; -- rien à enregistrer : on garde l'existant
  insert into public.dashboard_history (jour, tournees, tournees_terminees, colis_a_preparer, colis_controles, anomalies_mauvaise_tournee, anomalies_inconnus, colis_recus, groupages, groupages_completes, updated_at)
  values (j, t.n, t.term, t.prep, t.scan, t.wrong, t.unk, g.recus, g.n, g.comp, now())
  on conflict (jour) do update set
    -- les chiffres des tournées ne sont mis à jour que s'il en reste (sinon on garde la dernière valeur connue)
    tournees = case when t.n > 0 then excluded.tournees else dashboard_history.tournees end,
    tournees_terminees = case when t.n > 0 then excluded.tournees_terminees else dashboard_history.tournees_terminees end,
    colis_a_preparer = case when t.n > 0 then excluded.colis_a_preparer else dashboard_history.colis_a_preparer end,
    colis_controles = case when t.n > 0 then excluded.colis_controles else dashboard_history.colis_controles end,
    anomalies_mauvaise_tournee = case when t.n > 0 then excluded.anomalies_mauvaise_tournee else dashboard_history.anomalies_mauvaise_tournee end,
    anomalies_inconnus = case when t.n > 0 then excluded.anomalies_inconnus else dashboard_history.anomalies_inconnus end,
    colis_recus = case when g.n > 0 then excluded.colis_recus else dashboard_history.colis_recus end,
    groupages = case when g.n > 0 then excluded.groupages else dashboard_history.groupages end,
    groupages_completes = case when g.n > 0 then excluded.groupages_completes else dashboard_history.groupages_completes end,
    updated_at = now();
end $$;
revoke all on function public.snapshot_dashboard(date) from public;
grant execute on function public.snapshot_dashboard(date) to authenticated;

-- Reprise de l'existant : un instantané pour chaque jour de livraison déjà présent
do $$ declare d date; begin
  for d in select distinct delivery_date from public.tour_scan_summary where delivery_date is not null loop perform public.snapshot_dashboard(d); end loop;
end $$;

-- Mise à jour automatique toutes les 15 min (UTC 4h-20h = jour de travail en heure de Paris), du lundi au samedi
select cron.unschedule(jobid) from cron.job where jobname = 'snapshot-dashboard';
select cron.schedule('snapshot-dashboard', '*/15 4-20 * * 1-6', $$select public.snapshot_dashboard()$$);
