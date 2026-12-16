// Alerte Kizeo « 02 - Colis sans réception ATT » (formId 1036271) : ligne de groupage absente le matin (6h30, lundi-vendredi).
// ESSAI À BLANC PAR DÉFAUT : le formulaire est rempli puis ABANDONNÉ (aucun envoi, aucun mail). ENVOI RÉEL seulement si KIZEO_WRITE=1.
// MODE=explore : choisit « Colis », relève les champs qui apparaissent (sans valeurs), n'envoie rien.
// Condition : aucune ligne de groupage dont date_chargement = aujourd'hui (Paris), un jour ouvré. FORCE=1 pour tester hors condition.
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, KIZEO_WRITE, FORCE, MODE } = process.env
for (const [k, v] of Object.entries({ KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Variable manquante : ${k}`); process.exit(0) }
const WRITE = KIZEO_WRITE === '1'
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const FORM_ID = 1036271, SR = 'TA830 CCV PARIS SUD'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(new Date()).map(x => [x.type, x.value]))
const dayISO = `${p.year}-${p.month}-${p.day}`
if (!FORCE && ['Sat', 'Sun'].includes(p.weekday)) { console.log('Week-end : rien à faire'); process.exit(0) }
if (!FORCE) {
  const { count, error } = await sb.from('groupages').select('id', { count: 'exact', head: true }).eq('date_chargement', dayISO)
  if (error) { console.log('Lecture groupages impossible :', error.message); process.exit(1) }
  if (count > 0) { console.log(`${count} ligne(s) de groupage au ${dayISO} : pas d'alerte`); process.exit(0) }
}
console.log(`Aucune ligne de groupage au ${dayISO} → alerte (envoi réel : ${WRITE && MODE !== 'explore' ? 'OUI' : 'non, essai'})`)
const browser = await chromium.launch(); fs.mkdirSync('kizeo-shots', { recursive: true })
const ctx = await browser.newContext({ viewport: { width: 1200, height: 1600 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' })
let code = 0
try {
  const page = await ctx.newPage(); const T = { timeout: 8000 }
  await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(2500)
  await page.fill('#code_ent', KIZEO_COMPANY); await page.click('#connectButton'); await sleep(5000)
  await page.fill('#username', KIZEO_USER); await page.fill('#password', KIZEO_PASSWORD); await page.click('#connectButton'); await sleep(7000)
  await page.goto(`https://forms.kizeo.com/webapp/webapp/index.php?lang=fr&formId=${FORM_ID}&planningStart=&planningEnd=&draftEnabled=false#new`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(8000)
  // SR (liste externe, même geste que les autres formulaires)
  await page.locator('#field-sr').click(T); await sleep(2000)
  const rech = page.locator('input[type=text]:visible').last(); if (await rech.count()) { await rech.fill('TA830', T).catch(() => {}); await sleep(1000) }
  await page.getByText(SR, { exact: false }).first().click(T); await sleep(2500)
  // Groupage ou colis = Groupage
  const li = page.locator('#sub-for-groupage_ou_colis li[valueid="Groupage"]').first()
  if (await li.count()) await li.click(T); else await page.getByText("Groupage", { exact: true }).first().click(T)
  await sleep(2500)
  const champs = await page.evaluate(() => [...document.querySelectorAll('[id^="field-"],[id^="sub-for-"],[id^="subform"],[id^="datetime-"]')].filter(e => e.offsetParent).slice(0, 60).map(e => `${e.tagName.toLowerCase()}#${e.id} | ${(e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60)}`))
  console.log('Champs visibles après le choix « Groupage » :\n' + champs.join('\n'))
  const txt = (await page.innerText('body').catch(() => '')).replace(/\s+/g, ' ')
  console.log('Texte du formulaire :', txt.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<mail>').slice(0, 1500))
  await page.screenshot({ path: 'kizeo-shots/att.png', fullPage: true }).catch(() => {})
  console.log('Essai à blanc : formulaire NON envoyé (le remplissage complet et l\'envoi réel viendront après validation).')
} catch (e) { console.log('ERREUR', e.message); code = 1 } finally { await browser.close().catch(() => {}) }
process.exit(code)
