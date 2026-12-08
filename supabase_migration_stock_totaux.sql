-- Total du stock par jour (REP + LIV + LIT + CAR + SLD + RET + KAS) à partir des relevés REFLEX : utilisé par le Dashboard (indicateur + évolution quotidienne)
create or replace function public.stock_totaux(p_from date, p_to date)
returns table (jour date, stock bigint) language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then raise exception 'Accès refusé'; end if;
  return query
    select s.jour, coalesce(sum(coalesce(s.quantite, 1)), 0)::bigint
    from public.stock_snapshots s
    where s.jour between p_from and p_to and upper(coalesce(s.extra->>'qualite', '')) in ('REP', 'LIV', 'LIT', 'CAR', 'SLD', 'RET', 'KAS')
    group by s.jour order by s.jour;
end $$;
revoke all on function public.stock_totaux(date, date) from public;
grant execute on function public.stock_totaux(date, date) to authenticated;
