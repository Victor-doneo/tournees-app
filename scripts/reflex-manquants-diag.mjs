// Diagnostic REFLEX (lecture seule) : pour une réception donnée (référence = n° de groupage + JJMM), affiche les lignes de Réceptions
// (dont la colonne « Manquants »), ouvre le détail avec Ctrl+L et montre comment les lignes « Mqt » cochées apparaissent.
// Env : REFLEX_USER, REFLEX_PASSWORD + soit REC (référence réception exacte), soit GROUPAGE (n° de groupage) et DATE_CHARG (jj/mm/aaaa, date de chargement) :
// dans ce cas le champ Date est rempli avec la date de chargement et la référence cherchée est « GROUPAGE* ». Ne modifie rien dans REFLEX.
import { chromium } from 'playwright'
const { REFLEX_USER, REFLEX_PASSWORD, REC, GROUPAGE, DATE_CHARG, BROWSER_CHANNEL } = process.env
for (const [k, v] of Object.entries({ REFLEX_USER, REFLEX_PASSWORD })) if (!v) { console.log(`Variable manquante : ${k}`); process.exit(1) }
if (!REC && !GROUPAGE) { console.log('Variable manquante : REC, ou GROUPAGE (+ DATE_CHARG)'); process.exit(1) }
const KEY = GROUPAGE || REC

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


// Liste les libellés et champs visibles de l'écran de sélection (pour repérer le champ Date)
async function dumpForm(titre) {
  const d = await page.evaluate(() => {
    const vis = e => e.offsetParent !== null
    const labs = [...document.querySelectorAll('div.a-outputtext')].filter(vis).map(e => ({ t: e.textContent.trim().slice(0, 40), x: Math.round(e.getBoundingClientRect().x), y: Math.round(e.getBoundingClientRect().y) })).filter(l => l.t)
    const ins = [...document.querySelectorAll('input')].filter(vis).map(i => ({ id: i.id, x: Math.round(i.getBoundingClientRect().x), y: Math.round(i.getBoundingClientRect().y), v: i.value, ph: i.placeholder || '' }))
    return { labs, ins }
  })
  console.log(`\n=== Écran de sélection (${titre}) ===`)
  console.log('libellés :', JSON.stringify(d.labs.slice(0, 40)))
  console.log('champs   :', JSON.stringify(d.ins.slice(0, 40)))
}
// « Date de réception » : 4 champs [date début, heure début, date fin, heure fin]. On remplit les deux dates avec la date de chargement
// (format jj/mm/aa comme l'affichage de REFLEX ; DATE_FMT=long pour jj/mm/aaaa) ; END_TIME=23:59:59 pour élargir l'heure de fin.
async function setDate(jjmmaaaa, endTime) {
  const r = await page.evaluate(() => {
    const vis = e => e.offsetParent !== null
    const lab = [...document.querySelectorAll('div.a-outputtext')].filter(e => vis(e) && /^Date de réception/i.test(e.textContent.trim()))[0]
    if (!lab) return null
    const b = lab.getBoundingClientRect()
    return [...document.querySelectorAll('input')].filter(i => vis(i) && Math.abs(i.getBoundingClientRect().y - b.y) < 10 && i.getBoundingClientRect().x > b.x).sort((a, c) => a.getBoundingClientRect().x - c.getBoundingClientRect().x).map(i => ({ id: i.id, v: i.value }))
  })
  if (!r || r.length < 4) { console.log('Champs « Date de réception » introuvables', JSON.stringify(r)); return }
  const [j, mo, a] = jjmmaaaa.split('/')
  const val = process.env.DATE_FMT === 'long' ? jjmmaaaa : `${j}/${mo}/${a.slice(-2)}`
  const put = async (f, v) => { const inp = page.locator(`[id="${f.id}"]`); await inp.click(); await inp.fill(''); await inp.type(v, { delay: 40 }); await inp.press('Tab'); console.log(`  champ ${f.id} : « ${f.v} » -> « ${v} »`) }
  await put(r[0], val); await put(r[2], val)
  if (endTime) await put(r[3], endTime)
}

const dump = async titre => {
  const d = await page.evaluate(() => {
    const vis = e => e.offsetParent !== null
    const heads = [...document.querySelectorAll('.dgrid-header th, .dgrid-header .dgrid-cell')].filter(vis).map(x => x.innerText.trim().replace(/\s+/g, ' '))
    const rows = [...document.querySelectorAll('.dgrid-row')].filter(vis).slice(0, 8).map(r => ({
      cellules: [...r.querySelectorAll('td.dgrid-cell')].map(c => c.innerText.trim().replace(/\s+/g, ' ')),
      html: [...r.querySelectorAll('td.dgrid-cell')].map(c => c.innerHTML.replace(/\s+/g, ' ').slice(0, 160)),
    }))
    return { heads, nbLignes: [...document.querySelectorAll('.dgrid-row')].filter(vis).length, rows }
  })
  console.log(`\n=== ${titre} ===`)
  console.log('en-têtes :', JSON.stringify(d.heads))
  console.log('lignes visibles :', d.nbLignes)
  for (const r of d.rows) { console.log(' ', JSON.stringify(r.cellules)); console.log('   html :', JSON.stringify(r.html.slice(0, 12))) }
}

try {
  await login()
  await openSelection()
  await dumpForm('avant')
  if (GROUPAGE && DATE_CHARG) await setDate(DATE_CHARG, process.env.END_TIME)
  await search(GROUPAGE ? KEY + '*' : KEY)
  let cells = await readRows(KEY)
  for (let i = 0; i < 8 && !cells.length; i++) { await sleep(1500); cells = await readRows(KEY) }
  await shot('diag-0')
  console.log(`Recherche ${GROUPAGE ? KEY + '*' + (DATE_CHARG ? ' au ' + DATE_CHARG : '') : KEY} : ${cells.length} ligne(s)`)
  for (const c of cells.slice(0, 5)) console.log('  ligne :', JSON.stringify(c))
  await dump('Résultat de la recherche Référence réception')
  await shot('diag-1')
  if (!cells.length) { console.log('Aucune ligne : vérifie la référence'); process.exit(0) }
  // clic sur la ligne puis Ctrl+L
  const row = page.locator('.dgrid-row', { hasText: KEY }).filter({ visible: true }).first()
  await row.click(); await sleep(800)
  await page.keyboard.press('Control+L'); await sleep(3500)
  await shot('diag-2')
  console.log('Fenêtres/titres visibles :', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.a-window-title, .dijitDialogTitle, [class*=title]')].filter(e => e.offsetParent !== null).map(e => e.innerText.trim()).filter(Boolean).slice(0, 10))))
  await dump('Après Ctrl+L')
  // tri sur la colonne « Mqt » (clic sur l'en-tête), deux fois pour passer les cochés en premier
  const mqt = page.getByText(/^Mqt$/).filter({ visible: true }).last()
  if (await mqt.count()) {
    await mqt.click(); await sleep(1500); await dump('Après clic sur l\'en-tête Mqt (1)')
    await mqt.click(); await sleep(1500); await dump('Après clic sur l\'en-tête Mqt (2)')
    await shot('diag-3')
  } else console.log('En-tête « Mqt » non trouvé')
  console.log('\nCaptures enregistrées : reflex-diag-1.png, reflex-diag-2.png, reflex-diag-3.png')
} finally { await browser.close().catch(() => {}) }
