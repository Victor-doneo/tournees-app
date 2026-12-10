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
// Ouvre l'écran : on essaie chaque entrée de menu proposée jusqu'à voir « HFCG01 » dans la fenêtre
const ecranOuvert = () => page.evaluate(() => /HFCG01/.test(document.body.innerText))
let ouvert = false
for (const terme of ['Gestion des chargements', 'HFCG01', 'chargements']) {
  await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type(terme, { delay: 80 }).catch(() => {}); await sleep(3000)
  const cands = page.getByText(/gestion des chargements|HFCG01/i).filter({ visible: true })
  const n = await cands.count()
  console.log(`Recherche « ${terme} » : ${n} entrée(s) candidate(s)`)
  for (let i = 0; i < Math.min(n, 4) && !ouvert; i++) {
    const t = (await cands.nth(i).textContent().catch(() => '') || '').trim().slice(0, 80)
    console.log(`  essai de l'entrée ${i} : « ${t} »`)
    await cands.nth(i).dblclick().catch(() => {}); await sleep(8000)
    ouvert = await ecranOuvert()
  }
  if (ouvert) break
}
await shot('chg-1')
console.log(ouvert ? 'Écran HFCG01 ouvert' : 'Écran HFCG01 NON ouvert')
const diag = await page.evaluate(() => {
  const vis = e => e.offsetParent !== null
  const n = sel => [...document.querySelectorAll(sel)].filter(vis).length
  const inputs = [...document.querySelectorAll('input')].filter(vis).map(i => `${i.id || i.name || '?'}=${(i.value || '').slice(0, 20)}`).slice(0, 12)
  const row = document.querySelector('.dgrid-row, [role=row], tr.dojoxGridRow, .a-row')
  return { dgridRow: n('.dgrid-row'), cell: n('.a-cell-inner'), roleRow: n('[role=row]'), tr: n('tr'), img: n('img'), inputs, premiereLigne: row ? row.outerHTML.slice(0, 900) : null, texte: document.body.innerText.replace(/\s+/g, ' ').slice(0, 500) }
})
console.log('Structure de la page :', JSON.stringify(diag, null, 1))
if (process.env.DATE_LIV) {
  const d = page.locator('input[type=text]').filter({ visible: true }).filter({ hasNot: page.locator('x') })
  const cible = await page.evaluate(() => { const i = [...document.querySelectorAll('input')].find(x => x.offsetParent !== null && /\d{2}\/\d{2}\/\d{2}/.test(x.value || '')); return i ? i.id : null })
  if (cible) { const f = page.locator(`[id="${cible}"]`); await f.click(); await f.fill(process.env.DATE_LIV); await f.press('Enter'); await sleep(5000); console.log('Date saisie :', process.env.DATE_LIV) } else console.log('Champ date introuvable')
}
// Lecture de la grille : texte de chaque cellule + « signature » de l'icône située dans les cellules vides (élément au centre de la cellule)
const lireGrille = () => page.evaluate(() => {
  const vis = e => e.offsetParent !== null
  const sigDe = (x, y) => {
    for (const e of document.elementsFromPoint(x, y)) {
      if (e.tagName === 'IMG') return 'IMG:' + (e.getAttribute('src') || '').slice(-70)
      const cs = getComputedStyle(e)
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return 'BG:' + cs.backgroundImage.slice(-80)
      const cl = typeof e.className === 'string' ? e.className : ''
      if (/icon|ico|led|statut|avt/i.test(cl)) return 'CLS:' + cl.slice(0, 60)
    }
    return ''
  }
  const cells = [...document.querySelectorAll('.a-cell-inner')].filter(vis).map(e => { const r = e.getBoundingClientRect(); const t = e.textContent.trim(); return { y: Math.round(r.y), x: Math.round(r.x), t, sig: t ? '' : sigDe(r.x + r.width / 2, r.y + r.height / 2) } })
  const rows = {}
  for (const c of cells) (rows[c.y] = rows[c.y] || []).push(c)
  return Object.entries(rows).map(([y, cs]) => ({ y: Number(y), cells: cs.sort((a, b) => a.x - b.x).map(c => c.t), sigs: cs.sort((a, b) => a.x - b.x).map(c => c.sig), xs: cs.map(c => c.x) })).sort((a, b) => a.y - b.y)
})
const g = await lireGrille()
const ZONE = 3 // 1re grille : lignes dont la cellule 4 est un code chargement à 6 chiffres
const estChargement = r => /^\d{6}$/.test(r.cells[4] || '') && /^ta830camion/i.test(r.cells[5] || '')
const chg = g.filter(estChargement)
console.log(`Grille chargements : ${chg.length} lignes`)
const sigs = new Map()
for (const r of chg) { const sig = r.sigs[10] || '(vide)'; sigs.set(sig, [...(sigs.get(sig) || []), r.cells[6] || r.cells[4]]) }
for (const [sig, codes] of sigs) console.log(`Icône % Avt « ${sig} » : ${codes.length} chargement(s) : ${codes.join(', ')}`)
// Chargement à ouvrir : un de ceux dont l'icône % Avt est la moins fréquente (violette en principe)
const rare = [...sigs].sort((a, b) => a[1].length - b[1].length)[0]
const idx = Number(process.env.ROW || 0)
const cible = chg.filter(r => (r.sigs[10] || '(vide)') === rare?.[0])[idx] || chg[0]
if (!cible) { console.log('Aucun chargement trouvé'); await browser.close(); process.exit(0) }
console.log('Chargement ouvert :', JSON.stringify(cible.cells))
await page.mouse.click(cible.xs[5] + 40, cible.y + 8); await sleep(800)
await page.keyboard.press('Control+l'); await sleep(8000)
await shot('chg-ctrl-l')
const g2 = await lireGrille()
const lignes = g2.filter(r => !estChargement(r))
console.log(`Après Ctrl+L : ${lignes.length} ligne(s) hors liste des chargements`)
for (const r of lignes.slice(0, 60)) console.log('  ', JSON.stringify(r.cells), r.sigs.some(x => x) ? '| icônes ' + JSON.stringify(r.sigs.map((x, i) => x ? `${i}:${x}` : null).filter(Boolean)) : '')
// En-têtes de colonnes visibles (texte des éléments « header » sous la grille des lignes)
const entetes = await page.evaluate(() => [...document.querySelectorAll('[class*="header" i], th, .a-header-cell')].filter(e => e.offsetParent !== null).map(e => { const r = e.getBoundingClientRect(); return { y: Math.round(r.y), x: Math.round(r.x), t: e.textContent.trim().slice(0, 30) } }).filter(h => h.t))
const parY = {}; for (const h of entetes) (parY[h.y] = parY[h.y] || []).push(h)
for (const [y, hs] of Object.entries(parY)) console.log(`En-têtes y=${y} :`, hs.sort((a, b) => a.x - b.x).map(h => h.t).join(' | '))
const titresFen = await page.evaluate(() => document.body.innerText.match(/HF[A-Z]{2}\d{2} - [^\n]{3,60}/g))
console.log('Fenêtres REFLEX :', JSON.stringify(titresFen))
console.log('Captures : reflex-chg-1.png (liste) et reflex-chg-ctrl-l.png (après Ctrl+L)')
await browser.close()
