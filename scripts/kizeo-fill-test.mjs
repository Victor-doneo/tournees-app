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
  const T = { timeout: 4000 }
  const essai = async (nom, fn) => { try { await fn(); } catch (e) { log(`${nom} : ÉCHEC -`, e.message.split('\n')[0]) } }
  const visible = async n => (await page.evaluate(() => [...document.querySelectorAll('a,li,button,label,option,[role=option],.list-group-item,div,span,p')].filter(e => e.offsetParent && e.children.length === 0 && (e.innerText || '').trim()).map(e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}:${e.innerText.trim().slice(0, 40)}`))).slice(0, n)
  // — SR : clic sur #field-sr, affichage de ce qui s'ouvre, choix de TA830-CCV PARIS SUD
  await essai('ouverture SR', async () => { await page.locator('#field-sr').click(T); await sleep(2500) })
  log('\nAprès ouverture du SR (éléments visibles) :', JSON.stringify((await visible(70))))
  await essai('recherche SR', async () => { const rech = page.locator('input[type=search],input[type=text]:visible').filter({ hasNot: page.locator('#field-n_de_tournee') }).last(); if (await rech.count()) { await rech.fill('TA830', T); await sleep(1200) } })
  await essai('choix SR', async () => { await page.getByText(/TA830-CCV PARIS SUD/).first().click(T); await sleep(2500) })
  log('SR affiché :', JSON.stringify(await page.locator('#field-sr').innerText().catch(() => '?')), '| N° de tournée activé :', await page.locator('#field-n_de_tournee').isEnabled().catch(() => '?'))
  // — Date : préremplie à aujourd'hui ; on essaie d'imposer DATE (champ en lecture seule : on passe par JS puis par le sélecteur)
  const di = page.locator('#datetime-mobipick-date')
  log('date au départ :', await di.inputValue().catch(() => '?'), '| readonly :', await di.getAttribute('readonly').catch(() => '?'))
  if (DATE !== (await di.inputValue().catch(() => ''))) {
    await essai('date JS', async () => { await di.evaluate((el, v) => { el.removeAttribute('readonly'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.dispatchEvent(new Event('blur', { bubbles: true })) }, DATE) })
    log('date après JS :', await di.inputValue().catch(() => '?'))
  }
  // — Texte / nombre (sans bloquer)
  await essai('N° de tournée', async () => { await page.locator('#field-n_de_tournee').fill(GROUPAGE, T) })
  await essai('manquants', async () => { await page.locator('#field-avez_vous_des_manquants_indi').fill(MANQ, T) })
  // — Photo
  // — Choix Oui/Non : blocs #sub-for-<champ>, éléments <span> au libellé exact
  for (const [champ, valeur] of [['plomb_identique_a_l_attendu_c', 'OUI'], ['le_camion_est_il_arrive_plomb', 'Oui']]) {
    await essai(`choix ${champ}`, async () => {
      const bloc = page.locator(`#sub-for-${champ}`)
      log(`\nHTML du bloc ${champ} :`, ((await bloc.evaluate(e => e.outerHTML).catch(() => '')) || '').replace(/\s+/g, ' ').slice(0, 700))
      await bloc.locator(`li[valueid="${valeur}"]`).first().click(T); await sleep(1000)
      log(`${champ} = ${valeur} cliqué`)
    })
  }
  log('plomb_camion après choix :', await page.locator('#field-plomb_camion-edit').inputValue().catch(() => '?'), '| cases cochées :', await page.locator('.fa-check-square-o, .fa-check-square, .select-icon.fa-check').count())
  // — Photo (en dernier : la fenêtre « Choisir une photo » recouvre le formulaire)
  await essai('zone photo', async () => { await page.getByText('Photo CMR', { exact: true }).first().click(T); await sleep(1500) })
  await essai('Galerie', async () => { await page.getByText('Galerie', { exact: true }).first().click({ timeout: 4000, noWaitAfter: true }); await sleep(3000) })
  const nf = await page.locator('input[type=file]').count(); log('champs fichier après Galerie :', nf, JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('input[type=file]')].map(e => `#${e.id} accept=${e.accept} class=${e.className} parent=${e.parentElement?.className}`))))
  if (nf) { await essai('setInputFiles', async () => { await page.locator('input[type=file]').last().setInputFiles(imgPath, { timeout: 8000 }); log('photo : fichier déposé'); await sleep(6000) }) }
  log('Après dépôt de la photo (éléments) :', JSON.stringify((await visible(45))), '| vignettes :', await page.evaluate(() => [...document.querySelectorAll('img')].filter(e => e.offsetParent).map(e => `${e.className}:${(e.src || '').slice(0, 40)}`)))
  await essai('fermeture fenêtre photo', async () => { await page.getByText('OK', { exact: true }).first().click({ timeout: 4000 }); await sleep(2500) }).catch(() => {})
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
