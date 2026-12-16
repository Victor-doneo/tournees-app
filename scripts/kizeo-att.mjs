// Alerte Kizeo « 02 - Colis sans réception ATT » (formId 1036271), lundi-vendredi à 6h30 (Paris).
// Règle : pour chaque groupage du jour J (table groupages, date_chargement = J) SANS ligne de réception dans REFLEX
// (numero_reception et reception_reflex vides), une demande ATT « Groupage » est créée dans Kizeo, avec le n° du groupage.
// ESSAI À BLANC PAR DÉFAUT : le formulaire est rempli, relu, puis ABANDONNÉ (aucun envoi, aucun mail). ENVOI RÉEL seulement si KIZEO_ATT_WRITE=1.
// Un seul envoi par groupage et par jour (contrôle des envois déjà présents dans Kizeo). FORCE=1 : ignore le week-end.
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ; facultatif KIZEO_ATT_WRITE, FORCE, ONLY_GROUPAGE, ATT_COLIS_EXEMPLE
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, KIZEO_ATT_WRITE, FORCE, ONLY_GROUPAGE } = process.env
for (const [k, v] of Object.entries({ KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Variable manquante : ${k}`); process.exit(0) }
const COLIS = process.env.ATT_COLIS_EXEMPLE || '0000000000000' // champ obligatoire : aucun colis connu sans ligne de réception
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
// Envoi réel : variable KIZEO_ATT_WRITE=1 du serveur OU interrupteur robot_flags.kizeo_att_write = '1' (réglable depuis la base)
const { data: flag } = await sb.from('robot_flags').select('value').eq('key', 'kizeo_att_write').maybeSingle()
const ESSAI = process.env.KIZEO_ATT_ESSAI === '1' // job d'essai : jamais d'envoi réel, quel que soit l'interrupteur
const WRITE = !ESSAI && (KIZEO_ATT_WRITE === '1' || flag?.value === '1')
const FORM_ID = 1036271, SR = 'TA830 CCV PARIS SUD'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(new Date()).map(x => [x.type, x.value]))
const dayISO = (ESSAI && process.env.DATE_TEST) || `${p.year}-${p.month}-${p.day}` // DATE_TEST : essai à blanc sur une autre date (ignoré en envoi réel)
if (!FORCE && ['Sat', 'Sun'].includes(p.weekday)) { console.log('Week-end : rien à faire'); process.exit(0) }
let q = sb.from('groupages').select('groupage, numero_reception, reception_reflex').eq('date_chargement', dayISO).is('numero_reception', null).is('reception_reflex', null).order('groupage')
if (ONLY_GROUPAGE) q = q.eq('groupage', ONLY_GROUPAGE)
const { data: manquants, error } = await q
if (error) { console.log('Lecture groupages impossible :', error.message); process.exit(1) }
const { count: total } = await sb.from('groupages').select('id', { count: 'exact', head: true }).eq('date_chargement', dayISO)
console.log(`Groupages du ${dayISO} : ${total} au total, ${manquants.length} sans ligne de réception REFLEX (envoi réel : ${WRITE ? 'OUI' : 'non, essai'})`)
if (!manquants.length) process.exit(0)
console.log('Sans réception :', manquants.map(m => m.groupage).join(', '))

async function apiRecords() {
  const base = 'https://www.kizeoforms.com/rest/v3'
  const lr = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: KIZEO_USER, password: KIZEO_PASSWORD, company: KIZEO_COMPANY }) })
  const token = (await lr.json().catch(() => ({})))?.data?.token
  if (!token) throw new Error('Connexion API Kizeo refusée')
  const r = await fetch(`${base}/forms/${FORM_ID}/data/advanced`, { method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify({ onlyFinished: true, order: [{ col: 'creation', type: 'DESC' }], limit: 150 }) })
  return (await r.json().catch(() => ({})))?.data || []
}
const val = (x, k) => (x[k] == null ? '' : String(x[k])).trim()
const browser = await chromium.launch(); fs.mkdirSync('kizeo-shots', { recursive: true })
let code = 0

async function alerter(g) {
  const avant = await apiRecords()
  const deja = avant.find(x => val(x, 'numero_du_groupage') === g && (val(x, '_answer_time') || val(x, '_create_time')).slice(0, 10) === dayISO)
  if (deja) return `déjà signalé aujourd'hui dans Kizeo (n° ${deja._record_number || deja._id}) : aucun doublon`
  const ids = new Set(avant.map(x => x._id))
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1600 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' })
  try {
    const page = await ctx.newPage(); const T = { timeout: 8000 }
    await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(2500)
    await page.fill('#code_ent', KIZEO_COMPANY); await page.click('#connectButton'); await sleep(5000)
    await page.fill('#username', KIZEO_USER); await page.fill('#password', KIZEO_PASSWORD); await page.click('#connectButton'); await sleep(7000)
    await page.goto(`https://forms.kizeo.com/webapp/webapp/index.php?lang=fr&formId=${FORM_ID}&planningStart=&planningEnd=&draftEnabled=false#new`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(8000)
    await page.locator('#field-sr').click(T); await sleep(2000)
    const rech = page.locator('input[type=text]:visible').last(); if (await rech.count()) { await rech.fill('TA830', T).catch(() => {}); await sleep(1000) }
    await page.getByText(SR, { exact: false }).first().click(T); await sleep(2500)
    const li = page.locator('#sub-for-groupage_ou_colis li[valueid="Groupage"]').first()
    if (await li.count()) await li.click(T); else await page.getByText('Groupage', { exact: true }).first().click(T)
    await sleep(2500)
    await page.locator('#field-numero_du_groupage').fill(g, T)
    await page.locator('#field-exemple_de_colis').fill(COLIS, T)
    const lu = await page.evaluate(() => ({ sr: document.querySelector('#field-sr')?.innerText?.trim() || '', groupage: document.querySelector('#field-numero_du_groupage')?.value || '', colis: document.querySelector('#field-exemple_de_colis')?.value || '' }))
    console.log(`  ${g} relu :`, JSON.stringify(lu))
    await page.screenshot({ path: `kizeo-shots/att-${g}.png`, fullPage: true }).catch(() => {})
    if (!lu.sr.includes(SR) || lu.groupage !== g || lu.colis !== COLIS) throw new Error(`Formulaire mal rempli (${JSON.stringify(lu)})`)
    if (!WRITE) return `essai : formulaire rempli et relu, NON envoyé (groupage ${g})`
    await page.evaluate(() => { const b = document.querySelector('#button-sendtosending'); b.scrollIntoView({ block: 'center' }); b.click() }); await sleep(8000)
    let trouve = null
    for (let i = 0; i < 6 && !trouve; i++) { const apres = await apiRecords().catch(() => []); trouve = apres.find(x => !ids.has(x._id) && val(x, 'numero_du_groupage') === g); if (!trouve) await sleep(8000) }
    if (!trouve) throw new Error('ENVOI CLIQUÉ mais demande introuvable dans Kizeo : vérifier dans Kizeo AVANT de réessayer (risque de doublon)')
    return `envoyée à Kizeo (n° ${trouve._record_number || trouve._id})`
  } finally { await ctx.close().catch(() => {}) }
}
for (const m of manquants) {
  try { console.log(`  ${m.groupage} : ${await alerter(m.groupage)}`) } catch (e) { code = 1; console.log(`  ${m.groupage} : ERREUR ${String(e.message || e).slice(0, 220)}`) }
}
await browser.close().catch(() => {})
process.exit(code)
