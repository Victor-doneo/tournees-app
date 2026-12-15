// Contrôle REFLEX des références non validées : réception = mouvement de ARTICLE_USER (Victor AMBLARD) dans « Recherche article new », daté >= dernier retour Urbantz.
// Lancer APRÈS urbantz-prep-controle.mjs. Lecture seule dans REFLEX.
// Lecture seule dans REFLEX. Env : REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ; facultatif DATE_LIV=aaaa-mm-jj (défaut : dernier jour relevé), DRY_RUN=1
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
const { REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATE_LIV, DRY_RUN, BROWSER_CHANNEL } = process.env
for (const [k, v] of Object.entries({ REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Secret manquant : ${k} — étape ignorée`); process.exit(0) }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
let jour = DATE_LIV
if (!jour) { const { data } = await sb.from('reflex_prep_non_validees').select('jour_livraison').order('jour_livraison', { ascending: false }).limit(1); jour = data?.[0]?.jour_livraison }
if (!jour) { console.log('Aucune référence non validée en base : rien à contrôler'); process.exit(0) }
const { data: refs, error: re } = await sb.from('reflex_prep_non_validees').select('id, reference, reflex_controle_at, urbantz_statut').eq('jour_livraison', jour)
if (re) { console.log('Lecture impossible (migration à jour ?) :', re.message); process.exit(1) }
const bps = [...new Set((refs || []).filter(r => !process.env.SKIP_LIVRES || r.urbantz_statut !== 'DELIVERED') // colis déjà livrés (Urbantz) : inutile de les chercher dans REFLEX
  .filter(r => process.env.FORCE || !r.reflex_controle_at).map(r => r.reference))].filter(b => !process.env.BPS || process.env.BPS.split(',').includes(b))
console.log(`${bps.length} référence(s) à contrôler pour la livraison du ${jour}`)
if (!bps.length) process.exit(0)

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


// ── Contrôle complémentaire : écran « Recherche article new » ─────────────────────────────
// Si le BP remonte « manquant » / « introuvable » dans Réceptions, on cherche une ligne de
// l'utilisateur ARTICLE_USER (par défaut « Victor AMBLARD ») dont la date est >= au jour de l'accusé de réception.
const ARTICLE_USER = (process.env.ARTICLE_USER || 'Victor AMBLARD')
const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()
// Dates lues : j/m/aa, jj/mm/aa, jj/mm/aaaa (séparateurs / . -), aaaa-mm-jj -> clé aaaammjj
const dateKeys = t => {
  const x = String(t || ''), out = [], p2 = n => String(n).padStart(2, '0')
  for (const m of x.matchAll(/(?<![\d\/.\-])(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4}|\d{2})(?![\d\/.\-])/g)) out.push((m[3].length === 2 ? '20' + m[3] : m[3]) + p2(m[2]) + p2(m[1]))
  for (const m of x.matchAll(/(?<![\d\/.\-])(\d{4})-(\d{2})-(\d{2})(?![\d\/.\-])/g)) out.push(m[1] + m[2] + m[3])
  return out
}

// Champs de saisie visibles (page + cadres), hors zone de recherche du menu (en haut à droite)
async function visibleInputIds() {
  const ids = []
  for (const fr of page.frames()) {
    const l = await fr.evaluate(() => [...document.querySelectorAll('input, textarea')].filter(i => { const r = i.getBoundingClientRect(); return i.getClientRects().length > 0 && r.width > 30 && !['hidden', 'checkbox', 'radio', 'button', 'submit', 'image'].includes(i.type) && !(r.y < 70 && r.x > window.innerWidth * 0.5) }).map(i => i.id || i.name || `${Math.round(i.getBoundingClientRect().x)}x${Math.round(i.getBoundingClientRect().y)}`)).catch(() => [])
    ids.push(...l)
  }
  return ids
}

async function openArticleSearch() {
  if ((await visibleInputIds()).length) return true
  const base = new Set(await visibleInputIds())
  const opened = async () => (await visibleInputIds()).some(id => !base.has(id))
  const waitOpen = async (secs = 12) => { for (let i = 0; i < secs; i++) { if (await opened()) return true; await sleep(1000) } return false }
  for (let attempt = 1; attempt <= 3; attempt++) {
    const boxId = await page.evaluate(() => { const c = [...document.querySelectorAll('input[type=text], input:not([type])')].filter(i => { const r = i.getBoundingClientRect(); return i.offsetParent !== null && r.y < 70 && r.x > window.innerWidth * 0.5 && r.width > 40 }).sort((a, b) => b.getBoundingClientRect().x - a.getBoundingClientRect().x)[0]; return c ? c.id || null : null })
    if (!boxId) { console.log('  zone de recherche en haut à droite introuvable'); return false }
    const inp = page.locator(`[id="${boxId}"]`)
    await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type('Recherche article', { delay: 80 }).catch(() => {})
    await sleep(2500)

    // 1) Liste de suggestions déroulante sous la zone de recherche
    const sugg = page.locator('.dijitComboBoxMenu .dijitMenuItem, .dijitMenuItem, [role=option]').filter({ visible: true })
    const sTexts = await sugg.evaluateAll(els => els.map(e => e.textContent.trim().replace(/\s+/g, ' ').slice(0, 70))).catch(() => [])
    console.log(`  suggestions (tentative ${attempt}) :`, JSON.stringify(sTexts.slice(0, 12)))
    const idx = sTexts.findIndex(t => /article\s+new/i.test(t))
    if (idx >= 0) {
      const it = sugg.nth(idx)
      await it.dblclick({ delay: 120 }).catch(() => {})
      if (await waitOpen()) { await sleep(1000); return true }
      await inp.click().catch(() => {}); await sleep(800)
      await it.click().catch(() => {}); await sleep(400); await page.keyboard.press('Enter')
      if (await waitOpen()) { await sleep(1000); return true }
    }
    // clavier : flèche bas jusqu'à l'entrée « article new » puis Entrée
    await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type('Recherche article new', { delay: 80 }).catch(() => {})
    await sleep(2000)
    await page.keyboard.press('ArrowDown').catch(() => {}); await sleep(300); await page.keyboard.press('Enter').catch(() => {})
    if (await waitOpen(8)) { await sleep(1000); return true }

    // 2) Arborescence du menu
    const tree = page.locator('.dijitTreeLabel', { hasText: /Recherche\s+Article\s+New/i }).filter({ visible: true })
    const n = await tree.count()
    for (let k = 0; k < n; k++) {
      const it = tree.nth(k)
      const b = await it.boundingBox().catch(() => null)
      if (!b) continue
      console.log(`  arborescence : « Recherche Article New » #${k} à (${Math.round(b.x)}, ${Math.round(b.y)}), tentative ${attempt}`)
      await it.scrollIntoViewIfNeeded().catch(() => {})
      const row = it.locator('xpath=ancestor-or-self::*[contains(@class,"dijitTreeRow")][1]')
      const target = (await row.count()) ? row.first() : it
      for (const mode of [1, 2, 3]) {
        if (mode === 1) await target.dblclick({ delay: 120 }).catch(() => {})
        else if (mode === 2) { await it.click().catch(() => {}); await sleep(400); await page.keyboard.press('Enter') }
        else await it.dblclick({ delay: 250 }).catch(() => {})
        if (await waitOpen(8)) { await sleep(1000); return true }
      }
    }
    await shot(`article-ouverture-${attempt}`)
    console.log(`  ouverture de Recherche Article New : tentative ${attempt} sans résultat ; champs visibles :`, JSON.stringify(await visibleInputIds()))
  }
  return false
}

