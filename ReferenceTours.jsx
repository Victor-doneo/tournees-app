import { useEffect, useState } from 'react'
import { useUnrecognizedRounds } from './unrecognizedRounds'
import { supabase } from './supabase'
import { Plus, Trash2, BookMarked, Pencil, Check, X, Search } from 'lucide-react'
import toast from 'react-hot-toast'

export default function ReferenceTours() {
  const unrecognized = useUnrecognizedRounds()
  const [refs, setRefs] = useState([])
  const [loading, setLoading] = useState(true)
  const [newName, setNewName] = useState('')
  const [nameSupplier, setNameSupplier] = useState('')
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const [onlyNoSupp, setOnlyNoSupp] = useState(false)
  const [edit, setEdit] = useState(null) // { id, name, name_supplier, urbantz_alias }
  const [saving, setSaving] = useState(false)
  const [pick, setPick] = useState({}) // nom Urbantz non reconnu -> id de la référence choisie
  const [done, setDone] = useState(new Set()) // noms déjà associés (masqués sans attendre le prochain rafraîchissement)

  useEffect(() => { fetchRefs() }, [])

  async function fetchRefs(silent) {
    if (!silent) setLoading(true)
    const { data } = await supabase
      .from('tours_references')
      .select('*')
      .order('name')
    setRefs(data || [])
    setLoading(false)
  }

  async function handleAdd() {
    const name = newName.trim()
    if (!name) return toast.error('Saisissez un nom de tournée.')
    setAdding(true)
    const { error } = await supabase.from('tours_references').insert({
      name,
      name_supplier: nameSupplier.trim() || null,
    })
    if (error) {
      toast.error(error.code === '23505' ? 'Ce nom existe déjà.' : 'Erreur lors de l\'ajout.')
    } else {
      toast.success(`"${name}" ajouté.`)
      setNewName('')
      setNameSupplier('')
      fetchRefs(true)
    }
    setAdding(false)
  }

  async function saveEdit() {
    const name = edit.name.trim()
    if (!name) return toast.error('Le nom ne peut pas être vide.')
    setSaving(true)
    const patch = { name, name_supplier: edit.name_supplier.trim() || null }
    if (edit.hasAlias) patch.urbantz_alias = edit.urbantz_alias.trim() || null
    const { data, error } = await supabase.from('tours_references').update(patch).eq('id', edit.id).select('id')
    if (error) toast.error(error.code === '23505' ? 'Ce nom existe déjà.' : `Erreur : ${error.message}`)
    else if (!data?.length) toast.error('Modification refusée (droits insuffisants).')
    else { toast.success('Tournée mise à jour.'); setEdit(null); fetchRefs(true) }
    setSaving(false)
  }

  const noSupp = refs.filter(r => !(r.name_supplier || '').trim()).length
  const shown = refs.filter(r => (!onlyNoSupp || !(r.name_supplier || '').trim()) && (!q.trim() || `${r.name} ${r.name_supplier || ''}`.toUpperCase().replace(/\s+/g, '').includes(q.toUpperCase().replace(/\s+/g, ''))))

  // Tournée renommée entre l'import et la MAJ Urbantz : on associe le nom Urbantz à une référence
  async function associate(name) {
    const ref = refs.find(r => String(r.id) === String(pick[name]))
    if (!ref) return toast.error('Choisissez la tournée de référence.')
    const norm = s => String(s || '').replace(/\s+/g, ' ').trim()
    const { data: ls, error } = await supabase.from('return_labels').select('id, round_name').is('tour_code', null).not('round_name', 'is', null).gte('task_date', '2026-11-16').limit(5000)
    if (error) return toast.error(`Erreur : ${error.message}`)
    const ids = (ls || []).filter(l => norm(l.round_name) === name).map(l => l.id)
    if (ids.length) {
      const { error: ue } = await supabase.from('return_labels').update({ tour_code: ref.name }).in('id', ids)
      if (ue) return toast.error(`Erreur : ${ue.message}`)
    }
    toast.success(`${ids.length} colis rattaché(s) à ${ref.name}`)
    setDone(s => new Set(s).add(name)); fetchRefs(true)
  }

  // Supprimer l'anomalie sans toucher aux références : le colis garde le nom Urbantz comme code de tournée
  async function ignore(name) {
    const norm = s => String(s || '').replace(/\s+/g, ' ').trim()
    const { data: ls, error } = await supabase.from('return_labels').select('id, round_name').is('tour_code', null).not('round_name', 'is', null).gte('task_date', '2026-11-16').limit(5000)
    if (error) return toast.error(`Erreur : ${error.message}`)
    const ids = (ls || []).filter(l => norm(l.round_name) === name).map(l => l.id)
    const code = name.replace(/^TA830camion/i, '').trim() || name
    if (ids.length) { const { error: ue } = await supabase.from('return_labels').update({ tour_code: code }).in('id', ids); if (ue) return toast.error(`Erreur : ${ue.message}`) }
    toast.success(`Anomalie supprimée (${ids.length} colis)`)
    setDone(s => new Set(s).add(name))
  }

  async function handleDelete(id, name) {
    if (!confirm(`Supprimer "${name}" ?`)) return
    const { error } = await supabase.from('tours_references').delete().eq('id', id)
    if (error) toast.error('Erreur lors de la suppression.')
    else { toast.success(`"${name}" supprimé.`); fetchRefs(true) }
  }

  return (
    <>
      <div className="page-header">
        <h2 className="page-title">Tournées de référence</h2>
        <p className="page-subtitle">Gérez la liste des noms officiels utilisés lors de l'import PDF</p>
      </div>

      <div className="page-body" style={{ maxWidth: '640px' }}>
        {unrecognized.length > 0 && (
          <div className="card" style={{ padding: 14, marginBottom: 16, borderLeft: '4px solid var(--red)' }}>
            <div style={{ fontWeight: 700, color: 'var(--red)', marginBottom: 6 }}>{unrecognized.length} tournée(s) Urbantz non reconnue(s) depuis le 16/11</div>
            <div style={{ fontSize: 13, color: 'var(--gray-600)', marginBottom: 8 }}>Ces colis à retourner n'ont pas pu être rattachés à une tournée : ajoutez la référence correspondante ci-dessous (ou vérifiez l'import du PDF du jour). Le rattachement se fait au prochain passage Urbantz.</div>
            {unrecognized.filter(u => !done.has(u.name)).map(u => (
              <div key={u.name} style={{ fontSize: 13, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '6px 0' }}>
                <span style={{ minWidth: 0 }}><b>{u.name}</b> : {u.count} colis · {u.days.map(d => d.split('-').reverse().slice(0, 2).join('/')).join(', ')}</span>
                <select className="form-input" value={pick[u.name] || ''} onChange={e => setPick({ ...pick, [u.name]: e.target.value })} style={{ maxWidth: 200, padding: '4px 8px', fontSize: 13 }}>
                  <option value="">→ tournée de référence…</option>
                  {refs.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
                <button className="btn btn-primary btn-sm" disabled={!pick[u.name]} onClick={() => associate(u.name)}>Associer</button>
                <button className="btn btn-ghost btn-sm" onClick={() => ignore(u.name)} title="Supprimer l'anomalie sans modifier les références">Supprimer l'anomalie</button>
              </div>
            ))}
          </div>
        )}

        {/* Formulaire ajout */}
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-header">
            <span className="card-title">Ajouter un nom officiel</span>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <input
                className="form-input"
                placeholder="Nom officiel (ex : MNS75, TKN SOL...)"
                value={newName}
                onChange={e => setNewName(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAdd()}
                style={{ flex: 1, minWidth: 160 }}
              />
              <input
                className="form-input"
                placeholder="Nom fournisseur (optionnel)"
                value={nameSupplier}
                onChange={e => setNameSupplier(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAdd()}
                style={{ flex: 1, minWidth: 160 }}
              />
              <button
                className="btn btn-primary"
                onClick={handleAdd}
                disabled={adding || !newName.trim()}
              >
                <Plus size={15} />
                Ajouter
              </button>
            </div>
            <p style={{ fontSize: 12, color: 'var(--gray-400)', margin: 0 }}>
              Le matching se fait sans espaces (ex : "MNS 75" = "MNS75").
            </p>
          </div>
        </div>

        {/* Liste */}
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="card-title">Noms officiels</span>
            <span className="badge badge-gray">{shown.length === refs.length ? refs.length : `${shown.length} / ${refs.length}`}</span>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: '10px 16px', borderBottom: '1px solid var(--gray-100)' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 160 }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--gray-400)' }} />
              <input className="form-input" placeholder="Rechercher une tournée ou un fournisseur" value={q} onChange={e => setQ(e.target.value)} style={{ paddingLeft: 30, width: '100%' }} />
            </div>
            <button className={`btn btn-sm ${onlyNoSupp ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setOnlyNoSupp(v => !v)}>Sans fournisseur ({noSupp})</button>
          </div>

          {loading ? (
            <div className="loading-center" style={{ padding: 32 }}>
              <div className="spinner dark" />
            </div>
          ) : refs.length === 0 ? (
            <div className="empty-state" style={{ padding: 32 }}>
              <BookMarked size={32} className="empty-state-icon" />
              <p className="empty-state-title">Aucune référence</p>
              <p className="empty-state-sub">Ajoutez des noms officiels de tournées ci-dessus.</p>
            </div>
          ) : (
            shown.map(ref => edit?.id === ref.id ? (
              <div key={ref.id} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '10px 16px', borderBottom: '1px solid var(--gray-100)', background: 'var(--gray-50, #f9fafb)' }}>
                <input className="form-input" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} placeholder="Nom officiel" style={{ flex: 1, minWidth: 120 }} />
                <input className="form-input" value={edit.name_supplier} onChange={e => setEdit({ ...edit, name_supplier: e.target.value })} placeholder="Fournisseur" autoFocus style={{ flex: 1, minWidth: 120 }} onKeyDown={e => e.key === 'Enter' && saveEdit()} />
                {edit.hasAlias && <input className="form-input" value={edit.urbantz_alias} onChange={e => setEdit({ ...edit, urbantz_alias: e.target.value })} placeholder="Alias Urbantz (ex : SO04)" style={{ flex: 1, minWidth: 120 }} onKeyDown={e => e.key === 'Enter' && saveEdit()} />}
                <button className="btn btn-primary btn-sm" onClick={saveEdit} disabled={saving} title="Enregistrer"><Check size={14} /></button>
                <button className="btn btn-ghost btn-sm" onClick={() => setEdit(null)} title="Annuler"><X size={14} /></button>
              </div>
            ) : (
              <div key={ref.id} style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '10px 16px', borderBottom: '1px solid var(--gray-100)',
              }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 14, color: 'var(--gray-800)' }}>
                    {ref.name}
                  </span>
                  <span style={{ fontSize: 11, color: (ref.name_supplier || '').trim() ? 'var(--gray-400)' : 'var(--orange, #f59e0b)' }}>
                    {(ref.name_supplier || '').trim() ? `Fournisseur : ${ref.name_supplier}` : 'Sans fournisseur'}
                    {ref.urbantz_alias ? ` · Alias Urbantz : ${ref.urbantz_alias}` : ''}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ id: ref.id, name: ref.name || '', name_supplier: ref.name_supplier || '', urbantz_alias: ref.urbantz_alias || '', hasAlias: 'urbantz_alias' in ref })} title="Modifier"><Pencil size={14} /></button>
                  <button className="btn btn-ghost btn-sm" onClick={() => handleDelete(ref.id, ref.name)} title="Supprimer" style={{ color: 'var(--red)' }}><Trash2 size={14} /></button>
                </div>
              </div>
            ))
          )}
        </div>

      </div>
    </>
  )
}
