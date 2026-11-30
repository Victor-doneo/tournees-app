import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { supabase } from './supabase'
import { ageLabel, ageInWorkingDays, MAX_FILES, acceptFiles, makePending, uploadAttachment, PendingFile, StoredFile } from './attachments'
import { useAuth } from './AuthContext'
import toast from 'react-hot-toast'
import {
  Plus, X, Package, Search, CheckCircle2, Send, AlertTriangle, Paperclip, MapPin,
} from 'lucide-react'
import ZonePicker from './ZonePicker'

// Mêmes photos et même espace de stockage privé que les demandes (dossier « defaillances/ »)
const PHOTO_BUCKET = 'demandes-photos'
const MAX_PHOTOS = MAX_FILES

const TYPES = {
  litige: { label: 'Litige', badge: 'badge-red' },
  autre: { label: 'Autre', badge: 'badge-gray' },
}

// Obligatoire quand le type est « Autre »
const PROCESSUS = [
  'Réception',
  'Préparation',
  'Chargement',
  'Stockage',
  'Retour entrant',
  'Retour sortant',
  'Sécurité (ex : port des EPI)',
  'Sécurisation',
  'Rotation des bennes',
  'Administratif',
  'Autre',
]

const BP_REQUIRED_TYPES = ['litige']

const STATUS_META = {
  ouverte: { label: 'Ouverte', badge: 'badge-orange' },
  resolue: { label: 'Résolue', badge: 'badge-green' },
  annulee: { label: 'Annulée', badge: 'badge-red' },
  cloturee: { label: 'Clôturée', badge: 'badge-gray' },
}

