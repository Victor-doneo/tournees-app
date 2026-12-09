-- Recherche colis : plus rapide (index + un seul accès aux scans par ligne) et complète
-- (une ligne par tournée où le colis est passé, y compris les tournées connues seulement par les scans).
create extension if not exists pg_trgm;
create index if not exists parcels_barcode_trgm_idx on public.parcels using gin (barcode gin_trgm_ops);
create index if not exists scan_events_barcode_trgm_idx on public.scan_events using gin (barcode_scanned gin_trgm_ops);
create index if not exists scan_events_barcode_tour_idx on public.scan_events (barcode_scanned, tour_id, scanned_at desc);
create index if not exists parcels_tour_idx on public.parcels (tour_id);

create or replace function public.search_parcel(p_barcode text)
returns table(barcode text, tour_name text, reference_name text, delivery_date date, excluded boolean, last_scan_result text, last_scan_at timestamptz, last_scan_by text, wrong_tour_name text, scan_count bigint, was_missing boolean)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null or coalesce(public.current_user_role(), '') not in ('admin', 'operator', 'partner') then raise exception 'Accès refusé'; end if;
  return query
  with m as (
    select p.barcode, p.tour_id, p.excluded from public.parcels p where p.barcode ilike '%' || p_barcode || '%'
    union all
    select x.barcode_scanned, x.tour_id, false from (
      select distinct se.barcode_scanned, se.tour_id from public.scan_events se
      where se.barcode_scanned ilike '%' || p_barcode || '%' and se.tour_id is not null
    ) x
    where not exists (select 1 from public.parcels p2 where p2.barcode = x.barcode_scanned and p2.tour_id = x.tour_id)
  )
  select m.barcode, t.name, tr.name, dd.delivery_date, m.excluded,
         s.last_res, s.last_at, u.full_name, w.name, coalesce(s.n, 0),
         (not coalesce(s.ok, false) and coalesce(t.archived, false))
  from m
  join public.tours t on t.id = m.tour_id
  left join public.tours_references tr on tr.id = t.reference_id
  left join public.delivery_dates dd on dd.id = t.delivery_date_id
  left join lateral (
    select count(*) as n,
           (array_agg(se.result_type::text order by se.scanned_at desc))[1] as last_res,
           max(se.scanned_at) as last_at,
           (array_agg(se.user_id order by se.scanned_at desc))[1] as last_user,
           bool_or(se.result_type::text in ('ok', 'already_scanned')) as ok
    from public.scan_events se where se.barcode_scanned = m.barcode and se.tour_id = m.tour_id
  ) s on true
  left join public.users u on u.id = s.last_user
  left join lateral (
    select tr2.name from public.scan_events se
    join public.tours t2 on t2.id = se.tour_id
    left join public.tours_references tr2 on tr2.id = t2.reference_id
    where se.barcode_scanned = m.barcode and se.result_type::text = 'wrong_tour'
    order by se.scanned_at desc limit 1
  ) w on true
  order by dd.delivery_date desc nulls last, t.name;
end $$;
grant execute on function public.search_parcel(text) to authenticated;

-- Recherche des étiquettes de retour et des demandes
create index if not exists return_labels_barcode_trgm_idx on public.return_labels using gin (barcode gin_trgm_ops);
create index if not exists demandes_bp_gin_idx on public.demandes using gin (bp);
