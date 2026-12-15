import { supabase } from './supabase'

// Lecture paginée (Supabase limite à 1000 lignes par requête)
async function toutLire(build) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error || !data) break
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
}

// Manquants au contrôle pour un jour de livraison, tournées archivées comprises :
// - tournée terminée : colis « Non réceptionné » (même définition que le rapport quotidien)
// - tournée en cours : colis sans scan de contrôle valide
export async function manquantsControle(jour) {
  const { data: tours } = await supabase.from('tours')
    .select('id, name, status, archived, tours_references(name), delivery_dates!inner(delivery_date)')
    .eq('delivery_dates.delivery_date', jour)
  const manq = []
  for (let i = 0; i < (tours || []).length; i += 20) {
    const lot = tours.slice(i, i + 20)
    const ids = lot.map(t => t.id)
    const parcels = await toutLire(() => supabase.from('parcels').select('id, barcode, tour_id, reception_status').in('tour_id', ids).eq('excluded', false).order('id'))
    const enCours = lot.filter(t => t.status !== 'completed').map(t => t.id)
    const scanned = new Set()
    if (enCours.length) {
      const sc = await toutLire(() => supabase.from('scan_events').select('id, tour_id, barcode_scanned').in('tour_id', enCours).in('result_type', ['ok', 'already_scanned']).order('id'))
      for (const x of sc) scanned.add(`${x.tour_id}|${x.barcode_scanned}`)
    }
    for (const p of parcels) {
      const t = lot.find(x => x.id === p.tour_id)
      const manquant = t.status === 'completed' ? p.reception_status === 'Non réceptionné' : !scanned.has(`${p.tour_id}|${p.barcode}`)
      if (manquant) manq.push({ barcode: p.barcode, tour_id: p.tour_id })
    }
  }
  return { tours: tours || [], manq }
}
