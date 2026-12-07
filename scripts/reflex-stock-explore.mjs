// Exploration (LECTURE SEULE) des écrans de STOCK de REFLEX : recherche dans le menu, liste des entrées proposées, capture d'écran et colonnes de la grille.
// Aucun bouton de validation n'est utilisé. Env : REFLEX_USER, REFLEX_PASSWORD ; facultatif MOT (mot cherché dans le menu, défaut « Stock »)
import { chromium } from 'playwright'
const { REFLEX_USER, REFLEX_PASSWORD, BROWSER_CHANNEL } = process.env
for (const [k, v] of Object.entries({ REFLEX_USER, REFLEX_PASSWORD })) if (!v) { console.log(`Variable manquante : ${k}`); process.exit(1) }

// BROWSER_CHANNEL=chrome : utilise le Chrome installé sur le PC (évite de télécharger le navigateur de Playwright)
const browser = await chromium.launch({ ...(BROWSER_CHANNEL ? { channel: BROWSER_CHANNEL } : {}), ...(process.env.HEADED ? { headless: false, slowMo: 150 } : {}) })
const context = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1600, height: 900 } })
let page = await context.newPage()
// Si REFLEX ouvre l'écran dans une nouvelle fenêtre, on bascule dessus
context.on('page', async p => {
  await p.waitForLoadState('domcontentloaded').catch(() => {})
  console.log('  nouvelle fenêtre ouverte :', p.url())
  page = p
  // Si cette fenêtre se ferme (REFLEX en ouvre parfois une éphémère), on revient sur la dernière fenêtre encore ouverte
  p.on('close', () => {
    if (page !== p) return
    const open = context.pages().filter(x => !x.isClosed())
    if (open.length) { page = open[open.length - 1]; console.log('  fenêtre fermée : retour sur', page.url()) }
  })
})
const shot = async n => page.screenshot({ path: `reflex-${n}.png`, fullPage: true }).catch(() => {})
const sleep = ms => page.waitForTimeout(ms)

async function login() {
  await page.goto('https://ereflex.cchezvous.fr/reflex/env/production', { waitUntil: 'domcontentloaded' })
  await page.locator('input[name=user]').fill(REFLEX_USER)
  await page.locator('input[name=password]').fill(REFLEX_PASSWORD)
  // La connexion demande un double clic sur la flèche verte, située juste à droite du champ du mot de passe
  const box = await page.locator('input[name=password]').boundingBox()
  for (const dx of [24, 18, 30, 12, 36]) {
    await page.mouse.dblclick(box.x + box.width + dx, box.y + box.height / 2)
    const gone = await page.waitForSelector('input[name=user]', { state: 'detached', timeout: 6000 }).then(() => true).catch(() => false)
    if (gone) break
  }
  if (await page.locator('input[name=user]').count()) {
    await page.locator('input[name=password]').press('Enter')
    await page.waitForSelector('input[name=user]', { state: 'detached', timeout: 15000 }).catch(() => {})
  }
  if (await page.locator('input[name=user]').count()) throw new Error('Connexion REFLEX refusée (identifiants, adresse IP non autorisée ou flèche non trouvée)')
  await sleep(6000)
  console.log('Connecté à REFLEX')
}


await login()
const mot = process.env.MOT || 'Stock'
const box = await page.evaluate(() => { const c = [...document.querySelectorAll('input[type=text], input:not([type])')].filter(i => { const r = i.getBoundingClientRect(); return i.offsetParent !== null && r.y < 70 && r.x > window.innerWidth * 0.5 && r.width > 40 }).sort((a, b) => b.getBoundingClientRect().x - a.getBoundingClientRect().x)[0]; return c ? c.id || null : null })
if (!box) { console.log('Zone de recherche de menu introuvable'); await shot('stock-0'); await browser.close(); process.exit(1) }
const inp = page.locator(`[id="${box}"]`)
for (const m of [mot, 'Stock', 'Inventaire', 'Article', 'Emplacement']) {
  await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type(m, { delay: 80 }).catch(() => {})
  await sleep(2500)
  const items = await page.evaluate(() => [...document.querySelectorAll('.dijitMenuItem, [role=option], li, .dijitReset')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 90)).filter(Boolean))
  console.log(`Menu « ${m} » :`, JSON.stringify([...new Set(items)].slice(0, 25)))
  await shot(`stock-menu-${m}`)
}
// Ouvre la première entrée proposée pour « Stock » et décrit l'écran
await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type(mot, { delay: 80 }).catch(() => {}); await sleep(2500)
const hit = page.getByText(/HF[A-Z]{2}\d{2}/).filter({ visible: true }).first()
if (await hit.count()) {
  console.log('Entrée ouverte :', (await hit.textContent()).trim().slice(0, 90))
  await hit.dblclick().catch(() => {}); await sleep(8000); await shot('stock-ecran')
  const info = await page.evaluate(() => ({
    titres: [...document.querySelectorAll('.a-outputtext, .dijitTitlePaneTextNode, label')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()).filter(Boolean).slice(0, 60),
    boutons: [...document.querySelectorAll('button, .dijitButtonText')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()).filter(Boolean).slice(0, 40),
    entetes: [...document.querySelectorAll('.dojoxGridCell, .dgrid-header th, th')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()).filter(Boolean).slice(0, 60),
    lignes: document.querySelectorAll('.dojoxGridRow, .dgrid-row, tbody tr').length,
  }))
  console.log('Écran :', JSON.stringify(info, null, 1))
} else console.log('Aucune entrée HF…… trouvée pour', mot)
await browser.close()
