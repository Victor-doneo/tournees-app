-- Dashboard logistique : durée du contrôle par jour (premier et dernier scan) sur une période. Réservé aux administrateurs.
create or replace function public.stats_controle(p_from date, p_to date)
returns table (jour date, premier timestamptz, dernier timestamptz, nb_scans bigint, nb_colis bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(public.current_user_role(), '') <> 'admin' then raise exception 'Accès refusé'; end if;
  return query
    select (s.scanned_at at time zone 'Europe/Paris')::date as jour,
           min(s.scanned_at), max(s.scanned_at), count(*)::bigint, count(distinct s.barcode_scanned)::bigint
      from public.scan_events s
     where (s.scanned_at at time zone 'Europe/Paris')::date between p_from and p_to
     group by 1 order by 1;
end $$;
revoke all on function public.stats_controle(date, date) from public;
grant execute on function public.stats_controle(date, date) to authenticated;
