// Déclaration Kizeo « 04 - Envoi CMR » pour les groupages dont la déclaration est demandée ET dont la partie REFLEX est faite.
// Remplit le formulaire web (SR, date, n° de tournée, photo CMR [+ page des BP manquants], manquants, plomb identique = OUI, camion plombé = Oui).
// ENVOI RÉEL seulement si KIZEO_WRITE=1 ; sinon le formulaire est rempli puis abandonné (essai). Après envoi, la déclaration est retrouvée via l'API Kizeo pour confirmer.
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ; facultatif KIZEO_WRITE, ONLY_GROUPAGE
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, KIZEO_WRITE, ONLY_GROUPAGE } = process.env
for (const [k, v] of Object.entries({ KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Variable manquante : ${k} — étape ignorée`); process.exit(0) }
const WRITE = KIZEO_WRITE === '1'
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const FORM_ID = 884501, BUCKET = 'cmr-photos', SR = 'TA830-CCV PARIS SUD'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const fr = d => d.split('-').reverse().join('/')

let q = sb.from('groupages').select('*').eq('decl_kizeo_statut', 'demande').eq('decl_reflex_statut', 'fait').order('date_chargement').limit(3)
if (ONLY_GROUPAGE) q = q.eq('groupage', ONLY_GROUPAGE)
const { data: todo, error: e1 } = await q
if (e1) { console.log('Lecture groupages impossible :', e1.message); process.exit(1) }
if (!todo.length) process.exit(0)
console.log(`${todo.length} déclaration(s) Kizeo à traiter (envoi réel : ${WRITE ? 'OUI' : 'non, essai'})`)

// ---- API Kizeo (lecture seule) : retrouver les déclarations existantes
async function apiRecords() {
  const base = 'https://www.kizeoforms.com/rest/v3'
  const lr = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: KIZEO_USER, password: KIZEO_PASSWORD, company: KIZEO_COMPANY }) })
  const token = (await lr.json().catch(() => ({})))?.data?.token
  if (!token) throw new Error('Connexion API Kizeo refusée')
  const r = await fetch(`${base}/forms/${FORM_ID}/data/advanced`, { method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify({ onlyFinished: true, order: [{ col: 'creation', type: 'DESC' }], limit: 150 }) })
  return (await r.json().catch(() => ({})))?.data || []
}

const browser = await chromium.launch(...(process.env.BROWSER_CHANNEL ? [{ channel: process.env.BROWSER_CHANNEL }] : []))
fs.mkdirSync('kizeo-shots', { recursive: true })
const patch = (id, f) => sb.from('groupages').update({ ...f, decl_kizeo_at: new Date().toISOString() }).eq('id', id)

async function composeImage(ctx, g, cmrBuf) {
  const bps = g.manquants_nb > 0 ? (g.manquants_bp || []) : []
  const p = await ctx.newPage()
  const html = `<body style="margin:0;background:#fff;font-family:Arial"><img src="data:image/jpeg;base64,${cmrBuf.toString('base64')}" style="display:block;width:1000px">` +
    (bps.length ? `<div style="width:1000px;min-height:700px;padding:50px;box-sizing:border-box;border-top:6px solid #000"><div style="font-size:34px;font-weight:700;margin-bottom:24px">Groupage ${g.groupage} — BP manquants (${bps.length})</div>${bps.map(x => `<div style="font-size:40px;font-family:monospace;margin:10px 0">${x}</div>`).join('')}</div>` : '') + '</body>'
  await p.setContent(html); await sleep(800)
  const path = `kizeo-shots/cmr-${g.id}.jpg`
  await p.screenshot({ path, fullPage: true, type: 'jpeg', quality: 85 }); await p.close()
  return path
}

async function declarer(g) {
  if (!g.cmr_photo_path) throw new Error('Photo CMR manquante')
  if (!g.date_heures && !g.date_chargement) throw new Error('Date manquante')
  const date = fr(g.date_heures || g.date_chargement)
  const manq = Number(g.manquants_nb ?? 0)
  if (manq > 0 && !(g.manquants_bp || []).length) throw new Error(`${manq} manquant(s) sans BP relevé : relancer la lecture REFLEX`)
  const dl = await sb.storage.from(BUCKET).download(g.cmr_photo_path)
  if (dl.error) throw new Error('Photo CMR illisible : ' + dl.error.message)
  const cmrBuf = Buffer.from(await dl.data.arrayBuffer())
  // doublon ?
  const avant = await apiRecords()
  // Un groupage est un numéro récurrent (repris d'un jour à l'autre) : n° identique à une AUTRE date = autorisé ; même groupage ET même date de réception = doublon bloqué
  const dateAtt = g.date_heures || g.date_chargement
  const memeGroupage = avant.filter(x => String(x.n_de_tournee || '').trim() === String(g.groupage).trim())
  if (memeGroupage.length) console.log(`  ${g.groupage} : ${memeGroupage.length} déclaration(s) Kizeo existante(s) pour ce numéro (dates : ${memeGroupage.map(x => String(x.date || '').slice(0, 10)).join(', ')}, attendue ${dateAtt})`)
  const deja = memeGroupage.find(x => String(x.date || '').slice(0, 10) === dateAtt)
  if (deja) throw new Error(`Une déclaration pour le groupage ${g.groupage} à la date du ${fr(dateAtt)} existe déjà dans Kizeo (n° ${deja._record_number || deja._id}) : aucun doublon envoyé`)
  const ids = new Set(avant.map(x => x._id))

  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1600 }, locale: 'fr-FR' })
  try {
    const imgPath = await composeImage(ctx, g, cmrBuf)
    const page = await ctx.newPage(); const T = { timeout: 8000 }
    await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(2500)
    await page.fill('#code_ent', KIZEO_COMPANY); await page.click('#connectButton'); await sleep(5000)
    await page.fill('#username', KIZEO_USER); await page.fill('#password', KIZEO_PASSWORD); await page.click('#connectButton'); await sleep(7000)
    await page.goto(`https://forms.kizeo.com/webapp/webapp/index.php?lang=fr&formId=${FORM_ID}&planningStart=&planningEnd=&draftEnabled=false#new`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(8000)
    // SR
    await page.locator('#field-sr').click(T); await sleep(2000)
    const rech = page.locator('input[type=text]:visible').last(); if (await rech.count()) { await rech.fill('TA830', T).catch(() => {}); await sleep(1000) }
    await page.getByText(SR, { exact: false }).first().click(T); await sleep(2500)
    // date
    await page.locator('#datetime-mobipick-date').evaluate((el, v) => { el.removeAttribute('readonly'); el.value = v; for (const ev of ['input', 'change', 'blur']) el.dispatchEvent(new Event(ev, { bubbles: true })) }, date)
    await page.locator('#field-n_de_tournee').fill(String(g.groupage), T)
    await page.locator('#field-avez_vous_des_manquants_indi').fill(String(manq), T)
    for (const [champ, valeur] of [['plomb_identique_a_l_attendu_c', 'OUI'], ['le_camion_est_il_arrive_plomb', 'Oui']]) { await page.locator(`#sub-for-${champ} li[valueid="${valeur}"]`).first().click(T); await sleep(800) }
    // photo
    await page.getByText('Photo CMR', { exact: true }).first().click(T); await sleep(1500)
    await page.getByText('Galerie', { exact: true }).first().click({ timeout: 4000, noWaitAfter: true }); await sleep(2500)
    await page.locator('input[type=file]').last().setInputFiles(imgPath, { timeout: 10000 }); await sleep(6000)
    // Refermer la fenêtre photo : le « OK » VISIBLE de la barre de commandes, puis (si l'écran transparent « win-clickeater » recouvre encore la page) Échap, puis clic hors de la fenêtre
    const couvertPar = () => page.evaluate(() => { const b = document.querySelector('#button-sendtosending'); if (!b) return 'bouton introuvable'; const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (e && e.closest && e.closest('#main-navbar')) return null /* barre fixe du haut : sans gravité, le clic se fait directement sur le bouton */; return e && (e === b || b.contains(e)) ? null : `${e ? e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + '.' + String(e.className || '').slice(0, 40) : 'rien'}` })
    const okBtn = page.locator('button[role=menuitem]:visible, .win-command:visible').filter({ hasText: /^\s*OK\s*$/ }).first()
    if (await okBtn.count()) await okBtn.click({ timeout: 5000 }).catch(e => console.log('  OK photo : clic impossible', e.message.split('\n')[0]))
    await sleep(2000)
    for (const [nom, agir] of [['Échap', () => page.keyboard.press('Escape')], ['clic hors fenêtre', () => page.mouse.click(8, 8)], ['Échap (2)', () => page.keyboard.press('Escape')]]) {
      if (!(await couvertPar())) break
      console.log(`  bouton Envoyer encore recouvert : essai « ${nom} »`); await agir().catch(() => {}); await sleep(1800)
    }
    // relecture
    const lu = await page.evaluate(() => ({
      sr: document.querySelector('#field-sr')?.innerText?.trim(), date: document.querySelector('#datetime-mobipick-date')?.value, tournee: document.querySelector('#field-n_de_tournee')?.value,
      manq: document.querySelector('#field-avez_vous_des_manquants_indi')?.value, plombe: document.querySelector('#field-plomb_camion-edit')?.value,
      miniatures: [...document.querySelectorAll('img.img-thumbnail')].filter(e => (e.src || '').startsWith('data:image')).length }))
    console.log(`  ${g.groupage} relu :`, JSON.stringify(lu))
    const ok = lu.sr === SR && lu.date === date && lu.tournee === String(g.groupage) && String(lu.manq) === String(manq) && /est arrivé plombé/.test(lu.plombe || '') && lu.miniatures > 0
    if (!ok) throw new Error(`Formulaire mal rempli (${JSON.stringify(lu)})`)
    await page.screenshot({ path: `kizeo-shots/rempli-${g.groupage}.png`, fullPage: true }).catch(() => {})
    // Le bouton « Envoyer » doit être au premier plan (rien ne le recouvre) : vérifié aussi en essai, sans cliquer
    const couvert = await couvertPar()
    if (couvert) {
      const flot = await page.evaluate(() => [...document.querySelectorAll('.win-flyout,.win-menu,.win-contentdialog,[role=dialog],[role=menu],.win-overlay')].filter(e => e.offsetParent || getComputedStyle(e).display !== 'none').map(e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String(e.className || '').slice(0, 40)} « ${(e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50)} »`).slice(0, 5))
      throw new Error(`Bouton Envoyer inaccessible : recouvert par ${couvert}. Fenêtres ouvertes : ${JSON.stringify(flot)}`)
    }
    if (!WRITE) return { dry: true, detail: `Essai : formulaire Kizeo rempli et relu (SR, date ${date}, tournée ${g.groupage}, ${manq} manquant(s), photo${manq ? ' + page BP' : ''}) mais NON envoyé (envoi désactivé sur le serveur)` }
    // ENVOI
    await patch(g.id, { decl_kizeo_detail: 'Envoi en cours…' })
    // Clic direct sur le bouton (la barre fixe du haut le recouvre visuellement après le défilement) ; le contrôle par l'API Kizeo ci-dessous confirme l'envoi
    await page.evaluate(() => { const b = document.querySelector('#button-sendtosending'); b.scrollIntoView({ block: 'center' }); b.click() }); await sleep(8000)
    let trouve = null
    for (let i = 0; i < 6 && !trouve; i++) { const apres = await apiRecords().catch(() => []); trouve = apres.find(x => !ids.has(x._id) && String(x.n_de_tournee || '').trim() === String(g.groupage)); if (!trouve) await sleep(8000) }
    if (!trouve) throw new Error('ENVOI CLIQUÉ mais déclaration introuvable dans Kizeo : vérifier dans Kizeo AVANT de réessayer (risque de doublon)')
    const dKz = String(trouve.date || '').slice(0, 10), dAtt = (g.date_heures || g.date_chargement)
    const alerte = dKz && dKz !== dAtt ? ` ⚠ date Kizeo ${dKz} ≠ attendue ${dAtt}` : ''
    return { dry: false, detail: `Envoyé à Kizeo (n° ${trouve._record_number || trouve._id}), ${manq} manquant(s)${alerte}` }
  } finally { await ctx.close().catch(() => {}) }
}

let crashed = null
try {
  for (const g of todo) {
    const { data: claimed } = await sb.from('groupages').update({ decl_kizeo_statut: 'en_cours', decl_kizeo_detail: null }).eq('id', g.id).eq('decl_kizeo_statut', 'demande').select('id')
    if (!claimed?.length) continue
    try {
      const r = await declarer(g)
      if (r.dry) await patch(g.id, { decl_kizeo_statut: 'erreur', decl_kizeo_detail: r.detail })
      else await patch(g.id, { decl_kizeo_statut: 'fait', decl_kizeo_detail: r.detail })
      console.log(`  ${g.groupage} : ${r.detail}`)
    } catch (err) { const m = String(err.message || err).slice(0, 220); console.log(`  ${g.groupage} : erreur ${m}`); await patch(g.id, { decl_kizeo_statut: 'erreur', decl_kizeo_detail: m }) }
  }
} catch (err) { crashed = err; console.log('Erreur :', err.message) } finally { await browser.close().catch(() => {}) }
process.exit(crashed ? 1 : 0)
