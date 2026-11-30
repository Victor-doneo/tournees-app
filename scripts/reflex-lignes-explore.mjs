// Exploration (LECTURE SEULE) de la liste des lignes d'une réception : structure de la grille, barre de défilement, filtre de l'en-tête,
// et essais de défilement (molette, clavier). Aucun bouton de validation n'est utilisé. Env : REFLEX_USER, REFLEX_PASSWORD, REC
import { chromium } from 'playwright'
const { REFLEX_USER, REFLEX_PASSWORD, REC, BROWSER_CHANNEL } = process.env
for (const [k, v] of Object.entries({ REFLEX_USER, REFLEX_PASSWORD, REC })) if (!v) { console.log(`Variable manquante : ${k}`); process.exit(1) }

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

// Ouvre « Réceptions » (menu principal -> onglet Réception -> Réceptions)
async function openSelection() {
  const label = { count: () => page.locator('div.a-outputtext', { hasText: /Référence\s+réception/ }).filter({ visible: true }).count() }
  if (await label.count()) return
  // Méthode 1 : zone de recherche de menu en haut à droite -> taper « Réception » puis cliquer sur l'entrée HFRE00
  for (let attempt = 1; attempt <= 3 && !(await label.count()); attempt++) {
    const box = await page.evaluate(() => { const c = [...document.querySelectorAll('input[type=text], input:not([type])')].filter(i => { const r = i.getBoundingClientRect(); return i.offsetParent !== null && r.y < 70 && r.x > window.innerWidth * 0.5 && r.width > 40 }).sort((a, b) => b.getBoundingClientRect().x - a.getBoundingClientRect().x)[0]; return c ? c.id || null : null })
    if (!box) { console.log('  zone de recherche en haut à droite introuvable'); break }
    const inp = page.locator(`[id="${box}"]`)
    await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type('Réception', { delay: 80 }).catch(() => {})
    await sleep(2500)
    const hit = page.getByText(/HFRE00/).filter({ visible: true }).first()
    if (await hit.count()) {
      console.log(`  recherche menu : entrée trouvée (tentative ${attempt})`)
      await hit.dblclick().catch(() => {})
      for (let i = 0; i < 25 && !(await label.count()); i++) await sleep(1000)
      if (await label.count()) { await sleep(500); return }
      await hit.click().catch(() => {}); await sleep(3000)
      if (await label.count()) { await sleep(500); return }
    } else {
      console.log('  recherche menu : aucune entrée HFRE00 ; textes proposés :', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.dijitMenuItem, .dijitReset[role=option], [role=option], li')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim().slice(0, 50)).slice(0, 12))))
      await shot(`recherche-menu-${attempt}`)
    }
  }
  if (await label.count()) return
  const treeItem = () => page.locator('.dijitTreeLabel', { hasText: /^Réceptions$/ }).filter({ visible: true }).first()
  for (let attempt = 1; attempt <= 4; attempt++) {
    if (!(await treeItem().count())) {
      // Icône du menu principal (chariot bleu, en haut à gauche) : on la cherche dans la page, sinon position fixe
      const cands = await page.evaluate(() => [...document.querySelectorAll('button, [role=button], .dijitButton, img, span, div')].filter(e => { const r = e.getBoundingClientRect(); return e.offsetParent !== null && r.y < 40 && r.x < 70 && r.width > 8 && r.width < 70 && r.height > 8 && r.height < 40 }).map(e => { const r = e.getBoundingClientRect(); return { tag: e.tagName, cls: String(e.className).slice(0, 60), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } }))
      if (attempt === 1) console.log('  éléments en haut à gauche :', JSON.stringify(cands.slice(0, 8)))
      const pick = cands.find(c => c.tag === 'BUTTON') || cands.find(c => /button/i.test(c.cls)) || cands[0]
      if (pick) await page.mouse.dblclick(pick.x, pick.y); else await page.mouse.dblclick(27, 18) // REFLEX : double clic nécessaire partout
      await sleep(2000)
      const acc = page.locator('.dijitAccordionText', { hasText: /^Réception$/ }).filter({ visible: true }).first()
      if (await acc.count()) { await acc.dblclick().catch(() => {}); await sleep(1500) }
    }
    const items = page.locator('.dijitTreeLabel', { hasText: /^Réceptions$/ }).filter({ visible: true })
    const n = await items.count()
    for (let k = 0; k < n && !(await label.count()); k++) {
      const it = items.nth(k)
      const b = await it.boundingBox().catch(() => null)
      if (!b) continue
      console.log(`  élément « Réceptions » #${k} à (${Math.round(b.x)}, ${Math.round(b.y)}), tentative ${attempt}`)
      await it.scrollIntoViewIfNeeded().catch(() => {})
      const row = it.locator('xpath=ancestor-or-self::*[contains(@class,"dijitTreeRow")][1]')
      const target = (await row.count()) ? row : it
      const mode = attempt % 4
      if (mode === 1) await target.dblclick({ delay: 120 }).catch(() => {})
      else if (mode === 2) { await it.click().catch(() => {}); await sleep(400); await page.keyboard.press('Enter') }
      else if (mode === 3) await it.dblclick({ delay: 200 }).catch(() => {})
      else { await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await sleep(80); await page.mouse.up(); await sleep(120); await page.mouse.down(); await sleep(80); await page.mouse.up() }
      for (let i = 0; i < 25 && !(await label.count()); i++) await sleep(1000) // le réseau peut être lent
      if (await label.count()) { await sleep(500); return }
      await shot(`menu-${attempt}-${k}`)
    }
    console.log(`  ouverture de Réceptions : tentative ${attempt} sans résultat`)
  }
  await shot('menu')
  console.log('  textes visibles :', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.dijitTreeLabel, .dijitAccordionText, .dijitMenuItemLabel')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()).slice(0, 25))))
  throw new Error("Écran « Sélection des réceptions » introuvable")
}

// Saisit la référence dans le champ situé sur la même ligne que le libellé « Référence réception »
async function search(bp) {
  const id = await page.evaluate(() => {
    const vis = e => e.offsetParent !== null
    const labs = [...document.querySelectorAll('div.a-outputtext')].filter(e => vis(e) && e.textContent.trim() === 'Référence réception')
    const lab = labs[labs.length - 1]; const ly = lab.getBoundingClientRect().y
    const cand = [...document.querySelectorAll('input')].filter(i => vis(i) && Math.abs(i.getBoundingClientRect().y - ly) < 10 && i.getBoundingClientRect().x > lab.getBoundingClientRect().x)
    return cand.length ? cand[0].id : null
  })
  if (!id) throw new Error('Champ Référence réception introuvable')
  const input = page.locator(`[id="${id}"]`)
  await input.click(); await input.fill(''); await input.type(bp)
  const ok = page.locator('button.a-default-button', { hasText: /^OK$/ }).filter({ visible: true }).last()
  await ok.dblclick()
  await sleep(3500)
}

// Lecture des lignes du tableau (dgrid) : jour, date, ate, code motif, quai, réception, référence...
async function readRows(bp) {
  return page.evaluate(bp => [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null).map(r => [...r.querySelectorAll('td.dgrid-cell')].map(c => c.innerText.trim().replace(/\s+/g, ' '))).filter(c => c.some(x => x === bp || x.includes(bp))), bp)
}

async function closeResults() {
  try {
    const q = page.locator('button', { hasText: /^Quitter$/ }).filter({ visible: true }).last()
    if (await q.count()) { await q.click().catch(() => {}); await sleep(800) }
  } catch (e) {
    // Page fermée : on reprend sur une fenêtre ouverte, sinon on arrête proprement (navigateur fermé)
    const open = context.pages().filter(x => !x.isClosed())
    if (!open.length) throw new Error('Navigateur fermé pendant l\'exécution (ne pas fermer la fenêtre REFLEX)')
    page = open[open.length - 1]
  }
}




// « Date de réception » : 4 champs [date début, heure début, date fin, heure fin]. On remplit les deux dates avec la date de chargement
// (format jj/mm/aa comme l'affichage de REFLEX ; DATE_FMT=long pour jj/mm/aaaa) ; END_TIME=23:59:59 pour élargir l'heure de fin.
async function setDate(jjmmaaaa, endTime, finJJMMAAAA) {
  const r = await page.evaluate(() => {
    const vis = e => e.offsetParent !== null
    const lab = [...document.querySelectorAll('div.a-outputtext')].filter(e => vis(e) && /^Date de réception/i.test(e.textContent.trim()))[0]
    if (!lab) return null
    const b = lab.getBoundingClientRect()
    return [...document.querySelectorAll('input')].filter(i => vis(i) && Math.abs(i.getBoundingClientRect().y - b.y) < 10 && i.getBoundingClientRect().x > b.x).sort((a, c) => a.getBoundingClientRect().x - c.getBoundingClientRect().x).map(i => ({ id: i.id, v: i.value }))
  })
  if (!r || r.length < 4) { console.log('Champs « Date de réception » introuvables', JSON.stringify(r)); return }
  if (jjmmaaaa == null) { // pas de date : on vide les deux champs date (ils gardent la valeur de la recherche précédente)
    for (const i of [0, 2]) { const inp = page.locator(`[id="${r[i].id}"]`); await inp.click(); await inp.fill(''); await inp.press('Tab') }
    console.log('  dates vidées'); return
  }
  const [j, mo, a] = jjmmaaaa.split('/')
  const val = process.env.DATE_FMT === 'long' ? jjmmaaaa : `${j}/${mo}/${a.slice(-2)}`
  const put = async (f, v) => { const inp = page.locator(`[id="${f.id}"]`); await inp.click(); await inp.fill(''); await inp.type(v, { delay: 40 }); await inp.press('Tab'); console.log(`  champ ${f.id} : « ${f.v} » -> « ${v} »`) }
  const [j2, mo2, a2] = (finJJMMAAAA || jjmmaaaa).split('/')
  const val2 = process.env.DATE_FMT === 'long' ? (finJJMMAAAA || jjmmaaaa) : `${j2}/${mo2}/${a2.slice(-2)}`
  await put(r[0], val); await put(r[2], val2)
  if (endTime) await put(r[3], endTime)
}


// Lignes de la fenêtre HFR115 : 7 cellules [Ligne, Article, VL, Libellé, Qté, Mqt, Val].
// La liste est virtuelle (seules ~20 lignes sont présentes dans la page) : on la fait défiler à la molette et on cumule les lignes vues.
async function readLignes() {
  const out = new Map()
  const lignesVisibles = () => [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null && r.querySelectorAll('td.dgrid-cell').length === 7)
  const grab = () => page.evaluate(() => [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null).map(r => [...r.querySelectorAll('td.dgrid-cell')]).filter(t => t.length === 7)
    .map(t => ({ ligne: t[0].innerText.trim(), article: t[1].innerText.trim(), libelle: t[3].innerText.trim(), mqt: !/unchecked/.test(t[5].innerHTML) && /checked/.test(t[5].innerHTML) })))
  const centre = () => page.evaluate(() => { const row = [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null && r.querySelectorAll('td.dgrid-cell').length === 7)[0]; if (!row) return null; const b = row.getBoundingClientRect(); return { x: Math.round(b.x + Math.min(b.width, 400) / 2), y: Math.round(b.y + b.height / 2) } })
  const step = () => page.evaluate(() => { // secours : défilement par scrollTop
    const row = [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null && r.querySelectorAll('td.dgrid-cell').length === 7)[0]
    if (!row) return
    let el = row; while (el && !(el.classList && el.classList.contains('dgrid-scroller'))) el = el.parentElement
    if (el) el.scrollTop = el.scrollTop + Math.max(100, el.clientHeight - 40)
  })
  let sansNouveau = 0
  for (let i = 0; i < 200 && sansNouveau < 5; i++) {
    const avant = out.size
    for (const l of await grab()) out.set(l.ligne + '|' + l.article, l)
    sansNouveau = out.size === avant ? sansNouveau + 1 : 0
    const c = await centre()
    if (c) { await page.mouse.move(c.x, c.y); await page.mouse.wheel(0, 450) }
    await step()
    await sleep(450)
  }
  return [...out.values()]
}



const vus = () => page.evaluate(() => [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null && r.querySelectorAll('td.dgrid-cell').length === 7).map(r => r.querySelectorAll('td.dgrid-cell')[0].innerText.trim()))
const etat = async titre => {
  const l = await vus()
  const nums = l.map(x => parseInt(x)).filter(n => !isNaN(n))
  console.log(`${titre} : ${l.length} ligne(s) affichée(s), de ${Math.min(...nums)} à ${Math.max(...nums)}`)
}
try {
  await login()
  await openSelection()
  await setDate(null)
  await search(REC)
  let cells = []
  for (let i = 0; i < 8 && !cells.length; i++) { cells = await readRows(REC); if (!cells.length) await sleep(1500) }
  if (!cells.length) { console.log('Réception introuvable'); process.exit(1) }
  await page.locator('.dgrid-row', { hasText: REC }).filter({ visible: true }).first().click(); await sleep(800)
  await page.keyboard.press('Control+L')
  for (let i = 0; i < 12; i++) { if (await page.getByText(/^HFR115/).filter({ visible: true }).count()) break; await sleep(1000) }
  await sleep(2500)

  const struct = await page.evaluate(() => {
    const vis = e => e.offsetParent !== null
    const rect = e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } }
    const row = [...document.querySelectorAll('.dgrid-row')].filter(r => vis(r) && r.querySelectorAll('td.dgrid-cell').length === 7)[0]
    const scroller = row && row.closest('.dgrid-scroller')
    const grid = row && row.closest('.dgrid')
    const header = grid && grid.querySelector('.dgrid-header')
    return {
      scroller: scroller ? { cls: String(scroller.className).slice(0, 80), sh: scroller.scrollHeight, ch: scroller.clientHeight, st: scroller.scrollTop, overflowY: getComputedStyle(scroller).overflowY, ...rect(scroller) } : null,
      grille: grid ? { cls: String(grid.className).slice(0, 100), id: grid.id, ...rect(grid) } : null,
      enteteHtml: header ? header.outerHTML.replace(/\s+/g, ' ').slice(0, 3500) : null,
      scrollEls: [...document.querySelectorAll('[class*=scroll i], [class*=Scroll]')].filter(vis).map(e => ({ tag: e.tagName, cls: String(e.className).slice(0, 70), title: e.title || '', ...rect(e) })).slice(0, 40),
    }
  })
  console.log('\n=== Structure de la liste des lignes ===')
  console.log('scroller :', JSON.stringify(struct.scroller))
  console.log('grille   :', JSON.stringify(struct.grille))
  console.log('éléments « scroll » :', JSON.stringify(struct.scrollEls))
  console.log('EN-TÊTE (html) :', struct.enteteHtml)

  console.log('\n=== Essais de défilement ===')
  await etat('Départ')
  const c = await page.evaluate(() => { const r = [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null && r.querySelectorAll('td.dgrid-cell').length === 7)[0]; const b = r.getBoundingClientRect(); return { x: Math.round(b.x + 100), y: Math.round(b.y + b.height / 2) } })
  await page.mouse.move(c.x, c.y)
  for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 600); await sleep(500) }
  await etat('Après 8 coups de molette')
  await page.mouse.click(c.x, c.y); await sleep(500)
  for (let i = 0; i < 6; i++) { await page.keyboard.press('PageDown'); await sleep(500) }
  await etat('Après clic sur une ligne + 6 PageDown')
  for (let i = 0; i < 6; i++) { await page.keyboard.press('ArrowDown'); await sleep(200) }
  await page.keyboard.press('Control+End'); await sleep(1500)
  await etat('Après flèches bas + Ctrl+Fin')
  await page.keyboard.press('End'); await sleep(1500)
  await etat('Après Fin')
  console.log('\n>>> Lecture seule : rien n\'a été modifié dans REFLEX <<<')
  await closeResults(); await closeResults()
} finally { await browser.close().catch(() => {}) }
