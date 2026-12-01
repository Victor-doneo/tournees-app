// Demande d'ETA Kizeo (« 1 - Demande d'ETA », formId 880860) pour les groupages dont le bouton « Demande d'ETA » a été cliqué.
// Part à 10h30 pile (passage entre 10h30 et 11h00 heure de Paris) ; ne prend que les lignes cliquées AVANT l'heure du passage (jamais un clic « direct » du jour après 10h30).
// Champs : Date et heure = maintenant, Plateforme = TA830-CCV PARIS SUD, Livraison, n° de groupage (6 chiffres), Vrac.
// ENVOI RÉEL seulement si KIZEO_WRITE=1 ; sinon le formulaire est rempli puis abandonné (essai). Doublon (même groupage, même date) bloqué.
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ; facultatif KIZEO_WRITE, ONLY_GROUPAGE, FORCE
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, KIZEO_WRITE, ONLY_GROUPAGE, FORCE } = process.env
for (const [k, v] of Object.entries({ KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Variable manquante : ${k} — étape ignorée`); process.exit(0) }
const WRITE = KIZEO_WRITE === '1'
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const FORM_ID = 880860, SR = 'TA830-CCV PARIS SUD'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(p => [p.type, p.value]))
const mins = Number(parts.hour) * 60 + Number(parts.minute)
const dayISO = `${parts.year}-${parts.month}-${parts.day}`
if (!FORCE && (mins < 10 * 60 + 30 || mins >= 11 * 60)) process.exit(0) // fenêtre d'envoi : 10h30 – 11h00
// Instant « 10h30 Paris aujourd'hui » : maintenant moins le temps écoulé depuis 10h30
const depuis1030 = (mins - (10 * 60 + 30)) * 60000
const coupure = FORCE ? new Date() : new Date(Date.now() - depuis1030 - (new Date().getSeconds() * 1000)) // = 10h30 Paris, à la seconde près (FORCE : tout ce qui est en file)

let q = sb.from('groupages').select('*').eq('eta_statut', 'demande').lte('eta_demandee_at', coupure.toISOString()).order('date_chargement').limit(10)
if (ONLY_GROUPAGE) q = q.eq('groupage', ONLY_GROUPAGE)
const { data: todo, error: e1 } = await q
if (e1) { console.log('Lecture groupages impossible :', e1.message); process.exit(1) }
if (!todo.length) process.exit(0)
console.log(`${todo.length} demande(s) d'ETA Kizeo à traiter (envoi réel : ${WRITE ? 'OUI' : 'non, essai'})`)

async function apiRecords() {
  const base = 'https://www.kizeoforms.com/rest/v3'
  const lr = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: KIZEO_USER, password: KIZEO_PASSWORD, company: KIZEO_COMPANY }) })
  const token = (await lr.json().catch(() => ({})))?.data?.token
  if (!token) throw new Error('Connexion API Kizeo refusée')
  const r = await fetch(`${base}/forms/${FORM_ID}/data/advanced`, { method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify({ onlyFinished: true, order: [{ col: 'creation', type: 'DESC' }], limit: 150 }) })
  return (await r.json().catch(() => ({})))?.data || []
}
const valeur = (x, ...cles) => { for (const c of cles) if (x[c] != null && x[c] !== '') return String(x[c]); return '' }

const browser = await chromium.launch(...(process.env.BROWSER_CHANNEL ? [{ channel: process.env.BROWSER_CHANNEL }] : []))
fs.mkdirSync('kizeo-shots', { recursive: true })
const patch = (id, f) => sb.from('groupages').update({ ...f, eta_at: new Date().toISOString() }).eq('id', id)
const frDate = iso => iso.split('-').reverse().join('/')

