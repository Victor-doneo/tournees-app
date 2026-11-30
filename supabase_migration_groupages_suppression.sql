-- Suppression d'un groupage : réservée à UN SEUL compte (remplacer TON_EMAIL par l'adresse de connexion à Superflash).
-- Les autres droits des administrateurs (lecture, ajout, modification) sont inchangés.
create or replace function public.can_delete_groupages() returns boolean
language sql stable security definer set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = lower('TON_EMAIL') and public.my_active_role() = 'admin'
$$;
grant execute on function public.can_delete_groupages() to authenticated;

drop policy if exists groupages_admin on public.groupages;
drop policy if exists groupages_select on public.groupages;
drop policy if exists groupages_insert on public.groupages;
drop policy if exists groupages_update on public.groupages;
drop policy if exists groupages_delete on public.groupages;
create policy groupages_select on public.groupages for select to authenticated using (public.my_active_role() = 'admin');
create policy groupages_insert on public.groupages for insert to authenticated with check (public.my_active_role() = 'admin');
create policy groupages_update on public.groupages for update to authenticated using (public.my_active_role() = 'admin') with check (public.my_active_role() = 'admin');
create policy groupages_delete on public.groupages for delete to authenticated using (public.can_delete_groupages());
