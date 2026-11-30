-- Groupages : champs de saisie pour la déclaration (plomb, camion plombé) + suivi des deux parties (REFLEX, Kizeo).
-- Les statuts : a_faire | demande | en_cours | fait | erreur
alter table public.groupages
  add column if not exists numero_plomb text,
  add column if not exists plomb_identique boolean,
  add column if not exists camion_plombe boolean,
  add column if not exists manquants_nb integer,
  add column if not exists manquants_bp text[],
  add column if not exists decl_demandee_at timestamptz,
  add column if not exists decl_demandee_par uuid,
  add column if not exists decl_reflex_statut text not null default 'a_faire',
  add column if not exists decl_reflex_detail text,
  add column if not exists decl_reflex_at timestamptz,
  add column if not exists decl_kizeo_statut text not null default 'a_faire',
  add column if not exists decl_kizeo_detail text,
  add column if not exists decl_kizeo_at timestamptz;
