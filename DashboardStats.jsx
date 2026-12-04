import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { Clock, PackageCheck, ScanLine, MessageSquareReply } from 'lucide-react'

const parisDay = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d)
const addDays = (iso, n) => parisDay(new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5))
const fr = d => d.split('-').reverse().join('/')
const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null
const median = a => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2 }
// durée en secondes -> « 1 h 25 min » / « 42 s »
function dur(sec) {
  if (sec == null || !isFinite(sec)) return '—'
  const s = Math.round(sec)
  if (s < 90) return `${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  if (m < 48 * 60) return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
  return `${(m / 1440).toFixed(1).replace('.', ',')} j`
}
const secOfTime = t => { const [h, m, s] = String(t).split(':').map(Number); return h * 3600 + (m || 0) * 60 + (s || 0) }

async function fetchAll(build) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

function Tile({ icon, label, value, sub }) {
  return (
    <div className="card" style={{ padding: 14, flex: '1 1 min(100%, 210px)', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--gray-500)' }}>{icon}{label}</div>
      <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

function GraphDechargement({ serie, moyenne }) {
  const [hover, setHover] = useState(null)
  if (!serie.length) return <div className="card" style={{ padding: 16, marginTop: 12, color: 'var(--gray-500)', fontSize: 13 }}>Aucun déchargement sur la période.</div>
  const W = 720, H = 240, L = 46, R = 12, T = 14, B = 30
  const max = Math.max(...serie.map(p => p.moy), moyenne || 0) * 1.15 || 1
  const step = (W - L - R) / serie.length, bw = Math.min(36, step * 0.7)
  const y = v => T + (H - T - B) * (1 - v / max)
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(k => k * max)
  const fmt = v => v >= 5400 ? `${(v / 3600).toFixed(1).replace('.', ',')} h` : `${Math.round(v / 60)} min`
  const every = Math.max(1, Math.ceil(serie.length / 12))
  return (
    <div className="card" style={{ padding: 14, marginTop: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 13, marginBottom: 6 }}>
        <b>Temps moyen de déchargement par jour</b>
        <span style={{ color: 'var(--gray-500)' }}><span style={{ display: 'inline-block', width: 18, borderTop: '2px dashed #dc2626', verticalAlign: 'middle', marginRight: 6 }} />Moyenne globale : <b style={{ color: '#dc2626' }}>{dur(moyenne)}</b></span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Temps moyen de déchargement par jour, avec la moyenne globale">
        {ticks.map(v => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="currentColor" opacity="0.12" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="currentColor" opacity="0.6">{fmt(v)}</text></g>)}
        {serie.map((p, i) => {
          const x = L + step * i + (step - bw) / 2
          return (
            <g key={p.jour} onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)} onClick={() => setHover(p)}>
              <rect x={x} y={y(p.moy)} width={bw} height={Math.max(1, H - B - y(p.moy))} rx="3" fill="#2563eb" opacity={hover && hover.jour !== p.jour ? 0.45 : 0.9} />
              {i % every === 0 && <text x={x + bw / 2} y={H - 10} textAnchor="middle" fontSize="10.5" fill="currentColor" opacity="0.65">{fr(p.jour).slice(0, 5)}</text>}
            </g>
          )
        })}
        {moyenne != null && <line x1={L} x2={W - R} y1={y(moyenne)} y2={y(moyenne)} stroke="#dc2626" strokeWidth="2" strokeDasharray="6 4" />}
      </svg>
      <div style={{ fontSize: 12, color: 'var(--gray-500)', minHeight: 18, marginTop: 4 }}>
        {hover ? <><b>{fr(hover.jour)}</b> : {dur(hover.moy)} en moyenne par groupage ({hover.n} groupage{hover.n > 1 ? 's' : ''}){moyenne ? `, ${hover.moy > moyenne ? '+' : '−'}${dur(Math.abs(hover.moy - moyenne))} vs moyenne globale` : ''}</> : 'Survolez ou touchez une barre pour le détail.'}
      </div>
    </div>
  )
}

export default function DashboardStats() {
  const today = parisDay(new Date())
  const [from, setFrom] = useState(addDays(today, -29))
  const [to, setTo] = useState(today)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState({})
  const [groupages, setGroupages] = useState([])
  const [controle, setControle] = useState([])
  const [demandes, setDemandes] = useState([])

  useEffect(() => { load() }, [from, to])
  async function load() {
    setLoading(true); const e = {}
    try {
      setGroupages(await fetchAll(() => supabase.from('groupages').select('date_chargement, date_heures, heure_presentation, fin_dechargement, colis_attendus')
        .not('heure_presentation', 'is', null).not('fin_dechargement', 'is', null).gte('date_chargement', addDays(from, -3)).lte('date_chargement', to).order('id')))
    } catch (x) { e.groupages = x.message; setGroupages([]) }
    try {
      const { data, error } = await supabase.rpc('stats_controle', { p_from: from, p_to: to })
      if (error) throw error
      setControle(data || [])
    } catch (x) { e.controle = `${x.message} (migration supabase_migration_stats_controle.sql lancée ?)`; setControle([]) }
    try {
      setDemandes(await fetchAll(() => supabase.from('demandes').select('created_at, resolved_at, status, assigned_to, created_by_user:created_by(role)')
        .gte('created_at', `${from}T00:00:00`).lte('created_at', `${to}T23:59:59`).order('id')))
    } catch (x) { e.demandes = x.message; setDemandes([]) }
    setErr(e); setLoading(false)
  }

  const dech = useMemo(() => {
    const rows = groupages.map(g => ({ jour: g.date_heures || g.date_chargement, sec: secOfTime(g.fin_dechargement) - secOfTime(g.heure_presentation), colis: Number(g.colis_attendus) || 0 }))
      .filter(r => r.jour >= from && r.jour <= to && r.sec > 0 && r.sec < 16 * 3600)
    const parJour = new Map()
    for (const r of rows) parJour.set(r.jour, (parJour.get(r.jour) || 0) + r.sec)
    const avecColis = rows.filter(r => r.colis > 0)
    const totSec = avecColis.reduce((s, r) => s + r.sec, 0), totColis = avecColis.reduce((s, r) => s + r.colis, 0)
    const parJourListe = new Map()
    for (const r of rows) { const e = parJourListe.get(r.jour) || { s: 0, n: 0 }; e.s += r.sec; e.n++; parJourListe.set(r.jour, e) }
    const serie = [...parJourListe.entries()].sort(([a], [b]) => a < b ? -1 : 1).map(([jour, e]) => ({ jour, moy: e.s / e.n, n: e.n }))
    return { serie, n: rows.length, jours: parJour.size, parGroupage: avg(rows.map(r => r.sec)), parJour: avg([...parJour.values()]), parColis: totColis ? totSec / totColis : null, nColis: totColis }
  }, [groupages, from, to])

  const ctrl = useMemo(() => {
    const j = (controle || []).map(r => ({ ...r, sec: (Date.parse(r.dernier) - Date.parse(r.premier)) / 1000 })).filter(r => r.nb_scans >= 2 && r.sec > 0)
    const colis = j.reduce((s, r) => s + Number(r.nb_colis), 0), sec = j.reduce((s, r) => s + r.sec, 0)
    return { jours: j.length, parJour: avg(j.map(r => r.sec)), parColis: colis ? sec / colis : null, colis }
  }, [controle])

  const dem = useMemo(() => {
    const d = demandes.filter(x => x.assigned_to === 'doneo' && x.created_by_user?.role === 'partner')
    const traitees = d.filter(x => x.resolved_at && ['resolue', 'cloturee'].includes(x.status)).map(x => (Date.parse(x.resolved_at) - Date.parse(x.created_at)) / 1000).filter(s => s >= 0)
    return { total: d.length, traitees: traitees.length, moy: avg(traitees), med: median(traitees) }
  }, [demandes])

  const preset = n => { setFrom(addDays(today, -(n - 1))); setTo(today) }
  return (
    <div style={{ marginBottom: 24 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 16, marginRight: 8 }}>Temps de traitement</h3>
        <label style={{ fontSize: 13 }}>Du <input type="date" className="form-input" style={{ width: 'auto', display: 'inline-block' }} value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
        <label style={{ fontSize: 13 }}>au <input type="date" className="form-input" style={{ width: 'auto', display: 'inline-block' }} value={to} min={from} max={today} onChange={e => e.target.value && setTo(e.target.value)} /></label>
        {[7, 30, 90].map(n => <button key={n} type="button" className="btn btn-sm btn-secondary" onClick={() => preset(n)}>{n} j</button>)}
      </div>
      {Object.entries(err).map(([k, m]) => <div key={k} className="card" style={{ padding: 10, marginBottom: 8, fontSize: 13, color: 'var(--red, #b91c1c)' }}>Erreur ({k}) : {m}</div>)}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', opacity: loading ? 0.5 : 1 }}>
        <Tile icon={<PackageCheck size={14} />} label="Déchargement — par groupage" value={dur(dech.parGroupage)} sub={`${dech.n} groupage${dech.n > 1 ? 's' : ''} (fin de déchargement − présentation du camion)`} />
        <Tile icon={<PackageCheck size={14} />} label="Déchargement — cumul moyen par jour" value={dur(dech.parJour)} sub={`sur ${dech.jours} jour${dech.jours > 1 ? 's' : ''} (somme des groupages du jour)`} />
        <Tile icon={<PackageCheck size={14} />} label="Déchargement — par colis" value={dur(dech.parColis)} sub={`${dech.nColis} colis attendus au total`} />
        <Tile icon={<ScanLine size={14} />} label="Contrôle — par jour" value={dur(ctrl.parJour)} sub={`dernier scan − premier scan, sur ${ctrl.jours} jour${ctrl.jours > 1 ? 's' : ''}`} />
        <Tile icon={<ScanLine size={14} />} label="Contrôle — par colis" value={dur(ctrl.parColis)} sub={`${ctrl.colis} colis contrôlés au total`} />
        <Tile icon={<MessageSquareReply size={14} />} label="Demandes DONEO d'un partenaire" value={dur(dem.moy)} sub={`temps moyen de traitement · médiane ${dur(dem.med)} · ${dem.traitees} traitée${dem.traitees > 1 ? 's' : ''} sur ${dem.total}`} />
      </div>
      <GraphDechargement serie={dech.serie} moyenne={dech.parGroupage} />
      <p style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 8 }}>
        Période du {fr(from)} au {fr(to)}. Le temps de contrôle inclut les pauses entre le premier et le dernier scan du jour ; les demandes comptent du moment de la création à leur résolution (résolues ou clôturées, hors annulées).
      </p>
    </div>
  )
}
