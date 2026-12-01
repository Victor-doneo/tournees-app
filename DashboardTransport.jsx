import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { supabase } from './supabase'
import { Truck, Clock, PackageX, AlertTriangle } from 'lucide-react'

// Règles (heures de Paris, créneau = tours.loading_slot du plan de chargement envoyé / enregistré)
const DEPART_RETARD_MIN = 60 // « Départ en retard » : départ réel du dépôt > créneau + 1 h
const ARRIVEE_RETARD_MIN = 10 // « Arrivée en retard » : premier scan > créneau + 10 min
const PARCELS_FROM = '2026-11-16' // début du suivi : colis à rapatrier et tournées non rentrées ignorent les jours précédents
const NOT_BACK_MAX_DEPART = 6 * 60 + 30 // « Non rentrée » : seules comptent les tournées dont le rendez-vous du plan de chargement est à 06h30 ou avant
const PREP_MAX_MIN = 180 // au-delà de 3 h entre premier scan et départ : valeur aberrante, écartée de la moyenne de préparation
const EXCLUDED_RECV = ['receptionne', 'livre'] // colis déjà réceptionné dans REFLEX / livré : pas en attente de rapatriement

const parisDay = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(d))
const parisMin = d => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(d)).map(x => [x.type, x.value])); return Number(p.hour) * 60 + Number(p.minute) }
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 864e5)
const hhmm = d => d ? new Date(d).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }) : '—'
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const fr = d => d.split('-').reverse().join('/')
// minutes d'écart entre un instant réel et le créneau (HH:MM[:SS]) du jour de livraison
const delta = (iso, day, slot) => { const [h, m] = String(slot).split(':').map(Number); return dayDiff(parisDay(iso), day) * 1440 + parisMin(iso) - (h * 60 + m) }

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

