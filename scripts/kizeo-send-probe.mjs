// Repérage du bouton « Envoyer » du formulaire 04 (menu à ouvrir). N'ENVOIE RIEN : ne clique JAMAIS sur #button-sendtosending ni sur « Transférer ».
import { chromium } from 'playwright'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY } = process.env
if (!KIZEO_USER || !KIZEO_PASSWORD || !KIZEO_COMPANY) { console.log('Variables Kizeo manquantes'); process.exit(1) }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1200, height: 1600 }, locale: 'fr-FR' }); const page = await ctx.newPage()
const etat = async t => {
  const r = await page.evaluate(() => {
    const el = document.querySelector('#button-sendtosending'); if (!el) return { absent: true }
    const chain = []; let e = el
    for (let i = 0; i < 6 && e; i++, e = e.parentElement) { const cs = getComputedStyle(e); chain.push(`${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${(e.className || '').toString().slice(0, 50)} display=${cs.display} vis=${cs.visibility} h=${Math.round(e.getBoundingClientRect().height)}`) }
    const r = el.getBoundingClientRect()
    return { visible: !!el.offsetParent && r.width > 0 && r.height > 0, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], disabled: el.disabled, chain }
  })
  console.log(`\\n[${t}]`, JSON.stringify(r, null, 1))
}
try {
  await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(2500)
  await page.fill('#code_ent', KIZEO_COMPANY); await page.click('#connectButton'); await sleep(5000)
  await page.fill('#username', KIZEO_USER); await page.fill('#password', KIZEO_PASSWORD); await page.click('#connectButton'); await sleep(7000)
  await page.goto('https://forms.kizeo.com/webapp/webapp/index.php?lang=fr&formId=884501&planningStart=&planningEnd=&draftEnabled=false#new', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(8000)
  await etat('au départ')
  // Éléments pouvant ouvrir un menu (aucun n'est « Envoyer »)
  const decl = await page.evaluate(() => [...document.querySelectorAll('[data-toggle],[aria-haspopup],[aria-expanded],.dropdown-toggle,.navbar-toggle,[role=menu],[role=menuitem],#navbar button,.navbar button,header button')].map((e, i) => `${i}: ${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''} role=${e.getAttribute('role') || ''} toggle=${e.getAttribute('data-toggle') || ''} popup=${e.getAttribute('aria-haspopup') || ''} expanded=${e.getAttribute('aria-expanded') || ''} class=${(e.className || '').toString().slice(0, 60)} txt=${(e.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 30)} vis=${!!e.offsetParent}`))
  console.log('\\nÉLÉMENTS DE MENU :\\n' + decl.join('\\n'))
  const hauts = await page.evaluate(() => [...document.querySelectorAll('button,a,[role=button]')].filter(e => e.offsetParent && e.id !== 'button-sendtosending' && e.id !== 'button-sendtosendingtrans').map(e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''} class=${(e.className || '').toString().slice(0, 50)} aria=${e.getAttribute('aria-label') || ''} txt=${(e.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 25)} y=${Math.round(e.getBoundingClientRect().y)}`).slice(0, 40))
  console.log('\\nBOUTONS VISIBLES (hors Envoyer/Transférer) :\\n' + hauts.join('\\n'))
  // Ouvrir les menus un par un (jamais « Envoyer ») et voir si le bouton devient visible
  const cand = page.locator('[data-toggle=dropdown],[aria-haspopup=true],.dropdown-toggle,.navbar-toggle').filter({ hasNot: page.locator('#button-sendtosending') })
  const n = await cand.count(); console.log('\\nMenus à essayer :', n)
  for (let i = 0; i < Math.min(n, 6); i++) {
    const el = cand.nth(i); const lib = await el.evaluate(e => `${e.tagName.toLowerCase()}#${e.id} class=${(e.className || '').toString().slice(0, 50)}`)
    await el.click({ timeout: 3000 }).then(() => sleep(1500)).catch(e => console.log(`menu ${i} (${lib}) : clic impossible`))
    await etat(`après ouverture du menu ${i} (${lib})`)
  }
} catch (e) { console.log('ERREUR', e.message) }
await b.close()
