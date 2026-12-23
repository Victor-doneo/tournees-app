import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import { Camera, Trash2 } from 'lucide-react'
import CameraScanner from './CameraScanner'

const todayParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const tourLabel = t => t?.tours_references?.name || String(t?.name || '').split(' - ')[0] || '—'

// Contrôle volumineux : on scanne simplement les colis.
// Vert + n° de tournée = colis planifié sur la journée choisie ; jaune « Non planifié » = colis absent des tournées de ce jour.
export default function ControleVolumineux() {
  const [jour, setJour] = useState(todayParis())
  const [saisie, setSaisie] = useState('')
  const [cam, setCam] = useState(false)
  const [liste, setListe] = useState([])
  const jourRef = useRef(jour); jourRef.current = jour
  const inputRef = useRef(null)

  useEffect(() => {
    if (cam) return
    const t = setInterval(() => { if (inputRef.current && document.activeElement?.tagName !== 'INPUT' ) inputRef.current.focus() }, 400)
    inputRef.current?.focus()
    return () => clearInterval(t)
  }, [cam])

  const traiter = useCallback(async (code) => {
    const bc = String(code || '').trim()
    if (bc.length < 5) return
    const { data, error } = await supabase.from('parcels')
      .select('barcode, tours!inner(name, tours_references(name), delivery_dates!inner(delivery_date))')
      .eq('barcode', bc).eq('excluded', false).eq('tours.delivery_dates.delivery_date', jourRef.current)
    const tours = [...new Set((data || []).map(p => tourLabel(p.tours)))]
    const item = error
      ? { bc, etat: 'erreur', texte: 'Erreur de lecture' }
      : tours.length ? { bc, etat: 'ok', texte: tours.join(' / ') } : { bc, etat: 'non', texte: 'Non planifié' }
    setListe(l => [{ ...item, id: Date.now() + Math.random(), heure: new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris' }) }, ...l].slice(0, 200))
  }, [])

  const valider = () => { const c = saisie; setSaisie(''); traiter(c) }
  const dernier = liste[0]
  const couleur = e => e === 'ok' ? { bg: '#dcfce7', fg: '#166534', bd: '#16a34a' } : e === 'non' ? { bg: '#fef9c3', fg: '#854d0e', bd: '#eab308' } : { bg: '#fee2e2', fg: '#991b1b', bd: '#dc2626' }

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">Contrôle volumineux</h2>
        <p className="page-subtitle">Scannez les colis : vert avec la tournée s'ils sont planifiés ce jour, jaune « Non planifié » sinon.</p>
      </div>
      <div className="page-body">
        <div className="card" style={{ padding: 16, marginBottom: 16, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ fontSize: 13 }}>Journée de livraison{' '}
            <input type="date" className="form-control" style={{ display: 'inline-block', width: 'auto' }} value={jour} onChange={e => setJour(e.target.value)} />
          </label>
          <input ref={inputRef} className="form-control" style={{ flex: 1, minWidth: 220, fontFamily: 'monospace', fontSize: 18 }} inputMode="numeric" autoFocus placeholder="Scanner un colis…"
            value={saisie} onChange={e => setSaisie(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') valider() }} />
          <button type="button" className="btn btn-secondary" onClick={() => setCam(true)}><Camera size={14} /> Caméra</button>
          {liste.length > 0 && <button type="button" className="btn btn-ghost" onClick={() => setListe([])}><Trash2 size={14} /> Vider</button>}
        </div>

        {dernier && (() => { const c = couleur(dernier.etat); return (
          <div style={{ background: c.bg, color: c.fg, border: `3px solid ${c.bd}`, borderRadius: 12, padding: '20px 24px', marginBottom: 16, textAlign: 'center' }}>
            <div style={{ fontSize: 44, fontWeight: 800, lineHeight: 1.1 }}>{dernier.texte}</div>
            <div style={{ fontFamily: 'monospace', fontSize: 16, marginTop: 6 }}>{dernier.bc}</div>
          </div>) })()}

        {liste.length > 0 && (
          <div className="card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 16px', fontSize: 13, color: 'var(--gray-500)' }}>
              {liste.length} scan(s) · {liste.filter(x => x.etat === 'ok').length} planifié(s) · {liste.filter(x => x.etat === 'non').length} non planifié(s)
            </div>
            <table className="table" style={{ width: '100%' }}>
              <tbody>
                {liste.map(x => { const c = couleur(x.etat); return (
                  <tr key={x.id} style={{ background: c.bg }}>
                    <td style={{ fontFamily: 'monospace', padding: '6px 16px' }}>{x.bc}</td>
                    <td style={{ fontWeight: 700, color: c.fg }}>{x.texte}</td>
                    <td style={{ color: 'var(--gray-500)', fontSize: 12 }}>{x.heure}</td>
                  </tr>) })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {cam && <CameraScanner onScan={traiter} onClose={() => setCam(false)} />}
    </>
  )
}
