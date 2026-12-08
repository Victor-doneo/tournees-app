import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'
import { PackageCheck, ScanLine, MessageSquareReply, History } from 'lucide-react'

// Surveille la largeur d'un élément. ResizeObserver n'existe pas sur les anciens navigateurs (PDA Android / Chrome < 64) : repli sur l'événement resize
function surveiller(el, maj) {
  maj()
  if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(maj); ro.observe(el); return () => ro.disconnect() }
  window.addEventListener('resize', maj); const t = setTimeout(maj, 300)
  return () => { window.removeEventListener('resize', maj); clearTimeout(t) }
}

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

// Heure « murale » de Paris en millisecondes (pour compter des plages horaires locales)
const wallParis = ms => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
}
// Temps écoulé en secondes entre deux instants, hors fermeture (20h30 → 5h30, heure de Paris)
const OUVERTURE = [5.5 * 3600e3, 20.5 * 3600e3]
function secOuvrees(debut, fin) {
  const a = wallParis(debut), b = wallParis(fin)
  if (!(b > a)) return 0
  let tot = 0
  for (let d = Math.floor(a / 864e5); d <= Math.floor(b / 864e5); d++) {
    const o = d * 864e5 + OUVERTURE[0], c = d * 864e5 + OUVERTURE[1]
    tot += Math.max(0, Math.min(b, c) - Math.max(a, o))
  }
  return tot / 1000
}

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

function Stat({ label, value, sub, accent }) {
  return (
    <div style={{ background: 'var(--gray-50, #f9fafb)', border: '1px solid var(--gray-100, #f3f4f6)', borderRadius: 12, padding: '14px 16px' }}>
      <div className="stat-label">{label}</div>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 700, lineHeight: 1.1, marginTop: 6, color: accent ? 'var(--accent, #2563eb)' : 'var(--gray-800)' }}>{value}</div>
      {sub && <div className="stat-sub" style={{ lineHeight: 1.35 }}>{sub}</div>}
    </div>
  )
}