export default function Defaillances() {
  const { profile } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const basePath = profile?.role === 'admin' ? '/admin' : '/partner'

  const canCreate = true
  const canValidate = profile?.role === 'admin' || profile?.role === 'partner'
  const canLinkToSearch = false // les BP ne sont plus cliquables : simple texte à copier-coller

  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState('ouverte')
  const [bpSearch, setBpSearch] = useState('')
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [selected, setSelected] = useState(null)

  const filtered = bpSearch.trim()
    ? items.filter(d => (d.bp || []).some(bp => bp.toLowerCase().includes(bpSearch.trim().toLowerCase())))
    : items

  useEffect(() => { fetchItems() }, [statusFilter])

  // Ouvrir automatiquement une défaillance si ?open=<id> est présent
  useEffect(() => {
    const openId = searchParams.get('open')
    if (openId && items.length > 0) {
      const d = items.find(d => d.id === openId)
      if (d) setSelected(d)
    }
  }, [searchParams, items])

  async function fetchItems() {
    setLoading(true)
    let query = supabase
      .from('defaillances')
      .select('*, created_by_user:created_by(full_name, email), resolved_by_user:resolved_by(full_name, email)')
      .order('created_at', { ascending: false })

    if (statusFilter !== 'all') query = query.eq('status', statusFilter)

    const { data, error } = await query
    if (error) {
      toast.error('Erreur de chargement : ' + error.message)
      setItems([])
    } else {
      setItems(data || [])
    }
    setLoading(false)
  }

  function openDetail(d) {
    setSelected(d)
    setSearchParams(prev => {
      const p = new URLSearchParams(prev)
      p.set('open', d.id)
      return p
    })
  }

  function closeDetail() {
    setSelected(null)
    setSearchParams(prev => {
      const p = new URLSearchParams(prev)
      p.delete('open')
      return p
    })
  }

  return (
    <>
      <div className="page-header">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="page-title">Défaillances</h2>
            <p className="page-subtitle">Litiges et autres défaillances constatées dans les processus de l'entrepôt</p>
          </div>
          {canCreate && (
            <button className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
              <Plus size={15} /> Signaler une défaillance
            </button>
          )}
        </div>
      </div>

      <div className="page-body">
        <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', flexWrap: 'wrap', alignItems: 'center' }}>
          {[
            { value: 'ouverte', label: 'Ouvertes' },
            { value: 'resolue', label: 'Résolues' },
            { value: 'annulee', label: 'Annulées' },
            { value: 'cloturee', label: 'Clôturées' },
            { value: 'all', label: 'Toutes' },
          ].map(f => (
            <button
              key={f.value}
              className={`btn btn-sm ${statusFilter === f.value ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setStatusFilter(f.value)}
            >
              {f.label}
            </button>
          ))}

          <div style={{ position: 'relative', marginLeft: 'auto', width: '260px' }}>
            <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--gray-300)' }} />
            <input
              className="form-input"
              style={{ paddingLeft: '32px' }}
              placeholder="Rechercher par numéro de BP"
              value={bpSearch}
              onChange={e => setBpSearch(e.target.value)}
            />
          </div>
        </div>

        {bpSearch.trim() && (
          <p style={{ fontSize: '13px', color: 'var(--gray-500)', marginTop: '-12px', marginBottom: '16px' }}>
            {filtered.length} défaillance{filtered.length > 1 ? 's' : ''} rattachée{filtered.length > 1 ? 's' : ''} au BP « {bpSearch.trim()} »
          </p>
        )}

        <div className="card">
          {loading ? (
            <div className="loading-center"><div className="spinner dark" /></div>
          ) : filtered.length === 0 ? (
            <div className="empty-state">
              <AlertTriangle size={36} className="empty-state-icon" />
              <p className="empty-state-title">{bpSearch.trim() ? 'Aucune défaillance pour ce BP' : 'Aucune défaillance'}</p>
              <p className="empty-state-sub">
                {bpSearch.trim() ? 'Vérifiez le numéro et réessayez.' : 'Les défaillances signalées apparaîtront ici.'}
              </p>
            </div>
          ) : (
            <div className="table-wrapper">
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>BP</th>
                    <th>Zone</th>
                    <th>Commentaire</th>
                    <th>Statut</th>
                    <th>Signalée par</th>
                    <th>Date</th>
                    <th title="Jours écoulés depuis l'émission, week-ends exclus">Ancienneté</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(d => {
                    const t = TYPES[d.type] || TYPES.autre
                    const st = STATUS_META[d.status] || STATUS_META.ouverte
                    return (
                      <tr key={d.id} style={{ cursor: 'pointer' }} onClick={() => openDetail(d)}>
                        <td>
                          <span className={`badge ${t.badge}`}>{t.label}</span>
                          {d.type === 'autre' && d.processus && (
                            <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 4 }}>{d.processus}</div>
                          )}
                        </td>
                        <td>
                          {(d.bp || []).length === 0 ? (
                            <span style={{ color: 'var(--gray-300)' }}>—</span>
                          ) : (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                              {d.bp.map(bp => canLinkToSearch ? (
                                <Link
                                  key={bp}
                                  to={`${basePath}/search-parcel?barcode=${encodeURIComponent(bp)}`}
                                  onClick={e => e.stopPropagation()}
                                  style={{ textDecoration: 'none' }}
                                >
                                  <code style={{ fontFamily: 'monospace', fontSize: '12px', background: 'var(--blue-light)', color: '#1e40af', padding: '2px 8px', borderRadius: '4px' }}>
                                    {bp}
                                  </code>
                                </Link>
                              ) : (
                                <code key={bp} onClick={e => e.stopPropagation()} style={{ userSelect: 'text', cursor: 'text', fontFamily: 'monospace', fontSize: '12px', background: 'var(--gray-100)', padding: '2px 8px', borderRadius: '4px' }}>
                                  {bp}
                                </code>
                              ))}
                            </div>
                          )}
                        </td>
                        <td>
                          {d.zone_label ? (
                            <span className="badge badge-purple"><MapPin size={11} /> {d.zone_label}</span>
                          ) : (
                            <span style={{ color: 'var(--gray-300)' }}>—</span>
                          )}
                        </td>
                        <td style={{ maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--gray-600)' }}>
                          {d.commentaire || <span style={{ color: 'var(--gray-300)' }}>—</span>}
                          {(d.photos || []).length > 0 && (
                            <span title={`${d.photos.length} fichier(s)`} style={{ marginLeft: 8, color: 'var(--gray-400)', display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 12 }}>
                              <Paperclip size={12} /> {d.photos.length}
                            </span>
                          )}
                        </td>
                        <td><span className={`badge ${st.badge}`}>{st.label}</span></td>
                        <td style={{ fontSize: '13px' }}>{d.created_by_user?.full_name || d.created_by_user?.email || '—'}</td>
                        <td style={{ fontSize: '13px', color: 'var(--gray-500)' }}>{new Date(d.created_at).toLocaleString('fr-FR')}</td>
                        <td style={{ fontSize: '13px', whiteSpace: 'nowrap', fontWeight: 600, color: ageInWorkingDays(d) >= 5 && d.status === 'ouverte' ? 'var(--red)' : 'var(--gray-600)' }}>{ageInWorkingDays(d)} j</td>
                        <td style={{ color: 'var(--gray-300)' }}>›</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {showCreateModal && (
        <CreateDefaillanceModal
          onClose={() => setShowCreateModal(false)}
          onCreated={() => { setShowCreateModal(false); fetchItems() }}
        />
      )}

      {selected && (
        <DefaillanceDetailModal
          defaillance={selected}
          basePath={basePath}
          canValidate={canValidate}
          canLinkToSearch={canLinkToSearch}
          onClose={closeDetail}
          onChanged={() => { fetchItems() }}
        />
      )}
    </>
  )
}

// ─────────────────────────────────────────────────────────────
// Modale de création
// ─────────────────────────────────────────────────────────────
// prefill (facultatif) : { type, processus, bp, commentaire, groupage, groupage_date } — utilisé depuis « Suivi des groupages »
export function CreateDefaillanceModal({ onClose, onCreated, prefill }) {
  const { user } = useAuth()
  const [type, setType] = useState(prefill?.type || 'litige')
  const [processus, setProcessus] = useState(prefill?.processus || '')
  const [bpInput, setBpInput] = useState('')
  const [bpList, setBpList] = useState(prefill?.bp || [])
  const [zoneId, setZoneId] = useState(null)
  const [zoneLabel, setZoneLabel] = useState(null)
  const [showPlan, setShowPlan] = useState(false)
  const [commentaire, setCommentaire] = useState(prefill?.commentaire || '')
  const [photos, setPhotos] = useState([]) // [{ file, preview }]
  const [saving, setSaving] = useState(false)

  const bpRequired = BP_REQUIRED_TYPES.includes(type)

  function addBp() {
    const value = bpInput.trim()
    if (!value) return
    if (!bpList.includes(value)) setBpList(list => [...list, value])
    setBpInput('')
  }

  function removeBp(value) {
    setBpList(list => list.filter(v => v !== value))
  }

  function handleBpKeyDown(e) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addBp()
    }
  }

  function handlePhotoChange(e) {
    const files = Array.from(e.target.files || [])
    e.target.value = '' // permet de re-sélectionner la même photo
    if (files.length === 0) return
    const room = MAX_PHOTOS - photos.length
    const accepted = acceptFiles(files, room)
    setPhotos(prev => [...prev, ...accepted.map(makePending)])
  }

  function removePhoto(index) {
    setPhotos(prev => {
      URL.revokeObjectURL(prev[index].preview)
      return prev.filter((_, i) => i !== index)
    })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    // Le champ BP saisi mais pas encore ajouté ne doit pas être perdu
    const pending = bpInput.trim()
    const finalBp = pending && !bpList.includes(pending) ? [...bpList, pending] : bpList

    if (bpRequired && finalBp.length === 0) {
      toast.error('Au moins un numéro de colis (BP) est requis pour un litige')
      return
    }
    if (type === 'autre' && !processus) {
      toast.error('Sélectionnez le processus concerné')
      return
    }
    setSaving(true)

    // L'id est généré ici pour ranger les photos dans un dossier à son nom
    // et n'insérer la défaillance qu'une fois les photos envoyées (pas de ligne orpheline).
    const id = crypto.randomUUID()
    const photoPaths = []
    try {
      for (let i = 0; i < photos.length; i++) {
        photoPaths.push(await uploadAttachment(PHOTO_BUCKET, `defaillances/${id}`, photos[i].file, i))
      }
    } catch (err) {
      setSaving(false)
      toast.error('Erreur lors de l\'envoi des fichiers : ' + (err.message || err))
      return
    }

    const { error } = await supabase.from('defaillances').insert({
      id,
      type,
      processus: type === 'autre' ? processus : null,
      bp: finalBp,
      zone_id: zoneId,
      zone_label: zoneId != null ? zoneLabel : null,
      commentaire: commentaire.trim() || null,
      photos: photoPaths,
      status: 'ouverte',
      created_by: user.id,
      ...(prefill?.groupage ? { groupage: prefill.groupage, groupage_date: prefill.groupage_date || null } : {}),
    })
    setSaving(false)
    if (error) {
      toast.error('Erreur : ' + error.message + (prefill?.groupage ? ' (migration supabase_migration_defaillances_groupage.sql lancée ?)' : ''))
      return
    }
    photos.forEach(p => URL.revokeObjectURL(p.preview))
    toast.success('Défaillance signalée')
    onCreated()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h3 className="modal-title">Signaler une défaillance</h3>
            <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={16} /></button>
          </div>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div className="form-group">
              <label className="form-label">Type</label>
              <select className="form-input" value={type} onChange={e => setType(e.target.value)}>
                {Object.entries(TYPES).map(([key, t]) => (
                  <option key={key} value={key}>{t.label}</option>
                ))}
              </select>
            </div>

            {type === 'autre' && (
              <div className="form-group">
                <label className="form-label">Processus concerné <span style={{ color: 'var(--red)' }}>*</span></label>
                <select className="form-input" value={processus} onChange={e => setProcessus(e.target.value)} required>
                  <option value="">— Sélectionner un processus —</option>
                  {PROCESSUS.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
            )}

            <div className="form-group">
              <label className="form-label">
                BP (numéro{bpList.length > 1 ? 's' : ''} de colis){bpRequired && <span style={{ color: 'var(--red)' }}> *</span>}
              </label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <input
                  className="form-input"
                  placeholder="Scanner ou saisir un numéro puis Entrée"
                  value={bpInput}
                  onChange={e => setBpInput(e.target.value)}
                  onKeyDown={handleBpKeyDown}
                />
                <button type="button" className="btn btn-secondary" onClick={addBp}>Ajouter</button>
              </div>
              {bpList.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                  {bpList.map(bp => (
                    <span key={bp} className="badge badge-blue" style={{ gap: '6px' }}>
                      <code style={{ fontFamily: 'monospace' }}>{bp}</code>
                      <X size={12} style={{ cursor: 'pointer' }} onClick={() => removeBp(bp)} />
                    </span>
                  ))}
                </div>
              )}
              <p style={{ fontSize: '12px', color: 'var(--gray-400)' }}>
                {bpRequired ? 'Obligatoire pour un litige.' : 'Facultatif.'}
              </p>
            </div>

            <div className="form-group">
              <label className="form-label">Zone de l'entrepôt (facultatif)</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowPlan(true)}>
                  <MapPin size={14} /> {zoneId != null ? 'Changer de zone' : 'Placer sur le plan'}
                </button>
                {zoneId != null && (
                  <span className="badge badge-purple" style={{ gap: 6 }}>
                    <MapPin size={11} /> {zoneLabel || `Zone ${zoneId}`}
                    <X size={12} style={{ cursor: 'pointer' }} onClick={() => { setZoneId(null); setZoneLabel(null) }} />
                  </span>
                )}
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Commentaire</label>
              <textarea
                className="form-input"
                rows={4}
                placeholder="Décrivez la défaillance..."
                value={commentaire}
                onChange={e => setCommentaire(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Photos et fichiers (facultatif)</label>
              {photos.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                  {photos.map((p, i) => <PendingFile key={p.id} item={p} size={72} onRemove={() => removePhoto(i)} />)}
                </div>
              )}
              {photos.length < MAX_PHOTOS && (
                <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Paperclip size={14} /> Ajouter des fichiers
                  <input type="file" multiple onChange={handlePhotoChange} style={{ display: 'none' }} />
                </label>
              )}
              <p style={{ fontSize: '12px', color: 'var(--gray-400)', marginTop: 6 }}>
                {photos.length}/{MAX_PHOTOS} — photos, PDF, Excel, Word… (20 Mo max chacun). Sur téléphone, vous pouvez prendre la photo directement.
              </p>
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>Annuler</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <><div className="spinner" /> {photos.length > 0 ? 'Envoi des fichiers...' : 'Enregistrement...'}</> : 'Signaler'}
            </button>
          </div>
        </form>
      </div>

      {showPlan && (
        <ZonePicker
          selectedId={zoneId}
          onClose={() => setShowPlan(false)}
          onSelect={(id, label) => { setZoneId(id); setZoneLabel(label); setShowPlan(false) }}
        />
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Modale de détail (réponses + changement de statut)
// ─────────────────────────────────────────────────────────────
function DefaillanceDetailModal({ defaillance, basePath, canValidate, canLinkToSearch, onClose, onChanged }) {
  const { user } = useAuth()
  const [reponses, setReponses] = useState([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [status, setStatus] = useState(defaillance.status)
  const [photoUrls, setPhotoUrls] = useState([])
  const [replyPhotos, setReplyPhotos] = useState([]) // photos en cours de saisie : [{ file, preview }]
  const [replyPhotoUrls, setReplyPhotoUrls] = useState({}) // chemin -> lien temporaire
  const [showPlan, setShowPlan] = useState(false)

  const t = TYPES[defaillance.type] || TYPES.autre

  useEffect(() => { fetchReponses() }, [defaillance.id])

  // Le bucket est privé : on génère des liens temporaires (1 h) pour afficher les photos.
  useEffect(() => {
    const paths = defaillance.photos || []
    if (paths.length === 0) { setPhotoUrls([]); return }
    supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600).then(({ data, error }) => {
      if (error) return toast.error('Fichiers indisponibles : ' + error.message)
      setPhotoUrls((data || []).filter(d => d.signedUrl).map(d => ({ path: d.path, url: d.signedUrl })))
    })
  }, [defaillance.id])

  async function fetchReponses() {
    setLoading(true)
    const { data } = await supabase
      .from('defaillance_reponses')
      .select('*, author:author_id(full_name, email, role)')
      .eq('defaillance_id', defaillance.id)
      .order('created_at', { ascending: true })
    setReponses(data || [])
    setLoading(false)

    const paths = (data || []).flatMap(r => r.photos || [])
    if (paths.length > 0) {
      const { data: signed } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600)
      const map = {}
      ;(signed || []).forEach(s => { if (s.path && s.signedUrl) map[s.path] = s.signedUrl })
      setReplyPhotoUrls(map)
    }
  }

  function handleReplyPhotoChange(e) {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    const room = MAX_PHOTOS - replyPhotos.length
    const accepted = acceptFiles(files, room)
    setReplyPhotos(prev => [...prev, ...accepted.map(makePending)])
  }

  function removeReplyPhoto(index) {
    setReplyPhotos(prev => {
      URL.revokeObjectURL(prev[index].preview)
      return prev.filter((_, i) => i !== index)
    })
  }

  async function handleSendMessage(e) {
    e.preventDefault()
    if (!message.trim() && replyPhotos.length === 0) return
    setSending(true)

    const photoPaths = []
    try {
      for (let i = 0; i < replyPhotos.length; i++) {
        photoPaths.push(await uploadAttachment(PHOTO_BUCKET, `defaillances/${defaillance.id}/reponses`, replyPhotos[i].file, i))
      }
    } catch (err) {
      setSending(false)
      return toast.error('Erreur lors de l\'envoi des fichiers : ' + (err.message || err))
    }

    const { error } = await supabase.from('defaillance_reponses').insert({
      defaillance_id: defaillance.id,
      author_id: user.id,
      message: message.trim(), // peut être vide si la réponse ne contient que des photos
      photos: photoPaths,
    })
    setSending(false)
    if (error) return toast.error('Erreur : ' + error.message)
    replyPhotos.forEach(p => URL.revokeObjectURL(p.preview))
    setReplyPhotos([])
    setMessage('')
    fetchReponses()
  }

  async function setDefaillanceStatus(newStatus, successMessage, { clearResolved = false } = {}) {
    setResolving(true)
    const payload = clearResolved
      ? { status: newStatus, resolved_by: null, resolved_at: null }
      : { status: newStatus, resolved_by: user.id, resolved_at: new Date().toISOString() }
    const { error } = await supabase.from('defaillances').update(payload).eq('id', defaillance.id)
    setResolving(false)
    if (error) return toast.error('Erreur : ' + error.message)
    toast.success(successMessage)
    setStatus(newStatus)
    onChanged()
  }

  const handleValidate = () => setDefaillanceStatus('resolue', 'Défaillance marquée comme résolue')
  const handleCancel = () => setDefaillanceStatus('annulee', 'Défaillance annulée')
  const handleClose = () => setDefaillanceStatus('cloturee', 'Défaillance clôturée')
  const handleReopen = () => setDefaillanceStatus('ouverte', 'Défaillance rouverte', { clearResolved: true })

  const st = STATUS_META[status] || STATUS_META.ouverte

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '560px' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span className={`badge ${t.badge}`}>{t.label}</span>
              {defaillance.type === 'autre' && defaillance.processus && (
                <span className="badge badge-blue">{defaillance.processus}</span>
              )}
              <span className={`badge ${st.badge}`}>{st.label}</span>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={onClose}><X size={16} /></button>
          </div>
        </div>

        <div className="modal-body">
          {defaillance.bp?.length > 0 && (
            <div>
              <label className="form-label">BP concernés</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
                {defaillance.bp.map(bp => canLinkToSearch ? (
                  <Link key={bp} to={`${basePath}/search-parcel?barcode=${encodeURIComponent(bp)}`} style={{ textDecoration: 'none' }}>
                    <code style={{ fontFamily: 'monospace', fontSize: '13px', background: 'var(--blue-light)', color: '#1e40af', padding: '3px 10px', borderRadius: '4px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Package size={12} /> {bp}
                    </code>
                  </Link>
                ) : (
                  <code key={bp} style={{ fontFamily: 'monospace', fontSize: '13px', background: 'var(--gray-100)', padding: '3px 10px', borderRadius: '4px' }}>
                    {bp}
                  </code>
                ))}
              </div>
            </div>
          )}

          {defaillance.zone_id != null && (
            <div>
              <label className="form-label">Zone de l'entrepôt</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                <span className="badge badge-purple"><MapPin size={11} /> {defaillance.zone_label || `Zone ${defaillance.zone_id}`}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPlan(true)}>Voir sur le plan</button>
              </div>
            </div>
          )}

          {defaillance.groupage && (
            <div>
              <label className="form-label">Groupage</label>
              <p style={{ fontSize: '14px', color: 'var(--gray-700)', marginTop: '4px' }}>{defaillance.groupage}{defaillance.groupage_date ? ` — chargement du ${defaillance.groupage_date.split('-').reverse().join('/')}` : ''}</p>
            </div>
          )}

          {defaillance.commentaire && (
            <div>
              <label className="form-label">Commentaire</label>
              <p style={{ fontSize: '14px', color: 'var(--gray-700)', marginTop: '4px', whiteSpace: 'pre-wrap' }}>
                {defaillance.commentaire}
              </p>
            </div>
          )}

          {photoUrls.length > 0 && (
            <div>
              <label className="form-label">Fichiers ({photoUrls.length})</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '6px' }}>
                {photoUrls.map(f => <StoredFile key={f.path} path={f.path} url={f.url} size={96} />)}
              </div>
            </div>
          )}

          <div style={{ fontSize: '12px', color: 'var(--gray-400)' }}>
            Signalée par {defaillance.created_by_user?.full_name || defaillance.created_by_user?.email || '—'} le{' '}
            {new Date(defaillance.created_at).toLocaleString('fr-FR')} ({ageLabel({ ...defaillance, status })})
            {status !== 'ouverte' && defaillance.resolved_at && (
              <> · {STATUS_META[status]?.label || 'Mise à jour'} par {defaillance.resolved_by_user?.full_name || defaillance.resolved_by_user?.email || '—'} le {new Date(defaillance.resolved_at).toLocaleString('fr-FR')}</>
            )}
          </div>

          <div style={{ borderTop: '1px solid var(--gray-100)', paddingTop: '14px' }}>
            <label className="form-label">Réponses</label>
            {loading ? (
              <div className="loading-center" style={{ padding: '12px 0' }}><div className="spinner dark" /></div>
            ) : reponses.length === 0 ? (
              <p style={{ fontSize: '13px', color: 'var(--gray-400)', marginTop: '6px' }}>Aucune réponse pour le moment.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px', maxHeight: '220px', overflowY: 'auto' }}>
                {reponses.map(r => (
                  <div key={r.id} style={{ background: 'var(--gray-50)', borderRadius: 'var(--radius-sm)', padding: '10px 12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--gray-700)' }}>
                        {r.author?.full_name || r.author?.email || 'Utilisateur'}
                        {r.author?.role === 'partner' && <span className="badge badge-purple" style={{ marginLeft: '6px', fontSize: '10px' }}>Partenaire</span>}
                      </span>
                      <span style={{ fontSize: '11px', color: 'var(--gray-400)' }}>{new Date(r.created_at).toLocaleString('fr-FR')}</span>
                    </div>
                    {r.message && (
                      <p style={{ fontSize: '13px', color: 'var(--gray-700)', whiteSpace: 'pre-wrap' }}>{r.message}</p>
                    )}
                    {(r.photos || []).length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: r.message ? 8 : 0 }}>
                        {r.photos.map(path => <StoredFile key={path} path={path} url={replyPhotoUrls[path]} size={72} />)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleSendMessage} style={{ marginTop: '12px' }}>
              {replyPhotos.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
                  {replyPhotos.map((p, i) => <PendingFile key={p.id} item={p} size={56} onRemove={() => removeReplyPhoto(i)} />)}
                </div>
              )}
              <div style={{ display: 'flex', gap: '8px' }}>
                <textarea
                  className="form-input"
                  placeholder="Écrire une réponse... (Entrée = retour à la ligne)"
                  rows={2}
                  style={{ resize: 'vertical', minHeight: 40 }}
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                />
                {replyPhotos.length < MAX_PHOTOS && (
                  <label className="btn btn-secondary" style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }} title="Joindre un fichier">
                    <Paperclip size={14} />
                    <input type="file" multiple onChange={handleReplyPhotoChange} style={{ display: 'none' }} />
                  </label>
                )}
                <button type="submit" className="btn btn-secondary" disabled={sending || (!message.trim() && replyPhotos.length === 0)}>
                  {sending ? <div className="spinner dark" /> : <Send size={14} />}
                </button>
              </div>
            </form>
          </div>
        </div>

        {canValidate && (
          <div className="modal-footer" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Fermer</button>
            {status === 'ouverte' ? (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => { if (confirm('Annuler cette défaillance ?')) handleCancel() }}
                  disabled={resolving}
                  style={{ color: 'var(--red)' }}
                >
                  Annuler
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => { if (confirm('Clôturer cette défaillance ?')) handleClose() }}
                  disabled={resolving}
                >
                  Clôturer
                </button>
                <button type="button" className="btn btn-primary" onClick={handleValidate} disabled={resolving}>
                  {resolving ? <><div className="spinner" /> ...</> : <><CheckCircle2 size={15} /> Marquer comme résolue</>}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={handleReopen} disabled={resolving}>
                {resolving ? '...' : 'Rouvrir la défaillance'}
              </button>
            )}
          </div>
        )}
      </div>

      {showPlan && (
        <ZonePicker selectedId={defaillance.zone_id} readOnly onClose={() => setShowPlan(false)} />
      )}
    </div>
  )
}
