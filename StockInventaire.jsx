import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './AuthContext'
import { ClipboardCheck, X, MapPin, Trash2, Download, Save, ArrowLeft, Search } from 'lucide-react'
import toast from 'react-hot-toast'

// Inventaire : on choisit (ou scanne) un emplacement, on scanne les BP qu'il contient et les écarts
// avec le relevé REFLEX s'affichent tout de suite (manquants / en trop / trouvés ailleurs).
const norm = s => String(s || '').toUpperCase().replace(/\s+/g, '')
const KEY = 'inventaire-blanc-en-cours'
const lire = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } }
const ecrire = v => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY) } catch { /* stockage indisponible */ } }

export default function StockInventaire({ rows, jour, onClose }) {
  const { profile } = useAuth()
  const init = lire()
  const [scans, setScans] = useState(init?.scans || []) // { emp, bp }
  const [empCourant, setEmpCourant] = useState(init?.emp || null) // clé normalisée
  const [saisie, setSaisie] = useState('')
  const [q, setQ] = useState('')
  const [bilan, setBilan] = useState(false)
  const [saving, setSaving] = useState(false)
  const ref = useRef(null)

  useEffect(() => { ecrire({ scans, emp: empCourant }) }, [scans, empCourant])
  useEffect(() => {
    if (!empCourant) return
    const t = setInterval(() => { if (ref.current && document.activeElement !== ref.current) ref.current.focus() }, 400)
    ref.current?.focus()
    return () => clearInterval(t)
  }, [empCourant])

  // Emplacements du relevé : { cle, nom, bps: [rows] }
  const emps = useMemo(() => {
    const m = new Map()
    for (const r of rows) {
      const k = norm(r.emplacement); if (!k) continue
      if (!m.has(k)) m.set(k, { cle: k, nom: r.emplacement, bps: [] })
      m.get(k).bps.push(r)
    }
    return [...m.values()].sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { numeric: true }))
  }, [rows])
  const parCle = useMemo(() => new Map(emps.map(e => [e.cle, e])), [emps])
  const bpConnus = useMemo(() => new Set(rows.map(r => norm(r.reference))), [rows])
  const attenduPar = useMemo(() => { const m = new Map(); for (const r of rows) { const k = norm(r.reference); m.set(k, [...(m.get(k) || []), r.emplacement]) } return m }, [rows])

  // Écarts d'un emplacement (null si pas commencé)
  function ecarts(e) {
    const mes = scans.filter(s => norm(s.emp) === e.cle)
    const vus = new Set(mes.map(s => norm(s.bp)))
    const attendus = new Set(e.bps.map(r => norm(r.reference)))
    const manquants = e.bps.filter(r => !vus.has(norm(r.reference))).map(r => {
      const ailleurs = [...new Set(scans.filter(s => norm(s.bp) === norm(r.reference) && norm(s.emp) !== e.cle).map(s => s.emp))]
      return { ...r, ailleurs: ailleurs.join(', ') }
    })
    const enTrop = mes.filter(s => !attendus.has(norm(s.bp))).map(s => ({ bp: s.bp, attendu: (attenduPar.get(norm(s.bp)) || []).join(', ') }))
    return { nbScans: mes.length, nbAttendus: e.bps.length, manquants, enTrop, ok: mes.length - enTrop.length, commence: mes.length > 0 }
  }
  const stats = useMemo(() => { const m = new Map(); for (const e of emps) m.set(e.cle, ecarts(e)); return m }, [emps, scans])
  const cur = empCourant ? (parCle.get(empCourant) || { cle: empCourant, nom: empCourant, bps: [] }) : null
  const ec = cur ? (stats.get(cur.cle) || ecarts(cur)) : null

  function valider(e) {
    e.preventDefault()
    const v = saisie.trim(); setSaisie('')
    if (!v) return
    const k = norm(v)
    if (parCle.has(k) && !bpConnus.has(k)) { setEmpCourant(k); toast.success(`Emplacement ${parCle.get(k).nom}`); return }
    if (!cur) return
    if (scans.some(s => norm(s.emp) === cur.cle && norm(s.bp) === k)) { toast('Déjà scanné ici', { icon: '↺' }); return }
    setScans(s => [...s, { emp: cur.nom, bp: v }])
  }
  const retirer = bp => setScans(s => s.filter(x => !(norm(x.emp) === cur.cle && x.bp === bp)))
  const abandonner = () => { if (window.confirm('Abandonner cet inventaire ?')) { setScans([]); setEmpCourant(null); ecrire(null); onClose() } }

  const comptes = emps.filter(e => stats.get(e.cle)?.commence)
  const avecEcart = comptes.filter(e => { const s = stats.get(e.cle); return s.manquants.length || s.enTrop.length })
  const filtres = useMemo(() => { const k = q.trim().toUpperCase(); return k ? emps.filter(e => e.nom.toUpperCase().includes(k)) : emps }, [emps, q])

  const exportCsv = () => {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const l = [['Emplacement', 'Type', 'BP', 'Désignation', 'Attendu / trouvé ailleurs']]
    for (const e of comptes) { const s = stats.get(e.cle)
      s.manquants.forEach(r => l.push([e.nom, 'Manquant', r.reference, r.designation, r.ailleurs ? `trouvé en ${r.ailleurs}` : '']))
      s.enTrop.forEach(r => l.push([e.nom, 'En trop', r.bp, '', r.attendu ? `attendu en ${r.attendu}` : 'inconnu du stock'])) }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + l.map(x => x.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' }))
    a.download = `inventaire-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
  }
  async function enregistrer() {
    setSaving(true)
    const ecartsJ = comptes.map(e => { const s = stats.get(e.cle); return { emp: e.nom, manquants: s.manquants.map(r => r.reference), en_trop: s.enTrop.map(r => r.bp) } })
    const { error } = await supabase.from('inventaires_blancs').insert({
      releve_jour: jour, par: profile?.full_name || profile?.email || null,
      nb_emplacements: comptes.length, nb_scans: scans.length, ecarts: ecartsJ, scans,
    })
    setSaving(false)
    if (error) toast.error(`${error.message} (migration supabase_migration_inventaire_blanc.sql lancée ?)`)
    else { toast.success('Inventaire enregistré'); setScans([]); setEmpCourant(null); ecrire(null); onClose() }
  }

  const entete = (
    <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <div>
        <div className="card-title"><ClipboardCheck size={16} style={{ verticalAlign: -3 }} /> Inventaire</div>
        <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1 }}>Comparé au relevé REFLEX du {jour ? jour.split('-').reverse().join('/') : '—'}</div>
      </div>
      <button className="btn btn-secondary btn-sm" onClick={abandonner}><X size={14} /> Abandonner</button>
    </div>
  )
  const th = { textAlign: 'left', fontSize: 12, color: 'var(--gray-500)' }

  // ---- Bilan
  if (bilan) return (
    <div className="card" style={{ marginBottom: 16, overflow: 'hidden' }}>{entete}
      <div style={{ padding: 16 }}>
        <div style={{ fontSize: 14, marginBottom: 12 }}>{comptes.length} emplacement(s) comptés · {scans.length} BP scannés · <strong style={{ color: '#dc2626' }}>{avecEcart.length} avec écart</strong></div>
        {avecEcart.map(e => { const s = stats.get(e.cle); return (
          <div key={e.cle} style={{ borderTop: '1px solid var(--gray-100)', padding: '8px 0', fontSize: 13 }}>
            <strong>{e.nom}</strong>
            {s.manquants.length > 0 && <div style={{ color: '#dc2626' }}>Manquants : {s.manquants.map(r => r.reference + (r.ailleurs ? ` (vu en ${r.ailleurs})` : '')).join(', ')}</div>}
            {s.enTrop.length > 0 && <div style={{ color: '#2563eb' }}>En trop : {s.enTrop.map(r => r.bp + (r.attendu ? ` (attendu en ${r.attendu})` : ' (inconnu)')).join(', ')}</div>}
          </div>) })}
        {!avecEcart.length && <div style={{ color: '#059669' }}>Aucun écart 🎉</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
          <button className="btn btn-secondary" onClick={() => setBilan(false)}>Reprendre</button>
          <button className="btn btn-secondary" onClick={exportCsv}><Download size={14} /> CSV</button>
          <button className="btn btn-primary" onClick={enregistrer} disabled={saving}><Save size={14} /> Enregistrer</button>
        </div>
      </div>
    </div>)

  // ---- Un emplacement ouvert
  if (cur) return (
    <div className="card" style={{ marginBottom: 16, overflow: 'hidden' }}>{entete}
      <div style={{ padding: 16 }}>
        <button className="btn btn-secondary btn-sm" onClick={() => setEmpCourant(null)}><ArrowLeft size={14} /> Emplacements</button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '12px 0', fontSize: 16 }}><MapPin size={16} /> <strong>{cur.nom}</strong>
          <span style={{ marginLeft: 'auto', fontSize: 14, color: 'var(--gray-500)' }}>{ec.ok} / {ec.nbAttendus} trouvés</span></div>
        <form onSubmit={valider}>
          <input ref={ref} className="form-input" value={saisie} onChange={e => setSaisie(e.target.value)} autoComplete="off" autoCapitalize="characters"
            placeholder="Scanner un BP (ou un autre emplacement)" style={{ width: '100%', fontSize: 16, padding: '10px 12px' }} />
        </form>
        {ec.enTrop.length > 0 && (
          <div style={{ marginTop: 12, border: '1px solid #bfdbfe', background: '#eff6ff', borderRadius: 6, padding: 10 }}>
            <div style={{ fontWeight: 600, color: '#2563eb', marginBottom: 4 }}>En trop ({ec.enTrop.length})</div>
            {ec.enTrop.map(r => <div key={r.bp} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '2px 0' }}>
              <span><strong>{r.bp}</strong> — {r.attendu ? `attendu en ${r.attendu}` : 'inconnu du stock'}</span>
              <button className="btn btn-secondary btn-sm" onClick={() => retirer(r.bp)} title="Retirer"><Trash2 size={12} /></button></div>)}
          </div>)}
        <div style={{ marginTop: 12, border: `1px solid ${ec.manquants.length ? '#fecaca' : '#bbf7d0'}`, background: ec.manquants.length ? '#fef2f2' : '#f0fdf4', borderRadius: 6, padding: 10, maxHeight: 340, overflowY: 'auto' }}>
          <div style={{ fontWeight: 600, color: ec.manquants.length ? '#dc2626' : '#059669', marginBottom: 4 }}>
            {ec.manquants.length ? `Manquants / reste à trouver (${ec.manquants.length})` : 'Tout est là ✓'}</div>
          {ec.manquants.map(r => <div key={r.reference} style={{ fontSize: 13, padding: '2px 0' }}><strong>{r.reference}</strong>{r.designation ? ` — ${r.designation}` : ''}{r.ailleurs ? <em> (vu en {r.ailleurs})</em> : null}</div>)}
        </div>
        <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => setEmpCourant(null)}>Emplacement terminé</button>
      </div>
    </div>)

  // ---- Liste des emplacements
  return (
    <div className="card" style={{ marginBottom: 16, overflow: 'hidden' }}>{entete}
      <div style={{ padding: 16 }}>
        <div style={{ position: 'relative', marginBottom: 10 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: 12, color: 'var(--gray-400)' }} />
          <input className="form-input" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { const k = norm(q); if (parCle.has(k)) { setEmpCourant(k); setQ('') } else if (filtres.length === 1) { setEmpCourant(filtres[0].cle); setQ('') } } }}
            placeholder="Rechercher ou scanner un emplacement" style={{ width: '100%', paddingLeft: 32 }} />
        </div>
        <div style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 8 }}>{comptes.length} / {emps.length} emplacements comptés · {avecEcart.length} avec écart</div>
        <div style={{ maxHeight: 420, overflowY: 'auto', border: '1px solid var(--gray-100)', borderRadius: 6 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={th}><th style={{ padding: '8px 12px' }}>Emplacement</th><th style={{ textAlign: 'right' }}>BP</th><th style={{ padding: '0 12px' }}>État</th></tr></thead>
            <tbody>{filtres.map(e => { const s = stats.get(e.cle); const ecart = s.manquants.length + s.enTrop.length
              return <tr key={e.cle} onClick={() => setEmpCourant(e.cle)} style={{ borderTop: '1px solid var(--gray-100)', cursor: 'pointer' }}>
                <td style={{ padding: '9px 12px', fontWeight: 600 }}>{e.nom}</td><td style={{ textAlign: 'right' }}>{e.bps.length}</td>
                <td style={{ padding: '0 12px', color: !s.commence ? 'var(--gray-400)' : ecart ? '#dc2626' : '#059669' }}>{!s.commence ? 'à faire' : ecart ? `${ecart} écart(s)` : 'conforme'}</td></tr> })}</tbody>
          </table>
        </div>
        <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={!comptes.length} onClick={() => setBilan(true)}>Terminer l'inventaire</button>
      </div>
    </div>)
}