export default function DashboardTransport({ carrier = false }) {
  const today = parisDay(new Date())
  const [from, setFrom] = useState('2026-11-16')
  const [to, setTo] = useState(today)
  const [tours, setTours] = useState([])
  const [labels, setLabels] = useState([])
  const [ratings, setRatings] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(null)
  const navigate = useNavigate()
  const path0 = useLocation().pathname
  const base = path0.startsWith('/carrier') ? '/carrier' : path0.startsWith('/partner') ? '/partner' : '/admin'
  const goParcels = supplier => navigate(`${base}/colis-non-rapatries${supplier ? '?supplier=' + encodeURIComponent(supplier) : ''}`)

  // Une réponse tardive d'un ancien filtre ne doit pas écraser la plus récente (sinon l'écran montre tout le périmètre)
  useEffect(() => { let stale = false; load(() => stale); return () => { stale = true } }, [from, to])
  async function load(isStale) {
    setLoading(true); setError('')
    try {
      const t = await fetchAll(() => supabase.from('tours')
        .select('id, name, heure_retour, loading_slot, total_parcels, urbantz_depart_reel, urbantz_premier_scan, tours_references(name, name_supplier), delivery_dates!inner(delivery_date)')
        .gte('delivery_dates.delivery_date', from).lte('delivery_dates.delivery_date', to).order('id'))
      const l = await fetchAll(() => supabase.from('return_labels')
        .select('id, task_date, tour_code, barcode, received_at, reflex_recv_status, reason').gte('task_date', from).lte('task_date', to).order('id'))
      let rt = []
      const selRt = cols => fetchAll(() => supabase.from('delivery_ratings').select(cols).gte('task_date', from).lte('task_date', to).order('task_id'))
      try { rt = await selRt('task_id, task_date, tour_code, task_ref, score, comment, barcodes') } catch { try { rt = await selRt('task_id, task_date, tour_code, task_ref, score, comment') } catch { rt = [] } } // table absente tant que la migration n'est pas lancée
      if (isStale()) return
      setTours(t); setLabels(l); setRatings(rt)
    } catch (e) { if (!isStale()) setError(e.message || String(e)) }
    if (!isStale()) setLoading(false)
  }

  const stats = useMemo(() => {
    const sup = {}
    const get = k => (sup[k] = sup[k] || { name: k, withSlot: 0, bpTotal: 0, impossible: 0, impList: [], depRetard: 0, arrRetard: 0, expected: 0, notBack: 0, parcels: 0, prepSum: 0, prepN: 0, prepOut: 0, ratingSum: 0, ratingN: 0, stars1: [], lateDep: [], lateArr: [], notBackList: [], parcelList: [], parcelsTotal: 0 })
    const supplierOf = new Map() // `${jour}|${code}` -> fournisseur
    const dayOfTour = t => t.delivery_dates?.delivery_date
    const codeOf = t => t.tours_references?.name || t.name
    const suppOf = t => (t.tours_references?.name_supplier || '').trim() || 'Sans fournisseur'
    for (const t of tours) supplierOf.set(`${dayOfTour(t)}|${codeOf(t)}`, suppOf(t))
    const withLabels = new Set(labels.map(l => `${l.task_date}|${l.tour_code}`))
    for (const t of tours) {
      const day = dayOfTour(t), s = get(suppOf(t))
      s.bpTotal += Number(t.total_parcels) || 0
      if (t.loading_slot) {
        s.withSlot++
        if (t.urbantz_depart_reel) { const d = delta(t.urbantz_depart_reel, day, t.loading_slot); if (d > DEPART_RETARD_MIN) { s.depRetard++; s.lateDep.push({ day, code: codeOf(t), slot: String(t.loading_slot).slice(0, 5), real: hhmm(t.urbantz_depart_reel), d }) } }
        if (t.urbantz_premier_scan) { const d = delta(t.urbantz_premier_scan, day, t.loading_slot); if (d > ARRIVEE_RETARD_MIN) { s.arrRetard++; s.lateArr.push({ day, code: codeOf(t), slot: String(t.loading_slot).slice(0, 5), real: hhmm(t.urbantz_premier_scan), d }) } }
      }
      // Temps de préparation = premier scan -> départ du dépôt ; au-delà de PREP_MAX_MIN c'est une valeur aberrante (préparation faite la veille, départ très tardif), écartée de la moyenne
      if (t.urbantz_premier_scan && t.urbantz_depart_reel) {
        const m = (new Date(t.urbantz_depart_reel) - new Date(t.urbantz_premier_scan)) / 60000
        if (m > 0) { if (m <= PREP_MAX_MIN) { s.prepSum += m; s.prepN++ } else s.prepOut++ }
      }
      // Tournée attendue = elle a des colis à retourner ; jours passés seulement, hors samedi/dimanche
      const dow = new Date(day + 'T12:00:00').getDay()
      const planned = String(t.loading_slot || '').match(/^(\d{1,2}):(\d{2})/) // rendez-vous du plan de chargement (créneau)
      const earlyDepart = !planned || Number(planned[1]) * 60 + Number(planned[2]) <= NOT_BACK_MAX_DEPART // créneau inconnu (plan non enregistré) : on compte la tournée
      if (day >= PARCELS_FROM && day < today && dow !== 6 && dow !== 0 && earlyDepart && withLabels.has(`${day}|${codeOf(t)}`)) {
        s.expected++
        const backSameDay = t.heure_retour && parisDay(t.heure_retour) <= day
        if (!backSameDay) { s.notBack++; s.notBackList.push({ day, code: codeOf(t), back: t.heure_retour ? `${fr(parisDay(t.heure_retour))} ${hhmm(t.heure_retour)}` : 'pas rentrée' }) }
      }
    }
    const seenImp = new Set()
    for (const l of labels) {
      if (l.reason === 'Livraison impossible' && l.barcode) {
        const sn = supplierOf.get(`${l.task_date}|${l.tour_code}`), key = `${l.task_date}|${l.barcode}`
        if (sn && !seenImp.has(key)) { seenImp.add(key); const r = get(sn); r.impossible++; r.impList.push({ day: l.task_date, code: l.tour_code || '—', bp: l.barcode }) }
      }
    }
    for (const l of labels) {
      if (l.task_date < today && l.task_date >= PARCELS_FROM && supplierOf.get(`${l.task_date}|${l.tour_code}`)) get(supplierOf.get(`${l.task_date}|${l.tour_code}`)).parcelsTotal++
      if (l.received_at || EXCLUDED_RECV.includes(l.reflex_recv_status) || l.task_date >= today || l.task_date < PARCELS_FROM) continue
      const sName = supplierOf.get(`${l.task_date}|${l.tour_code}`)
      if (!sName) continue // tournée non reconnue : signalée dans « Tournées de référence »
      const s = get(sName)
      s.parcels++; s.parcelList.push({ day: l.task_date, code: l.tour_code || '—', bp: l.barcode })
    }
    for (const x of ratings) { const n = supplierOf.get(`${x.task_date}|${x.tour_code}`); if (n) { const r = get(n); r.ratingSum += Number(x.score); r.ratingN++; if (Number(x.score) <= 1) r.stars1.push({ day: x.task_date, code: x.tour_code, ref: x.task_ref, bps: x.barcodes || [], comment: x.comment }) } }
    const rows = Object.values(sup)
    const ratio = (a, b) => (b ? a / b : null)
    for (const r of rows) {
      r.ratios = [ratio(r.depRetard, r.withSlot), ratio(r.arrRetard, r.withSlot), ratio(r.notBack, r.expected), ratio(r.parcels, r.parcelsTotal)]
      // défauts du score : part d'avis à 1 étoile (20 % d'avis à 1 étoile = défaut maximal) et écart de la note moyenne à 5
      r.scoreDefects = [...r.ratios, r.ratingN ? Math.min(r.stars1.length / r.ratingN / 0.2, 1) : null, r.ratingN ? (5 - r.ratingSum / r.ratingN) / 4 : null]
    }
    // Score qualité /100 = 100 × (1 − moyenne pondérée des 4 proportions de défaut) ; une proportion sans donnée est ignorée
    const W = [30, 15, 15, 10, 20, 10] // départs en retard, arrivées en retard, non rentrées, colis à rapatrier, avis à 1 étoile, note moyenne
    for (const r of rows) {
      let w = 0, acc = 0
      r.scoreDefects.forEach((v, i) => { if (v != null) { w += W[i]; acc += W[i] * Math.min(v, 1) } })
      r.quality = w ? Math.round(100 * (1 - acc / w)) : null
      r.score = r.quality == null ? Infinity : -r.quality
    }
    rows.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name))
    rows.forEach((r, i) => { r.rank = r.score === Infinity ? null : i + 1 })
    const sum = k => rows.reduce((a, r) => a + r[k], 0)
    return { rows, tot: { withSlot: sum('withSlot'), depRetard: sum('depRetard'), arrRetard: sum('arrRetard'), expected: sum('expected'), notBack: sum('notBack'), parcels: sum('parcels'), bpTotal: sum('bpTotal'), impossible: sum('impossible'), prepSum: sum('prepSum'), prepN: sum('prepN'), prepOut: sum('prepOut') } }
  }, [tours, labels, ratings, today])

  const dur = m => m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}` : `${Math.round(m)} min`
  const pct = (a, b) => (b ? `${Math.round(100 * a / b)} %` : '—')
  const Card = ({ icon, label, value, sub, color, onClick }) => (
    <div className="card" style={{ padding: 16, flex: '1 1 min(100%, 200px)', minWidth: 0, cursor: onClick ? 'pointer' : undefined }} {...(onClick ? { onClick, role: 'link', tabIndex: 0, onKeyDown: e => { if (e.key === 'Enter') onClick() }, title: 'Voir la liste des colis non rapatriés' } : {})}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--gray-500)', fontWeight: 600 }}>{icon}{label}</div>
      <div style={{ fontSize: 28, fontWeight: 800, color: color || 'var(--gray-800)', marginTop: 6 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 2 }}>{sub}</div>}
    </div>
  )
  return (
    <>
      <div className="page-header">
        <div className="flex items-center justify-between" style={{ gap: 12, flexWrap: 'wrap' }}>
        <div><h2 className="page-title">{carrier ? 'Ma qualité' : 'Dashboard - Transport'}</h2><p className="page-subtitle">{carrier ? 'Tes retards de départ et d\'arrivée, tournées non rentrées, colis à rapatrier et avis clients' : 'Retards de départ et d\'arrivée par fournisseur, tournées non rentrées et colis à rapatrier'}</p></div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', maxWidth: '100%' }}>
          <label style={{ fontSize: 13 }}>Du <input type="date" className="form-input" style={{ width: 'auto', display: 'inline-block' }} value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
          <label style={{ fontSize: 13 }}>au <input type="date" className="form-input" style={{ width: 'auto', display: 'inline-block' }} value={to} min={from} onChange={e => e.target.value && setTo(e.target.value)} /></label>
        </div>
        </div>
      </div>
      <div className="page-body">
      {error && <div className="card" style={{ padding: 12, color: 'var(--red)', marginBottom: 12 }}>Erreur : {error} (migrations <code>supabase_migration_loading_slot.sql</code>, <code>supabase_migration_depart_reel.sql</code> et <code>supabase_migration_premier_scan.sql</code> lancées ?)</div>}
      {loading ? <div className="loading-screen"><div className="spinner" /></div> : <>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <Card icon={<Clock size={14} />} label="Départs en retard" value={stats.tot.depRetard} sub={`> ${DEPART_RETARD_MIN} min après le créneau · ${stats.tot.withSlot} tournées avec créneau`} color={stats.tot.depRetard ? 'var(--red)' : undefined} />
          <Card icon={<Clock size={14} />} label="Arrivées en retard" value={stats.tot.arrRetard} sub={`premier scan > ${ARRIVEE_RETARD_MIN} min après le créneau`} color={stats.tot.arrRetard ? 'var(--red)' : undefined} />
          <Card icon={<Truck size={14} />} label="Non rentrées le jour même" value={pct(stats.tot.notBack, stats.tot.expected)} sub={`${stats.tot.notBack} sur ${stats.tot.expected} tournées (rendez-vous plan de chargement ≤ 6h30) attendues`} />
          <Card icon={<PackageX size={14} />} label="Colis en attente de rapatriement" value={stats.tot.parcels} sub="depuis le 16/11 · hors réceptionnés REFLEX et livrés" color={stats.tot.parcels ? 'var(--orange, #d97706)' : undefined} onClick={() => goParcels()} />
          <Card icon={<PackageX size={14} />} label="Livraisons impossibles" value={pct(stats.tot.impossible, stats.tot.bpTotal)} sub={`${stats.tot.impossible} BP en livraison impossible sur ${stats.tot.bpTotal} BP à livrer (hors BP livrés ensuite)`} color={stats.tot.impossible ? 'var(--orange, #d97706)' : undefined} />
          <Card icon={<Clock size={14} />} label="Temps de préparation moyen" value={stats.tot.prepN ? dur(stats.tot.prepSum / stats.tot.prepN) : '—'} sub={`premier scan → départ dépôt · ${stats.tot.prepN} tournées${stats.tot.prepOut ? ` (${stats.tot.prepOut} > ${PREP_MAX_MIN / 60} h écartées)` : ''}`} />
        </div>
        {stats.rows.length === 0 && <div className="card" style={{ padding: 24, textAlign: 'center', color: 'var(--gray-400)' }}>Aucune tournée sur la période</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 16 }}>
          {stats.rows.map(r => {
            const q = r.quality
            const qc = q == null ? '#9ca3af' : q >= 90 ? '#12834F' : q >= 80 ? '#E0C000' : q >= 70 ? '#EA7A10' : '#C0392B'
            const C = 2 * Math.PI * 34
            const pills = [
              ['dep', 'Départs en retard', r.depRetard, r.withSlot, r.ratios[0]],
              ['arr', 'Arrivées en retard', r.arrRetard, r.withSlot, r.ratios[1]],
              ['nb', 'Non rentrées', r.notBack, r.expected, r.ratios[2]],
              ['pc', 'Colis à rapatrier', r.parcels, r.parcelsTotal, r.ratios[3]],
              ['imp', 'Livraisons impossibles', r.impossible, r.bpTotal, r.bpTotal ? r.impossible / r.bpTotal : null],
            ]
            const pc = v => v == null ? ['#f3f4f6', '#6b7280'] : v === 0 ? ['#dcfce7', '#166534'] : v < 0.15 ? ['#fef3c7', '#92400e'] : ['#fee2e2', '#991b1b']
            return (
              <div key={r.name} className="card" style={{ padding: 18 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
                  <svg width="84" height="84" viewBox="0 0 84 84" role="img" aria-label={`Score qualité ${q ?? 'non calculé'}`}>
                    <circle cx="42" cy="42" r="34" fill="none" stroke="#eef0f3" strokeWidth="9" />
                    {q != null && <circle cx="42" cy="42" r="34" fill="none" stroke={qc} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${C * q / 100} ${C}`} transform="rotate(-90 42 42)" />}
                    <text x="42" y="49" textAnchor="middle" fontSize="22" fontWeight="800" fill="#14181F">{q ?? '—'}</text>
                  </svg>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-500)' }}>{carrier ? 'Score' : r.rank ? (r.rank === 1 ? '1er' : `${r.rank}e`) : '—'}</div>
                    <div style={{ fontSize: 18, fontWeight: 800 }}>{r.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--gray-400)' }}>score qualité /100</div>
                    {r.prepN > 0 && <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--gray-600, #4b5563)', marginTop: 2 }}>⏱ Préparation moy. {dur(r.prepSum / r.prepN)} · {r.prepN} tournées</div>}
                    {r.ratingN > 0 && <div style={{ fontSize: 12, fontWeight: 700, color: '#92400e', marginTop: 2 }}>★ {(r.ratingSum / r.ratingN).toFixed(1).replace('.', ',')} / 5 · {r.ratingN} avis clients</div>}
                    {r.stars1.length > 0 && <button type="button" onClick={() => setOpen(open && open.n === r.name && open.k === 'star' ? null : { n: r.name, k: 'star' })} aria-expanded={!!(open && open.n === r.name && open.k === 'star')} style={{ marginTop: 4, background: '#fee2e2', color: '#991b1b', border: 'none', borderRadius: 999, padding: '2px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{r.stars1.length} avis à 1 étoile</button>}
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  {pills.map(([k, label, n, tot, v]) => { const [bg, fg] = pc(v); const isOpen = open && open.n === r.name && open.k === k; return (
                    <button key={k} type="button" disabled={!n} onClick={() => setOpen(isOpen ? null : { n: r.name, k })} aria-expanded={isOpen}
                      style={{ background: bg, color: fg, border: isOpen ? `2px solid ${fg}` : '2px solid transparent', borderRadius: 12, padding: '10px 12px', textAlign: 'left', cursor: n ? 'pointer' : 'default', font: 'inherit', minWidth: 0, gridColumn: k === 'imp' ? '1 / -1' : undefined }}>
                      <div style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.1 }}>{pct(n, tot)}</div>
                      <div style={{ fontSize: 12, fontWeight: 700 }}>{label}</div>
                      <div style={{ fontSize: 11, opacity: .8 }}>{n} / {tot}</div>
                    </button>) })}
                </div>
                {open && open.n === r.name && (() => { const list = { dep: r.lateDep, arr: r.lateArr, nb: r.notBackList, pc: r.parcelList, imp: r.impList, star: r.stars1 }[open.k]; return list && list.length ? (
                  <div style={{ marginTop: 12, padding: 10, background: 'var(--gray-50, #f9fafb)', borderRadius: 8, fontSize: 12, maxHeight: 220, overflow: 'auto' }}>
                    {open.k === 'dep' && list.map((x, i) => <div key={i}>{fr(x.day)} — <b>{x.code}</b> : créneau {x.slot}, départ {x.real} (+{x.d} min)</div>)}
                    {open.k === 'arr' && list.map((x, i) => <div key={i}>{fr(x.day)} — <b>{x.code}</b> : créneau {x.slot}, premier scan {x.real} (+{x.d} min)</div>)}
                    {open.k === 'nb' && list.map((x, i) => <div key={i}>{fr(x.day)} — <b>{x.code}</b> : {x.back}</div>)}
                    {open.k === 'star' && list.map((x, i) => <div key={i} style={{ marginBottom: 6 }}>{fr(x.day)} — <b>{x.code}</b> · tâche {x.ref || '—'}{x.bps.length ? <> · BP : {x.bps.join(', ')}</> : null}{x.comment ? <div style={{ color: 'var(--gray-500)', fontStyle: 'italic' }}>« {x.comment} »</div> : null}</div>)}
                    {open.k === 'pc' && <div style={{ marginBottom: 6 }}><button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '3px 10px' }} onClick={() => goParcels(r.name)}>Voir dans « Colis non rapatriés »</button></div>}
                    {open.k === 'imp' && list.map((x, i) => <div key={i}>{fr(x.day)} — <b>{x.code}</b> : BP {x.bp}</div>)}
                    {open.k === 'pc' && list.map((x, i) => <div key={i}>{fr(x.day)} — <b>{x.code}</b> : BP {x.bp}</div>)}
                  </div>) : null })()}
              </div>
            )
          })}
        </div>
        <p style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 10, lineHeight: 1.5 }}>
          <AlertTriangle size={12} style={{ verticalAlign: -2 }} /> Les retards se calculent sur les tournées dont le créneau a été enregistré (envoi ou « Enregistrer les créneaux » du plan de chargement) et dont l'heure Urbantz est connue. « Non rentrées le jour même » compte les jours passés (hors week-end) où la tournée avait des colis à retourner. Les colis en attente excluent ceux réceptionnés dans REFLEX ou livrés. Les pourcentages sont : départs et arrivées en retard sur les tournées avec créneau, non rentrées sur les tournées attendues, colis à rapatrier sur les colis à retourner (depuis le 16/11). Score qualité (sur 100) = 100 moins la moyenne pondérée de six défauts : départs en retard 30 %, arrivées en retard 15 %, non rentrées 15 %, colis à rapatrier 10 %, avis à 1 étoile 20 % (20 % d'avis à 1 étoile = défaut maximal), note client moyenne 10 % (5/5 = aucun défaut). Un critère sans donnée est ignoré ; le classement va du meilleur score au moins bon. Couleur de l'anneau : vert à partir de 90, jaune de 80 à 89, orange de 70 à 79, rouge en dessous de 70. Temps de préparation = du premier scan au départ du dépôt (les durées de plus de 3 h, aberrantes, sont écartées de la moyenne). Les tournées non reconnues sont signalées dans « Tournées de référence ».
        </p>
      </>}
      </div>
    </>
  )
}