// Retourne { found, date, rows } : found = une ligne de ARTICLE_USER datée >= minKey (aaaammjj)
async function articleSearchCheck(bp, minKey) {
  if (!(await openArticleSearch())) return { found: false, error: 'écran Recherche article new introuvable' }
  // Champ de saisie : on cherche dans la page ET dans les cadres intégrés (iframes), en excluant la zone de recherche du menu
  // (en haut à droite). On privilégie le champ dont le libellé (sur la même ligne) parle d'article / référence / code.
  const scan = fr => fr.evaluate(() => {
    const vis = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'
    const labs = [...document.querySelectorAll('div.a-outputtext, label, span')].filter(vis).filter(e => e.children.length === 0 && e.textContent.trim()).map(e => ({ t: e.textContent.trim(), r: e.getBoundingClientRect() }))
    const inputs = [...document.querySelectorAll('input, textarea')].filter(i => vis(i) && !['hidden', 'checkbox', 'radio', 'button', 'submit', 'image'].includes(i.type))
    return {
      fields: inputs.map(i => {
        const r = i.getBoundingClientRect()
        const lab = labs.filter(l => Math.abs((l.r.y + l.r.height / 2) - (r.y + r.height / 2)) < 14 && l.r.x < r.x).sort((a, b) => b.r.x - a.r.x)[0]
        return { id: i.id, name: i.name || '', x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), topRight: r.y < 70 && r.x > window.innerWidth * 0.5, label: lab ? lab.t : '', value: i.value || '' }
      }),
      texts: labs.slice(0, 30).map(l => l.t.slice(0, 40)),
    }
  }).catch(() => ({ fields: [], texts: [] }))
  let target = null, diag = []
  for (let attempt = 1; attempt <= 6 && !target; attempt++) {
    diag = []
    for (const fr of page.frames()) {
      const res = await scan(fr)
      diag.push({ frame: fr.url().slice(0, 80), fields: res.fields, texts: res.texts })
      const cands = res.fields.filter(f => !f.topRight && f.w > 40 && f.x >= 0 && f.y >= 0) // hors champs cachés (coordonnées négatives)
      const f = cands.find(f => /^BP\s+Article/i.test(f.label)) || cands.find(f => /article/i.test(f.label)) || cands.find(f => /r[ée]f[ée]rence|code|ean|gtin/i.test(f.label)) || cands[0]
      if (f && !target) target = { fr, f }
    }
    if (!target) await sleep(2000)
  }
  console.log('  Recherche article : champs/textes visibles :', JSON.stringify(diag.map(d => ({ frame: d.frame, fields: d.fields.slice(0, 8), texts: d.texts.slice(0, 20) }))))
  if (!target) { await shot(`article-champ-${bp}`); return { found: false, error: 'champ de saisie introuvable' } }
  console.log(`  Recherche article : champ retenu « ${target.f.label || target.f.name || target.f.id} »`)
  const input = target.f.id ? target.fr.locator(`[id="${target.f.id}"]`) : target.fr.locator('input').nth(0)
  await input.click(); await input.fill(''); await input.type(bp)
  await input.press('Enter').catch(() => {})
  const ok = target.fr.locator('button.a-default-button, button', { hasText: /^(OK|Rechercher|Recherche|Valider)$/ }).filter({ visible: true }).last()
  if (await ok.count()) await ok.dblclick().catch(() => {})
  await sleep(3500)
  const readAll = () => target.fr.evaluate(() => [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null).map(r => [...r.querySelectorAll('td.dgrid-cell')].map(c => c.innerText.trim().replace(/\s+/g, ' '))))
  let rows = await readAll()
  for (let i = 0; i < 6 && !rows.length; i++) { await sleep(1500); rows = await readAll() }
  const who = norm(ARTICLE_USER)
  const mine = rows.filter(r => norm(r.join(' ')).includes(who))
  // Entrée en stock : ligne « GEI » (mouvement d'entrée, sans utilisateur) = colis bien entré dans REFLEX, même sans ligne de ARTICLE_USER
  const mine0 = rows.filter(r => /^GEI$/i.test((r[0] || '').trim()) || norm(r.join(' ')).includes(who))
  const best = mine0.map(r => ({ r, key: dateKeys(r.join(' ')).sort().pop() || '' })).filter(x => x.key).sort((a, b) => a.key.localeCompare(b.key)).pop()
  console.log('  lignes de ' + ARTICLE_USER + ' :', JSON.stringify(mine.slice(0, 6)))
  if (!mine.length) console.log('  premières lignes :', JSON.stringify(rows.slice(0, 6)))
  console.log(`  Recherche article ${bp} : ${rows.length} ligne(s), ${mine.length} de « ${ARTICLE_USER} », ${rows.filter(r => /^GEI$/i.test((r[0] || '').trim())).length} entrée(s) GEI${best ? `, plus récente ${best.key.slice(6)}/${best.key.slice(4, 6)}/${best.key.slice(0, 4)}` : ''}`)
  if (!rows.length) await shot(`article-vide-${bp}`)
  await closeResults()
  const hhmm = t => { const x = String(t || '').replace(/\D/g, '').padStart(6, '0'); return `${x.slice(0, 2)}:${x.slice(2, 4)}` }
  const mvts = mine0.map(r => `${(r[2] || '').trim()} ${(r[9] || '').trim()} ${hhmm(r[10])}`)
  const expedie = mine0.some(r => /^Exp[ée]\.?\s*destin/i.test((r[2] || '').trim()) && (dk => dk >= defMin && dk < jour.replace(/-/g, ''))(dateKeys(r.join(' ')).sort().pop() || ''))
  if (best && best.key >= minKey) return { found: true, date: `${best.key.slice(6)}/${best.key.slice(4, 6)}/${best.key.slice(0, 4)}`, rows: rows.length, mvts, expedie }
  return { found: false, rows: rows.length, mvts, expedie: false }
}

