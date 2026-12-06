-- 1) Diagnostic : tournées « sans fournisseur » (pas de référence, ou référence sans fournisseur)
select t.id, t.name as nom_tournee, dd.delivery_date, t.reference_id, r.name as reference, r.name_supplier
from public.tours t
join public.delivery_dates dd on dd.id = t.delivery_date_id
left join public.tours_references r on r.id = t.reference_id
where dd.delivery_date >= current_date - 45 and coalesce(trim(r.name_supplier), '') = ''
order by dd.delivery_date desc, t.name;

-- 2) Référence(s) dont le nom ressemble à TKL5 (espaces / casse ignorés)
select id, name, name_supplier, urbantz_alias from public.tours_references where upper(replace(name, ' ', '')) like '%TKL5%';

-- 3) Correctif : rattache les tournées sans référence à la référence de même nom (sans espaces ni casse)
update public.tours t set reference_id = r.id
from public.tours_references r
where t.reference_id is null and upper(replace(t.name, ' ', '')) = upper(replace(r.name, ' ', ''))
returning t.id, t.name, r.name as reference;
