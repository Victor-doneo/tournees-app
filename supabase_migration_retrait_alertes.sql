-- Bouton « Retirer des alertes » (Colis non rapatriés), réservé aux comptes listés dans super_users.
-- Le colis passe en statut « livre » (déjà exclu de la liste, du tableau de bord et des demandes de retard) avec la mention « Retiré manuellement ».
create table if not exists public.super_users (user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.super_users enable row level security;
drop policy if exists "super_users_self" on public.super_users;
create policy "super_users_self" on public.super_users for select using (user_id = auth.uid()); -- lecture de sa propre ligne ; aucune écriture possible depuis l'application

create or replace function public.is_super_user()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.super_users s join public.users u on u.id = s.user_id where s.user_id = auth.uid() and u.active is distinct from false)
$$;
revoke all on function public.is_super_user() from public;
grant execute on function public.is_super_user() to authenticated;

create or replace function public.retirer_colis_alertes(p_ids uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.is_super_user() then raise exception 'Accès refusé'; end if;
  update public.return_labels
     set reflex_recv_status = 'livre', reflex_recv_checked_at = now(),
         reflex_recv_line = 'Retiré manuellement des alertes (' || to_char(now() at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI') || ')'
   where id = any (p_ids) and received_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.retirer_colis_alertes(uuid[]) from public;
grant execute on function public.retirer_colis_alertes(uuid[]) to authenticated;

-- À FAIRE UNE FOIS : vous donner le droit (remplacez l'adresse par celle de votre compte Superflash)
-- insert into public.super_users (user_id) select id from public.users where lower(email) = lower('VOTRE_ADRESSE_EMAIL');
