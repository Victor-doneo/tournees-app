import { Fragment, useEffect, useState } from 'react'
import { supabase } from './supabase'
import GroupageReception, { ReceptionList, loadScans } from './GroupageReception'

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const fr = d => d.split('-').reverse().join('/')

// Réception des groupages pour les opérateurs : liste des groupages récents + mode réception (scan des BP)
export default function OperatorReception() {
  const [rows, setRows] = useState([])
  const [counts, setCounts] = useState({})
  const [loading, setLoading] = useState(true)
  const [recep, setRecep] = useState(null)
  const [open, setOpen] = useState(null)
  const [data, setData] = useState({ scans: [], urls: {} })

  async function load() {
    const { data: g } = await supabase.from('groupages').select('id, groupage, date_chargement, transporteur, colis_attendus, numero_reception, reception_reflex').gte('date_chargement', addDays(today(), -4)).lte('date_chargement', addDays(today(), 1)).order('date_chargement', { ascending: false }).order('groupage')
    setRows(g || [])
    const ids = (g || []).map(r => r.id)
    const c = {}
    if (ids.length) {
      const { data: s } = await supabase.from('groupage_reception_scans').select('groupage_id, statut, reserve').in('groupage_id', ids).limit(5000)
      for (const x of s || []) { const k = c[x.groupage_id] ||= { n: 0, stock: 0, res: 0 }; k.n++; if (x.statut === 'stock') k.stock++; if (x.reserve) k.res++ }
    }
    setCounts(c); setLoading(false)
  }
  useEffect(() => { load() }, [])

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">Réception des groupages</h2>
        <p className="page-subtitle">Ouvrez le mode réception d'un groupage puis scannez chaque BP.</p>
      </div>
      <div className="page-body">
        {loading ? <div className="loading-center"><div className="spinner dark" /></div>
          : !rows.length ? <div className="card" style={{ padding: 24, textAlign: 'center', color: 'var(--gray-400)' }}>Aucun groupage récent</div>
          : (
            <div className="table-wrapper"><table>
              <thead><tr><th>Chargement</th><th>Groupage</th><th>Transporteur</th><th>Colis attendus</th><th>Réception</th></tr></thead>
              <tbody>
                {rows.map(r => (
                  <Fragment key={r.id}>
                    <tr>
                      <td>{fr(r.date_chargement)}</td>
                      <td><b>{r.groupage}</b></td>
                      <td>{r.transporteur || '—'}</td>
                      <td>{r.colis_attendus != null ? r.colis_attendus : '—'}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                          <button type="button" className="btn btn-primary" style={{ fontSize: 13, padding: '6px 12px' }} onClick={() => setRecep(r)}>Mode réception</button>
                          {counts[r.id]
                            ? <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={async () => { if (open === r.id) return setOpen(null); setOpen(r.id); setData(await loadScans(r.id)) }}>{open === r.id ? '▾' : '▸'} {counts[r.id].n} scanné(s){counts[r.id].stock ? ` · ${counts[r.id].stock} stock` : ''}{counts[r.id].res ? ` · ${counts[r.id].res} réserve(s)` : ''}</button>
                            : <span style={{ fontSize: 12, color: 'var(--gray-400)' }}>aucun scan</span>}
                        </div>
                      </td>
                    </tr>
                    {open === r.id && <tr><td colSpan={5} style={{ background: 'var(--gray-50, #f9fafb)', padding: 12 }}><ReceptionList scans={data.scans} urls={data.urls} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table></div>
          )}
      </div>
      {recep && <GroupageReception groupage={recep} onClose={() => { setRecep(null); load(); if (open) loadScans(open).then(setData) }} />}
    </>
  )
}
