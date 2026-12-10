import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { RefreshCw, Boxes } from 'lucide-react'

const fr = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : ''

// Références non validées dans REFLEX (chargements à icône violette), avec leur emplacement dans le dernier relevé de stock
export default function ReflexNonValidees() {
  const [rows, setRows] = useState([])
  const [jour, setJour] = useState('')
  const [stock, setStock] = useState({})
  const [releve, setReleve] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)

  async function charger() {
    setLoading(true); setErr('')
    const { data: last, error } = await supabase.from('reflex_prep_non_validees').select('jour_livraison').order('jour_livraison', { ascending: false }).limit(1)
    if (error) { setErr(`${error.message} (migration supabase_migration_prep_non_validees.sql lancée ?)`); setLoading(false); return }
    const j = last?.[0]?.jour_livraison || ''
    setJour(j)
    if (!j) { setRows([]); setLoading(false); return }
    const { data } = await supabase.from('reflex_prep_non_validees').select('*').eq('jour_livraison', j).order('tour_code').order('reference')
    setRows(data || []); setReleve(data?.[0]?.releve_at || '')
    // emplacement dans le dernier relevé de stock (par lots de références)
    const { data: run } = await supabase.from('stock_runs').select('jour').order('jour', { ascending: false }).limit(1)
    const sj = run?.[0]?.jour
    const m = {}
    if (sj) {
      const refs = [...new Set((data || []).map(r => r.reference))]
      for (let i = 0; i < refs.length; i += 100) {
        const { data: st } = await supabase.from('stock_snapshots').select('reference, emplacement, extra').eq('jour', sj).in('reference', refs.slice(i, i + 100))
        for (const s of st || []) (m[s.reference] = m[s.reference] || []).push({ emp: s.emplacement, qual: s.extra?.qualite })
      }
      m.__jour = sj
    }
    setStock(m); setLoading(false)
  }
  useEffect(() => { charger() }, [])

  const parTour = useMemo(() => { const m = new Map(); for (const r of rows) m.set(r.tour_code || '?', [...(m.get(r.tour_code || '?') || []), r]); return [...m] }, [rows])
  if (!loading && !err && !rows.length) return null

  return (
    <div className="card" style={{ marginBottom: 20, overflow: 'hidden' }}>
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div className="card-title">Références non validées dans REFLEX{jour ? ` — livraison du ${fr(jour)}` : ''}</div>
          <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1 }}>Chargements à icône violette · {rows.length} référence(s){releve ? ` · relevé à ${new Date(releve).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}` : ''}{stock.__jour ? ` · stock du ${stock.__jour.split('-').reverse().join('/')}` : ''}</div>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={charger}><RefreshCw size={14} /> Actualiser</button>
      </div>
      {err && <div style={{ padding: 14, color: 'var(--red)' }}>{err}</div>}
      {loading ? <div className="loading-center" style={{ padding: 24 }}><div className="spinner dark" /></div> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--gray-500)', fontSize: 12 }}><th style={{ padding: '8px 16px' }}>Tournée</th><th>Référence</th><th>Réception REFLEX</th><th>Emplacement en stock</th></tr></thead>
            <tbody>
              {parTour.flatMap(([tour, lst]) => lst.map((r, i) => {
                const st = stock[r.reference]
                return (
                  <tr key={r.id} style={{ borderTop: i === 0 ? '2px solid var(--gray-200, #e5e7eb)' : '1px solid var(--gray-100)' }}>
                    <td style={{ padding: '7px 16px', fontWeight: 600 }}>{i === 0 ? `${tour} (${lst.length})` : ''}</td>
                    <td><code>{r.reference}</code></td>
                    <td>{!r.reflex_controle_at ? <span style={{ color: 'var(--gray-400)' }}>—</span> : r.reflex_statut === 'receptionne' ? <span style={{ color: '#059669' }}>Reçu{r.reflex_date ? ` le ${r.reflex_date}` : ''}</span> : <span style={{ color: '#dc2626', fontWeight: 600 }} title={r.reflex_statut === 'manquant' ? 'Réception avec manquant' : 'Aucune réception trouvée'}>NR</span>}</td>
                    <td>{st ? st.map((s, k) => <span key={k} style={{ marginRight: 10 }}><Boxes size={12} style={{ verticalAlign: -1 }} /> {s.emp || '—'}{s.qual ? ` (${s.qual})` : ''}</span>) : <span style={{ color: 'var(--gray-400)' }}>pas dans le stock</span>}</td>
                  </tr>
                )
              }))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
