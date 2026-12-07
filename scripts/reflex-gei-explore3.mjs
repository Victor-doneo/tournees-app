// Exploration (LECTURE SEULE) n°3 de « Gestion des GEI » : teste la flèche « charger » (clic simple puis double) et cumule les GEI distincts vus.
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
if (!box) { console.log('Zone de recherche de menu introuvable'); await browser.close(); process.exit(1) }
const inp = page.locator(`[id="${box}"]`)
await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type('Gestion des GEI', { delay: 80 }).catch(() => {}); await sleep(2500)
const hit = page.getByText(/Gestion des GEI \(HFGEG1\)/).filter({ visible: true }).first()
if (!(await hit.count())) { console.log('Entrée HFGEG1 introuvable'); await browser.close(); process.exit(1) }
await hit.dblclick().catch(() => {}); await sleep(8000)

// Boutons radio : texte le plus proche à droite
console.log('Radios :', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('input[type=radio]')].filter(e => e.offsetParent !== null).map(e => {
  const r = e.getBoundingClientRect()
  const near = [...document.querySelectorAll('.a-outputtext, label, span, div')].filter(x => x.offsetParent !== null && x.children.length === 0 && x.textContent.trim()).map(x => ({ t: x.textContent.trim(), b: x.getBoundingClientRect() })).filter(x => Math.abs(x.b.y - r.y) < 14 && x.b.x > r.x && x.b.x - r.x < 260).sort((a, b) => a.b.x - b.b.x)[0]
  return { id: e.id, checked: e.checked, x: Math.round(r.x), y: Math.round(r.y), texte: near?.t || '' }
}))))
await shot('gei2-avant')
const ok = page.locator('button, .dijitButtonNode, .dijitButtonText', { hasText: /^OK$/ }).filter({ visible: true }).first()
await ok.dblclick().catch(() => {}); await sleep(6000); await shot('gei2-apres-ok')

// Lignes de la grille : cellules groupées par ordonnée
const lire = () => page.evaluate(() => {
  const cells = [...document.querySelectorAll('.a-cell-inner')].filter(e => e.offsetParent !== null).map(e => { const r = e.getBoundingClientRect(); return { y: Math.round(r.y), x: Math.round(r.x), t: e.textContent.trim() } })
  const rows = {}
  for (const c of cells) (rows[c.y] = rows[c.y] || []).push(c)
  return Object.entries(rows).sort((a, b) => a[0] - b[0]).map(([y, cs]) => ({ y: Number(y), v: cs.sort((a, b) => a.x - b.x).map(c => c.t) })).filter(r => r.v.some(Boolean))
})
let rows = await lire()
console.log(`Lignes lues : ${rows.length}`)
for (const r of rows.slice(0, 8)) console.log('  ', r.y, JSON.stringify(r.v))
const vus = new Set(rows.map(r => r.v[1]))
console.log('GEI distincts après OK :', vus.size, '| premier :', rows[0]?.v[1], '| dernier :', rows.at(-1)?.v[1])
// Défilement : la grille est-elle plus haute que l'écran ? (molette dans la grille)
const ZONES = [{ nom: 'flèche bas-droite (clic simple)', x: 1234, y: 718, dbl: false }, { nom: 'flèche bas-droite (double clic)', x: 1234, y: 718, dbl: true }]
for (const z of ZONES) {
  for (let i = 1; i <= 25; i++) {
    if (z.dbl) await page.mouse.dblclick(z.x, z.y); else await page.mouse.click(z.x, z.y)
    await sleep(4000)
    rows = await lire(); const avant = vus.size; rows.forEach(r => vus.add(r.v[1]))
    console.log(`  ${z.nom} #${i} : ${rows.length} lignes lues, ${vus.size} GEI distincts cumulés (+${vus.size - avant}), premier ${rows[0]?.v[1]}, dernier ${rows.at(-1)?.v[1]}`)
    if (vus.size === avant && i >= 2) break
  }
}
// Molette dans la grille
for (let i = 1; i <= 15; i++) {
  await page.mouse.move(700, 450); await page.mouse.wheel(0, 3000); await sleep(1500)
  rows = await lire(); const avant = vus.size; rows.forEach(r => vus.add(r.v[1]))
  console.log(`  molette #${i} : ${rows.length} lignes lues, ${vus.size} cumulés (+${vus.size - avant}), premier ${rows[0]?.v[1]}, dernier ${rows.at(-1)?.v[1]}`)
  if (vus.size === avant && i >= 3) break
}
// Texte du bas de l'écran (compteur éventuel « x / y »)
console.log('Textes bas d\'écran :', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.a-outputtext, .a-txt, span, div')].filter(e => e.offsetParent !== null && e.children.length === 0 && e.textContent.trim() && e.getBoundingClientRect().y > window.innerHeight * 0.75).map(e => e.textContent.trim().slice(0, 40)).slice(0, 25))))
await shot('gei3-final')
await browser.close()
