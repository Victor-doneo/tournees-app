// Test de REMPLISSAGE du formulaire Kizeo « 04 - Envoi CMR » : remplit puis relit les champs. N'APPUIE JAMAIS sur « Envoyer » / « Transférer ».
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY ; optionnels : GROUPAGE (def. TEST210807), DATE (jj/mm/aaaa, def. aujourd'hui), MANQ (def. 1), BP (liste séparée par des virgules)
import { chromium } from 'playwright'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY } = process.env
if (!KIZEO_USER || !KIZEO_PASSWORD || !KIZEO_COMPANY) { console.log('Variables Kizeo manquantes'); process.exit(1) }
const GROUPAGE = process.env.GROUPAGE || 'TEST210807', MANQ = process.env.MANQ || '1', BP = (process.env.BP || '7500373149631').split(',')
const now = new Date(); const pad = n => String(n).padStart(2, '0')
const DATE = process.env.DATE || `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`
const sleep = ms => new Promise(r => setTimeout(r, ms))
fs.mkdirSync('kizeo-shots', { recursive: true })
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1200, height: 1600 }, locale: 'fr-FR' }); const page = await ctx.newPage()
const log = (...a) => console.log(...a)
try {
  // 0) image de test : « photo CMR » factice (page 1) + page des BP (page 2), assemblées en UNE image
  const img = await ctx.newPage()
  await img.setContent(`<body style="margin:0;font-family:Arial"><div style="width:900px;height:1200px;background:#eee;display:flex;align-items:center;justify-content:center;font-size:48px">TEST CMR (factice)</div><div style="width:900px;padding:40px;box-sizing:border-box;page-break-before:always"><h2>BP manquants (${BP.length})</h2>${BP.map(x => `<div style="font-size:34px;font-family:monospace">${x}</div>`).join('')}</div></body>`)
  const imgPath = 'kizeo-shots/test-cmr.jpg'; await img.screenshot({ path: imgPath, fullPage: true, type: 'jpeg', quality: 80 }); await img.close(); log('image de test :', imgPath, fs.statSync(imgPath).size, 'octets')
  // 1) connexion en 2 étapes
  await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(2500)
  await page.fill('#code_ent', KIZEO_COMPANY); await page.click('#connectButton'); await sleep(5000)
  await page.fill('#username', KIZEO_USER); await page.fill('#password', KIZEO_PASSWORD); await page.click('#connectButton'); await sleep(7000)
  // 2) formulaire
  await page.goto('https://forms.kizeo.com/webapp/webapp/index.php?lang=fr&formId=884501&planningStart=&planningEnd=&draftEnabled=false#new', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(8000)
  // — Structure autour de SR, date, choix et photo (pour comprendre les composants)
  const struct = await page.evaluate(() => {
    const out = {}
    const sr = [...document.querySelectorAll('[id*="sr" i],[name*="sr" i],[data-field*="sr" i]')].slice(0, 8).map(e => `${e.tagName.toLowerCase()}#${e.id} class=${(e.className || '').toString().slice(0, 50)}`)
    out.sr = sr
    out.files = [...document.querySelectorAll('input[type=file]')].map(e => `#${e.id} accept=${e.accept} name=${e.name}`)
    out.selects = [...document.querySelectorAll('select')].map(e => `#${e.id} options=${e.options.length}`)
    out.radios = [...document.querySelectorAll('input[type=radio],input[type=checkbox]')].map(e => `${e.type}#${e.id} name=${e.name} value=${e.value}`)
    out.dates = [...document.querySelectorAll('input[id*=date i],input[id*=time i],input[id*=mobipick i]')].map(e => `#${e.id} value=${e.value} type=${e.type}`)
    return out
  })
  log('\nSTRUCTURE :', JSON.stringify(struct, null, 1))
  // — SR
  let srOk = false
  const sel = page.locator('select').first()
  if (await page.locator('select').count()) { await sel.selectOption({ label: 'TA830-CCV PARIS SUD' }).then(() => { srOk = true }).catch(e => log('selectOption SR impossible :', e.message.split('\n')[0])) }
  if (!srOk) { // composant personnalisé : on clique la zone SR puis l'option
    const zone = page.locator('text=/^\\s*SR\\s*$/').first(); await zone.click({ timeout: 4000 }).catch(() => {}); await sleep(1500)
    const opt = page.getByText('TA830-CCV PARIS SUD', { exact: true }).first()
    if (await opt.count()) { await opt.click().then(() => { srOk = true }).catch(e => log('clic option SR impossible :', e.message.split('\n')[0])) } else log('option TA830-CCV PARIS SUD introuvable après ouverture (texte visible :', (await page.innerText('body')).replace(/\s+/g, ' ').slice(0, 400), ')')
  }
  await sleep(2000); log('\nSR choisi :', srOk)
  // — Date
  const di = page.locator('#datetime-mobipick-date'); await di.click().catch(() => {}); await di.fill(DATE).catch(e => log('fill date impossible', e.message.split('\n')[0])); await page.keyboard.press('Tab').catch(() => {}); await sleep(1000)
  log('date relue :', await di.inputValue().catch(() => '?'))
  // — Texte / nombre
  await page.fill('#field-n_de_tournee', GROUPAGE); await page.fill('#field-avez_vous_des_manquants_indi', MANQ)
  // — Photo
  const fi = page.locator('input[type=file]').first()
  if (await fi.count()) { await fi.setInputFiles(imgPath).then(() => log('photo : setInputFiles OK')).catch(e => log('photo impossible :', e.message.split('\n')[0])) } else log('photo : aucun champ fichier (la zone photo doit être cliquée pour le créer)')
  await sleep(3000)
  // — Choix Oui/Non : on affiche la structure HTML de chaque groupe avant de cliquer
  for (const [titre, valeur] of [["Plomb identique", 'OUI'], ['Le camion est-il arrivé plombé', 'Oui']]) {
    const bloc = page.locator('div,li,fieldset').filter({ hasText: titre }).last()
    log(`\nHTML du bloc « ${titre} » :`, ((await bloc.evaluate(e => e.outerHTML).catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 900))
    const cand = bloc.getByText(valeur, { exact: true }).first()
    if (await cand.count()) { await cand.click().then(() => log(`« ${titre} » = ${valeur} cliqué`)).catch(e => log(`clic ${titre} impossible :`, e.message.split('\n')[0])) } else log(`« ${titre} » : choix ${valeur} introuvable`)
    await sleep(800)
  }
  // — Relecture finale
  const final = await page.evaluate(() => ({
    inputs: [...document.querySelectorAll('input,textarea,select')].filter(e => e.type !== 'file').map(e => `${e.tagName.toLowerCase()}#${e.id} type=${e.type} = ${e.type === 'radio' || e.type === 'checkbox' ? e.checked : e.value}`),
    actifs: [...document.querySelectorAll('.active,.selected,.checked,[aria-checked=true],[aria-pressed=true]')].slice(0, 12).map(e => `${e.tagName.toLowerCase()}.${(e.className || '').toString().slice(0, 40)} « ${(e.innerText || '').trim().slice(0, 30)} »`),
    vignettes: [...document.querySelectorAll('img')].filter(e => e.offsetParent).length,
    texte: document.body.innerText.replace(/\s+/g, ' ').slice(0, 1200)
  }))
  log('\nRELECTURE FINALE :', JSON.stringify(final, null, 1))
  await page.screenshot({ path: 'kizeo-shots/rempli.png', fullPage: true })
  log('\n>>> TERMINÉ : formulaire rempli, NON envoyé (aucun clic sur Envoyer / Transférer).')
} catch (e) { log('ERREUR', e.message) }
await b.close()
