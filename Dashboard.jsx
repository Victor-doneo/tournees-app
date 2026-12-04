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
  const [recep, setRecep] = useState({ attendus: 0, recus: 0, groupages: 0, completes: 0, ok: true }) // réception du jour (suivi des groupages)
  const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

  useEffect(() => {
    fetchData()
    const interval = setInterval(fetchData, 30000)
    return () => clearInterval(interval)
  }, [])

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

      // tours already fetched above

      // Réception du jour : un groupage complété (heures de présentation et de fin de déchargement saisies) compte colis attendus − manquants
      try {
        const jour = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
        const { data: gs, error: ge } = await supabase.from('groupages').select('id, colis_attendus, manquants_nb, heure_presentation, fin_dechargement').or(`date_chargement.eq.${jour},date_heures.eq.${jour}`)
        if (ge) throw ge
        const liste = gs || []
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

  const pct = stats.total_parcels > 0
    ? Math.round((stats.scanned_parcels / stats.total_parcels) * 100)
    : 0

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
          <div className="card-header" style={{ padding: '16px 22px' }}>
            <div>
              <div className="card-title">Indicateurs du jour</div>
              <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1, textTransform: 'capitalize' }}>{today}</div>
            </div>
          </div>
          <div style={{ padding: 22, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}>
            <Indic label="Tournées à préparer" icon={<Truck size={18} color="var(--accent)" />} value={stats.total_tours}
              sub={`${stats.completed_tours} terminée${stats.completed_tours > 1 ? 's' : ''} · ${stats.in_progress_tours} en cours`} />
            <Indic label="Colis à préparer" icon={<Package size={18} color="var(--accent)" />} value={(stats.total_parcels || 0).toLocaleString('fr-FR')}
              sub="d'après les PDF importés" />
            <Indic label="Colis reçus" icon={<Package size={18} color="var(--accent)" />} value={recep.ok ? recep.recus.toLocaleString('fr-FR') : '—'}
              sub={recep.ok ? `sur ${(stats.total_parcels || 0).toLocaleString('fr-FR')} à préparer · ${recep.completes}/${recep.groupages} groupage${recep.groupages > 1 ? 's' : ''} complété${recep.completes > 1 ? 's' : ''}` : 'données indisponibles'} />
            <Indic label="Colis contrôlés" icon={<Package size={18} color="var(--green)" />} value={(stats.scanned_parcels || 0).toLocaleString('fr-FR')}
              sub={`sur ${(stats.total_parcels || 0).toLocaleString('fr-FR')} à préparer`} />
            <Indic label="Avancement réception" icon={<CheckCircle size={18} color="var(--accent)" />} value={`${stats.total_parcels > 0 ? Math.round((recep.recus / stats.total_parcels) * 100) : 0} %`}
              progress={stats.total_parcels > 0 ? recep.recus / stats.total_parcels : 0} sub="colis reçus / colis à préparer" />
            <Indic label="Avancement contrôle" icon={<CheckCircle size={18} color="var(--green)" />} value={`${pct} %`}
              progress={pct / 100} color="var(--green)" sub="colis contrôlés / colis à préparer" />
            <Indic label="Anomalies" icon={<AlertTriangle size={18} color="var(--orange)" />} value={(stats.anomalies_wrong_tour || 0) + (stats.anomalies_unknown || 0)}
              alert={(stats.anomalies_wrong_tour + stats.anomalies_unknown) > 0}
              sub={`${stats.anomalies_wrong_tour || 0} mauvaise tournée · ${stats.anomalies_unknown || 0} inconnus`} />
          </div>
        </div>
        <DashboardStats />
      </div>
    </>
  )
}
