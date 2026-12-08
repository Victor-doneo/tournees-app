-- Total du stock par jour (REP + LIV + LIT + CAR + SLD + RET + KAS) à partir des relevés REFLEX, HORS « Planifié »
-- (Planifié = ligne LIV ou REP dont l'emplacement est une tournée de référence : nom ou alias, emplacement entier ou l'un de ses mots).
-- Utilisé par le Dashboard (indicateur + évolution quotidienne).
create or replace function public.stock_totaux(p_from date, p_to date)
returns table (jour date, stock bigint) language plpgsql stable security definer set search_path = public as $$
declare cles text[];
begin
  if auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then raise exception 'Accès refusé'; end if;
  select coalesce(array_agg(distinct k), '{}') into cles from (
    select upper(regexp_replace(name, '\s+', '', 'g')) as k from public.tours_references
    union
    select upper(a) from public.tours_references r, unnest(regexp_split_to_array(coalesce(r.urbantz_alias, ''), '[,;\s]+')) a where a <> ''
  ) x where k <> '';
  return query
    select s.jour, coalesce(sum(coalesce(s.quantite, 1)), 0)::bigint
    from public.stock_snapshots s
    where s.jour between p_from and p_to
      and upper(coalesce(s.extra->>'qualite', '')) in ('REP', 'LIV', 'LIT', 'CAR', 'SLD', 'RET', 'KAS')
      and not (
        upper(coalesce(s.extra->>'qualite', '')) in ('LIV', 'REP')
        and coalesce(trim(s.emplacement), '') <> ''
        and (upper(regexp_replace(s.emplacement, '\s+', '', 'g')) = any (cles)
             or regexp_split_to_array(upper(s.emplacement), '[^A-Z0-9]+') && cles)
      )
    group by s.jour order by s.jour;
end $$;
revoke all on function public.stock_totaux(date, date) from public;
grant execute on function public.stock_totaux(date, date) to authenticated;