async function demander(g) {
  const groupage = String(g.groupage).trim()
  if (!/^\d{6}$/.test(groupage)) throw new Error(`Groupage « ${groupage} » : 6 chiffres attendus par le formulaire`)
  // Doublon : même groupage ET même date de demande (un groupage est un numéro récurrent d'un jour à l'autre)
  const avant = await apiRecords()
  const deja = avant.find(x => valeur(x, 'n_de_tournee1', 'n_de_tournee').trim() === groupage && valeur(x, 'date_et_heure1', 'date', '_answer_time').slice(0, 10) === dayISO)
  if (deja) throw new Error(`Une demande d'ETA pour le groupage ${groupage} existe déjà dans Kizeo à la date du ${frDate(dayISO)} (n° ${deja._record_number || deja._id}) : aucun doublon envoyé`)
  const ids = new Set(avant.map(x => x._id))
  const dateTxt = frDate(dayISO), heureTxt = `${parts.hour}:${parts.minute}`

  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1400 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' })
  try {
    const page = await ctx.newPage(); const T = { timeout: 8000 }
    await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(2500)
    await page.fill('#code_ent', KIZEO_COMPANY); await page.click('#connectButton'); await sleep(5000)
    await page.fill('#username', KIZEO_USER); await page.fill('#password', KIZEO_PASSWORD); await page.click('#connectButton'); await sleep(7000)
    await page.goto(`https://forms.kizeo.com/webapp/webapp/index.php?lang=fr&formId=${FORM_ID}&planningStart=&planningEnd=&draftEnabled=false#new`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(8000)
    // Plateforme (liste externe : même geste que le SR du formulaire CMR)
    await page.locator('#field-plateforme').click(T); await sleep(2000)
    const rech = page.locator('input[type=text]:visible').last(); if (await rech.count()) { await rech.fill('TA830', T).catch(() => {}); await sleep(1000) }
    await page.getByText(SR, { exact: false }).first().click(T); await sleep(2500)
    // Date et heure
    await page.locator('#datetime-mobipick-date_et_heure1').evaluate((el, v) => { el.removeAttribute('readonly'); el.value = v; for (const ev of ['input', 'change', 'blur']) el.dispatchEvent(new Event(ev, { bubbles: true })) }, `${dateTxt} ${heureTxt}`)
    // Choix simples
    for (const [champ, v] of [['livraison_ramasse1', 'Livraison'], ['vrac_ou_palettise', 'Vrac']]) {
      const li = page.locator(`#sub-for-${champ} li[valueid="${v}"]`).first()
      if (await li.count()) await li.click(T); else await page.getByText(v, { exact: true }).first().click(T)
      await sleep(800)
    }
    await page.locator('#field-n_de_tournee1').fill(groupage, T)
    // Relecture
    const lu = await page.evaluate(() => ({
      plateforme: document.querySelector('#field-plateforme')?.innerText?.trim() || '', groupage: document.querySelector('#field-n_de_tournee1')?.value || '',
      champsDate: [...document.querySelectorAll('[id^="datetime-mobipick-"]')].map(e => `${e.id.replace('datetime-mobipick-', '')}=${e.value}`),
      choix: [...document.querySelectorAll('#sub-for-livraison_ramasse1 li, #sub-for-vrac_ou_palettise li')].filter(e => /select|check|active|checked/i.test(e.className || '') || e.getAttribute('aria-checked') === 'true' || e.getAttribute('aria-selected') === 'true').map(e => e.getAttribute('valueid') || e.innerText.trim()) }))
    console.log(`  ${groupage} relu :`, JSON.stringify(lu))
    await page.screenshot({ path: `kizeo-shots/eta-${groupage}.png`, fullPage: true }).catch(() => {})
    const ok = lu.plateforme.includes(SR) && lu.groupage === groupage && lu.champsDate.some(c => c.includes(`${dateTxt} ${heureTxt}`))
    if (!ok) throw new Error(`Formulaire mal rempli (${JSON.stringify(lu)})`)
    if (!WRITE) return { dry: true, detail: `Essai : demande d'ETA Kizeo remplie et relue (${SR}, Livraison, Vrac, groupage ${groupage}, ${dateTxt} ${heureTxt}) mais NON envoyée (envoi désactivé sur le serveur)` }
    await patch(g.id, { eta_detail: 'Envoi en cours…' })
    await page.evaluate(() => { const b = document.querySelector('#button-sendtosending'); b.scrollIntoView({ block: 'center' }); b.click() }); await sleep(8000)
    let trouve = null
    for (let i = 0; i < 6 && !trouve; i++) { const apres = await apiRecords().catch(() => []); trouve = apres.find(x => !ids.has(x._id) && valeur(x, 'n_de_tournee1', 'n_de_tournee').trim() === groupage); if (!trouve) await sleep(8000) }
    if (!trouve) throw new Error("ENVOI CLIQUÉ mais demande introuvable dans Kizeo : vérifier dans Kizeo AVANT de réessayer (risque de doublon)")
    const pb = []
    if (valeur(trouve, 'plateforme') && valeur(trouve, 'plateforme') !== SR) pb.push(`plateforme « ${valeur(trouve, 'plateforme')} »`)
    if (valeur(trouve, 'livraison_ramasse1') !== 'Livraison') pb.push(`type « ${valeur(trouve, 'livraison_ramasse1') || 'vide'} » au lieu de Livraison`)
    if (valeur(trouve, 'vrac_ou_palettise') !== 'Vrac') pb.push(`« ${valeur(trouve, 'vrac_ou_palettise') || 'vide'} » au lieu de Vrac`)
    return { dry: false, detail: `Envoyée à Kizeo (n° ${trouve._record_number || trouve._id}) à ${heureTxt}${pb.length ? ' ⚠ À VÉRIFIER : ' + pb.join(', ') : ''}` }
  } finally { await ctx.close().catch(() => {}) }
}

let crashed = null
try {
  for (const g of todo) {
    const { data: claimed } = await sb.from('groupages').update({ eta_statut: 'en_cours', eta_detail: null }).eq('id', g.id).eq('eta_statut', 'demande').select('id')
    if (!claimed?.length) continue
    try {
      const r = await demander(g)
      await patch(g.id, r.dry ? { eta_statut: 'erreur', eta_detail: r.detail } : { eta_statut: 'fait', eta_detail: r.detail })
      console.log(`  ${g.groupage} : ${r.detail}`)
    } catch (err) { const m = String(err.message || err).slice(0, 220); console.log(`  ${g.groupage} : erreur ${m}`); await patch(g.id, { eta_statut: 'erreur', eta_detail: m }) }
  }
} catch (err) { crashed = err; console.log('Erreur :', err.message) } finally { await browser.close().catch(() => {}) }
process.exit(crashed ? 1 : 0)
