import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { Boxes, Search, Download, ClipboardCheck, Zap } from 'lucide-react'
import StockInventaire from './StockInventaire'

const parisDay = d => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d)
const fr = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''

export default function Stock() {
  const [refs, setRefs] = useState(new Set()) // codes des tournées de référence (emplacement = tournée -> « Planifié »)
  const [jours, setJours] = useState([]) // relevés disponibles
  const [jour, setJour] = useState('')
  const [rows, setRows] = useState([])
  const [q, setQ] = useState('')
  const [tri, setTri] = useState({ k: 'emplacement', sens: 1 }) // tri du tableau (par emplacement par défaut)
  const [qual, setQual] = useState('') // filtre qualité (LIV, REP, CAR…)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [spot, setSpot] = useState(null) // extraction spot { demandee_at, releve_at, lignes }
  const [maintenant, setMaintenant] = useState(Date.now())
  const [inventaire, setInventaire] = useState(() => { try { return !!localStorage.getItem('inventaire-blanc-en-cours') } catch { return false } })

  useEffect(() => {
    (async () => {
      let { data, error } = await supabase.from('tours_references').select('name, urbantz_alias')
      if (error) ({ data } = await supabase.from('tours_references').select('name'))
      const norm = s => String(s || '').toUpperCase().replace(/\s+/g, '')
      const s = new Set()
      for (const r of data || []) { if (r.name) s.add(norm(r.name)); for (const a of String(r.urbantz_alias || '').split(/[,;\s]+/).filter(Boolean)) s.add(norm(a)) }
      setRefs(s)
    })()
  }, [])

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.from('stock_runs').select('jour, lignes, updated_at').order('jour', { ascending: false }).limit(120)
      if (error) { setErr(`${error.message} (migration supabase_migration_stock.sql lancée ?)`); setLoading(false); return }
      setJours(data || []); setJour(data?.[0]?.jour || ''); if (!data?.length) setLoading(false)
    })()
  }, [])

  const chargerSpot = async () => { const { data } = await supabase.from('stock_spot').select('demandee_at, releve_at, lignes').eq('id', 1).maybeSingle(); setSpot(data || null) }
  useEffect(() => { chargerSpot(); const t = setInterval(() => { setMaintenant(Date.now()); chargerSpot() }, 10000); return () => clearInterval(t) }, [])
  const spotPret = !!(spot?.releve_at && (!spot.demandee_at || Date.parse(spot.releve_at) >= Date.parse(spot.demandee_at)))
  const spotEnCours = !!(spot?.demandee_at && !spotPret && maintenant - Date.parse(spot.demandee_at) < 30 * 60000)
  const spotEchec = !!(spot?.demandee_at && !spotPret && !spotEnCours)
  useEffect(() => { if (jour === 'spot' && spot && !spotPret && !spotEnCours) setJour(jours[0]?.jour || '') }, [jour, spot, spotPret, spotEnCours])
  async function demanderSpot() {
    await supabase.from('stock_spot_snapshots').delete().gte('id', 0) // la précédente est supprimée
    const { error } = await supabase.from('stock_spot').upsert({ id: 1, demandee_at: new Date().toISOString(), releve_at: null, lignes: 0 })
    if (error) { setErr(`${error.message} (migration supabase_migration_stock_spot.sql lancée ?)`); return }
    setJour('spot'); setRows([]); chargerSpot()
  }
  const heure = d => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })

  useEffect(() => {
    if (!jour) return
    let stop = false
    ;(async () => {
      setLoading(true)
      const all = []
      if (jour === 'spot') {
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabase.from('stock_spot_snapshots').select('reference, designation, quantite, emplacement, extra').order('reference').range(from, from + 999)
          if (error) { if (!stop) setErr(error.message); break }
          all.push(...(data || [])); if ((data || []).length < 1000) break
        }
        if (!stop) { setRows(all); setLoading(false) }
        return
      }
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from('stock_snapshots').select('reference, designation, quantite, emplacement, extra').eq('jour', jour).order('reference').range(from, from + 999)
        if (error) { if (!stop) setErr(error.message); break }
        all.push(...(data || [])); if ((data || []).length < 1000) break
      }
      if (!stop) { setRows(all); setLoading(false) }
    })()
    return () => { stop = true }
  }, [jour, spotPret])

  // Une ligne LIV ou REP dont l'emplacement est une tournée de référence (nom ou alias, ou un mot de l'emplacement) est « Planifié »
  const estTournee = emp => {
    const e = String(emp || '').toUpperCase()
    if (!e.trim()) return false
    if (refs.has(e.replace(/\s+/g, ''))) return true
    return e.split(/[^A-Z0-9]+/).filter(Boolean).some(w => refs.has(w))
  }
  const client = r => String(r.reference || '').trim().startsWith('51') ? 'CDISCOUNT' : 'EXTERNE'
  const qualite = r => {
    const k = (r.extra?.qualite || '').trim() || '—'
    return (k === 'LIV' || k === 'REP') && estTournee(r.emplacement) ? 'Planifié' : k
  }
  const parQualite = useMemo(() => {
    const m = {}
    for (const r of rows) { const k = qualite(r); m[k] = (m[k] || 0) + (Number(r.quantite) || 1) }
    return Object.entries(m).sort((a, b) => b[1] - a[1])
  }, [rows, refs])
  const shown = useMemo(() => {
    const k = q.trim().toUpperCase()
    const val = r => tri.k === 'qualite' ? qualite(r) : tri.k === 'client' ? client(r) : tri.k === 'quantite' ? Number(r.quantite) || 0 : String(r[tri.k] ?? '')
    const cmp = (a, b) => { const x = val(a), y = val(b); return typeof x === 'number' ? x - y : x.localeCompare(y, 'fr', { numeric: true, sensitivity: 'base' }) }
    return rows.filter(r => (!qual || qualite(r) === qual) && (!k || `${r.reference || ''} ${r.designation || ''} ${r.emplacement || ''} ${qualite(r)} ${client(r)}`.toUpperCase().includes(k)))
      .sort((a, b) => tri.sens * cmp(a, b) || String(a.reference ?? '').localeCompare(String(b.reference ?? ''), 'fr', { numeric: true }))
  }, [rows, q, qual, refs, tri])
  const total = useMemo(() => shown.reduce((s, r) => s + (Number(r.quantite) || 0), 0), [shown])
  const run = jours.find(j => j.jour === jour)
  const estSpot = jour === 'spot'

  const exportCsv = () => {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const csv = ['Référence;Client;Désignation;Qualité;Quantité;Emplacement;Date de réception', ...shown.map(r => [r.reference, client(r), r.designation, qualite(r), r.quantite, r.emplacement, r.extra?.date_reception].map(esc).join(';'))].join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })); a.download = `stock-${jour}.csv`; a.click()
  }

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">Stock</h2>
        <p className="page-subtitle">Relevé du stock REFLEX, récupéré chaque soir après l'envoi du mail de fin de journée</p>
      </div>
      <div className="page-body">
        {inventaire && <StockInventaire rows={rows} jour={estSpot ? parisDay(new Date()) : jour} onClose={() => setInventaire(false)} />}
        {err && <div className="card" style={{ padding: 14, color: 'var(--red)', marginBottom: 16 }}>{err}</div>}
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-header" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div className="card-title">{estSpot ? `Extraction spot${spot?.releve_at ? ` de ${heure(spot.releve_at)}` : ''}` : jour ? `Stock du ${fr(jour)}` : 'Aucun relevé'}</div>
              {estSpot && <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1 }}>{spotEnCours ? 'Extraction en cours (compter quelques minutes)…' : spotEchec ? 'Extraction non aboutie : relance-la' : `${spot?.lignes || 0} lignes · supprimée au relevé du soir`}</div>}
              {!estSpot && run && <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1 }}>{run.lignes} lignes · relevé à {new Date(run.updated_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}</div>}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <select className="form-input" value={jour} onChange={e => setJour(e.target.value)} style={{ padding: '6px 10px' }}>
                {(spotPret || spotEnCours) && <option value="spot">Spot{spot?.releve_at ? ` (${heure(spot.releve_at)})` : ' (en cours)'}</option>}
                {jours.map(j => <option key={j.jour} value={j.jour}>{j.jour.split('-').reverse().join('/')}</option>)}
              </select>
              <button className="btn btn-secondary btn-sm" onClick={demanderSpot} disabled={spotEnCours} title="Relevé immédiat du stock REFLEX, supprimé au relevé du soir"><Zap size={14} /> {spotEnCours ? 'Extraction en cours…' : 'Extraction spot'}</button>
              <button className="btn btn-sm" style={{ background: '#fff', border: '1px solid var(--gray-300, #d1d5db)' }} onClick={() => setInventaire(true)} disabled={!rows.length}><ClipboardCheck size={14} /> Inventaire</button>
              <button className="btn btn-secondary btn-sm" onClick={exportCsv} disabled={!shown.length}><Download size={14} /> CSV</button>
            </div>
          </div>
          <div style={{ padding: '10px 16px', borderBottom: '1px solid var(--gray-100)', position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 26, top: 21, color: 'var(--gray-400)' }} />
            <input className="form-input" placeholder="Rechercher une référence, une désignation ou un emplacement" value={q} onChange={e => setQ(e.target.value)} style={{ paddingLeft: 32, width: '100%' }} />
          </div>
          {parQualite.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '10px 16px', borderBottom: '1px solid var(--gray-100)' }}>
              <button className={`btn btn-sm ${!qual ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setQual('')}>Toutes ({rows.length})</button>
              {parQualite.map(([k, n]) => <button key={k} className={`btn btn-sm ${qual === k ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setQual(qual === k ? '' : k)}>{k} ({n})</button>)}
            </div>
          )}
          {loading ? <div className="loading-center" style={{ padding: 32 }}><div className="spinner dark" /></div>
            : !jours.length ? <div className="empty-state" style={{ padding: 32 }}><Boxes size={32} className="empty-state-icon" /><p className="empty-state-title">Aucun relevé de stock pour l'instant</p><p className="empty-state-sub">Le premier relevé apparaîtra après le prochain passage du robot du soir.</p></div>
            : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead><tr style={{ textAlign: 'left', color: 'var(--gray-500)', fontSize: 12 }}>
                    {[['reference', 'Référence', { padding: '8px 16px' }], ['client', 'Client', {}], ['designation', 'Désignation', {}], ['qualite', 'Qualité', {}], ['quantite', 'Quantité', { textAlign: 'right' }], ['emplacement', 'Emplacement', { padding: '0 16px' }]].map(([k, l, st]) =>
                      <th key={k} style={{ ...st, cursor: 'pointer', userSelect: 'none' }} onClick={() => setTri(t => ({ k, sens: t.k === k ? -t.sens : 1 }))}>{l}{tri.k === k ? (tri.sens === 1 ? ' ▲' : ' ▼') : ''}</th>)}
                  </tr></thead>
                  <tbody>
                    {shown.slice(0, 1000).map((r, i) => (
                      <tr key={i} style={{ borderTop: '1px solid var(--gray-100)' }}>
                        <td style={{ padding: '7px 16px', fontWeight: 600 }}>{r.reference}</td><td>{client(r)}</td><td>{r.designation}</td><td>{qualite(r)}</td>
                        <td style={{ textAlign: 'right' }}>{r.quantite ?? ''}</td><td style={{ padding: '0 16px' }}>{r.emplacement}</td>
                      </tr>
                    ))}
                    <tr style={{ borderTop: '2px solid var(--gray-200, #e5e7eb)', fontWeight: 700 }}><td style={{ padding: '8px 16px' }}>Total ({shown.length} lignes)</td><td /><td /><td /><td style={{ textAlign: 'right' }}>{total}</td><td /></tr>
                  </tbody>
                </table>
                {shown.length > 1000 && <div style={{ padding: 10, fontSize: 12, color: 'var(--gray-400)' }}>Affichage limité aux 1 000 premières lignes : affine la recherche ou exporte en CSV.</div>}
              </div>
            )}
        </div>
      </div>
    </>
  )
}
