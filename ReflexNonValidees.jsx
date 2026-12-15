import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { RefreshCw, Boxes, Play } from 'lucide-react'

const fr = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : ''

// Références non validées dans REFLEX (chargements à icône violette), avec leur emplacement dans le dernier relevé de stock
export default function ReflexNonValidees() {
  const [rows, setRows] = useState([])
  const [jour, setJour] = useState('')
  const [jours, setJours] = useState([])
  const [stock, setStock] = useState({})
  const [releve, setReleve] = useState('')
  const [refs, setRefs] = useState([])
  const [job, setJob] = useState(null) // dernière demande de mise à jour (robot_jobs)
  const [majErr, setMajErr] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)

  async function charger(choisi) {
    setLoading(true); setErr('')
    const { data: lst, error } = await supabase.from('reflex_prep_non_validees').select('jour_livraison, reflex_controle_at').order('jour_livraison', { ascending: false }).limit(5000)
    if (error) { setErr(`${error.message} (migration supabase_migration_prep_non_validees.sql lancée ?)`); setLoading(false); return }
    const auj = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' })
    const dem = new Date(new Date(`${auj}T12:00:00Z`).getTime() + 864e5).toISOString().slice(0, 10)
    const dj = [...new Set([dem, auj, ...(lst || []).map(r => r.jour_livraison)])].sort().reverse().slice(0, 14) // aujourd'hui et demain toujours proposés
    setJours(dj)
    // par défaut : le dernier jour déjà contrôlé (sinon le plus récent)
    const controle = (lst || []).find(r => r.reflex_controle_at)?.jour_livraison
    const j = (typeof choisi === 'string' && choisi) || controle || dj[0] || ''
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
  useEffect(() => { charger(); supabase.from('tours_references').select('name, name_supplier, urbantz_alias').then(({ data }) => setRefs(data || [])) }, [])
  async function lireJob() {
    const { data } = await supabase.from('robot_jobs').select('id, job, jour, status, created_at, started_at, finished_at, log').order('id', { ascending: false }).limit(1)
    setJob(data?.[0] || null)
    return data?.[0] || null
  }
  useEffect(() => { lireJob() }, [])
  // pendant une mise à jour : on suit l'avancement toutes les 10 s, puis on recharge la vue à la fin
  useEffect(() => {
    if (!job || !['pending', 'running'].includes(job.status)) return
    const t = setInterval(async () => { const j = await lireJob(); if (j && !['pending', 'running'].includes(j.status)) { clearInterval(t); charger(j.jour) } }, 10000)
    return () => clearInterval(t)
  }, [job?.id, job?.status])
  async function majMaintenant() {
    setMajErr('')
    const en = await lireJob()
    if (en && ['pending', 'running'].includes(en.status)) return
    if (!jour) return
    const { error } = await supabase.from('robot_jobs').insert({ job: jour >= new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' }) ? 'chargements' : 'prep_full', jour })
    if (error) { setMajErr(error.message); return }
    await lireJob()
  }
  const enCours = job && ['pending', 'running'].includes(job.status)
  const etape = (() => { const m = String(job?.log || '').match(/=== (\w+) \(/g); return m ? m[m.length - 1].replace(/=== | \(/g, '') : '' })()
  const libEtape = { chargements: 'lecture des chargements REFLEX', urbantz_prep: 'contrôle Urbantz', reflex_prep: 'contrôle REFLEX' }[etape] || 'démarrage'
  const norm = x => String(x || '').toUpperCase().replace(/\s+/g, '')
  // Code REFLEX (ex. SLE2) -> code de la tournée dans Superflash (ex. SOL2) via nom, fournisseur ou alias
  const codeSf = code => {
    const c = norm(code); if (!c) return code
    const hit = refs.find(r => norm(r.name) === c) || refs.find(r => norm(r.name_supplier) === c) || refs.find(r => String(r.urbantz_alias || '').split(/[,;\s]+/).some(a => norm(a) === c))
    return hit ? hit.name : code
  }

  // Manquant = aucun mouvement de Victor (NR) ou reçu mais jamais expédié vers le destinataire (« Expé. destin. »)
  const resultat = r => {
    if (r.urbantz_statut === 'DELIVERED') {
      // Livré mais contrôlé dans REFLEX : arrivé tardivement (jamais expédié avant la tournée) = manquant
      if (r.reflex_controle_at && r.reflex_statut === 'nr') return { txt: 'Livré tardivement (NR avant la tournée)', nr: true }
      if (r.reflex_controle_at && r.reflex_statut === 'recu_non_expedie') return { txt: 'Livré tardivement (reçu, non expédié avant la tournée)' }
      return { txt: 'Livré (Urbantz)', ok: true }
    }
    if (r.urbantz_statut === 'NOT_DELIVERED') return { txt: 'Livraison impossible (retour)', ok: true }
    // Relevé fait avant le jour de livraison (lecture du soir) : une préparation non validée = colis manquant, sans autre contrôle
    if (!r.reflex_controle_at && r.releve_at && r.releve_at.slice(0, 10) < r.jour_livraison) {
      const st0 = stock[r.reference]
      const emp0 = st0 && st0.length ? st0.map(s => s.emp).filter(Boolean).join(', ') : ''
      return emp0 ? { txt: `En stock : ${emp0}`, nr: false } : { txt: 'Non reçu (pas en stock)', nr: true }
    }
    if (!r.reflex_controle_at) return { txt: '—' }
    if (r.reflex_statut === 'nr') return { txt: 'NR', nr: true }
    if (r.reflex_statut === 'receptionne') return { txt: 'Expédié (retour de tournée)', ok: true }
    const st = stock[r.reference]
    const emp = st && st.length ? st.map(s => s.emp).filter(Boolean).join(', ') : ''
    return { txt: emp ? `${emp}${r.urbantz_client ? ` (${r.urbantz_client})` : ''}` : 'À trouver dans l’entrepôt' }
  }
  const [masquerLivres, setMasquerLivres] = useState(true)
  const parTour = useMemo(() => { const m = new Map(); for (const r of rows.filter(r => !(masquerLivres && resultat(r).ok))) m.set(r.tour_code || '?', [...(m.get(r.tour_code || '?') || []), r]); return [...m] }, [rows, masquerLivres])
  if (!loading && !err && !jours.length) return null

  return (
    <div className="card" style={{ marginBottom: 20, overflow: 'hidden' }}>
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div className="card-title">Références non validées dans REFLEX{jour ? ` — livraison du ${fr(jour)}` : ''}</div>
          <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 1 }}>{rows.length ? `${rows.length} référence(s) non validée(s) à la lecture${masquerLivres ? ` · ${parTour.reduce((n, [, l]) => n + l.length, 0)} affichée(s) (manquants)` : ''}` : 'Aucun relevé pour ce jour : clique sur « Mettre à jour »'}{releve ? ` · relevé à ${new Date(releve).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}` : ''}{stock.__jour ? ` · stock du ${stock.__jour.split('-').reverse().join('/')}` : ''}</div>
        </div>
        {rows.length > 0 && <div style={{ textAlign: 'center', lineHeight: 1.1 }}><div style={{ fontSize: 28, fontWeight: 800, color: '#dc2626' }}>{parTour.reduce((n, [, l]) => n + l.length, 0)}</div><div style={{ fontSize: 11, color: 'var(--gray-400)' }}>colis non validés · {parTour.length} tournée(s)</div></div>}
        <label style={{ fontSize: 12 }}><input type="checkbox" checked={masquerLivres} onChange={e => setMasquerLivres(e.target.checked)} /> Manquants uniquement</label>
        <button className="btn btn-ghost btn-sm" onClick={() => { const t = parTour.map(([tour, l]) => `${codeSf(tour)} : ` + l.map(r => `${r.reference} - ${resultat(r).txt}`).join(', ')).join(' / '); navigator.clipboard?.writeText(t) }}>Copier</button>
        <select value={jour} onChange={e => charger(e.target.value)} aria-label="Jour de livraison" style={{ appearance: 'none', WebkitAppearance: 'none', border: '1px solid var(--gray-200, #e5e7eb)', borderRadius: 8, padding: '6px 30px 6px 12px', fontSize: 13, fontWeight: 600, background: 'var(--white, #fff) url("data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'12\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%236b7280\' stroke-width=\'3\' stroke-linecap=\'round\' stroke-linejoin=\'round\'><polyline points=\'6 9 12 15 18 9\'/></svg>") no-repeat right 10px center', color: 'var(--gray-800, #1f2937)', cursor: 'pointer' }}>
          {jours.map(d => <option key={d} value={d}>{new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</option>)}
        </select>
        <button className="btn btn-primary btn-sm" disabled={enCours} onClick={majMaintenant} title="Relit les chargements REFLEX pour ce jour (jour à venir : environ 8 minutes ; jour passé : contrôles Urbantz et REFLEX en plus, 20 à 30 minutes)"><Play size={14} /> {enCours ? 'Mise à jour…' : 'Mettre à jour'}</button>
        <button className="btn btn-ghost btn-sm" onClick={() => charger(jour)}><RefreshCw size={14} /> Actualiser</button>
      </div>
      {err && <div style={{ padding: 14, color: 'var(--red)' }}>{err}</div>}
      {majErr && <div style={{ padding: '8px 16px', color: 'var(--red)', fontSize: 13 }}>Mise à jour impossible : {majErr}</div>}
      {enCours && <div style={{ padding: '8px 16px', fontSize: 13, background: 'var(--gray-50, #f9fafb)', color: 'var(--gray-600, #4b5563)' }}>Mise à jour du {fr(job.jour)} en cours : {job.status === 'pending' ? 'en attente du serveur (moins d’une minute)' : libEtape}. La vue se recharge toute seule à la fin.</div>}
      {job && job.status === 'error' && <div style={{ padding: '8px 16px', fontSize: 13, color: 'var(--red)' }}>La dernière mise à jour ({fr(job.jour)}) a échoué : la vue montre les données précédentes.</div>}
      {loading ? <div className="loading-center" style={{ padding: 24 }}><div className="spinner dark" /></div> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left', color: 'var(--gray-500)', fontSize: 12 }}><th style={{ padding: '8px 16px' }}>Tournée</th><th>Référence</th><th>Résultat</th><th>Urbantz</th><th>Emplacement en stock</th></tr></thead>
            <tbody>
              {parTour.flatMap(([tour, lst]) => lst.map((r, i) => {
                const st = stock[r.reference]
                return (
                  <tr key={r.id} style={{ borderTop: i === 0 ? '2px solid var(--gray-200, #e5e7eb)' : '1px solid var(--gray-100)' }}>
                    <td style={{ padding: '7px 16px', fontWeight: 600 }}>{i === 0 ? `${codeSf(tour)}${codeSf(tour) !== tour ? ` (${tour})` : ''} · ${lst.length}` : ''}</td>
                    <td><code>{r.reference}</code></td>
                    <td>{(() => { const x = resultat(r); return <span style={{ fontWeight: 600, color: x.nr ? '#dc2626' : x.ok ? '#059669' : undefined }}>{x.txt}</span> })()}</td>
                    <td style={{ fontSize: 12 }}>{r.urbantz_statut ? `${r.urbantz_statut}${r.urbantz_date ? ' ' + r.urbantz_date : ''}` : '—'}</td>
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
