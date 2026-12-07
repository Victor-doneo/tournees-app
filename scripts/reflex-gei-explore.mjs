// Exploration (LECTURE SEULE) de « Gestion des GEI » (inventaire) : ouvre l'écran via la recherche de menu, clique sur Valider (recherche), décrit la grille et essaie la flèche « charger » en bas à droite.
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
const box = await page.evaluate(() => { const c = [...document.querySelectorAll('input[type=text], input:not([type])')].filter(i => { const r = i.getBoundingClientRect(); return i.offsetParent !== null && r.y < 70 && r.x > window.innerWidth * 0.5 && r.width > 40 }).sort((a, b) => b.getBoundingClientRect().x - a.getBoundingClientRect().x)[0]; return c ? c.id || null : null })
if (!box) { console.log('Zone de recherche de menu introuvable'); await shot('gei-0'); await browser.close(); process.exit(1) }
const inp = page.locator(`[id="${box}"]`)
await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type(process.env.MOT || 'GEI', { delay: 80 }).catch(() => {}); await sleep(2500)
const items = await page.evaluate(() => [...document.querySelectorAll('.dijitMenuItem, [role=option], li, .dijitReset')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 90)).filter(Boolean))
console.log('Entrées proposées :', JSON.stringify([...new Set(items)].slice(0, 25)))
await shot('gei-menu')
const CODE = process.env.CODE || 'HFGEG1' // « Gestion des GEI » ; autres : HCGE30 (par article), HCGE40 (par emplacement)
const hit = page.getByText(new RegExp(`^Gestion des GEI.*\\(${CODE}\\)`)).or(page.getByText(new RegExp(`\\(${CODE}\\)`))).filter({ visible: true }).first()
if (!(await hit.count())) { console.log('Aucune entrée HF…… trouvée'); await browser.close(); process.exit(1) }
console.log('Entrée ouverte :', (await hit.textContent()).trim().slice(0, 90))
await hit.dblclick().catch(() => {}); await sleep(8000); await shot('gei-ecran')

const decrire = async nom => {
  const info = await page.evaluate(() => {
    const vis = e => e.offsetParent !== null
    const bas = [...document.querySelectorAll('button, [role=button], .dijitButton, img, a, span, div')].filter(e => { const r = e.getBoundingClientRect(); return vis(e) && r.x > window.innerWidth * 0.6 && r.y > window.innerHeight * 0.6 && r.width > 8 && r.width < 80 && r.height > 8 && r.height < 60 }).map(e => { const r = e.getBoundingClientRect(); return { tag: e.tagName, cls: String(e.className).slice(0, 50), id: e.id, title: e.title || e.getAttribute('aria-label') || '', txt: e.textContent.trim().slice(0, 20), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })
    return {
      libelles: [...document.querySelectorAll('.a-outputtext, .dijitTitlePaneTextNode, label')].filter(vis).map(e => e.textContent.trim()).filter(Boolean).slice(0, 60),
      boutons: [...document.querySelectorAll('button, .dijitButtonText')].filter(vis).map(e => e.textContent.trim()).filter(Boolean).slice(0, 40),
      cases: [...document.querySelectorAll('input[type=checkbox], input[type=radio]')].filter(vis).map(e => ({ id: e.id, checked: e.checked, label: (e.closest('div,td,label')?.textContent || '').trim().slice(0, 40) })).slice(0, 20),
      entetes: [...document.querySelectorAll('.dojoxGridCell, .dgrid-header th, th')].filter(vis).map(e => e.textContent.trim()).filter(Boolean).slice(0, 60),
      lignes: document.querySelectorAll('.dojoxGridRow, .dgrid-row, tbody tr').length,
      bas: bas.slice(0, 15),
    }
  })
  console.log(`--- ${nom} ---\n`, JSON.stringify(info, null, 1))
  return info
}
await decrire('écran Gestion des GEI')
// « Valider » = lancer la recherche (aucune écriture)
const val = page.locator('button, .dijitButtonNode, .dijitButtonText', { hasText: /^(Valider|OK)$/ }).filter({ visible: true }).first()
if (await val.count()) { await val.dblclick().catch(() => {}); await sleep(6000); console.log('Valider cliqué') } else console.log('Bouton Valider introuvable')
await shot('gei-apres-valider')
const info2 = await decrire('après Valider')
// Case / bouton « afficher tout le disponible » (on affiche seulement, rien n'est modifié)
const dispo = page.getByText(/disponible/i).filter({ visible: true }).first()
if (await dispo.count()) { console.log('Texte « disponible » :', (await dispo.textContent()).trim().slice(0, 80)); await dispo.dblclick().catch(() => {}); await sleep(4000); await shot('gei-dispo'); await decrire('après « disponible »') }
// Flèche « charger » (en bas à droite, sous le menu de défilement) : on essaie les candidats du bas de l'écran
for (const c of (info2.bas || []).slice(0, 6)) {
  console.log(`Essai bouton bas-droite`, JSON.stringify(c))
  await page.mouse.dblclick(c.x, c.y); await sleep(4000)
  const n = await page.evaluate(() => document.querySelectorAll('.dojoxGridRow, .dgrid-row, tbody tr').length)
  console.log('  lignes visibles après clic :', n)
}
await shot('gei-final')
await browser.close()
