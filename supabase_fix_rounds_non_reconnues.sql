-- Rattache aux tournées de référence (nom ou alias Urbantz) les colis à retourner dont la tournée est « non reconnue »
with refs as (
  select name as code, upper(name) as k from public.tours_references
  union
  select r.name, upper(a) from public.tours_references r, unnest(regexp_split_to_array(coalesce(r.urbantz_alias, ''), '[,;\s]+')) a where a <> ''
), cand as (
  select distinct on (l.id) l.id, r.code
  from public.return_labels l
  join refs r on position(r.k in upper(regexp_replace(l.round_name, '^TA830camion', '', 'i'))) > 0
   and substr(upper(regexp_replace(l.round_name, '^TA830camion', '', 'i')) || ' ', position(r.k in upper(regexp_replace(l.round_name, '^TA830camion', '', 'i'))) + length(r.k), 1) !~ '[0-9]'
  where l.tour_code is null and l.round_name is not null and l.task_date >= '2026-11-16'
  order by l.id, length(r.k) desc
)
update public.return_labels l set tour_code = c.code from cand c where c.id = l.id
returning l.round_name, l.task_date, l.tour_code;

-- Ce qui reste non reconnu (si une ligne apparaît ici, le nom Urbantz ne correspond à aucune référence ni alias)
select round_name, task_date, count(*) from public.return_labels where tour_code is null and round_name is not null and task_date >= '2026-11-16' group by 1, 2;
select name, urbantz_alias from public.tours_references where upper(name) like 'AD78%' or upper(name) like 'AD06%' or upper(coalesce(urbantz_alias,'')) like '%SO04%';