const niceStep = m => [5, 10, 15, 20, 30, 60, 90, 120, 180, 240, 360, 480, 720].find(s => s >= m) || 960
const fmtTick = m => m === 0 ? '0' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + String(m % 60).padStart(2, '0') : ''}`

// Courbe journalière : aire légère + points, moyenne globale en pointillés, info-bulle au survol
function GraphJours({ titre, serie, moyenne, unite = 'par groupage', gid }) {
  const [hover, setHover] = useState(null)
  const box = useRef(null)
  const [cw, setCw] = useState(640) // largeur réelle du conteneur : le graphique garde des textes lisibles sur téléphone
  useEffect(() => {
    const el = box.current; if (!el) return
    const maj = () => setCw(Math.max(280, Math.min(900, Math.round(el.getBoundingClientRect().width))))
    return surveiller(el, maj)
  }, [])
  if (!serie.length) return <div style={{ padding: 24, color: 'var(--gray-400)', fontSize: 13, textAlign: 'center' }}>Aucune donnée sur la période.</div>
  const W = cw, H = cw < 460 ? 230 : 260, L = cw < 460 ? 42 : 50, R = 14, T = 16, B = 32
  const maxMin = Math.max(...serie.map(p => p.val), moyenne || 0) / 60
  const step = niceStep(maxMin / 4), top = step * Math.ceil(maxMin / step * 1.02), ticks = []
  for (let m = 0; m <= top; m += step) ticks.push(m)
  const max = top * 60
  const x = i => serie.length === 1 ? (L + W - R) / 2 : L + ((W - L - R) * i) / (serie.length - 1)
  const y = v => T + (H - T - B) * (1 - v / max)
  const every = Math.max(1, Math.ceil(serie.length / (cw < 460 ? 5 : 9)))
  const pts = serie.map((p, i) => [x(i), y(p.val)])
  const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ')
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${(H - B).toFixed(1)} L${pts[0][0].toFixed(1)},${(H - B).toFixed(1)} Z`
  const gradId = `grad-${gid}`, small = serie.length > 40
  const idx = hover ? serie.findIndex(p => p.jour === hover.jour) : -1
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14, color: 'var(--gray-800)' }}>{titre}</span>
        <span style={{ fontSize: 12, color: 'var(--gray-500)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <svg width="22" height="6" aria-hidden="true"><line x1="0" x2="22" y1="3" y2="3" stroke="var(--red, #dc2626)" strokeWidth="2" strokeDasharray="5 3" /></svg>
          Moyenne globale <b style={{ color: 'var(--red, #dc2626)' }}>{dur(moyenne)}</b>
        </span>
      </div>
      <div ref={box} style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block', fontFamily: 'var(--font-body)' }} role="img" aria-label={`${titre}, avec la moyenne globale`} onMouseLeave={() => setHover(null)}>
          <defs><linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--accent, #2563eb)" stopOpacity="0.20" /><stop offset="100%" stopColor="var(--accent, #2563eb)" stopOpacity="0" /></linearGradient></defs>
          {ticks.map(m => (
            <g key={m}>
              <line x1={L} x2={W - R} y1={y(m * 60)} y2={y(m * 60)} stroke="var(--gray-100, #f0f0f0)" strokeWidth="1" />
              <text x={L - 10} y={y(m * 60) + 4} textAnchor="end" fontSize="11" fill="var(--gray-400, #9ca3af)">{fmtTick(m)}</text>
            </g>
          ))}
          <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="var(--gray-200, #e5e7eb)" />
          {serie.length > 1 && <path d={area} fill={`url(#${gradId})`} />}
          {serie.length > 1 && <path d={line} fill="none" stroke="var(--accent, #2563eb)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
          {moyenne != null && <>
            <line x1={L} x2={W - R} y1={y(moyenne)} y2={y(moyenne)} stroke="var(--red, #dc2626)" strokeWidth="1.5" strokeDasharray="6 4" />
          </>}
          {idx >= 0 && <line x1={pts[idx][0]} x2={pts[idx][0]} y1={T} y2={H - B} stroke="var(--gray-300, #d1d5db)" strokeDasharray="3 3" />}
          {serie.map((p, i) => (
            <g key={p.jour}>
              <circle cx={pts[i][0]} cy={pts[i][1]} r={idx === i ? 6.5 : small ? 2.5 : 4} fill="var(--white, #fff)" stroke="var(--accent, #2563eb)" strokeWidth={idx === i ? 3 : 2} />
              <rect x={pts[i][0] - Math.max(8, (W - L - R) / serie.length / 2)} y={T} width={Math.max(16, (W - L - R) / serie.length)} height={H - B - T} fill="transparent" style={{ cursor: 'pointer' }} onMouseEnter={() => setHover(p)} onClick={() => setHover(p)} />
              {i % every === 0 && <text x={pts[i][0]} y={H - 12} textAnchor="middle" fontSize="11" fill="var(--gray-400, #9ca3af)">{fr(p.jour).slice(0, 5)}</text>}
            </g>
          ))}
        </svg>
        {hover && idx >= 0 && (
          <div style={{ position: 'absolute', left: `${(pts[idx][0] / W) * 100}%`, top: `${(pts[idx][1] / H) * 100}%`, transform: `translate(${idx > serie.length * 0.6 ? 'calc(-100% - 12px)' : '12px'}, -110%)`, background: 'var(--gray-800, #1f2937)', color: '#fff', borderRadius: 8, padding: '8px 10px', fontSize: 12, lineHeight: 1.4, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: '0 4px 12px rgba(0,0,0,.18)', zIndex: 2 }}>
            <div style={{ fontWeight: 600 }}>{fr(hover.jour)}</div>
            <div>{dur(hover.val)} {unite}</div>
            {hover.detail && <div style={{ opacity: 0.75 }}>{hover.detail}</div>}
            {moyenne != null && <div style={{ opacity: 0.75 }}>{hover.val > moyenne ? '+' : '−'}{dur(Math.abs(hover.val - moyenne))} vs moyenne</div>}
          </div>
        )}
      </div>
    </div>
  )
}

const pc = (a, b) => b > 0 ? `${Math.round((a / b) * 100)} %` : '—'
function HistoriqueTable({ histo, from, to, onChange }) {
  const [edit, setEdit] = useState(null) // { jour, val }
  const [ajout, setAjout] = useState({ jour: '', val: '' })
  const [msg, setMsg] = useState('')
  async function sauver(jour, val) {
    const nb = Number(String(val).replace(/\s/g, '').replace(',', '.'))
    if (!jour || !Number.isFinite(nb) || nb < 0) { setMsg('Date et nombre de colis valides requis.'); return false }
    const { data: ex } = await supabase.from('dashboard_history').select('jour').eq('jour', jour).maybeSingle()
    const existe = !!ex // ne jamais écraser un instantané existant : on ne modifie que les colis reçus
    let error
    if (existe) ({ error } = await supabase.from('dashboard_history').update({ colis_recus: Math.round(nb), recus_manuel: true, updated_at: new Date().toISOString() }).eq('jour', jour))
    else ({ error } = await supabase.from('dashboard_history').insert({ jour, tournees: 0, tournees_terminees: 0, colis_a_preparer: 0, colis_controles: 0, anomalies_mauvaise_tournee: 0, anomalies_inconnus: 0, colis_recus: Math.round(nb), groupages: 0, groupages_completes: 0, recus_manuel: true, updated_at: new Date().toISOString() }))
    if (error) { setMsg(`${error.message} (migration supabase_migration_recus_manuel.sql lancée ?)`); return false }
    setMsg(''); onChange && onChange(); return true
  }
  const n = x => Number(x || 0).toLocaleString('fr-FR')
  const tot = histo.reduce((a, h) => ({ tournees: a.tournees + h.tournees, prep: a.prep + h.colis_a_preparer, recus: a.recus + h.colis_recus, scan: a.scan + h.colis_controles, ano: a.ano + h.anomalies_mauvaise_tournee + h.anomalies_inconnus }), { tournees: 0, prep: 0, recus: 0, scan: 0, ano: 0 })
  function csv() {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const rows = [['Date', 'Tournées', 'Colis à préparer', 'dont nouveaux', 'dont retournés', 'Colis reçus', 'Stock', 'Colis contrôlés', '% contrôle', 'Anomalies'], ...[...histo].reverse().map(h => [fr(h.jour), h.tournees, h.colis_a_preparer, h.colis_nouveaux ?? '', h.colis_retournes ?? '', h.colis_recus, h.stock ?? '', h.colis_controles, pc(h.colis_controles, h.colis_a_preparer), h.anomalies_mauvaise_tournee + h.anomalies_inconnus])]
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' }))
    a.download = `historique-indicateurs-${from}-${to}.csv`; a.click()
  }
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '10px 22px', borderBottom: '1px solid var(--gray-100)', fontSize: 13 }}>
        <span style={{ color: 'var(--gray-500)' }}>Saisir les colis reçus d'un jour :</span>
        <input type="date" className="form-input" value={ajout.jour} onChange={e => setAjout({ ...ajout, jour: e.target.value })} style={{ width: 'auto', padding: '4px 8px' }} />
        <input type="number" min="0" className="form-input" placeholder="Colis reçus" value={ajout.val} onChange={e => setAjout({ ...ajout, val: e.target.value })} style={{ width: 120, padding: '4px 8px' }} />
        <button className="btn btn-secondary btn-sm" onClick={async () => { if (await sauver(ajout.jour, ajout.val)) setAjout({ jour: '', val: '' }) }}>Enregistrer</button>
        <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>ou clique sur un nombre de la colonne « Reçus » pour le corriger</span>
        {msg && <span style={{ color: 'var(--red, #b91c1c)', width: '100%' }}>{msg}</span>}
      </div>
      {!histo.length && <div style={{ padding: 24, color: 'var(--gray-400)', fontSize: 13, textAlign: 'center' }}>Aucun instantané sur la période : saisis les colis reçus d'un jour ci-dessus.</div>}
      <div className="table-wrapper" style={{ maxHeight: 420, overflow: 'auto' }}>
        <table>
          <thead><tr><th>Date</th><th style={{ textAlign: 'right' }}>Tournées</th><th style={{ textAlign: 'right' }}>À préparer</th><th style={{ textAlign: 'right' }}>dont nouveaux</th><th style={{ textAlign: 'right' }}>dont retournés</th><th style={{ textAlign: 'right' }}>Reçus</th><th style={{ textAlign: 'right' }}>Stock</th><th style={{ textAlign: 'right' }}>Contrôlés</th><th style={{ textAlign: 'right' }}>% contrôle</th><th style={{ textAlign: 'right' }}>Anomalies</th></tr></thead>
          <tbody>
            {histo.map(h => { const ano = h.anomalies_mauvaise_tournee + h.anomalies_inconnus; return (
              <tr key={h.jour}><td>{fr(h.jour)}</td><td style={{ textAlign: 'right' }}>{n(h.tournees)}</td><td style={{ textAlign: 'right' }}>{n(h.colis_a_preparer)}</td><td style={{ textAlign: 'right' }}>{h.colis_nouveaux == null ? '—' : n(h.colis_nouveaux)}</td><td style={{ textAlign: 'right' }}>{h.colis_retournes == null ? '—' : n(h.colis_retournes)}</td><td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {edit && edit.jour === h.jour
                  ? <><input type="number" min="0" className="form-input" autoFocus value={edit.val} onChange={e => setEdit({ ...edit, val: e.target.value })} onKeyDown={async e => { if (e.key === 'Enter') { if (await sauver(h.jour, edit.val)) setEdit(null) } if (e.key === 'Escape') setEdit(null) }} style={{ width: 80, padding: '2px 6px', textAlign: 'right' }} />
                    <button className="btn btn-primary btn-sm" style={{ marginLeft: 4, padding: '2px 8px' }} onClick={async () => { if (await sauver(h.jour, edit.val)) setEdit(null) }}>OK</button></>
                  : <button type="button" onClick={() => setEdit({ jour: h.jour, val: h.colis_recus ?? 0 })} title={h.recus_manuel ? 'Saisi à la main — cliquer pour modifier' : 'Cliquer pour saisir à la main'} style={{ background: 'none', border: 'none', cursor: 'pointer', font: 'inherit', color: 'inherit', padding: 0, textDecoration: 'underline dotted', textUnderlineOffset: 3 }}>{n(h.colis_recus)}{h.recus_manuel ? ' ✎' : ''}</button>}
              </td><td style={{ textAlign: 'right' }}>{h.stock == null ? '—' : n(h.stock)}</td><td style={{ textAlign: 'right' }}>{n(h.colis_controles)}</td>
                <td style={{ textAlign: 'right' }}>{pc(h.colis_controles, h.colis_a_preparer)}</td>
                <td style={{ textAlign: 'right', color: ano ? 'var(--red)' : undefined, fontWeight: ano ? 600 : undefined }}>{ano || '—'}</td></tr>) })}
          </tbody>
          <tfoot><tr style={{ fontWeight: 700, background: 'var(--gray-50, #f9fafb)' }}><td>Total période</td><td style={{ textAlign: 'right' }}>{n(tot.tournees)}</td><td style={{ textAlign: 'right' }}>{n(tot.prep)}</td><td style={{ textAlign: 'right' }}>{n(histo.reduce((s, h) => s + (h.colis_nouveaux || 0), 0))}</td><td style={{ textAlign: 'right' }}>{n(histo.reduce((s, h) => s + (h.colis_retournes || 0), 0))}</td><td style={{ textAlign: 'right' }}>{n(tot.recus)}</td><td style={{ textAlign: 'right' }}>—</td><td style={{ textAlign: 'right' }}>{n(tot.scan)}</td><td style={{ textAlign: 'right' }}>{pc(tot.scan, tot.prep)}</td><td style={{ textAlign: 'right' }}>{tot.ano || '—'}</td></tr></tfoot>
        </table>
      </div>
      <div style={{ padding: '12px 22px 18px' }}><button type="button" className="btn btn-secondary btn-sm" onClick={csv}>Exporter en CSV</button></div>
    </div>
  )
}

