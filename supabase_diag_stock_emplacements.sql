-- 1) Emplacements les plus fréquents du dernier relevé (LIV / REP), avec leur éventuelle tournée de référence reconnue (nom ou alias, espaces ignorés)
with dernier as (select max(jour) j from public.stock_snapshots),
refs as (
  select name as code, upper(replace(name, ' ', '')) as k from public.tours_references
  union
  select r.name, upper(replace(a, ' ', '')) from public.tours_references r, unnest(regexp_split_to_array(coalesce(r.urbantz_alias, ''), '[,;\s]+')) a where a <> ''
)
select s.emplacement, s.extra->>'qualite' as qualite, count(*) as nb, max(r.code) as tournee_reconnue
from public.stock_snapshots s
left join refs r on r.k = upper(replace(s.emplacement, ' ', ''))
where s.jour = (select j from dernier) and s.extra->>'qualite' in ('LIV', 'REP')
group by 1, 2 order by nb desc limit 60;

-- 2) Références et alias enregistrés
select name, name_supplier, urbantz_alias from public.tours_references order by name;
