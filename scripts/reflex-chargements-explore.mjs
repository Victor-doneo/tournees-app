// EXPLORATION (lecture seule) de « Gestion des chargements » (HFCG01) : liste des chargements, repérage de l'icône violette (% Avt),
// puis Ctrl+L sur un chargement pour voir l'écran qui s'ouvre. Ne modifie rien dans REFLEX.
// Env : REFLEX_USER, REFLEX_PASSWORD ; facultatif DATE_LIV=jj/mm/aa (date « Afficher à partir de »), ROW=<n° de ligne violette à ouvrir, 0 par défaut>, HEADED=1
import { chromium } from 'playwright'
const { REFLEX_USER, REFLEX_PASSWORD, BROWSER_CHANNEL } = process.env
for (const [k, v] of Object.entries({ REFLEX_USER, REFLEX_PASSWORD })) if (!v) { console.log(`Secret manquant : ${k}`); process.exit(1) }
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
let hit = null
for (const terme of ['Gestion des chargements', 'chargements', 'HFCG01']) {
  await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type(terme, { delay: 80 }).catch(() => {}); await sleep(3000)
  const entrees = await page.evaluate(() => [...new Set([...document.querySelectorAll('*')].filter(e => e.offsetParent !== null && e.children.length === 0 && /charg|HFCG/i.test(e.textContent || '')).map(e => e.textContent.trim()).filter(t => t.length < 120))].slice(0, 15))
  console.log(`Recherche « ${terme} » -> entrées visibles :`, JSON.stringify(entrees))
  hit = page.getByText(/HFCG01/).filter({ visible: true }).first()
  if (await hit.count()) break
  hit = page.getByText(/Gestion des chargements/i).filter({ visible: true }).first()
  if (await hit.count()) break
  hit = null
}
if (!hit) { console.log('Entrée HFCG01 introuvable'); await shot('chg-menu'); await browser.close(); process.exit(1) }
await hit.dblclick().catch(() => {}); await sleep(9000)
await shot('chg-1')
const diag = await page.evaluate(() => {
  const vis = e => e.offsetParent !== null
  const n = sel => [...document.querySelectorAll(sel)].filter(vis).length
  const inputs = [...document.querySelectorAll('input')].filter(vis).map(i => `${i.id || i.name || '?'}=${(i.value || '').slice(0, 20)}`).slice(0, 12)
  const row = document.querySelector('.dgrid-row, [role=row], tr.dojoxGridRow, .a-row')
  return { dgridRow: n('.dgrid-row'), cell: n('.a-cell-inner'), roleRow: n('[role=row]'), tr: n('tr'), img: n('img'), titres: [...document.querySelectorAll('[class*="title" i]')].filter(vis).map(e => e.textContent.trim().slice(0, 60)).filter(Boolean).slice(0, 8), inputs, premiereLigne: row ? row.outerHTML.slice(0, 900) : null, texte: document.body.innerText.replace(/\s+/g, ' ').slice(0, 400) }
})
console.log('Structure de la page :', JSON.stringify(diag, null, 1))
if (process.env.DATE_LIV) {
  const d = page.locator('input[type=text]').filter({ visible: true }).filter({ hasNot: page.locator('x') })
  const cible = await page.evaluate(() => { const i = [...document.querySelectorAll('input')].find(x => x.offsetParent !== null && /^\d{2}\/\d{2}\/\d{2}/.test(x.value || '')); return i ? i.id : null })
  if (cible) { const f = page.locator(`[id="${cible}"]`); await f.click(); await f.fill(process.env.DATE_LIV); await f.press('Enter'); await sleep(5000); console.log('Date saisie :', process.env.DATE_LIV) } else console.log('Champ date introuvable')
}
// Lignes de la grille + images (icônes) situées sur la même ligne
const lireGrille = () => page.evaluate(() => {
  const vis = e => e.offsetParent !== null
  const dg = [...document.querySelectorAll('.dgrid-row')].filter(vis)
  if (dg.length) return dg.map(r => { const b = r.getBoundingClientRect(); return { y: Math.round(b.y), cells: [...r.querySelectorAll('.dgrid-cell')].map(c => c.textContent.trim()), icons: [...r.querySelectorAll('img, [style*="background-image"], [class*="icon" i], [class*="icone" i]')].map(e => (e.tagName === 'IMG' ? e.getAttribute('src') : (e.getAttribute('class') || '') + ' ' + (e.getAttribute('style') || '')).slice(-90)) } })
  const cells = [...document.querySelectorAll('.a-cell-inner')].filter(vis).map(e => { const r = e.getBoundingClientRect(); return { y: Math.round(r.y), x: Math.round(r.x), t: e.textContent.trim() } })
  const icons = [...document.querySelectorAll('img, .a-cell-inner *, [style*="background-image"]')].filter(vis).map(e => {
    const r = e.getBoundingClientRect(); const bg = getComputedStyle(e).backgroundImage
    const s = e.tagName === 'IMG' ? e.getAttribute('src') : (bg && bg !== 'none' ? bg : null)
    return s ? { y: Math.round(r.y), x: Math.round(r.x), s: String(s).slice(-90), w: Math.round(r.width) } : null
  }).filter(Boolean)
  const rows = {}
  for (const c of cells) (rows[c.y] = rows[c.y] || { y: c.y, cells: [], icons: [] }).cells.push(c)
  for (const ic of icons) { const k = Object.keys(rows).find(y => Math.abs(y - ic.y) < 14); if (k) rows[k].icons.push(ic) }
  return Object.values(rows).sort((a, b) => a.y - b.y).map(r => ({ y: r.y, cells: r.cells.sort((a, b) => a.x - b.x).map(c => c.t), icons: r.icons.filter(i => i.w < 40).map(i => i.s) }))
})
const g = await lireGrille()
console.log(`Grille HFCG01 : ${g.length} lignes visibles`)
const sigs = new Map()
for (const r of g) { const sig = r.icons.join(' | ') || '(aucune)'; sigs.set(sig, [...(sigs.get(sig) || []), r.cells.find(c => /^[A-Z0-9]{3,5}$/.test(c) && c !== r.cells[3]) || r.cells[4] || '?']) }
for (const [sig, codes] of sigs) console.log(`Icône ${sig} : ${codes.length} chargement(s) : ${codes.join(', ')}`)
for (const r of g.slice(0, 8)) console.log('  ligne :', JSON.stringify(r.cells), '| icônes :', JSON.stringify(r.icons))
// Chargement « violet » : l'icône la moins fréquente (ou celle dont l'adresse contient « violet / purple / partiel »)
const violet = [...sigs].find(([s]) => /violet|purple|part|lilas/i.test(s)) || [...sigs].sort((a, b) => a[1].length - b[1].length)[0]
const idx = Number(process.env.ROW || 0)
const cible = g.filter(r => (r.icons.join(' | ') || '(aucune)') === violet?.[0])[idx]
if (!cible) { console.log('Aucune ligne à icône violette trouvée'); await browser.close(); process.exit(0) }
console.log('Chargement ouvert :', JSON.stringify(cible.cells))
const x0 = cible.cells.length ? 300 : 300
await page.mouse.click(x0, cible.y + 8); await sleep(800)
await page.keyboard.press('Control+l'); await sleep(7000)
await shot('chg-ctrl-l')
const titres = await page.evaluate(() => [...document.querySelectorAll('.dijitDialogTitle, .a-window-title, .dijitTitlePaneTextNode, [class*="title" i]')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()).filter(Boolean).slice(0, 10))
console.log('Titres visibles :', JSON.stringify(titres))
const g2 = await lireGrille()
console.log(`Écran après Ctrl+L : ${g2.length} lignes visibles`)
for (const r of g2.slice(0, 40)) console.log('  ', JSON.stringify(r.cells), r.icons.length ? '| icônes ' + JSON.stringify(r.icons) : '')
const txt = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 800))
console.log('Texte de la page :', txt)
console.log('Captures : reflex-chg-1.png (liste) et reflex-chg-ctrl-l.png (après Ctrl+L)')
await browser.close()
