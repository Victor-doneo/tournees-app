import { Fragment, useEffect, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from './supabase'
import { Truck, Camera, Plus, Send, AlertTriangle, RotateCcw, Trash2, Download } from 'lucide-react'
import { CreateDefaillanceModal } from './Defaillances'
import GroupageReception, { ReceptionList, loadScans } from './GroupageReception'

const BUCKET = 'cmr-photos'
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const fr = d => d.split('-').reverse().join('/')
const hhmm = t => (t ? String(t).slice(0, 5) : '')

// Jour de livraison déduit du numéro de groupage : 2e chiffre (1 lundi … 6 samedi) ; si 0, on prend le 1er chiffre
const JOURS = ['', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']
function livraisonDe(r) {
  const g = String(r.groupage || '')
  const c = /^[1-6]$/.test(g[1] || '') ? Number(g[1]) : (g[1] === '0' && /^[1-6]$/.test(g[0] || '') ? Number(g[0]) : 0)
  if (!c || !r.date_chargement) return { dow: 0, date: null, ecart: false }
  // 1er jour >= date de chargement qui tombe le bon jour de la semaine
  let d = r.date_chargement
  for (let i = 0; i < 7; i++) { if (((new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1 === c) break; d = addDays(d, 1) }
  const diff = Math.round((new Date(d + 'T12:00:00Z') - new Date(r.date_chargement + 'T12:00:00Z')) / 864e5)
  // familles observées : 2xxxxx chargés le jour même ; 9xxxxx et x036xx chargés la veille ouvrée (vendredi pour un lundi)
  const attendu = g[0] === '2' ? [0] : (g[0] === '9' || g.slice(1, 4) === '036') ? (c === 1 ? [3] : c === 6 ? [1] : [1]) : null
  return { dow: c, date: d, ecart: attendu ? !attendu.includes(diff) : false }
}
const STATUT = { a_faire: ['À faire', '#6b7280'], demande: ['Demandée', '#b45309'], en_cours: ['En cours', '#1d4ed8'], fait: ['Fait', '#15803d'], erreur: ['Erreur', '#b91c1c'] }
const Pill = ({ s, detail }) => { const [l, c] = STATUT[s] || STATUT.a_faire; return <span title={detail || ''} style={{ fontSize: 11, fontWeight: 600, color: c, border: `1px solid ${c}`, borderRadius: 10, padding: '1px 8px', whiteSpace: 'nowrap' }}>{l}</span> }
// Champs à renseigner avant de pouvoir déclarer
const manque = r => [!r.heure_presentation && 'heure de présentation', !r.fin_dechargement && 'fin de déchargement', !r.cmr_photo_path && 'photo CMR'].filter(Boolean)

// Réduit la photo (≈1600 px) avant envoi : les photos de téléphone font plusieurs Mo
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file)
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82))
    return blob || file
  } catch { return file }
}

