-- Bouton « MAJ Urbantz » (Colis non rapatriés) : demande de relecture immédiate d'un colis dans Urbantz.
-- Le serveur (droplet) relit les jours concernés et retire les colis dont le statut a changé (livrés).
alter table public.return_labels add column if not exists urbantz_recheck_at timestamptz;  -- demande en attente
alter table public.return_labels add column if not exists urbantz_checked_at timestamptz;  -- dernière relecture Urbantz

create or replace function public.request_urbantz_recheck(p_ids uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if coalesce(public.current_user_role(), '') not in ('admin', 'partner', 'carrier') then raise exception 'Accès refusé'; end if;
  if public.current_user_role() = 'partner' and not public.has_tour_tracking_access() then raise exception 'Accès refusé'; end if;
  update public.return_labels l set urbantz_recheck_at = now()
   where l.id = any (p_ids) and l.received_at is null
     and (public.current_user_role() <> 'carrier'
          or exists (select 1 from public.tours_references r where r.name = l.tour_code and r.name_supplier = any (public.my_suppliers())));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.request_urbantz_recheck(uuid[]) from public;
grant execute on function public.request_urbantz_recheck(uuid[]) to authenticated;
