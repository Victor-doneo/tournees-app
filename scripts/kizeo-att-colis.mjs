// Kizeo « 02 - Colis sans réception ATT » (formId 1036271), type « Colis » : liste de codes-barres saisis dans le sous-formulaire « Colis reçus sans ATT ».
// Liste lue dans robot_flags (clé att_colis_liste, codes séparés par des virgules).
// MODE=explore : choisit « Colis », relève le sous-formulaire (ids, boutons), AUCUN envoi.
// Sans MODE : remplit tous les colis, relit, puis n'ENVOIE que si robot_flags.att_colis_envoi = '1' (sinon formulaire abandonné).
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MODE } = process.env
for (const [k, v] of Object.entries({ KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Variable manquante : ${k}`); process.exit(0) }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const FORM_ID = 1036271, SR = 'TA830 CCV PARIS SUD'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const flag = async k => (await sb.from('robot_flags').select('value').eq('key', k).maybeSingle()).data?.value
const codes = [...new Set(String(await flag('att_colis_liste') || '').split(/[,\s;]+/).filter(Boolean))]
const ENVOI = (await flag('att_colis_envoi')) === '1' && MODE !== 'explore'
console.log(`${codes.length} colis à déclarer (envoi réel : ${ENVOI ? 'OUI' : 'non'}${MODE === 'explore' ? ', mode repérage' : ''})`)
if (!codes.length) process.exit(0)
const val = (x, k) => (x[k] == null ? '' : String(x[k])).trim()
const mask = t => String(t).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<mail>')
const browser = await chromium.launch(); fs.mkdirSync('kizeo-shots', { recursive: true })
const ctx = await browser.newContext({ viewport: { width: 1900, height: 2400 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' })
let code = 0
try {
  const page = await ctx.newPage(); const T = { timeout: 8000 }
  await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(2500)
  await page.fill('#code_ent', KIZEO_COMPANY); await page.click('#connectButton'); await sleep(5000)
  await page.fill('#username', KIZEO_USER); await page.fill('#password', KIZEO_PASSWORD); await page.click('#connectButton'); await sleep(7000)
  await page.goto(`https://forms.kizeo.com/webapp/webapp/index.php?lang=fr&formId=${FORM_ID}&planningStart=&planningEnd=&draftEnabled=false#new`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(8000)
  await page.locator('#field-sr').click(T); await sleep(2000)
  const rech = page.locator('input[type=text]:visible').last(); if (await rech.count()) { await rech.fill('TA830', T).catch(() => {}); await sleep(1000) }
  await page.getByText(SR, { exact: false }).first().click(T); await sleep(2500)
  const li = page.locator('#sub-for-groupage_ou_colis li[valueid="Colis"]').first()
  if (await li.count()) await li.click(T); else await page.getByText('Colis', { exact: true }).first().click(T)
  await sleep(3000)
  const dump = async titre => {
    const r = await page.evaluate(() => {
      const vis = e => e.offsetParent !== null
      const els = [...document.querySelectorAll('[id^="field-"],[id^="sub-for-"],[id*="colis"],[id*="subform"]')].filter(vis).slice(0, 80).map(e => `${e.tagName.toLowerCase()}#${e.id}.${(e.className || '').toString().slice(0, 50)} | ${(e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 70)}`)
      const btns = [...document.querySelectorAll('button,a,i,span')].filter(e => vis(e) && /add|ajout|plus|new|\+/i.test((e.id || '') + ' ' + (e.className || '') + ' ' + (e.innerText || '').slice(0, 20))).slice(0, 25).map(e => `${e.tagName.toLowerCase()}#${e.id}.${(e.className || '').toString().slice(0, 60)} | ${(e.innerText || '').trim().slice(0, 30)}`)
      const sf = document.querySelector('#field-colis_recus_sans_att, [id*="colis_recus_sans_att"]')
      return { els, btns, html: sf ? sf.outerHTML.slice(0, 2500) : '(sous-formulaire introuvable)' }
    })
    console.log(`--- ${titre} ---\n` + mask(r.els.join('\n')) + '\nBOUTONS:\n' + mask(r.btns.join('\n')) + '\nHTML sous-formulaire:\n' + mask(r.html))
  }
  await dump('Après le choix « Colis »')
  await page.screenshot({ path: 'kizeo-shots/att-colis.png', fullPage: true }).catch(() => {})
  if (MODE === 'explore') {
    // Capture (JPEG léger) de la partie haute de la page, stockée en base pour relecture par Claude
    try {
      const buf = await page.screenshot({ type: 'jpeg', quality: 45, clip: { x: 0, y: 0, width: 1900, height: 900 } })
      await sb.from('robot_flags').upsert({ key: 'att_colis_capture', value: buf.toString('base64'), updated_at: new Date().toISOString() })
      console.log(`Capture enregistrée (${buf.length} octets)`)
    } catch (e) { console.log('Capture impossible :', String(e.message).slice(0, 100)) }
  }
  if (MODE === 'explore') {
    // 2e passe : contrôles d'ajout de ligne autour du tableau, puis essai d'ajout d'UNE ligne (formulaire jamais envoyé)
    const ctl = await page.evaluate(() => {
      const root = document.querySelector('#field-colis_sans_att')?.parentElement || document.body
      const vis = e => e.offsetParent !== null
      return [...root.querySelectorAll('button,a,[role=button],[onclick],[class*="btn"],[class*="add"],[title],[aria-label]')].filter(vis).slice(0, 40).map(e => `${e.tagName.toLowerCase()}#${e.id}.${(e.className || '').toString().slice(0, 70)} | title=${e.getAttribute('title') || ''} aria=${e.getAttribute('aria-label') || ''} | ${(e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40)}`)
    })
    console.log('CONTRÔLES autour du tableau :\n' + mask(ctl.join('\n')))
    const tout = await page.evaluate(() => [...document.querySelectorAll('input,select,textarea,table,button,.btn,a.btn')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' }).slice(0, 70).map(e => { const r = e.getBoundingClientRect(); return `${e.tagName.toLowerCase()}#${e.id}[name=${e.name || ''}][type=${e.type || ''}].${(e.className || '').toString().slice(0, 50)} x=${Math.round(r.x)} y=${Math.round(r.y + scrollY)} w=${Math.round(r.width)} h=${Math.round(r.height)} | ${(e.innerText || e.value || e.placeholder || '').toString().trim().replace(/\s+/g, ' ').slice(0, 40)}` }))
    console.log('TOUS LES CHAMPS/BOUTONS VISIBLES (avec position) :\n' + mask(tout.join('\n')))
    const larges = await page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.offsetParent !== null && e.children.length < 3 && /saisi|scan|ajout|manuel|code|enregistr|valider|barre/i.test(((e.innerText || '') + ' ' + (e.title || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.className || '').toString()))).slice(0, 40).map(e => `${e.tagName.toLowerCase()}#${e.id}.${(e.className || '').toString().slice(0, 60)} | ${(e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50)} | title=${e.title || ''}`))
    console.log('ÉLÉMENTS « saisie / scan / ajout » de la page :\n' + mask(larges.join('\n')))
    const saisie = page.locator('text=/saisi|manuel/i').first()
    if (await saisie.count()) { console.log('Clic sur un élément « saisie/manuel »'); await saisie.click({ timeout: 5000 }).catch(e => console.log('clic saisie impossible', String(e.message).slice(0, 120))); await sleep(2500) }
    const cand = page.locator('#field-colis_sans_att ~ * button, #field-colis_recus_sans_att button, #field-colis_recus_sans_att a, .dt-container button, .dt-container a.btn').first()
    if (await cand.count()) { console.log('Clic sur le 1er contrôle candidat'); await cand.click({ timeout: 5000 }).catch(e => console.log('clic impossible', e.message)); await sleep(2500) }
    const ligne = await page.evaluate(() => {
      const tb = document.querySelector('#field-colis_recus_sans_att tbody'); const t = tb ? tb.innerHTML.slice(0, 3500) : '(pas de tbody)'
      const inputs = [...document.querySelectorAll('#field-colis_recus_sans_att input, #field-colis_recus_sans_att select, #field-colis_recus_sans_att textarea')].filter(e => e.offsetParent !== null).map(e => `${e.tagName.toLowerCase()}#${e.id}[name=${e.name}][type=${e.type}] ph=${e.placeholder || ''}`)
      return { t, inputs }
    })
    console.log('APRÈS CLIC — champs :\n' + mask(ligne.inputs.join('\n')) + '\nHTML tbody :\n' + mask(ligne.t))
    await page.screenshot({ path: 'kizeo-shots/att-colis-2.png', fullPage: true }).catch(() => {})
  }
  if (MODE === 'explore') {
    // Test « douchette » : clic dans le tableau, saisie d'un code, Entrée, puis relevé de tout ce qui apparaît (fenêtre de saisie, champs, boutons)
    const photo = async titre => {
      const r = await page.evaluate(() => [...document.querySelectorAll('input,select,textarea,table,button,.btn,.modal,[role=dialog]')].filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden' }).slice(0, 80).map(e => { const b = e.getBoundingClientRect(); return `${e.tagName.toLowerCase()}#${e.id}[name=${e.name || ''}][type=${e.type || ''}].${(e.className || '').toString().slice(0, 40)} x=${Math.round(b.x)} y=${Math.round(b.y + scrollY)} w=${Math.round(b.width)} h=${Math.round(b.height)} | ${(e.innerText || e.value || e.placeholder || '').toString().trim().replace(/\s+/g, ' ').slice(0, 40)}` }))
      console.log(`--- ${titre} ---\n` + mask(r.join('\n')))
    }
    const cible = page.locator('#field-colis_recus_sans_att td.dt-empty, #field-colis_recus_sans_att table').first()
    try { await cible.click({ timeout: 5000 }) } catch (e) { console.log('clic tableau impossible', String(e.message).slice(0, 100)) }
    await sleep(800)
    await page.keyboard.type(codes[0], { delay: 40 }); await sleep(500); await page.keyboard.press('Enter'); await sleep(3000)
    await photo('Après saisie du code ' + codes[0].slice(0, 6) + '… + Entrée')
    console.log('Repérage terminé : formulaire jamais envoyé.')
  }
  if (MODE === 'explore') { /* fin du repérage */ }
  else {
    const POIDS = String(await flag('att_colis_poids') || '46')
    if (await flag('att_colis_envoye')) { console.log('Déjà envoyé (n° ' + await flag('att_colis_envoye') + ') : arrêt pour éviter un doublon.'); throw new Error('DEJA_ENVOYE') }
    const API = 'https://www.kizeoforms.com/rest/v3'
    const apiRecords = async () => {
      const lr = await fetch(`${API}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: KIZEO_USER, password: KIZEO_PASSWORD, company: KIZEO_COMPANY }) })
      const token = (await lr.json().catch(() => ({})))?.data?.token; if (!token) throw new Error('Connexion API Kizeo refusée')
      const r = await fetch(`${API}/forms/${FORM_ID}/data/advanced`, { method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify({ onlyFinished: true, order: [{ col: 'creation', type: 'DESC' }], limit: 60 }) })
      return (await r.json().catch(() => ({})))?.data || []
    }
    const avant = await apiRecords(); const idsAvant = new Set(avant.map(x => x._id))
    const colisIn = page.locator('#field-colis_recus_sans_att-colis'), poidsIn = page.locator('#field-colis_recus_sans_att-poids')
    const ouvrir = async () => {
      if (await colisIn.isVisible().catch(() => false)) return
      await page.locator('#field-colis_recus_sans_att td, #field-colis_recus_sans_att table').first().click({ timeout: 5000 }).catch(() => {})
      await sleep(600)
      if (!(await colisIn.isVisible().catch(() => false))) { await page.keyboard.press('Enter'); await sleep(1500) }
      if (!(await colisIn.isVisible().catch(() => false))) throw new Error('Volet de saisie des colis introuvable')
    }
    let n = 0
    for (const c of codes) {
      await ouvrir()
      await colisIn.fill(c, { timeout: 5000 }); await poidsIn.fill(POIDS, { timeout: 5000 })
      const lu = [await colisIn.inputValue(), await poidsIn.inputValue()]
      if (lu[0] !== c || lu[1] !== POIDS) throw new Error(`Saisie mal relue pour ${c} : ${JSON.stringify(lu)}`)
      await page.locator('#button_subform_new').click({ timeout: 5000 }); await sleep(900)
      n++; if (n % 10 === 0) console.log(`  ${n}/${codes.length} saisis`)
    }
    if (await colisIn.isVisible().catch(() => false)) { await page.locator('#button_subform').click({ timeout: 5000 }).catch(() => {}); await sleep(1500) }
    const info = await page.locator('#DataTables_Table_0_info').first().innerText().catch(() => '')
    const total = Number((info.match(/sur\s+(\d+)/) || info.match(/of\s+(\d+)/) || [])[1] || 0)
    console.log(`Tableau relu : « ${info.trim()} » → ${total} ligne(s) pour ${codes.length} attendues`)
    await page.screenshot({ path: 'kizeo-shots/att-colis-rempli.png', fullPage: true }).catch(() => {})
    if (total !== codes.length) throw new Error(`Nombre de lignes incorrect (${total} au lieu de ${codes.length}) : aucun envoi`)
    if (!ENVOI) { console.log('Formulaire rempli et relu : NON envoyé (envoi non activé).') }
    else {
      await sb.from('robot_flags').upsert({ key: 'att_colis_envoye', value: 'ENVOI EN COURS (vérifier Kizeo)', updated_at: new Date().toISOString() }) // verrou anti-doublon, y compris pour la relance automatique
      await page.evaluate(() => { const b = document.querySelector('#button-sendtosending'); b.scrollIntoView({ block: 'center' }); b.click() }); await sleep(10000)
      let trouve = null
      for (let i = 0; i < 8 && !trouve; i++) { const apres = await apiRecords().catch(() => []); trouve = apres.find(x => !idsAvant.has(x._id) && val(x, 'groupage_ou_colis') === 'Colis'); if (!trouve) await sleep(8000) }
      if (!trouve) throw new Error('ENVOI CLIQUÉ mais demande introuvable dans Kizeo : vérifier dans Kizeo AVANT de réessayer (risque de doublon)')
      const num = String(trouve._record_number || trouve._id)
      await sb.from('robot_flags').upsert({ key: 'att_colis_envoye', value: num, updated_at: new Date().toISOString() })
      console.log(`Envoyée à Kizeo (n° ${num}) : ${codes.length} colis, poids ${POIDS}, sans réserve.`)
    }
  }
} catch (e) { console.log('ERREUR', e.message); code = 1 } finally { await browser.close().catch(() => {}) }
process.exit(code)