export default function Groupages() {
  const [from, setFrom] = useState(addDays(today(), -7))
  const [to, setTo] = useState(addDays(today(), 7))
  const [rows, setRows] = useState([])
  const [showDone, setShowDone] = useState(() => { try { return localStorage.getItem('groupages_show_done') === '1' } catch { return false } }) // lignes entièrement déclarées (REFLEX et Kizeo faits) : masquées par défaut
  const toggleDone = v => { setShowDone(v); try { localStorage.setItem('groupages_show_done', v ? '1' : '0') } catch { /* ignoré */ } }
  const isDone = r => r.decl_reflex_statut === 'fait' && r.decl_kizeo_statut === 'fait'
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [urls, setUrls] = useState({})
  const [adding, setAdding] = useState(false)
  const [canDelete, setCanDelete] = useState(false) // suppression réservée à un seul compte (fonction SQL can_delete_groupages)
  const [recepRow, setRecepRow] = useState(null) // groupage ouvert en mode réception
  const [openList, setOpenList] = useState(null) // groupage dont la liste des colis scannés est dépliée
  const [listData, setListData] = useState({ scans: [], urls: {} })
  const [counts, setCounts] = useState({}) // groupage_id -> nb de colis scannés
  const [defRow, setDefRow] = useState(null) // groupage pour lequel on déclare une défaillance
  const [nw, setNw] = useState({ groupage: '', transporteur: '', date_chargement: today() })

  async function load() {
    setLoading(true); setError('')
    const { data, error: e } = await supabase.from('groupages').select('*').gte('date_chargement', from).lte('date_chargement', to)
      .order('date_chargement', { ascending: false }).order('groupage')
    if (e) setError(`${e.message} (migration supabase_migration_groupages.sql lancée ?)`)
    setRows(data || []); setLoading(false)
    const paths = (data || []).map(r => r.cmr_photo_path).filter(Boolean)
    if (paths.length) {
      const { data: s } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 3600)
      setUrls(Object.fromEntries((s || []).filter(x => x.signedUrl).map(x => [x.path, x.signedUrl])))
    } else setUrls({})
  }
  useEffect(() => { load() }, [from, to]) // eslint-disable-line
  useEffect(() => { supabase.rpc('can_delete_groupages').then(({ data, error: e }) => setCanDelete(!e && data === true)) }, [])

  async function refreshCounts() {
    const ids = rows.map(r => r.id)
    if (!ids.length) return setCounts({})
    const { data } = await supabase.from('groupage_reception_scans').select('groupage_id, statut, reserve').in('groupage_id', ids).limit(5000)
    const c = {}
    for (const x of data || []) { const k = c[x.groupage_id] ||= { n: 0, stock: 0, res: 0 }; k.n++; if (x.statut === 'stock') k.stock++; if (x.reserve) k.res++ }
    setCounts(c)
  }
  useEffect(() => { refreshCounts() }, [rows, recepRow]) // eslint-disable-line react-hooks/exhaustive-deps
  async function toggleList(r) {
    if (openList === r.id) return setOpenList(null)
    setOpenList(r.id); setListData(await loadScans(r.id))
  }

  async function patch(id, fields) {
    // Date de complétion des heures : date de la dernière modification des heures, quand présentation ET fin de déchargement sont renseignées (sert aux déclarations REFLEX et Kizeo, même lancées le lendemain)
    const cur = rows.find(r => r.id === id)
    if (cur && ('heure_presentation' in fields || 'fin_dechargement' in fields)) {
      const m = { ...cur, ...fields }
      if (m.heure_presentation && m.fin_dechargement) { fields = { ...fields, date_heures: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()) } }
      else fields = { ...fields, date_heures: null }
    }
    let { error: e } = await supabase.from('groupages').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id)
    if (e && 'date_heures' in fields && /date_heures/.test(e.message)) { // migration pas encore lancée : on enregistre au moins les heures
      const { date_heures, ...sans } = fields; fields = sans
      ;({ error: e } = await supabase.from('groupages').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', id))
    }
    if (e) { setError(e.message); return false }
    setRows(rs => rs.map(r => r.id === id ? { ...r, ...fields } : r)); return true
  }
  async function upload(r, file) {
    if (!file) return
    setBusy(r.id); setError('')
    const blob = await shrink(file)
    const path = `${r.date_chargement}/${r.groupage}-${Date.now()}.jpg`
    const { error: e } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    if (e) { setError(`Photo non envoyée : ${e.message}`); setBusy(''); return }
    if (await patch(r.id, { cmr_photo_path: path })) {
      const { data: s } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)
      if (s?.signedUrl) setUrls(u => ({ ...u, [path]: s.signedUrl }))
    }
    setBusy('')
  }
  async function add(e) {
    e.preventDefault()
    const g = nw.groupage.replace(/\D/g, '')
    if (!g || !nw.date_chargement) return
    const { error: er } = await supabase.from('groupages').insert({ groupage: g, transporteur: nw.transporteur.trim() || null, date_chargement: nw.date_chargement, source: 'manuel' })
    if (er) { setError(er.code === '23505' ? 'Ce groupage existe déjà à cette date' : er.message); return }
    setNw({ groupage: '', transporteur: '', date_chargement: nw.date_chargement }); setAdding(false); load()
  }

  // Enregistre la demande de déclaration (REFLEX puis Kizeo) ; le traitement automatique la prend ensuite en charge
  async function declarer(r) {
    const m = manque(r)
    if (m.length) { setError(`À renseigner avant de déclarer : ${m.join(', ')}`); return }
    if (!window.confirm(`Déclarer le groupage ${r.groupage} dans REFLEX puis Kizeo ?`)) return
    const { data: { user } } = await supabase.auth.getUser()
    await patch(r.id, { decl_demandee_at: new Date().toISOString(), decl_demandee_par: user?.id || null, camion_plombe: true, plomb_identique: true, decl_reflex_statut: 'demande', decl_kizeo_statut: 'demande', decl_reflex_detail: null, decl_kizeo_detail: null })
  }
  // Remet la ligne à zéro côté Superflash (statuts et détails). N'annule PAS ce qui a déjà été écrit dans REFLEX ou envoyé à Kizeo.
  async function annulerDeclaration(r) {
    if (r.decl_reflex_statut === 'en_cours' || r.decl_kizeo_statut === 'en_cours') { setError('Une déclaration est en cours de traitement : réessaie dans quelques minutes'); return }
    const fait = r.decl_reflex_statut === 'fait' || r.decl_kizeo_statut === 'fait'
    if (!window.confirm(`Annuler la déclaration du groupage ${r.groupage} et remettre la ligne à zéro ?` + (fait ? '\n\nAttention : ce qui a déjà été enregistré dans REFLEX ou envoyé à Kizeo n\'est PAS annulé là-bas.' : ''))) return
    setError('')
    await patch(r.id, { decl_demandee_at: null, decl_demandee_par: null, decl_reflex_statut: 'a_faire', decl_reflex_detail: null, decl_reflex_at: null, decl_kizeo_statut: 'a_faire', decl_kizeo_detail: null, decl_kizeo_at: null, camion_plombe: null, plomb_identique: null })
  }
  // Remise à zéro complète de la ligne : déclaration, heures, photo CMR, manquants (relus ensuite dans REFLEX). Le n° de réception et les colis attendus sont conservés.
  // Demande d'ETA Kizeo (« 1 - Demande d'ETA ») : mise en file ; le serveur l'envoie à 10h30 pile (jamais immédiatement)
  async function demanderEta(r) {
    if (!window.confirm(`Demander l'ETA du groupage ${r.groupage} dans Kizeo ?\nLa demande part à 10h30 (Livraison, Vrac) : aujourd'hui si 10h30 n'est pas passée, sinon demain.`)) return
    await patch(r.id, { eta_statut: 'demande', eta_detail: null, eta_demandee_at: new Date().toISOString() })
  }
  async function annulerEta(r) {
    if (r.eta_statut === 'en_cours') { setError("Une demande d'ETA est en cours de traitement : réessaie dans quelques minutes"); return }
    if (!window.confirm(`Annuler la demande d'ETA du groupage ${r.groupage} dans Superflash ? (une demande déjà envoyée à Kizeo n'est pas retirée)`)) return
    await patch(r.id, { eta_statut: null, eta_detail: null, eta_demandee_at: null, eta_at: null })
  }

  async function reinitialiser(r) {
    if (!window.confirm(`Réinitialiser complètement le groupage ${r.groupage} (${fr(r.date_chargement)}) ?\n\nSont remis à zéro : déclaration REFLEX/Kizeo, heures, photo CMR et manquants.\nCe qui est déjà écrit dans REFLEX ou envoyé à Kizeo n'est PAS annulé là-bas.`)) return
    setError('')
    const ok = await patch(r.id, { decl_demandee_at: null, decl_demandee_par: null, decl_reflex_statut: 'a_faire', decl_reflex_detail: null, decl_reflex_at: null, decl_kizeo_statut: 'a_faire', decl_kizeo_detail: null, decl_kizeo_at: null, camion_plombe: null, plomb_identique: null, heure_presentation: null, fin_dechargement: null, date_heures: null, cmr_photo_path: null, manquants_nb: null, manquants_bp: null })
    if (ok && r.cmr_photo_path) await supabase.storage.from(BUCKET).remove([r.cmr_photo_path]).catch(() => {})
  }
  async function supprimer(r) {
    if (!window.confirm(`Supprimer définitivement le groupage ${r.groupage} (chargement du ${fr(r.date_chargement)}) ?\n\nLa ligne, ses heures et sa photo de CMR seront supprimées. Cette action est irréversible.`)) return
    setError('')
    const { error: e, count } = await supabase.from('groupages').delete({ count: 'exact' }).eq('id', r.id)
    if (e) { setError(`Suppression impossible : ${e.message}`); return }
    if (!count) { setError('Suppression refusée (droit insuffisant ou migration supabase_migration_groupages_suppression.sql non lancée)'); return }
    if (r.cmr_photo_path) await supabase.storage.from(BUCKET).remove([r.cmr_photo_path]).catch(() => {})
    setRows(rs => rs.filter(x => x.id !== r.id))
  }
  // Export Excel des manquants de la période affichée : une ligne par BP manquant
  function exporterManquants() {
    const lignes = []
    for (const r of rows) {
      if (!r.manquants_nb) continue
      const base = { 'Date de chargement': fr(r.date_chargement), 'Groupage': r.groupage, 'N° réception': r.numero_reception || '', 'Transporteur': r.transporteur || '', 'Colis attendus': r.colis_attendus ?? '', 'Manquants': r.manquants_nb }
      if ((r.manquants_bp || []).length) for (const bp of r.manquants_bp) lignes.push({ ...base, 'BP manquant': bp })
      else lignes.push({ ...base, 'BP manquant': '(à relever)' })
    }
    if (!lignes.length) { setError('Aucun manquant sur la période affichée'); return }
    const ws = XLSX.utils.json_to_sheet(lignes)
    ws['!cols'] = [{ wch: 18 }, { wch: 12 }, { wch: 16 }, { wch: 22 }, { wch: 14 }, { wch: 11 }, { wch: 20 }]
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Manquants')
    XLSX.writeFile(wb, `manquants_${from}_${to}.xlsx`)
  }
  // Déclaration faite en dehors de Superflash (ex. Kizeo rempli à la main) : confirmation manuelle, la ligne passe en « fait »
  async function confirmerManuel(r, part) {
    if (r.decl_reflex_statut === 'en_cours' || r.decl_kizeo_statut === 'en_cours') { setError('Une déclaration est en cours de traitement : réessaie dans quelques minutes'); return }
    if (!window.confirm(`Confirmer que la déclaration ${part === 'reflex' ? 'REFLEX' : 'Kizeo'} du groupage ${r.groupage || ''} a bien été faite (hors Superflash) ?`)) return
    await patch(r.id, part === 'reflex' ? { decl_reflex_statut: 'fait', decl_reflex_detail: 'Confirmé manuellement', decl_reflex_at: new Date().toISOString() } : { decl_kizeo_statut: 'fait', decl_kizeo_detail: 'Confirmé manuellement' })
  }
  async function reessayer(r, part) {
    await patch(r.id, part === 'reflex' ? { decl_reflex_statut: 'demande', decl_reflex_detail: null } : { decl_kizeo_statut: 'demande', decl_kizeo_detail: null })
  }

  const visibles = (showDone ? rows : rows.filter(r => !isDone(r))).map(r => ({ ...r, liv: livraisonDe(r) }))
    .sort((a, b) => (a.liv.date || '9999').localeCompare(b.liv.date || '9999') || String(a.groupage).localeCompare(String(b.groupage)))
  const masquees = rows.length - rows.filter(r => !isDone(r)).length

  return (
    <>
      <div className="page-header">
        <div className="flex items-center justify-between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div><h2 className="page-title">Suivi des groupages</h2><p className="page-subtitle">Groupages reçus par mail chaque jour : heure de présentation du camion, fin de déchargement et photo de la CMR</p></div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <label style={{ fontSize: 13 }}>Du <input type="date" className="form-input" style={{ width: 'auto', display: 'inline-block' }} value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
            <label style={{ fontSize: 13 }}>au <input type="date" className="form-input" style={{ width: 'auto', display: 'inline-block' }} value={to} min={from} onChange={e => e.target.value && setTo(e.target.value)} /></label>
            <label style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }} title="Lignes dont REFLEX et Kizeo sont faits">
              <input type="checkbox" checked={showDone} onChange={e => toggleDone(e.target.checked)} /> Afficher les groupages déclarés{masquees > 0 ? ` (${masquees})` : ''}
            </label>
            <button type="button" className="btn btn-secondary" onClick={exporterManquants} title="Exporte en Excel les manquants de la période affichée (un BP par ligne)"><Download size={14} /> Exporter les manquants</button>
            <button type="button" className="btn btn-secondary" onClick={() => setAdding(a => !a)}><Plus size={14} /> Ajouter</button>
          </div>
        </div>
      </div>
      <div className="page-body">
        {error && <div className="card" style={{ padding: 12, color: 'var(--red, #b91c1c)', marginBottom: 12 }}>{error}</div>}
        {adding && (
          <form onSubmit={add} className="card" style={{ padding: 12, marginBottom: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input className="form-input" style={{ width: 140 }} placeholder="N° groupage" value={nw.groupage} onChange={e => setNw({ ...nw, groupage: e.target.value })} required />
            <input className="form-input" style={{ width: 200 }} placeholder="Transporteur" value={nw.transporteur} onChange={e => setNw({ ...nw, transporteur: e.target.value })} />
            <input type="date" className="form-input" style={{ width: 'auto' }} value={nw.date_chargement} onChange={e => setNw({ ...nw, date_chargement: e.target.value })} required />
            <button className="btn btn-primary" type="submit">Enregistrer</button>
          </form>
        )}
        {recepRow && <GroupageReception groupage={recepRow} onClose={() => { setRecepRow(null); if (openList) loadScans(openList).then(setListData) }} />}
        {defRow && (
          <CreateDefaillanceModal
            onClose={() => setDefRow(null)}
            onCreated={() => setDefRow(null)}
            prefill={{
              type: (defRow.manquants_bp || []).length ? 'litige' : 'autre',
              processus: 'Réception',
              bp: defRow.manquants_bp || [],
              commentaire: `Groupage ${defRow.groupage}${defRow.numero_reception ? ` (réception ${defRow.numero_reception})` : ''}${defRow.transporteur ? ` — ${defRow.transporteur}` : ''}, chargement du ${fr(defRow.date_chargement)}.\n`,
            }}
          />
        )}
        {loading ? <div className="card" style={{ padding: 24, textAlign: 'center' }}>Chargement…</div>
          : !visibles.length ? <div className="card" style={{ padding: 24, textAlign: 'center', color: 'var(--gray-400)' }}>{rows.length ? `Tous les groupages de la période sont déclarés (${masquees}). Cochez « Afficher les groupages déclarés » pour les voir.` : 'Aucun groupage sur la période'}</div>
          : (
            <div className="table-wrapper"><table>
              <thead><tr><th>Livraison</th><th>Chargement</th><th>Groupage</th><th>N° de réception</th><th>Transporteur</th><th>Colis attendus</th><th>Poids</th><th>Manquants</th><th>Présentation camion</th><th>Fin déchargement</th><th>CMR</th><th>Réception</th><th>Déclaration</th><th>ETA Kizeo</th><th>Défaillance</th>{canDelete && <th></th>}</tr></thead>
              <tbody>
                {visibles.map((r, i) => (
                  <Fragment key={r.id}>
                  {(i === 0 || visibles[i - 1].liv.date !== r.liv.date) && (
                    <tr><td colSpan={20} style={{ background: 'var(--gray-50, #f9fafb)', fontWeight: 700, padding: '8px 12px', borderTop: '2px solid var(--gray-200, #e5e7eb)' }}>
                      {r.liv.date ? `${JOURS[r.liv.dow]} ${fr(r.liv.date)}` : 'Jour de livraison non déductible du numéro'} <span style={{ fontWeight: 400, color: 'var(--gray-400)' }}>· {visibles.filter(x => x.liv.date === r.liv.date).length} groupage(s)</span>
                    </td></tr>
                  )}
                  <tr>
                    <td>{r.liv.date ? <span style={r.liv.ecart ? { color: '#d97706', fontWeight: 700 } : undefined} title={r.liv.ecart ? 'Date de chargement inhabituelle pour ce numéro de groupage : à vérifier' : ''}>{JOURS[r.liv.dow].slice(0, 3)} {fr(r.liv.date).slice(0, 5)}{r.liv.ecart ? ' ⚠' : ''}</span> : '—'}</td>
                    <td>{fr(r.date_chargement)}</td>
                    <td><b>{r.groupage}</b></td>
                    <td style={{ fontFamily: 'monospace' }} title={r.numero_reception ? `Référence REFLEX : ${r.numero_reception}` : ''}>{r.reception_reflex || '—'}</td>
                    <td>{r.transporteur || '—'}</td>
                    <td>{r.colis_attendus != null ? r.colis_attendus : <span style={{ color: 'var(--gray-400)' }}>—</span>}</td>
                    <td>{r.poids != null ? String(r.poids).replace('.', ',') : '—'}</td>
                    <td style={{ fontSize: 13 }}>{r.manquants_nb == null ? <span style={{ color: 'var(--gray-400)' }} title="Lu dans REFLEX une fois la réception validée">—</span> : r.manquants_nb === 0 ? '0' : <span style={{ color: 'var(--red, #b91c1c)', fontWeight: 600 }}>{r.manquants_nb}{(r.manquants_bp || []).length ? <div style={{ fontWeight: 400, fontFamily: 'monospace', fontSize: 11 }}>{r.manquants_bp.join(', ')}</div> : null}</span>}</td>
                    <td><input type="time" className="form-input" style={{ width: 'auto' }} defaultValue={hhmm(r.heure_presentation)} onBlur={e => { if (e.target.value !== hhmm(r.heure_presentation)) patch(r.id, { heure_presentation: e.target.value || null }) }} /></td>
                    <td><input type="time" className="form-input" style={{ width: 'auto' }} defaultValue={hhmm(r.fin_dechargement)} onBlur={e => { if (e.target.value !== hhmm(r.fin_dechargement)) patch(r.id, { fin_dechargement: e.target.value || null }) }} /></td>
                    <td>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        {r.cmr_photo_path && urls[r.cmr_photo_path] && <a href={urls[r.cmr_photo_path]} target="_blank" rel="noreferrer" title="Voir la CMR"><img src={urls[r.cmr_photo_path]} alt="CMR" style={{ height: 38, borderRadius: 4, border: '1px solid var(--gray-200, #e5e7eb)' }} /></a>}
                        <label className="btn btn-secondary" style={{ cursor: 'pointer', fontSize: 12, padding: '4px 10px' }}>
                          {busy === r.id ? 'Envoi…' : <><Camera size={13} /> {r.cmr_photo_path ? 'Remplacer' : 'Photo'}</>}
                          <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} disabled={busy === r.id} onChange={e => { upload(r, e.target.files?.[0]); e.target.value = '' }} />
                        </label>
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start', minWidth: 130 }}>
                        <button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setRecepRow(r)}>Mode réception</button>
                        {counts[r.id] ? <button type="button" className="btn btn-ghost" style={{ fontSize: 11, padding: '1px 6px' }} onClick={() => toggleList(r)}>{openList === r.id ? '▾' : '▸'} {counts[r.id].n} scanné(s){counts[r.id].stock ? ` · ${counts[r.id].stock} stock` : ''}{counts[r.id].res ? ` · ${counts[r.id].res} réserve(s)` : ''}</button> : <span style={{ fontSize: 11, color: 'var(--gray-400)' }}>aucun scan</span>}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 150 }}>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>REFLEX <Pill s={r.decl_reflex_statut} detail={r.decl_reflex_detail} />{r.decl_reflex_at && r.decl_reflex_statut !== 'a_faire' && r.decl_reflex_statut !== 'demande' ? <span style={{ fontSize: 11, color: 'var(--gray-500, #6b7280)' }}>{new Date(r.decl_reflex_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' })}</span> : null}{r.decl_reflex_statut === 'erreur' && <button type="button" className="btn btn-secondary" style={{ fontSize: 11, padding: '1px 6px' }} onClick={() => reessayer(r, 'reflex')}>Réessayer</button>}{r.decl_reflex_statut !== 'fait' && <button type="button" className="btn btn-ghost" style={{ fontSize: 11, padding: '1px 6px' }} onClick={() => confirmerManuel(r, 'reflex')} title="Marquer la déclaration REFLEX comme faite (hors Superflash)">✓ Fait</button>}</div>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 }}>Kizeo <Pill s={r.decl_kizeo_statut} detail={r.decl_kizeo_detail} />{r.decl_kizeo_statut === 'erreur' && <button type="button" className="btn btn-secondary" style={{ fontSize: 11, padding: '1px 6px' }} onClick={() => reessayer(r, 'kizeo')}>Réessayer</button>}{r.decl_kizeo_statut !== 'fait' && <button type="button" className="btn btn-ghost" style={{ fontSize: 11, padding: '1px 6px' }} onClick={() => confirmerManuel(r, 'kizeo')} title="Marquer le Kizeo comme fait (hors Superflash)">✓ Fait</button>}</div>
                        {r.decl_reflex_statut === 'a_faire' && r.decl_kizeo_statut === 'a_faire'
                          ? <button type="button" className="btn btn-primary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => declarer(r)} title={manque(r).length ? `À renseigner : ${manque(r).join(', ')}` : 'Déclarer dans REFLEX puis Kizeo'}><Send size={13} /> Déclarer</button>
                          : <button type="button" className="btn btn-secondary" style={{ fontSize: 11, padding: '2px 8px', alignSelf: 'flex-start' }} onClick={() => annulerDeclaration(r)} title="Remet la déclaration de cette ligne à zéro dans Superflash"><RotateCcw size={12} /> Annuler la déclaration</button>}
                        <button type="button" className="btn btn-ghost" style={{ fontSize: 11, padding: '2px 8px', alignSelf: 'flex-start', color: 'var(--red, #b91c1c)' }} onClick={() => reinitialiser(r)} title="Remet toute la ligne à zéro (déclaration, heures, CMR, manquants)"><RotateCcw size={12} /> Réinitialiser la ligne</button>
                        {(r.decl_reflex_detail || r.decl_kizeo_detail) && <div style={{ fontSize: 11, color: 'var(--gray-500, #6b7280)' }}>{[r.decl_reflex_detail, r.decl_kizeo_detail].filter(Boolean).join(' · ')}</div>}
                      </div>
                    </td>
                    <td>
                      {(!r.heure_presentation || !r.fin_dechargement || r.eta_statut)
                        ? <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start', minWidth: 120 }}>
                            {r.eta_statut ? <>
                              <Pill s={r.eta_statut} detail={r.eta_detail} />
                              {r.eta_detail && <div style={{ fontSize: 11, color: 'var(--gray-500, #6b7280)', maxWidth: 220 }}>{r.eta_detail}</div>}
                              <div style={{ display: 'flex', gap: 6 }}>
                                {r.eta_statut === 'erreur' && <button type="button" className="btn btn-secondary" style={{ fontSize: 11, padding: '1px 6px' }} onClick={() => demanderEta(r)}>Réessayer</button>}
                                {(r.eta_statut === 'demande' || r.eta_statut === 'erreur') && <button type="button" className="btn btn-ghost" style={{ fontSize: 11, padding: '1px 6px' }} onClick={() => annulerEta(r)}>Annuler</button>}
                              </div></>
                              : <button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => demanderEta(r)} title="Demande d'ETA dans Kizeo, envoyée à 10h30"><Send size={13} /> Demande d'ETA</button>}
                          </div>
                        : <span style={{ color: 'var(--gray-400)' }}>—</span>}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                        <button type="button" className="btn btn-secondary" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => setDefRow(r)}><AlertTriangle size={13} /> Déclarer</button>
                      </div>
                    </td>
                    {canDelete && <td><button type="button" className="btn btn-ghost" style={{ color: 'var(--red, #b91c1c)', padding: '4px 6px' }} onClick={() => supprimer(r)} title="Supprimer ce groupage"><Trash2 size={15} /></button></td>}
                  </tr>
                  {openList === r.id && (
                    <tr><td colSpan={20} style={{ background: 'var(--gray-50, #f9fafb)', padding: 12 }}><ReceptionList scans={listData.scans} urls={listData.urls} /></td></tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table></div>
          )}
      </div>
    </>
  )
}
