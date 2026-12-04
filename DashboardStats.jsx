import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { PackageCheck, ScanLine, MessageSquareReply } from 'lucide-react'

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

function Stat({ label, value, sub, icon }) {
  return (
    <div className="stat-card">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span className="stat-label">{label}</span>{icon}
      </div>
      <div className="stat-value" style={{ fontSize: 26 }}>{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

// Graphique en points (un point par jour, reliés par un trait fin) avec la moyenne globale en pointillés
function GraphJours({ titre, serie, moyenne, unite = 'par groupage' }) {
  const [hover, setHover] = useState(null)
  if (!serie.length) return <div style={{ padding: 16, color: 'var(--gray-400)', fontSize: 13 }}>Aucune donnée sur la période.</div>
  const W = 720, H = 250, L = 52, R = 14, T = 16, B = 32
  const max = Math.max(...serie.map(p => p.val), moyenne || 0) * 1.15 || 1
  const x = i => serie.length === 1 ? (L + W - R) / 2 : L + ((W - L - R) * i) / (serie.length - 1)
  const y = v => T + (H - T - B) * (1 - v / max)
  const fmt = v => v >= 5400 ? `${(v / 3600).toFixed(1).replace('.', ',')} h` : `${Math.round(v / 60)} min`
  const every = Math.max(1, Math.ceil(serie.length / 10))
  const line = serie.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.val).toFixed(1)}`).join(' ')
  const FONT = 'var(--font-body, inherit)'
  return (
    <div style={{ padding: '14px 20px 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 13, color: 'var(--gray-600)', marginBottom: 6 }}>
        <span style={{ fontWeight: 600, color: 'var(--gray-800)' }}>{titre}</span>
        <span><span style={{ display: 'inline-block', width: 18, borderTop: '2px dashed var(--red, #dc2626)', verticalAlign: 'middle', marginRight: 6 }} />Moyenne globale : <b style={{ color: 'var(--red, #dc2626)' }}>{dur(moyenne)}</b></span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block', fontFamily: FONT }} role="img" aria-label={`${titre}, avec la moyenne globale`}>
        {[0, 0.25, 0.5, 0.75, 1].map(k => { const v = k * max; return <g key={k}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--gray-200, #e5e7eb)" /><text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--gray-400, #9ca3af)">{fmt(v)}</text></g> })}
        {serie.length > 1 && <path d={line} fill="none" stroke="var(--accent, #2563eb)" strokeWidth="1.5" opacity="0.45" />}
        {moyenne != null && <line x1={L} x2={W - R} y1={y(moyenne)} y2={y(moyenne)} stroke="var(--red, #dc2626)" strokeWidth="1.75" strokeDasharray="6 4" />}
        {serie.map((p, i) => (
          <g key={p.jour} onMouseEnter={() => setHover(p)} onMouseLeave={() => setHover(null)} onClick={() => setHover(p)} style={{ cursor: 'pointer' }}>
            <circle cx={x(i)} cy={y(p.val)} r="14" fill="transparent" />
            <circle cx={x(i)} cy={y(p.val)} r={hover?.jour === p.jour ? 6 : 4.5} fill="var(--accent, #2563eb)" stroke="var(--white, #fff)" strokeWidth="1.5" />
            {i % every === 0 && <text x={x(i)} y={H - 10} textAnchor="middle" fontSize="11" fill="var(--gray-400, #9ca3af)">{fr(p.jour).slice(0, 5)}</text>}
          </g>
        ))}
      </svg>
      <div style={{ fontSize: 12, color: 'var(--gray-400)', minHeight: 18, marginTop: 4 }}>
        {hover ? <><b style={{ color: 'var(--gray-600)' }}>{fr(hover.jour)}</b> : {dur(hover.val)} {unite}{hover.detail ? ` · ${hover.detail}` : ''}{moyenne ? ` · ${hover.val > moyenne ? '+' : '−'}${dur(Math.abs(hover.val - moyenne))} vs moyenne globale` : ''}</> : 'Survolez ou touchez un point pour le détail.'}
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
    const serie = [...parJourListe.entries()].sort(([a], [b]) => a < b ? -1 : 1).map(([jour, e]) => ({ jour, val: e.s / e.n, detail: `${e.n} groupage${e.n > 1 ? 's' : ''}` }))
    return { serie, n: rows.length, jours: parJour.size, parGroupage: avg(rows.map(r => r.sec)), parJour: avg([...parJour.values()]), parColis: totColis ? totSec / totColis : null, nColis: totColis }
  }, [groupages, from, to])

  const ctrl = useMemo(() => {
    const j = (controle || []).map(r => ({ ...r, sec: (Date.parse(r.dernier) - Date.parse(r.premier)) / 1000 })).filter(r => r.nb_scans >= 2 && r.sec > 0)
    const colis = j.reduce((s, r) => s + Number(r.nb_colis), 0), sec = j.reduce((s, r) => s + r.sec, 0)
    return { jours: j.length, parJour: avg(j.map(r => r.sec)), parColis: colis ? sec / colis : null, colis, serie: j.map(r => ({ jour: r.jour, val: r.sec, detail: `${r.nb_colis} colis · de ${new Date(r.premier).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })} à ${new Date(r.dernier).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}` })) }
  }, [controle])

  const dem = useMemo(() => {
    const d = demandes.filter(x => x.assigned_to === 'doneo' && x.created_by_user?.role === 'partner')
    const traitees = d.filter(x => x.resolved_at && ['resolue', 'cloturee'].includes(x.status)).map(x => (Date.parse(x.resolved_at) - Date.parse(x.created_at)) / 1000).filter(s => s >= 0)
    return { total: d.length, traitees: traitees.length, moy: avg(traitees), med: median(traitees) }
  }, [demandes])

  const preset = n => { setFrom(addDays(today, -(n - 1))); setTo(today) }
  const Carte = ({ titre, icone, children }) => (
    <div className="card" style={{ marginBottom: 20, opacity: loading ? 0.6 : 1 }}>
      <div className="card-header"><span className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{icone}{titre}</span></div>
      {children}
    </div>
  )
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <label style={{ fontSize: 13 }}>Période du <input type="date" className="form-input" style={{ width: 'auto', display: 'inline-block' }} value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
        <label style={{ fontSize: 13 }}>au <input type="date" className="form-input" style={{ width: 'auto', display: 'inline-block' }} value={to} min={from} max={today} onChange={e => e.target.value && setTo(e.target.value)} /></label>
        {[7, 30, 90].map(n => <button key={n} type="button" className="btn btn-sm btn-secondary" onClick={() => preset(n)}>{n} j</button>)}
      </div>
      {Object.entries(err).map(([k, m]) => <div key={k} className="card" style={{ padding: 10, marginBottom: 8, fontSize: 13, color: 'var(--red, #b91c1c)' }}>Erreur ({k}) : {m}</div>)}

      <Carte titre="Déchargement" icone={<PackageCheck size={16} />}>
        <div className="stats-grid" style={{ margin: 0, padding: '16px 20px 0' }}>
          <Stat label="Par groupage" value={dur(dech.parGroupage)} sub={`${dech.n} groupage${dech.n > 1 ? 's' : ''} · fin de déchargement − présentation`} />
          <Stat label="Cumul moyen par jour" value={dur(dech.parJour)} sub={`sur ${dech.jours} jour${dech.jours > 1 ? 's' : ''} (somme des groupages du jour)`} />
          <Stat label="Par colis" value={dur(dech.parColis)} sub={`${dech.nColis} colis attendus`} />
        </div>
        <GraphJours titre="Temps moyen de déchargement par jour" serie={dech.serie} moyenne={dech.parGroupage} />
      </Carte>

      <Carte titre="Contrôle" icone={<ScanLine size={16} />}>
        <div className="stats-grid" style={{ margin: 0, padding: '16px 20px 0' }}>
          <Stat label="Durée moyenne par jour" value={dur(ctrl.parJour)} sub={`dernier scan − premier scan · ${ctrl.jours} jour${ctrl.jours > 1 ? 's' : ''}`} />
          <Stat label="Par colis" value={dur(ctrl.parColis)} sub={`${ctrl.colis} colis contrôlés`} />
        </div>
        <GraphJours titre="Durée du contrôle par jour" serie={ctrl.serie} moyenne={ctrl.parJour} unite="de contrôle" />
      </Carte>

      <Carte titre="Demandes DONEO faites par un partenaire" icone={<MessageSquareReply size={16} />}>
        <div className="stats-grid" style={{ margin: 0, padding: '16px 20px 20px' }}>
          <Stat label="Délai moyen de traitement" value={dur(dem.moy)} sub="de la création à la résolution" />
          <Stat label="Délai médian" value={dur(dem.med)} sub="la moitié des demandes est traitée plus vite" />
          <Stat label="Demandes traitées" value={`${dem.traitees} / ${dem.total}`} sub="résolues ou clôturées, sur les demandes de la période" />
        </div>
      </Carte>

      <p style={{ fontSize: 12, color: 'var(--gray-400)', margin: '0 0 20px' }}>
        Période du {fr(from)} au {fr(to)}. Le temps de contrôle inclut les pauses entre le premier et le dernier scan du jour ; les délais de traitement sont des temps écoulés (nuits et week-ends compris, annulées exclues).
      </p>
    </div>
  )
}
