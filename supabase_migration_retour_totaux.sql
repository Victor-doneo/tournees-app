-- Colis en retour par jour d'après les relevés de stock REFLEX : RTC1 et RTX1
-- (comptés quand la qualité OU l'emplacement de la ligne vaut RTC1 / RTX1)
create or replace function public.retour_totaux(p_from date, p_to date)
returns table (jour date, rtc1 bigint, rtx1 bigint) language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then raise exception 'Accès refusé'; end if;
  return query
    select s.jour,
      coalesce(sum(coalesce(s.quantite, 1)) filter (where upper(trim(coalesce(s.extra->>'qualite', ''))) = 'RTC1' or upper(trim(coalesce(s.emplacement, ''))) = 'RTC1'), 0)::bigint,
      coalesce(sum(coalesce(s.quantite, 1)) filter (where upper(trim(coalesce(s.extra->>'qualite', ''))) = 'RTX1' or upper(trim(coalesce(s.emplacement, ''))) = 'RTX1'), 0)::bigint
    from public.stock_snapshots s
    where s.jour between p_from and p_to
    group by s.jour order by s.jour;
end $$;
revoke all on function public.retour_totaux(date, date) from public;
grant execute on function public.retour_totaux(date, date) to authenticated;

select * from public.retour_totaux(current_date - 30, current_date);
