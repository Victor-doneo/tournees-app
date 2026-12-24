import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './AuthContext'
import { Camera, X } from 'lucide-react'
import CameraScanner from './CameraScanner'

const BUCKET = 'cmr-photos' // bucket privé existant (accès administrateur)
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const fr = d => (d ? d.split('-').reverse().join('/') : '')
const tourLabel = t => t?.tours_references?.name || String(t?.name || '').split(' - ')[0] || '—'
const RESERVES = ['Produit abîmé', 'Emballage abîmé']

async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file)
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    return (await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82))) || file
  } catch { return file }
}

// Liste des BP scannés d'un groupage (affichée dans la ligne du groupage et dans le mode réception)
const photosDe = s => (s.photo_paths && s.photo_paths.length ? s.photo_paths : s.photo_path ? [s.photo_path] : [])

export function ReceptionList({ scans, urls }) {
  if (!scans.length) return <div style={{ color: 'var(--gray-400)', fontSize: 13 }}>Aucun colis scanné</div>
  return (
    <table style={{ width: '100%' }}>
      <thead><tr><th>BP</th><th>Destination</th><th>Réserve</th><th>Photo</th><th>Heure</th></tr></thead>
      <tbody>
        {scans.map(s => (
          <tr key={s.id} style={{ background: s.statut === 'stock' ? '#ffedd5' : '#dcfce7' }}>
            <td style={{ fontFamily: 'monospace' }}>{s.barcode}</td>
            <td style={{ fontWeight: 700, color: s.statut === 'stock' ? '#9a3412' : '#166534' }}>{s.statut === 'stock' ? 'À mettre en stock' : `${s.tour_name}${s.delivery_date ? ' · ' + fr(s.delivery_date).slice(0, 5) : ''}`}</td>
            <td>{s.reserve ? <span style={{ color: '#b91c1c', fontWeight: 600 }}>{s.reserve}</span> : '—'}</td>
            <td>{photosDe(s).length ? <div style={{ display: 'flex', gap: 4 }}>{photosDe(s).map(p => urls[p] ? <a key={p} href={urls[p]} target="_blank" rel="noreferrer"><img src={urls[p]} alt="" style={{ height: 34, borderRadius: 4 }} /></a> : null)}</div> : '—'}</td>
            <td style={{ fontSize: 12, color: 'var(--gray-500)' }}>{new Date(s.scanned_at).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export async function loadScans(groupageId) {
  const { data } = await supabase.from('groupage_reception_scans').select('*').eq('groupage_id', groupageId).order('scanned_at', { ascending: false })
  const scans = data || []
  const paths = scans.flatMap(photosDe)
  let urls = {}
  if (paths.length) { const { data: s } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 3600); for (const x of s || []) if (x.signedUrl) urls[x.path] = x.signedUrl }
  return { scans, urls }
}

export default function GroupageReception({ groupage, onClose }) {
  const { profile } = useAuth()
  const [scans, setScans] = useState([])
  const [urls, setUrls] = useState({})
  const [saisie, setSaisie] = useState('')
  const [cam, setCam] = useState(false)
  const [msg, setMsg] = useState(null) // { etat: 'tournee'|'stock'|'invalide'|'doublon', texte, bc }
  const [pending, setPending] = useState(null) // colis scanné en attente de la question « réserve »
  const [photoBusy, setPhotoBusy] = useState(false)
  const pendingRef = useRef(null); pendingRef.current = pending
  const inputRef = useRef(null)
  const scansRef = useRef([]); scansRef.current = scans

  const recharger = useCallback(async () => { const r = await loadScans(groupage.id); setScans(r.scans); setUrls(r.urls) }, [groupage.id])
  useEffect(() => { recharger() }, [recharger])
  useEffect(() => { if (!cam) inputRef.current?.focus() }, [cam, pending])

  const enregistrer = useCallback(async (p, reserve, photoPath) => {
    if (p.edit) { // modification d'un colis déjà scanné (administrateur) : réserve et photo seulement
      const { error: ue } = await supabase.from('groupage_reception_scans').update({ reserve: reserve || null, photo_path: (photoPath || [])[0] || null, photo_paths: photoPath || [] }).eq('id', p.edit.id)
      if (ue) { setMsg({ etat: 'invalide', texte: `Non modifié : ${ue.message}`, bc: p.bc }); return false }
      const anciennes = photosDe(p.edit).filter(x => !(photoPath || []).includes(x))
      if (anciennes.length) supabase.storage.from(BUCKET).remove(anciennes).catch(() => {})
      await recharger()
      return true
    }
    const { error } = await supabase.from('groupage_reception_scans').insert({
      groupage_id: groupage.id, barcode: p.bc, statut: p.statut, tour_name: p.tour_name || null, delivery_date: p.delivery_date || null,
      reserve: reserve || null, photo_path: (photoPath || [])[0] || null, photo_paths: photoPath || [], scanned_by: profile?.id || null,
    })
    if (error) { setMsg({ etat: 'invalide', texte: `Non enregistré : ${error.message}`, bc: p.bc }); return false }
    await recharger()
    return true
  }, [groupage.id, profile, recharger])

  const traiter = useCallback(async (code) => {
    const bc = String(code || '').trim()
    if (!bc) return
    // le colis précédent, resté sans réponse, est enregistré sans réserve
    if (pendingRef.current?.reserve) { setMsg({ etat: 'invalide', texte: 'Photo obligatoire avant de scanner le colis suivant', bc: pendingRef.current.bc }); return }
    if (pendingRef.current) { const p = pendingRef.current; setPending(null); if (!p.edit) await enregistrer(p, null, null) } // une modification abandonnée ne change rien
    if (!/^\d{13}$/.test(bc)) { setMsg({ etat: 'invalide', texte: 'Mauvais code barre probable', bc }); return }
    const deja = scansRef.current.find(s => s.barcode === bc)
    if (deja) {
      if (profile?.role === 'admin') { setMsg({ etat: 'doublon', texte: `Déjà scanné${deja.reserve ? ' (' + deja.reserve + ')' : ''} : modifier la réserve`, bc }); setPending({ bc, edit: deja }); return }
      setMsg({ etat: 'doublon', texte: 'Déjà scanné dans ce groupage', bc }); return
    }
    const { data, error } = await supabase.from('parcels')
      .select('id, tours!inner(name, tours_references(name), delivery_dates!inner(delivery_date))')
      .eq('barcode', bc).eq('excluded', false).gte('tours.delivery_dates.delivery_date', today())
    if (error) { setMsg({ etat: 'invalide', texte: 'Erreur de lecture, rescannez', bc }); return }
    const tours = (data || []).map(p => ({ label: tourLabel(p.tours), date: p.tours?.delivery_dates?.delivery_date })).sort((a, b) => String(a.date).localeCompare(String(b.date)))
    const p = tours.length ? { bc, statut: 'tournee', tour_name: tours[0].label, delivery_date: tours[0].date } : { bc, statut: 'stock' }
    setMsg({ etat: p.statut, texte: p.statut === 'tournee' ? p.tour_name : 'À mettre en stock', bc })
    setPending(p)
  }, [enregistrer, profile])

  async function repondre(reserve) {
    const p = pending
    if (!p) return
    if (!reserve) { setPending(null); await enregistrer(p, null, null); return }
    setPending({ ...p, reserve, photos: [] }) // étape « photos »
  }
  // Plusieurs photos possibles : chacune est envoyée tout de suite, puis « Valider » enregistre le colis (au moins 1 photo)
  async function ajouterPhoto(file) {
    const p = pendingRef.current
    if (!p || !file) return
    setPhotoBusy(true)
    const blob = await shrink(file)
    const path = `reception/${groupage.date_chargement}/${groupage.groupage}-${p.bc}-${Date.now()}.jpg`
    const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    setPhotoBusy(false)
    if (error) { setMsg({ etat: 'invalide', texte: `Photo non envoyée : ${error.message}`, bc: p.bc }); return }
    setPending(cur => cur ? { ...cur, photos: [...(cur.photos || []), path] } : cur)
    const { data: sg } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)
    if (sg?.signedUrl) setUrls(u => ({ ...u, [path]: sg.signedUrl }))
  }
  async function validerPhotos() {
    const p = pendingRef.current
    if (!p || !(p.photos || []).length) return // photo obligatoire
    if (await enregistrer(p, p.reserve, p.photos)) setPending(null)
  }
  function changerReserve() {
    const p = pendingRef.current
    if ((p?.photos || []).length) supabase.storage.from(BUCKET).remove(p.photos).catch(() => {}) // photos déjà envoyées : on les retire
    setPending({ ...p, reserve: null, photos: [] })
  }

  const col = { tournee: ['#dcfce7', '#166534', '#16a34a'], stock: ['#ffedd5', '#9a3412', '#f97316'], invalide: ['#fee2e2', '#991b1b', '#dc2626'], doublon: ['#dbeafe', '#1e40af', '#3b82f6'] }
  const nStock = scans.filter(s => s.statut === 'stock').length

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.5)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', overflow: 'auto', padding: 16 }}>
      <div className="card" style={{ background: '#fff', width: 'min(900px, 100%)', padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <h3 style={{ margin: 0, flex: 1 }}>Réception du groupage {groupage.groupage} <span style={{ fontWeight: 400, fontSize: 13, color: 'var(--gray-500)' }}>chargement du {fr(groupage.date_chargement)}</span></h3>
          <button type="button" className="btn btn-ghost" onClick={onClose}><X size={18} /> Fermer</button>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <input ref={inputRef} className="form-control" style={{ flex: 1, fontFamily: 'monospace', fontSize: 20 }} inputMode="numeric" autoFocus placeholder="Scanner un BP (13 chiffres)…"
            value={saisie} onChange={e => setSaisie(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { const c = saisie; setSaisie(''); if (!c.trim() && pending && !pending.reserve && !pending.edit) repondre(null); else traiter(c) } }} />
          <button type="button" className="btn btn-secondary" onClick={() => setCam(true)}><Camera size={14} /> Caméra</button>
        </div>

        {msg && (() => { const [bg, fg, bd] = col[msg.etat]; return (
          <div style={{ background: bg, color: fg, border: `3px solid ${bd}`, borderRadius: 12, padding: '16px 20px', marginBottom: 12, textAlign: 'center' }}>
            <div style={{ fontSize: 40, fontWeight: 800, lineHeight: 1.1 }}>{msg.texte}</div>
            <div style={{ fontFamily: 'monospace', marginTop: 4 }}>{msg.bc}</div>
          </div>) })()}

        {pending && !pending.reserve && (
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>{pending.edit ? 'Modifier la réserve de ce colis :' : 'Réserve sur ce colis ?'}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary" onClick={() => repondre(null)}>{pending.edit ? 'Aucune réserve' : 'Aucune réserve (Entrée)'}</button>
              {pending.edit && <button type="button" className="btn btn-ghost" onClick={() => setPending(null)}>Annuler</button>}
              {RESERVES.map(r => <button key={r} type="button" className="btn btn-secondary" style={{ color: '#b91c1c' }} onClick={() => repondre(r)}>{r}</button>)}
            </div>
          </div>
        )}
        {pending?.reserve && (
          <div style={{ marginBottom: 12, padding: 12, border: '2px solid #fca5a5', borderRadius: 10, background: '#fef2f2' }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Réserve : {pending.reserve}. Photo obligatoire (plusieurs possibles).</div>
            {(pending.photos || []).length > 0 && <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>{pending.photos.map(p => urls[p] ? <img key={p} src={urls[p]} alt="" style={{ height: 56, borderRadius: 6, border: '1px solid #e5e7eb' }} /> : <span key={p} style={{ fontSize: 12 }}>photo envoyée</span>)}</div>}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <label className={`btn ${(pending.photos || []).length ? 'btn-secondary' : 'btn-primary'}`} style={{ cursor: 'pointer' }}>
                {photoBusy ? 'Envoi…' : <><Camera size={14} /> {(pending.photos || []).length ? 'Ajouter une photo' : 'Prendre une photo'}</>}
                <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} disabled={photoBusy} onChange={e => { ajouterPhoto(e.target.files?.[0]); e.target.value = '' }} />
              </label>
              <button type="button" className="btn btn-primary" disabled={photoBusy || !(pending.photos || []).length} onClick={validerPhotos}>Valider ({(pending.photos || []).length} photo{(pending.photos || []).length > 1 ? 's' : ''})</button>
              <button type="button" className="btn btn-ghost" disabled={photoBusy} onClick={changerReserve} title="Revenir au choix de la réserve">← Changer la réserve</button>
              {msg?.etat === 'invalide' && msg.texte.startsWith('Photo') && <span style={{ color: '#b91c1c', fontSize: 13 }}>{msg.texte} : réessayez</span>}
            </div>
          </div>
        )}

        <div style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 6 }}>{scans.length} colis scanné(s) · {scans.length - nStock} avec tournée · {nStock} à mettre en stock · {scans.filter(s => s.reserve).length} avec réserve</div>
        <ReceptionList scans={scans} urls={urls} />
      </div>
      {cam && <CameraScanner onScan={traiter} onClose={() => setCam(false)} />}
    </div>
  )
}