// minKey par référence : date du dernier retour / livraison impossible Urbantz (sinon 7 jours avant la livraison)
const { data: urb } = await sb.from('reflex_prep_non_validees').select('reference, urbantz_retour_date, urbantz_date').eq('jour_livraison', jour)
const defMin = new Date(new Date(`${jour}T12:00:00Z`).getTime() - 7 * 864e5).toISOString().slice(0, 10).replace(/-/g, '')
const minOf = new Map((urb || []).map(r => [r.reference, String(r.urbantz_retour_date || '').replace(/-/g, '') || defMin]))
const res = new Map()
try {
  await login()
  await openArticleSearch()
  for (const bp of bps) {
    try {
      const minKey = minOf.get(bp) || defMin
      const r = await articleSearchCheck(bp, minKey)
      if (r.error) { console.log(`${bp} : contrôle impossible (${r.error})`); continue }
      console.log(`${bp} : ${r.found ? (r.expedie ? 'REÇU et expédié' : 'REÇU NON EXPÉDIÉ') + ' (mouvement ' + ARTICLE_USER + ' le ' + r.date + ')' : 'NR (aucun mouvement ≥ ' + minKey + ')'}`)
      res.set(bp, { reflex_statut: !r.found ? 'nr' : r.expedie ? 'receptionne' : 'recu_non_expedie', reflex_reception: (r.mvts || []).join(' ; ').slice(0, 500) || null, reflex_date: r.date || null })
      if (!DRY_RUN) { const { error: ue } = await sb.from('reflex_prep_non_validees').update({ ...res.get(bp), reflex_controle_at: new Date().toISOString() }).eq('jour_livraison', jour).eq('reference', bp); if (ue) console.log('  enregistrement impossible :', ue.message) }
    } catch (e) { console.log(`${bp} : erreur ${e.message}`); await shot(`erreur-${bp}`); await closeResults() }
  }
} finally { await browser.close().catch(() => {}) }
if (DRY_RUN) { console.log('DRY_RUN : rien enregistré'); process.exit(0) }
let n = 0
for (const [bp, v] of res) {
  const { error } = await sb.from('reflex_prep_non_validees').update({ ...v, reflex_controle_at: new Date().toISOString() }).eq('jour_livraison', jour).eq('reference', bp)
  if (error) { console.log('Enregistrement impossible (migration supabase_migration_prep_controle.sql lancée ?) :', error.message); process.exit(1) }
  n++
}
console.log(`${n} référence(s) mise(s) à jour`)