const niceTop = max => { const s = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000].find(v => v * 4 >= max) || Math.ceil(max / 4); return s * 4 }

// Évolution quotidienne : deux courbes de colis (axe de gauche) et le nombre de tournées (axe de droite)
function GraphEvolution({ histo, titre, series: SERIES, aria }) {
  const [hover, setHover] = useState(null)
  const box = useRef(null)
  const [cw, setCw] = useState(640)
  useEffect(() => {
    const el = box.current; if (!el) return
    const maj = () => setCw(Math.max(280, Math.min(1000, Math.round(el.getBoundingClientRect().width))))
    return surveiller(el, maj)
  }, [])
  const data = [...histo].reverse()
  if (!data.length) return <div style={{ padding: 24, color: 'var(--gray-400)', fontSize: 13, textAlign: 'center' }}>Aucun instantané sur la période.</div>
  const petit = cw < 460
  const droite = SERIES.some(s => s.axe === 'd')
  const W = cw, H = petit ? 250 : 290, L = petit ? 42 : 52, R = droite ? (petit ? 34 : 44) : 14, T = 16, B = 32
  const topG = niceTop(Math.max(1, ...data.map(d => Math.max(0, ...SERIES.filter(s => s.axe === 'g').map(s => d[s.k] || 0)))))
  const topD = niceTop(Math.max(1, ...data.map(d => Math.max(0, ...SERIES.filter(s => s.axe === 'd').map(s => d[s.k] || 0)))))
  const x = i => data.length === 1 ? (L + W - R) / 2 : L + ((W - L - R) * i) / (data.length - 1)
  const yv = (v, axe) => T + (H - T - B) * (1 - v / (axe === 'g' ? topG : topD))
  const every = Math.max(1, Math.ceil(data.length / (petit ? 5 : 10)))
  const path = s => { let started = false; return data.map((d, i) => { if (d[s.k] == null) { started = false; return '' } const c = `${started ? 'L' : 'M'}${x(i).toFixed(1)},${yv(d[s.k] || 0, s.axe).toFixed(1)}`; started = true; return c }).filter(Boolean).join(' ') }
  const idx = hover ? data.findIndex(d => d.jour === hover.jour) : -1
  const grand = data.length > 40
  return (
    <div style={{ padding: 22, minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
        <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14, color: 'var(--gray-800)' }}>{titre}</span>
        <span style={{ display: 'inline-flex', gap: 14, flexWrap: 'wrap', fontSize: 12, color: 'var(--gray-500)' }}>
          {SERIES.map(s => <span key={s.k} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><span style={{ width: 10, height: 10, borderRadius: s.axe === 'd' ? 2 : 999, background: s.couleur, display: 'inline-block' }} />{s.nom}{s.axe === 'd' ? ' (axe de droite)' : ''}</span>)}
        </span>
      </div>
      <div ref={box} style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block', fontFamily: 'var(--font-body)' }} role="img" aria-label={aria || titre} onMouseLeave={() => setHover(null)}>
          {[0, 1, 2, 3, 4].map(k => (
            <g key={k}>
              <line x1={L} x2={W - R} y1={yv(topG * k / 4, 'g')} y2={yv(topG * k / 4, 'g')} stroke="var(--gray-100, #f0f0f0)" />
              <text x={L - 8} y={yv(topG * k / 4, 'g') + 4} textAnchor="end" fontSize="11" fill="var(--gray-400, #9ca3af)">{(topG * k / 4).toLocaleString('fr-FR')}</text>
              {droite && <text x={W - R + 8} y={yv(topD * k / 4, 'd') + 4} textAnchor="start" fontSize="11" fill="var(--orange, #ea580c)">{topD * k / 4}</text>}
            </g>
          ))}
          <defs>
            {SERIES.filter(s => s.axe === 'g').map(s => <linearGradient key={s.k} id={`evo-${titre.length}-${s.k}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor={s.couleur} stopOpacity="0.18" /><stop offset="100%" stopColor={s.couleur} stopOpacity="0" /></linearGradient>)}
          </defs>
          <line x1={L} x2={W - R} y1={H - B} y2={H - B} stroke="var(--gray-200, #e5e7eb)" />
          {data.length > 1 && SERIES.filter(s => s.axe === 'g' && s.aire !== false).map(s => <path key={'a' + s.k} d={`${path(s)} L${x(data.length - 1).toFixed(1)},${(H - B).toFixed(1)} L${x(0).toFixed(1)},${(H - B).toFixed(1)} Z`} fill={`url(#evo-${titre.length}-${s.k})`} />)}
          {idx >= 0 && <line x1={x(idx)} x2={x(idx)} y1={T} y2={H - B} stroke="var(--gray-300, #d1d5db)" strokeDasharray="3 3" />}
          {SERIES.map(s => data.length > 1 && <path key={s.k} d={path(s)} fill="none" stroke={s.couleur} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.axe === 'd' ? '5 4' : undefined} />)}
          {SERIES.map(s => data.map((d, i) => d[s.k] == null ? null : s.axe === 'd'
            ? <rect key={s.k + d.jour} x={x(i) - (idx === i ? 4.5 : grand ? 2 : 3.5)} y={yv(d[s.k] || 0, s.axe) - (idx === i ? 4.5 : grand ? 2 : 3.5)} width={idx === i ? 9 : grand ? 4 : 7} height={idx === i ? 9 : grand ? 4 : 7} rx="1.5" fill="var(--white, #fff)" stroke={s.couleur} strokeWidth="2" />
            : <circle key={s.k + d.jour} cx={x(i)} cy={yv(d[s.k] || 0, s.axe)} r={idx === i ? 5.5 : grand ? 2.2 : 3.8} fill="var(--white, #fff)" stroke={s.couleur} strokeWidth="2" />))}
          {data.map((d, i) => (
            <g key={d.jour}>
              <rect x={x(i) - Math.max(8, (W - L - R) / data.length / 2)} y={T} width={Math.max(16, (W - L - R) / data.length)} height={H - B - T} fill="transparent" style={{ cursor: 'pointer' }} onMouseEnter={() => setHover(d)} onClick={() => setHover(d)} />
              {i % every === 0 && <text x={x(i)} y={H - 12} textAnchor="middle" fontSize="11" fill="var(--gray-400, #9ca3af)">{fr(d.jour).slice(0, 5)}</text>}
            </g>
          ))}
        </svg>
        {hover && idx >= 0 && (
          <div style={{ position: 'absolute', left: `${(x(idx) / W) * 100}%`, top: `${(Math.min(...SERIES.map(s => yv(hover[s.k] || 0, s.axe))) / H) * 100}%`, transform: `translate(${idx > data.length * 0.6 ? 'calc(-100% - 12px)' : '12px'}, -10%)`, background: 'var(--gray-800, #1f2937)', color: '#fff', borderRadius: 8, padding: '8px 10px', fontSize: 12, lineHeight: 1.5, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: '0 4px 12px rgba(0,0,0,.18)', zIndex: 2 }}>
            <div style={{ fontWeight: 600 }}>{fr(hover.jour)}</div>
            {SERIES.map(s => <div key={s.k}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: s.axe === 'd' ? 2 : 999, background: s.couleur, marginRight: 6 }} />{s.nom} : <b>{hover[s.k] == null ? '—' : Number(hover[s.k]).toLocaleString('fr-FR')}</b></div>)}
          </div>
        )}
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
  const [histo, setHisto] = useState([])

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
    try {
      await supabase.rpc('snapshot_dashboard').then(() => {}, () => {}) // met à jour l'instantané du jour avant lecture (ignoré si la migration n'est pas lancée)
      const { data, error } = await supabase.from('dashboard_history').select('*').gte('jour', from).lte('jour', to).order('jour', { ascending: false })
      if (error) throw error
      // Stock REFLEX du jour (REP+LIV+LIT+CAR+SLD+RET+KAS) fusionné dans l'historique ; jours sans instantané mais avec relevé de stock ajoutés
      const st = await supabase.rpc('stock_totaux', { p_from: from, p_to: to }).then(r => r.error ? [] : (r.data || []), () => [])
      const rt = await supabase.rpc('retour_totaux', { p_from: from, p_to: to }).then(r => r.error ? [] : (r.data || []), () => [])
      const par = new Map((data || []).map(h => [h.jour, { ...h, stock: null }]))
      for (const s of st) { const h = par.get(s.jour) || { jour: s.jour, tournees: 0, tournees_terminees: 0, colis_a_preparer: 0, colis_controles: 0, anomalies_mauvaise_tournee: 0, anomalies_inconnus: 0, colis_recus: 0 }; h.stock = Number(s.stock); par.set(s.jour, h) }
      for (const r of rt) { const h = par.get(r.jour) || { jour: r.jour, tournees: 0, tournees_terminees: 0, colis_a_preparer: 0, colis_controles: 0, anomalies_mauvaise_tournee: 0, anomalies_inconnus: 0, colis_recus: 0, stock: null }; h.rtc1 = Number(r.rtc1); h.rtx1 = Number(r.rtx1); par.set(r.jour, h) }
      setHisto([...par.values()].sort((a, b) => (a.jour < b.jour ? 1 : -1)))
    } catch (x) { e.historique = `${x.message} (migration supabase_migration_dashboard_history.sql lancée ?)`; setHisto([]) }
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
    const traitees = d.filter(x => x.resolved_at && ['resolue', 'cloturee'].includes(x.status)).map(x => secOuvrees(Date.parse(x.created_at), Date.parse(x.resolved_at))).filter(s => s >= 0)
    return { total: d.length, traitees: traitees.length, moy: avg(traitees), med: median(traitees) }
  }, [demandes])

  const preset = n => { setFrom(addDays(today, -(n - 1))); setTo(today) }
  const actif = n => to === today && from === addDays(today, -(n - 1))
  const Carte = ({ titre, sous, icone, children }) => (
    <div className="card" style={{ marginBottom: 20, opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
      <div className="card-header" style={{ padding: '16px 22px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ width: 34, height: 34, flexShrink: 0, borderRadius: 10, background: 'var(--accent-light, #eef2ff)', color: 'var(--accent, #2563eb)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{icone}</span>
          <div><div className="card-title">{titre}</div>{sous && <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1 }}>{sous}</div>}</div>
        </div>
      </div>
      {children}
    </div>
  )
  const Corps = ({ kpis, children }) => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, padding: 22, alignItems: 'stretch' }}>
      {kpis && <div style={{ flex: '1 1 230px', maxWidth: children ? 280 : undefined, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))', gap: 12, alignContent: 'start', minWidth: 0 }}>{kpis}</div>}
      {children && <div style={{ flex: '1 1 380px', minWidth: 0 }}>{children}</div>}
    </div>
  )
  return (
    <div style={{ marginBottom: 8 }}>
      <div className="card" style={{ padding: '12px 16px', marginBottom: 20, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--gray-600)' }}>Période</span>
        <input type="date" className="form-input" style={{ width: 'auto' }} value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} aria-label="Début" />
        <span style={{ color: 'var(--gray-400)' }}>→</span>
        <input type="date" className="form-input" style={{ width: 'auto' }} value={to} min={from} max={today} onChange={e => e.target.value && setTo(e.target.value)} aria-label="Fin" />
        <div style={{ display: 'inline-flex', gap: 4, marginLeft: 'auto' }}>
          {[7, 30, 90].map(n => <button key={n} type="button" className={`btn btn-sm ${actif(n) ? 'btn-primary' : 'btn-secondary'}`} onClick={() => preset(n)}>{n} jours</button>)}
        </div>
      </div>
      {Object.entries(err).map(([k, m]) => <div key={k} className="card" style={{ padding: 10, marginBottom: 12, fontSize: 13, color: 'var(--red, #b91c1c)' }}>Erreur ({k}) : {m}</div>)}

      <Carte titre="Préparations" sous="Par jour de préparation : colis à préparer (axe de gauche) · nombre de tournées (axe de droite)" icone={<History size={18} />}>
        <GraphEvolution histo={histo} titre="Colis à préparer et tournées" series={[
          { k: 'colis_a_preparer', nom: 'Colis à préparer', couleur: 'var(--accent, #2563eb)', axe: 'g' },
          { k: 'tournees', nom: 'Tournées', couleur: 'var(--orange, #ea580c)', axe: 'd' },
        ]} />
      </Carte>
      <Carte titre="Flux" sous="Flux entrant (colis reçus), flux sortant (nouvelles préparations, hors colis retournés) et stock REFLEX" icone={<History size={18} />}>
        <GraphEvolution histo={histo} titre="Flux entrant, flux sortant et stock" series={[
          { k: 'colis_recus', nom: 'Flux entrant · colis reçus', couleur: 'var(--green, #16a34a)', axe: 'g' },
          { k: 'colis_nouveaux', nom: 'Flux sortant · nouvelles préparations', couleur: 'var(--accent, #2563eb)', axe: 'g' },
          { k: 'stock', nom: 'Stock', couleur: 'var(--violet, #7c3aed)', axe: 'g', aire: false },
        ]} />
      </Carte>

      <Carte titre="Évolution des colis en retour" sous="Colis en RTC1 et en RTX1 d'après le relevé de stock REFLEX du soir" icone={<History size={18} />}>
        <GraphEvolution histo={histo} titre="Colis en retour RTC1 et RTX1" series={[
          { k: 'rtc1', nom: 'RTC1', couleur: 'var(--orange, #ea580c)', axe: 'g', aire: false },
          { k: 'rtx1', nom: 'RTX1', couleur: 'var(--red, #dc2626)', axe: 'g', aire: false },
        ]} />
      </Carte>

      <Carte titre="Déchargement" sous="Fin de déchargement − présentation du camion" icone={<PackageCheck size={18} />}>
        <Corps kpis={<>
          <Stat accent label="Temps moyen par groupage" value={dur(dech.parGroupage)} sub={`${dech.n} groupage${dech.n > 1 ? 's' : ''} sur ${dech.jours} jour${dech.jours > 1 ? 's' : ''}`} />
          <Stat label="Cumul moyen par jour" value={dur(dech.parJour)} sub="somme des groupages du jour" />
          <Stat label="Temps moyen par colis" value={dur(dech.parColis)} sub={`${dech.nColis.toLocaleString('fr-FR')} colis attendus`} />
        </>}>
          <GraphJours gid="dech" titre="Temps moyen de déchargement par jour" serie={dech.serie} moyenne={dech.parGroupage} />
        </Corps>
      </Carte>

      <Carte titre="Contrôle" sous="Premier scan → dernier scan de chaque jour" icone={<ScanLine size={18} />}>
        <Corps kpis={<>
          <Stat accent label="Durée moyenne par jour" value={dur(ctrl.parJour)} sub={`sur ${ctrl.jours} jour${ctrl.jours > 1 ? 's' : ''} de contrôle`} />
          <Stat label="Temps moyen par colis" value={dur(ctrl.parColis)} sub={`${ctrl.colis.toLocaleString('fr-FR')} colis contrôlés`} />
        </>}>
          <GraphJours gid="ctrl" titre="Durée du contrôle par jour" serie={ctrl.serie} moyenne={ctrl.parJour} unite="de contrôle" />
        </Corps>
      </Carte>

      <Carte titre="Demandes DONEO faites par un partenaire" sous="De la création à la résolution, hors fermeture de 20h30 à 5h30 (résolues ou clôturées)" icone={<MessageSquareReply size={18} />}>
        <Corps kpis={null}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, width: '100%' }}>
            <Stat accent label="Délai moyen de traitement" value={dur(dem.moy)} sub="moyenne, hors fermeture 20h30 – 5h30" />
            <Stat label="Délai médian" value={dur(dem.med)} sub="la moitié est traitée plus vite" />
            <Stat label="Demandes traitées" value={`${dem.traitees} / ${dem.total}`} sub={dem.total ? `${Math.round((dem.traitees / dem.total) * 100)} % de la période` : 'aucune demande'} />
          </div>
        </Corps>
      </Carte>

      <Carte titre="Historique des indicateurs" sous="Un instantané par jour, conservé même quand les tournées sont archivées" icone={<History size={18} />}>
        <HistoriqueTable histo={histo} from={from} to={to} onChange={load} />
      </Carte>

      <p style={{ fontSize: 12, color: 'var(--gray-400)', margin: '0 0 20px', lineHeight: 1.5 }}>
        Le temps de contrôle inclut les pauses entre le premier et le dernier scan du jour. Les délais de traitement ne comptent pas les heures de fermeture (de 20h30 à 5h30, heure de Paris) ; les week-ends et jours fériés restent comptés. Les demandes annulées sont exclues.
      </p>
    </div>
  )
}
