import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './AuthContext'
import { ClipboardCheck, X, MapPin, Trash2, Download, Save } from 'lucide-react'
import toast from 'react-hot-toast'

// Inventaire « à blanc » : on scanne un emplacement puis les BP qui s'y trouvent, sans voir le stock attendu.
// À la fin, comparaison avec le dernier relevé REFLEX : manquants, en trop, déplacés.
const norm = s => String(s || '').toUpperCase().replace(/\s+/g, '')
const KEY = 'inventaire-blanc-en-cours'
const lire = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } }
const ecrire = v => { try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY) } catch { /* stockage indisponible */ } }

export default function StockInventaire({ rows, jour, onClose }) {
  const { profile } = useAuth()
  const init = lire()
  const [emp, setEmp] = useState(init?.emp || '')
  const [scans, setScans] = useState(init?.scans || []) // { emp, bp, t }
  const [saisie, setSaisie] = useState('')
  const [attendEmp, setAttendEmp] = useState(!init?.emp) // le prochain scan est un emplacement
  const [fini, setFini] = useState(false)
  const [saving, setSaving] = useState(false)
  const ref = useRef(null)

  useEffect(() => { ecrire(fini ? null : { emp, scans }) }, [emp, scans, fini])
  useEffect(() => {
    if (fini) return
    const t = setInterval(() => { if (ref.current && document.activeElement !== ref.current) ref.current.focus() }, 400)
    ref.current?.focus()
    return () => clearInterval(t)
  }, [fini])

  const empConnus = useMemo(() => new Set(rows.map(r => norm(r.emplacement)).filter(Boolean)), [rows])
  const bpConnus = useMemo(() => new Set(rows.map(r => norm(r.reference)).filter(Boolean)), [rows])
  const dansEmp = scans.filter(s => norm(s.emp) === norm(emp))

  function valider(e) {
    e.preventDefault()
    const v = saisie.trim(); setSaisie('')
    if (!v) return
    // Un code qui est un emplacement connu (et pas un BP connu) change d'emplacement, sinon c'est un BP
    const estEmp = attendEmp || (empConnus.has(norm(v)) && !bpConnus.has(norm(v)))
    if (estEmp) { setEmp(v.toUpperCase()); setAttendEmp(false); toast.success(`Emplacement ${v.toUpperCase()}`); return }
    if (!emp) { toast.error("Scanne d'abord un emplacement"); setAttendEmp(true); return }
    if (scans.some(s => norm(s.emp) === norm(emp) && norm(s.bp) === norm(v))) { toast('Déjà scanné ici', { icon: '↺' }); return }
    setScans(s => [...s, { emp, bp: v, t: Date.now() }])
  }
  const annuler = bp => setScans(s => s.filter(x => !(norm(x.emp) === norm(emp) && x.bp === bp)))
  const recommencer = () => { if (window.confirm("Abandonner cet inventaire ?")) { setScans([]); setEmp(''); setAttendEmp(true); ecrire(null); onClose() } }

  // Comparaison avec le relevé : ne porte que sur les emplacements comptés
  const resultat = useMemo(() => {
    if (!fini) return null
    const empsComptes = new Set(scans.map(s => norm(s.emp)))
    const scannes = new Map() // bp -> emplacements où il a été vu
    for (const s of scans) { const k = norm(s.bp); scannes.set(k, [...(scannes.get(k) || []), norm(s.emp)]) }
    const attendus = rows.filter(r => empsComptes.has(norm(r.emplacement)))
    const ok = [], manquants = [], enTrop = [], deplaces = []
    for (const r of attendus) {
      const vu = scannes.get(norm(r.reference))
      if (vu?.includes(norm(r.emplacement))) ok.push(r)
      else if (vu) deplaces.push({ bp: r.reference, designation: r.designation, attendu: r.emplacement, trouve: vu.join(', ') })
      else manquants.push(r)
    }
    const attendusPar = new Map(); for (const r of rows) attendusPar.set(norm(r.reference), [...(attendusPar.get(norm(r.reference)) || []), r.emplacement])
    const vusLa = new Set(deplaces.map(d => norm(d.bp)))
    for (const s of scans) {
      const k = norm(s.bp); const att = attendusPar.get(k)
      if (att?.some(a => norm(a) === norm(s.emp))) continue
      if (vusLa.has(k)) continue
      enTrop.push({ bp: s.bp, emp: s.emp, attendu: att ? att.join(', ') : '' }) // attendu vide = inconnu du stock
    }
    return { ok, manquants, enTrop, deplaces, nbEmp: empsComptes.size, nbScans: scans.length }
  }, [fini, scans, rows])

  const exportCsv = () => {
    const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
    const l = [['Type', 'BP', 'Désignation', 'Emplacement attendu', 'Emplacement trouvé']]
    resultat.manquants.forEach(r => l.push(['Manquant', r.reference, r.designation, r.emplacement, '']))
    resultat.deplaces.forEach(d => l.push(['Déplacé', d.bp, d.designation, d.attendu, d.trouve]))
    resultat.enTrop.forEach(d => l.push([d.attendu ? 'En trop (attendu ailleurs)' : 'En trop (inconnu du stock)', d.bp, '', d.attendu, d.emp]))
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + l.map(x => x.map(esc).join(';')).join('\n')], { type: 'text/csv;charset=utf-8' }))
    a.download = `inventaire-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
  }
  async function enregistrer() {
    setSaving(true)
    const { error } = await supabase.from('inventaires_blancs').insert({
      releve_jour: jour, par: profile?.full_name || profile?.email || null,
      nb_emplacements: resultat.nbEmp, nb_scans: resultat.nbScans,
      ecarts: { manquants: resultat.manquants.map(r => ({ bp: r.reference, emp: r.emplacement })), en_trop: resultat.enTrop, deplaces: resultat.deplaces },
      scans,
    })
    setSaving(false)
    if (error) toast.error(`${error.message} (migration supabase_migration_inventaire_blanc.sql lancée ?)`)
    else { toast.success('Inventaire enregistré'); ecrire(null); onClose() }
  }

  const T = ({ titre, n, couleur, children }) => (
    <div className="card" style={{ marginBottom: 12, overflow: 'hidden' }}>
      <div className="card-header"><div className="card-title" style={{ color: couleur }}>{titre} ({n})</div></div>
      {n ? <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>{children}</table></div> : <div style={{ padding: 14, fontSize: 13, color: 'var(--gray-400)' }}>Aucun</div>}
    </div>
  )

  return (
    <div className="card" style={{ marginBottom: 16, overflow: 'hidden' }}>
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div className="card-title"><ClipboardCheck size={16} style={{ verticalAlign: -3 }} /> Inventaire à blanc</div>
          <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1 }}>Comparé au relevé REFLEX du {jour ? jour.split('-').reverse().join('/') : '—'}</div>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={fini ? onClose : recommencer}><X size={14} /> {fini ? 'Fermer' : 'Abandonner'}</button>
      </div>

      {!fini ? (
        <div style={{ padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, fontSize: 15 }}>
            <MapPin size={16} /> Emplacement : <strong>{emp || '— à scanner —'}</strong>
            {emp && <button className="btn btn-secondary btn-sm" onClick={() => setAttendEmp(true)} style={{ marginLeft: 'auto' }}>Emplacement suivant</button>}
          </div>
          <form onSubmit={valider}>
            <input ref={ref} className="form-input" value={saisie} onChange={e => setSaisie(e.target.value)} autoComplete="off" autoCapitalize="characters"
              placeholder={attendEmp ? "Scanner l'emplacement" : 'Scanner un BP (ou un autre emplacement)'} style={{ width: '100%', fontSize: 16, padding: '10px 12px', borderColor: attendEmp ? 'var(--orange, #d97706)' : undefined }} />
          </form>
          <div style={{ margin: '12px 0 6px', fontSize: 13, color: 'var(--gray-500)' }}>{dansEmp.length} BP scannés ici · {scans.length} au total · {new Set(scans.map(s => norm(s.emp))).size} emplacement(s)</div>
          <div style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--gray-100)', borderRadius: 6 }}>
            {[...dansEmp].reverse().map(s => (
              <div key={s.bp} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 12px', borderTop: '1px solid var(--gray-100)', fontSize: 13 }}>
                <span style={{ fontWeight: 600 }}>{s.bp}</span>
                <button className="btn btn-secondary btn-sm" onClick={() => annuler(s.bp)} title="Retirer"><Trash2 size={12} /></button>
              </div>
            ))}
            {!dansEmp.length && <div style={{ padding: 12, fontSize: 13, color: 'var(--gray-400)' }}>Aucun BP scanné sur cet emplacement</div>}
          </div>
          <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={!scans.length} onClick={() => setFini(true)}>Terminer et comparer</button>
        </div>
      ) : (
        <div style={{ padding: 16 }}>
          <div style={{ fontSize: 14, marginBottom: 12 }}>{resultat.nbEmp} emplacement(s) · {resultat.nbScans} BP scannés · <strong style={{ color: '#059669' }}>{resultat.ok.length} conformes</strong></div>
          <T titre="Manquants (au stock, non trouvés)" n={resultat.manquants.length} couleur="#dc2626">
            <thead><tr style={{ textAlign: 'left', fontSize: 12, color: 'var(--gray-500)' }}><th style={{ padding: '8px 16px' }}>BP</th><th>Désignation</th><th>Emplacement attendu</th></tr></thead>
            <tbody>{resultat.manquants.map((r, i) => <tr key={i} style={{ borderTop: '1px solid var(--gray-100)' }}><td style={{ padding: '6px 16px', fontWeight: 600 }}>{r.reference}</td><td>{r.designation}</td><td>{r.emplacement}</td></tr>)}</tbody>
          </T>
          <T titre="Déplacés (trouvés sur un autre emplacement compté)" n={resultat.deplaces.length} couleur="#d97706">
            <thead><tr style={{ textAlign: 'left', fontSize: 12, color: 'var(--gray-500)' }}><th style={{ padding: '8px 16px' }}>BP</th><th>Attendu</th><th>Trouvé</th></tr></thead>
            <tbody>{resultat.deplaces.map((d, i) => <tr key={i} style={{ borderTop: '1px solid var(--gray-100)' }}><td style={{ padding: '6px 16px', fontWeight: 600 }}>{d.bp}</td><td>{d.attendu}</td><td>{d.trouve}</td></tr>)}</tbody>
          </T>
          <T titre="En trop (scannés, non attendus ici)" n={resultat.enTrop.length} couleur="#2563eb">
            <thead><tr style={{ textAlign: 'left', fontSize: 12, color: 'var(--gray-500)' }}><th style={{ padding: '8px 16px' }}>BP</th><th>Trouvé sur</th><th>Attendu sur</th></tr></thead>
            <tbody>{resultat.enTrop.map((d, i) => <tr key={i} style={{ borderTop: '1px solid var(--gray-100)' }}><td style={{ padding: '6px 16px', fontWeight: 600 }}>{d.bp}</td><td>{d.emp}</td><td>{d.attendu || 'inconnu du stock'}</td></tr>)}</tbody>
          </T>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-secondary" onClick={() => setFini(false)}>Reprendre le comptage</button>
            <button className="btn btn-secondary" onClick={exportCsv}><Download size={14} /> CSV</button>
            <button className="btn btn-primary" onClick={enregistrer} disabled={saving}><Save size={14} /> Enregistrer l'inventaire</button>
          </div>
        </div>
      )}
    </div>
  )
}
