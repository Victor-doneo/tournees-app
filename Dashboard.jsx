import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { Truck, Package, AlertTriangle, CheckCircle, Clock } from 'lucide-react'
import DashboardStats from './DashboardStats'

function Indic({ label, value, sub, icon, progress, color = 'var(--accent)', alert }) {
  return (
    <div style={{ background: 'var(--gray-50, #f9fafb)', border: '1px solid var(--gray-100, #f3f4f6)', borderRadius: 12, padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span className="stat-label">{label}</span>{icon}
      </div>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, lineHeight: 1.1, marginTop: 6, color: alert ? 'var(--red)' : 'var(--gray-800)' }}>{value}</div>
      {progress != null && (
        <div style={{ height: 6, background: 'var(--gray-200, #e5e7eb)', borderRadius: 999, marginTop: 8, overflow: 'hidden' }} role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%`, height: '100%', background: color, borderRadius: 999 }} />
        </div>
      )}
      {sub && <div className="stat-sub" style={{ lineHeight: 1.35 }}>{sub}</div>}
    </div>
  )
}

export default function Dashboard() {
  const [stats, setStats] = useState(null)
  const [recentTours, setRecentTours] = useState([])
  const [loading, setLoading] = useState(true)
  const [nextDate, setNextDate] = useState('')
  const [selDate, setSelDate] = useState('') // '' = en direct ; sinon jour de préparation choisi (lu dans l'historique)
  const [histRow, setHistRow] = useState(null)
  const [split, setSplit] = useState(null) // { nouveaux, retournes } des colis à préparer en direct
  const [stockJ, setStockJ] = useState(null) // { jour, total } : stock REFLEX (REP+LIV+LIT+CAR+SLD+RET+KAS) du jour choisi, ou dernier relevé en direct
  const [histErr, setHistErr] = useState('')
  const [recep, setRecep] = useState({ attendus: 0, recus: 0, groupages: 0, completes: 0, ok: true }) // réception du jour (suivi des groupages)
  const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

  useEffect(() => {
    fetchData()
    const interval = setInterval(fetchData, 30000)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    if (!selDate) { setHistRow(null); setHistErr(''); return }
    let annule = false
    ;(async () => {
      setHistErr('')
      const { data, error } = await supabase.from('dashboard_history').select('*').eq('jour', selDate).maybeSingle()
      if (annule) return
      if (error) { setHistErr(`${error.message} (migration supabase_migration_dashboard_history.sql lancée ?)`); setHistRow(null) } else setHistRow(data || null)
    })()
    return () => { annule = true }
  }, [selDate])

  useEffect(() => {
    let stop = false
    ;(async () => {
      const fin = selDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
      const debut = selDate || new Date(Date.parse(fin + 'T12:00:00Z') - 10 * 86400000).toISOString().slice(0, 10)
      const { data, error } = await supabase.rpc('stock_totaux', { p_from: debut, p_to: fin })
      if (stop) return
      const last = !error && data && data.length ? data[data.length - 1] : null
      setStockJ(last ? { jour: last.jour, total: Number(last.stock) } : null)
    })().catch(() => { if (!stop) setStockJ(null) })
    return () => { stop = true }
  }, [selDate])

  async function fetchData() {
    try {
      const { data: tours, error } = await supabase
        .from('tour_scan_summary')
        .select('*')
        .or('archived.is.false,archived.is.null')
        .order('delivery_date', { ascending: true })
      if (error) console.error('Dashboard error:', error)

      // Calculer les stats depuis les tournées non archivées
      const allTours = tours || []
      const total_parcels = allTours.reduce((s, t) => s + (t.total_parcels || 0), 0)
      const scanned_parcels = allTours.reduce((s, t) => s + (t.scanned_count || 0), 0)
      const anomalies_wrong_tour = allTours.reduce((s, t) => s + (t.wrong_tour_count || 0), 0)
      const anomalies_unknown = allTours.reduce((s, t) => s + (t.unknown_count || 0), 0)
      const completed_tours = allTours.filter(t => t.status === 'completed').length
      const in_progress_tours = allTours.filter(t => t.status === 'in_progress').length
      const pending_tours = allTours.filter(t => t.status === 'pending').length

      const dashboard = {
        total_tours: allTours.length,
        completed_tours,
        in_progress_tours,
        pending_tours,
        total_parcels,
        scanned_parcels,
        anomalies_wrong_tour,
        anomalies_unknown,
      }

      // Prochaine date disponible
      const nextD = allTours[0]?.delivery_date
      if (nextD) setNextDate(nextD)

      const tomorrowDate = nextD

      // Colis à préparer : nouveaux (première préparation) / retournés (déjà préparés un jour antérieur)
      try {
        const jours = [...new Set(allTours.map(t => t.delivery_date).filter(Boolean))]
        const { data: sp, error: se } = jours.length ? await supabase.rpc('prep_split', { p_dates: jours }) : { data: null, error: null }
        setSplit(!se && sp && sp[0] ? { nouveaux: Number(sp[0].nouveaux), retournes: Number(sp[0].retournes) } : null)
      } catch { setSplit(null) }

      // tours already fetched above

      // Réception du jour : un groupage complété (heures de présentation et de fin de déchargement saisies) compte colis attendus − manquants
      try {
        const jour = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
        const { data: gs, error: ge } = await supabase.from('groupages').select('id, colis_attendus, manquants_nb, heure_presentation, fin_dechargement, date_chargement, date_heures').or(`date_chargement.eq.${jour},date_heures.eq.${jour}`)
        if (ge) throw ge
        const liste = (gs || []).filter(g => (g.date_heures || g.date_chargement) === jour) // un groupage ne compte qu'un jour : celui de ses heures, à défaut son chargement
        const completes = liste.filter(g => g.heure_presentation && g.fin_dechargement)
        setRecep({
          ok: true, groupages: liste.length, completes: completes.length,
          attendus: liste.reduce((n, g) => n + (Number(g.colis_attendus) || 0), 0),
          recus: completes.reduce((n, g) => n + Math.max(0, (Number(g.colis_attendus) || 0) - (Number(g.manquants_nb) || 0)), 0),
        })
      } catch (e) { console.error('Dashboard réception :', e); setRecep(r => ({ ...r, ok: false })) }

      setStats(dashboard)
      setRecentTours(allTours)
    } catch (e) {
      console.error('Dashboard error:', e)
    } finally {
      setLoading(false)
    }
  }

  if (loading) return (
    <div className="loading-center" style={{ height: '100%' }}>
      <div className="spinner dark" />
      <span>Chargement...</span>
    </div>
  )

  // Valeurs affichées : en direct, ou instantané enregistré du jour choisi
  const hist = !!selDate
  const v = hist
    ? (histRow ? { tours: histRow.tournees, term: histRow.tournees_terminees, enCours: null, prep: histRow.colis_a_preparer, recus: histRow.colis_recus, comp: histRow.groupages_completes, grp: histRow.groupages, scan: histRow.colis_controles, wrong: histRow.anomalies_mauvaise_tournee, unk: histRow.anomalies_inconnus, ok: true } : null)
    : { tours: stats.total_tours, term: stats.completed_tours, enCours: stats.in_progress_tours, prep: stats.total_parcels || 0, recus: recep.recus, comp: recep.completes, grp: recep.groupages, scan: stats.scanned_parcels || 0, wrong: stats.anomalies_wrong_tour || 0, unk: stats.anomalies_unknown || 0, ok: recep.ok }
  const pct = v && v.prep > 0 ? Math.round((v.scan / v.prep) * 100) : 0
  const jourFr = d => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <>
      <div className="page-header">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="page-title">Dashboard - Logistique</h2>
            <p className="page-subtitle" style={{ textTransform: 'capitalize' }}>Préparation du {nextDate ? new Date(nextDate + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : '...'}</p>
          </div>
        </div>
      </div>

      <div className="page-body">
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-header" style={{ padding: '16px 22px', flexWrap: 'wrap' }}>
            <div>
              <div className="card-title">Indicateurs du jour</div>
              <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1, textTransform: 'capitalize' }}>{hist ? `${jourFr(selDate)} · jour de préparation` : `${today} · en direct`}</div>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input type="date" className="form-input" style={{ width: 'auto' }} value={selDate} onChange={e => setSelDate(e.target.value)} aria-label="Date des indicateurs" />
              {hist && <button type="button" className="btn btn-sm btn-secondary" onClick={() => setSelDate('')}>En direct</button>}
            </div>
          </div>
          {histErr && <div style={{ padding: '12px 22px', fontSize: 13, color: 'var(--red, #b91c1c)' }}>{histErr}</div>}
          {!v ? (
            <div style={{ padding: 28, textAlign: 'center', color: 'var(--gray-400)', fontSize: 13 }}>Aucun instantané enregistré pour ce jour.</div>
          ) : (
            <div style={{ padding: 22, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}>
              <Indic label="Tournées à préparer" icon={<Truck size={18} color="var(--accent)" />} value={v.tours}
                sub={v.enCours == null ? `${v.term} terminée${v.term > 1 ? 's' : ''}` : `${v.term} terminée${v.term > 1 ? 's' : ''} · ${v.enCours} en cours`} />
              <Indic label="Colis à préparer" icon={<Package size={18} color="var(--accent)" />} value={(v.prep || 0).toLocaleString('fr-FR')}
                sub={(() => { const sp = hist ? (histRow && histRow.colis_nouveaux != null ? { nouveaux: histRow.colis_nouveaux, retournes: histRow.colis_retournes } : null) : split; return sp ? `dont ${Number(sp.nouveaux).toLocaleString('fr-FR')} nouveaux · ${Number(sp.retournes).toLocaleString('fr-FR')} retournés` : "d'après les PDF importés" })()} />
              <Indic label="Colis reçus" icon={<Package size={18} color="var(--accent)" />} value={v.ok ? (v.recus || 0).toLocaleString('fr-FR') : '—'}
                sub={v.ok ? `${v.comp}/${v.grp} groupage${v.grp > 1 ? 's' : ''} complété${v.comp > 1 ? 's' : ''} (attendus − manquants)` : 'données indisponibles'} />
              <Indic label="Stock" icon={<Package size={18} color="var(--accent)" />} value={stockJ ? stockJ.total.toLocaleString('fr-FR') : '—'}
                sub={stockJ ? `REP + LIV + LIT + CAR + SLD + RET + KAS hors planifié · relevé du ${stockJ.jour.split('-').reverse().slice(0, 2).join('/')}` : 'aucun relevé de stock'} />
              <Indic label="Colis contrôlés" icon={<Package size={18} color="var(--green)" />} value={(v.scan || 0).toLocaleString('fr-FR')} sub={`sur ${(v.prep || 0).toLocaleString('fr-FR')} à préparer`} />
              <Indic label="Avancement contrôle" icon={<CheckCircle size={18} color="var(--green)" />} value={`${pct} %`} progress={pct / 100} color="var(--green)" sub="colis contrôlés / colis à préparer" />
              <Indic label="Anomalies" icon={<AlertTriangle size={18} color="var(--orange)" />} value={(v.wrong || 0) + (v.unk || 0)} alert={(v.wrong || 0) + (v.unk || 0) > 0}
                sub={`${v.wrong || 0} mauvaise tournée · ${v.unk || 0} inconnus`} />
            </div>
          )}
        </div>
        <DashboardStats />
      </div>
    </>
  )
}
