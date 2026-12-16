// Lecture REFLEX pour les groupages (LECTURE SEULE : rien n'est modifié dans REFLEX).
//  1) retrouve le n° de réception (colonne « Référence » = groupage + JJMM) en cherchant « groupage* » avec la date de chargement ;
//  2) pour les déclarations demandées (decl_reflex_statut = 'demande') : lit le nombre de manquants, et s'il y en a, ouvre les lignes (Ctrl+L)
//     et relève les n° d'article (BP) dont la case Mqt est cochée.
// Env : REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (clé secrète) ; facultatif BROWSER_CHANNEL
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
const { REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BROWSER_CHANNEL } = process.env
for (const [k, v] of Object.entries({ REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Secret manquant : ${k} — étape ignorée`); process.exit(0) }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const fmtDate = d => d.split('-').reverse().join('/')
const jjmm = d => d.slice(8, 10) + d.slice(5, 7)
const iso = d => d.toISOString().slice(0, 10)

// Travail à faire : déclarations demandées + groupages récents dont le n° de réception n'est pas encore connu (10 maximum par passage)
const { data: demandes, error: e1 } = await sb.from('groupages').select('*').eq('decl_reflex_statut', 'demande').order('date_chargement')
if (e1) { console.log('Lecture groupages impossible :', e1.message); process.exit(1) }
const since = iso(new Date(Date.now() - 14 * 864e5))
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()) // la réception n'existe dans REFLEX qu'à partir du jour de chargement
const since4 = iso(new Date(Date.now() - 4 * 864e5))
const qSans = cols => sb.from('groupages').select('*').or(`numero_reception.is.null,reception_reflex.is.null,${cols}and(manquants_nb.is.null,date_chargement.gte.${since4})`).gte('date_chargement', since).lte('date_chargement', today).order('date_chargement', { ascending: false }).limit(40)
let { data: sans, error: e2 } = await qSans('colis_attendus.is.null,')
if (e2) { console.log('colonne colis_attendus absente (migration supabase_migration_groupages_colis.sql à lancer) :', e2.message); ({ data: sans } = await qSans('')) }
// Un groupage déjà contrôlé il y a moins de 25 min n'est pas relu (sinon le navigateur serait occupé en permanence et bloquerait les autres contrôles REFLEX)
// Manquants connus mais BP jamais relevés : requête séparée (tri côté script, plus fiable qu'un filtre sur tableau)
{
  const { data: sansBp, error: e3 } = await sb.from('groupages').select('*').gt('manquants_nb', 0).gte('date_chargement', since).lte('date_chargement', today).limit(40)
  if (e3) console.log('Lecture des manquants sans BP impossible :', e3.message)
  else { const vus = new Set((sans || []).map(x => x.id)); for (const x of sansBp || []) if (!(x.manquants_bp || []).length && !vus.has(x.id)) { sans = [...(sans || []), x]; vus.add(x.id) } }
}
if (e2) console.log('Recherche des groupages à compléter : erreur', e2.message)
const CD_FILE = 'groupages-checked.json', COOLDOWN_MS = 25 * 60 * 1000
let checked = {}
try { checked = JSON.parse(fs.readFileSync(CD_FILE, 'utf8')) } catch {}
const saveChecked = () => { const lim = Date.now() - 3 * 864e5; for (const k of Object.keys(checked)) if (checked[k] < lim) delete checked[k]; try { fs.writeFileSync(CD_FILE, JSON.stringify(checked)) } catch {} }
const sansFiltre = (sans || []).filter(g => !(checked[g.id] > Date.now() - COOLDOWN_MS)).slice(0, 6)
// LECTURE automatique (n° de réception, colis, manquants) ; MISE À JOUR REFLEX (dates transporteur) UNIQUEMENT pour les lignes sur lesquelles le bouton « Déclarer » a été cliqué (decl_reflex_statut = 'demande')
const aDeclarer = demandes || []
const ids = new Set(aDeclarer.map(g => g.id))
const todo = [...aDeclarer.map(g => ({ g, decl: true })), ...sansFiltre.filter(g => !ids.has(g.id)).map(g => ({ g, decl: false }))]
if (!todo.length) { console.log('Aucun groupage à traiter'); process.exit(0) }
console.log(`${todo.length} groupage(s) à traiter (${aDeclarer.length} déclaration(s) à enregistrer dans REFLEX)`)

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

// S'assure que l'écran de sélection est affiché (ferme les fenêtres de résultats, sinon rouvre l'écran par le menu)
async function ensureForm() {
  const has = () => page.locator('div.a-outputtext', { hasText: /Référence\s+réception/ }).filter({ visible: true }).count()
  for (let i = 0; i < 3 && !(await has()); i++) { await closeResults(); await sleep(800) }
  if (!(await has())) await openSelection()
}

// Lignes de la fenêtre HFR115 : 7 cellules [Ligne, Article, VL, Libellé, Qté, Mqt, Val].
// La liste charge ses lignes par blocs de ~20 quand on descend (liste « à la demande ») : on fait défiler à la molette, avec la souris
// sur le CADRE de la liste (qui ne bouge pas), et on cumule les lignes vues.
async function readLignes() {
  const out = new Map()
  const grab = () => page.evaluate(() => [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null).map(r => [...r.querySelectorAll('td.dgrid-cell')]).filter(t => t.length === 7)
    .map(t => ({ ligne: t[0].innerText.trim(), article: t[1].innerText.trim(), libelle: t[3].innerText.trim(), mqt: !/unchecked/.test(t[5].innerHTML) && /checked/.test(t[5].innerHTML) })))
  const cadre = () => page.evaluate(() => { // cadre visible de la liste des lignes (celle dont les lignes ont 7 cellules)
    const row = [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null && r.querySelectorAll('td.dgrid-cell').length === 7)[0]
    const sc = row && row.closest('.dgrid-scroller'); if (!sc) return null
    const b = sc.getBoundingClientRect(); return { x: Math.round(b.x + Math.min(b.width, 600) / 2), y: Math.round(b.y + b.height / 2) }
  })
  const step = () => page.evaluate(() => { // secours : défilement par scrollTop
    const row = [...document.querySelectorAll('.dgrid-row')].filter(r => r.offsetParent !== null && r.querySelectorAll('td.dgrid-cell').length === 7)[0]
    const sc = row && row.closest('.dgrid-scroller'); if (sc) sc.scrollTop = sc.scrollTop + Math.max(100, sc.clientHeight - 20)
  })
  let sansNouveau = 0
  for (let i = 0; i < 300 && sansNouveau < 8; i++) {
    const avant = out.size
    for (const l of await grab()) out.set(l.ligne + '|' + l.article, l)
    sansNouveau = out.size === avant ? sansNouveau + 1 : 0
    const c = await cadre()
    if (c) { await page.mouse.move(c.x, c.y); await page.mouse.wheel(0, 700) }
    if (sansNouveau >= 3) await step()
    await sleep(500)
  }
  return [...out.values()]
}

async function traiter({ g, decl }) {
  await ensureForm()
  let lignesOuvertes = false
  try {
    // Numéro de réception déjà connu : recherche directe de cette référence, sans date.
    // Sinon : fenêtre de 5 jours à partir de la date de chargement (la réception peut être créée plus tard que la date du mail).
    const known = (g.numero_reception || '').trim()
    const plus = n => { const d = new Date(g.date_chargement + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
    if (known) { await setDate(null); await search(known) }
    else { await setDate(fmtDate(g.date_chargement), undefined, fmtDate(plus(4))); await search(g.groupage + '*') }
    let rows = []
    for (let i = 0; i < 8 && !rows.length; i++) { rows = await readRows(known || g.groupage); if (!rows.length) await sleep(1500) }
    const want = known || g.groupage + jjmm(g.date_chargement)
    const isRef = x => (known ? x === known : x.startsWith(g.groupage) && /^\d{6,}$/.test(x))
    const dkey = c => { const m = (c.find(x => /^\d{2}\/\d{2}\/\d{4}$/.test(x)) || '').split('/'); return m.length === 3 ? m[2] + m[1] + m[0] : '99999999' }
    // la référence exacte (groupage + JJMM du chargement) si elle existe, sinon la première réception de la fenêtre
    const hit = rows.find(c => c.includes(want)) || rows.filter(c => c.some(isRef)).sort((a, b) => dkey(a).localeCompare(dkey(b)))[0]
    if (!hit) { console.log(`  ${g.groupage} : introuvable dans REFLEX (${known || 'du ' + fmtDate(g.date_chargement) + ' au ' + fmtDate(plus(4))})`); return { error: `Réception introuvable dans REFLEX (${known || g.groupage + '* du ' + fmtDate(g.date_chargement) + ' au ' + fmtDate(plus(4))})` } }
    const ri = hit.findIndex(x => x === want || isRef(x))
    const ref = hit[ri]
    const attendus = parseInt(hit[ri + 1]) || 0, recus = parseInt(hit[ri + 2]) || 0, manquants = parseInt(hit[ri + 3]) || 0
    console.log(`  ${g.groupage} : référence ${ref}, attendus ${attendus}, réceptionnés ${recus}, manquants ${manquants}`)
    const valide = !!(hit[ri + 9] || '').trim() // « Date validation réception » renseignée : les manquants sont définitifs
    const recepNum = /^\d{6}$/.test((hit[ri - 1] || '').trim()) ? hit[ri - 1].trim() : null // colonne « Réception » de REFLEX (ex. 142309), juste avant la référence
    const res = { ref, recepNum, attendus, recus, manquants, valide, bp: [], dates: null }
    if (decl && attendus > 0 && (recus === 0 || manquants >= attendus)) { // la réception n'a pas été faite dans REFLEX : on ne déclare rien
      console.log(`  ${g.groupage} : déclaration bloquée (${manquants} manquant(s) sur ${attendus} attendus, ${recus} réceptionné(s))`)
      return { error: `Réception non faite dans REFLEX (${manquants} manquant(s) sur ${attendus}) : déclaration bloquée`, ref, attendus }
    }
    if (decl) {
      if (!g.heure_presentation || !g.fin_dechargement) throw new Error('Heure de présentation ou fin de déchargement manquante')
      // Écriture réelle dans REFLEX seulement si REFLEX_WRITE=1 dans le .env du serveur ; sinon la fenêtre est remplie puis annulée
      res.dates = await majDates(ref, String(g.heure_presentation).slice(0, 5), String(g.fin_dechargement).slice(0, 5), g.date_heures || g.date_chargement, { dry: process.env.REFLEX_WRITE !== '1' })
    }
    if (manquants > 0 && (valide || decl)) {
      await page.locator('.dgrid-row', { hasText: ref }).filter({ visible: true }).first().click(); await sleep(800)
      await page.keyboard.press('Control+L')
      for (let i = 0; i < 12; i++) { if (await page.getByText(/^HFR115/).filter({ visible: true }).count()) break; await sleep(1000) }
      lignesOuvertes = true
      await sleep(2500)
      const lignes = await readLignes()
      res.bp = [...new Set(lignes.filter(l => l.mqt).map(l => l.article))]
      console.log(`  ${g.groupage} : ${lignes.length} ligne(s) lue(s), ${res.bp.length} avec Mqt coché : ${res.bp.join(', ')}`)
    }
    return res
  } finally {
    if (lignesOuvertes) await closeResults() // fenêtre des lignes (HFR115)
    await closeResults() // fenêtre des résultats
  }
}


// Met à jour « Dates transporteur » d'une réception : clic droit > Transporteur > Dates transporteur…
// « Transporteur arrivé » = date de complétion des heures (date_heures) + heure de présentation ; « Transporteur parti » = date du jour + fin de déchargement.
// La ligne « Passage à quai » n'est pas touchée. dry = true : on remplit puis on ANNULE (rien n'est enregistré).
// Après un enregistrement réel, la fenêtre est rouverte et relue pour vérifier que REFLEX a bien pris les valeurs.
const todayParis = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()) // aaaa-mm-jj
const lireDates = () => page.evaluate(() => [...document.querySelectorAll('input.dijitCheckBoxInput')].filter(i => i.offsetParent !== null).map(i => {
  const w = i.closest('.a-checkbox') || i.parentElement; const lab = w && w.querySelector('.a-checkboxlabel'); const b = i.getBoundingClientRect()
  const ins = [...document.querySelectorAll('input')].filter(x => x.offsetParent !== null && x.id && !x.classList.contains('dijitCheckBoxInput') && Math.abs(x.getBoundingClientRect().y - b.y) < 12 && x.getBoundingClientRect().x > b.x + 20 && x.getBoundingClientRect().x < 3000).sort((a, c) => a.getBoundingClientRect().x - c.getBoundingClientRect().x)
  return { cbId: i.id, label: lab ? lab.innerText.trim() : '', checked: i.checked, champs: ins.map(x => ({ id: x.id, v: x.value })) }
}))
const fermerDates = async () => { const a = page.locator('button', { hasText: /^Annuler$/ }).filter({ visible: true }).last(); if (await a.count()) await a.click().catch(() => {}); await sleep(800) }
// Ouvre la fenêtre « Dates transporteur » de la réception (la ligne doit être visible dans les résultats) et renvoie ses lignes
async function ouvrirDates(ref) {
  const row = page.locator('.dgrid-row', { hasText: ref }).filter({ visible: true }).first()
  await row.click(); await sleep(800)
  await row.click({ button: 'right' }); await sleep(1500)
  const item = re => page.locator('.dijitMenuItem, [role=menuitem], .a-menu-item, .dijitMenuItemLabel').filter({ hasText: re }).filter({ visible: true }).first()
  const tr = item(/^\s*Transporteur/i)
  if (!(await tr.count())) throw new Error('Menu « Transporteur » introuvable')
  await tr.hover().catch(() => {}); await sleep(1000)
  if (!(await item(/Dates? transporteur/i).count())) { await tr.click().catch(() => {}); await sleep(1200) }
  const dt = item(/Dates? transporteur/i)
  if (!(await dt.count())) { await page.keyboard.press('Escape'); throw new Error('Entrée « Dates transporteur… » introuvable') }
  await dt.click()
  for (let i = 0; i < 12; i++) { if (await page.getByText(/^HFRE13/).filter({ visible: true }).count()) break; await sleep(1000) }
  await sleep(1500)
  let lignes = await lireDates()
  for (let i = 0; i < 10 && lignes.length < 3; i++) { await sleep(1000); lignes = await lireDates() } // la fenêtre peut mettre quelques secondes à s'afficher
  return lignes
}
async function majDates(ref, arrivee, parti, dateISO, { dry }) {
  let lignes = await ouvrirDates(ref)
  const lA = lignes.find(l => /arriv/i.test(l.label)), lP = lignes.find(l => /parti/i.test(l.label))
  if (!lA || !lP || lA.champs.length < 2 || lP.champs.length < 2) { await fermerDates(); throw new Error(`Lignes « Transporteur arrivé / parti » introuvables : ${JSON.stringify(lignes.map(l => l.label))}`) }
  const avant = { arrivee: lA.champs.map(c => c.v).join(' '), parti: lP.champs.map(c => c.v).join(' ') }
  const [aa, mm, jj] = String(dateISO || todayParis()).slice(0, 10).split('-'); const jour = `${jj}/${mm}/${aa.slice(-2)}`
  const remplir = async (l, hhmm) => {
    if (!l.checked) { await page.locator(`[id="${l.cbId}"]`).click({ force: true }).catch(() => {}); await sleep(500) }
    const [d, h] = l.champs
    const di = page.locator(`[id="${d.id}"]`); await di.click(); await di.fill(''); await di.type(jour, { delay: 40 }); await di.press('Tab')
    const hi = page.locator(`[id="${h.id}"]`); await hi.click(); await hi.fill(''); await hi.type(`${hhmm}:00`, { delay: 40 }); await hi.press('Tab')
  }
  await remplir(lA, arrivee); await remplir(lP, parti)
  await sleep(500)
  const hh = t => t.replace(/^0/, '')
  const conforme = ls => { const a = ls.find(l => /arriv/i.test(l.label)), p = ls.find(l => /parti/i.test(l.label)); return !!(a && p && a.checked && p.checked && a.champs[0].v === jour && p.champs[0].v === jour && hh(a.champs[1].v).startsWith(hh(arrivee)) && hh(p.champs[1].v).startsWith(hh(parti))) }
  const resume = ls => { const a = ls.find(l => /arriv/i.test(l.label)), p = ls.find(l => /parti/i.test(l.label)); return { arrivee: a.champs.map(c => c.v).join(' ') + (a.checked ? ' [cochée]' : ' [NON cochée]'), parti: p.champs.map(c => c.v).join(' ') + (p.checked ? ' [cochée]' : ' [NON cochée]') } }
  lignes = await lireDates()
  const apres = resume(lignes)
  console.log(`  Dates transporteur ${ref} : avant ${JSON.stringify(avant)} -> après ${JSON.stringify(apres)}`)
  if (!conforme(lignes)) { await fermerDates(); throw new Error(`Les champs REFLEX n'ont pas pris les valeurs attendues (${JSON.stringify(apres)})`) }
  if (dry) { await fermerDates(); return { dry: true, avant, apres } }
  const ok = page.locator('button', { hasText: /^OK$/ }).filter({ visible: true }).last()
  await ok.dblclick(); await sleep(2500) // REFLEX : double clic nécessaire sur les boutons
  for (let i = 0; i < 8; i++) { if (!(await page.getByText(/^HFRE13/).filter({ visible: true }).count())) break; await sleep(1000) }
  if (await page.getByText(/^HFRE13/).filter({ visible: true }).count()) { const t = await page.evaluate(() => [...document.querySelectorAll('.a-window-title, .dijitDialogTitle')].filter(e => e.offsetParent !== null).map(e => e.innerText.trim())); await fermerDates(); throw new Error(`La fenêtre Dates transporteur est restée ouverte après OK (fenêtres : ${JSON.stringify(t)})`) }
  // Contrôle : on rouvre la fenêtre et on relit les valeurs enregistrées
  const relu = await ouvrirDates(ref)
  const verifie = conforme(relu) ? true : false
  const relues = relu.length >= 3 ? resume(relu) : null
  await fermerDates()
  console.log(`  Relecture ${ref} : ${verifie ? 'valeurs confirmées' : 'VALEURS DIFFÉRENTES'} ${JSON.stringify(relues)}`)
  if (!verifie) throw new Error(`Enregistrement non confirmé à la relecture (${JSON.stringify(relues)})`)
  return { dry: false, avant, apres, verifie: true }
}

let crashed = null
try {
  await login()
  await openSelection()
  for (const t of todo) {
    const { g, decl } = t
    checked[g.id] = Date.now(); saveChecked()
    if (decl) await sb.from('groupages').update({ decl_reflex_statut: 'en_cours' }).eq('id', g.id)
    let r
    try { r = await traiter(t) } catch (err) { r = { error: String(err.message || err).slice(0, 200) }; console.log(`  ${g.groupage} : erreur ${r.error}`) }
    const now = new Date().toISOString()
    if (r.error) {
      if (decl) await sb.from('groupages').update({ decl_reflex_statut: 'erreur', decl_reflex_detail: r.error, decl_reflex_at: now, ...(r.ref ? { numero_reception: r.ref } : {}) }).eq('id', g.id)
      continue
    }
    const patch = { numero_reception: r.ref, colis_attendus: r.attendus, ...(r.recepNum ? { reception_reflex: r.recepNum } : {}) }
    if (!decl && r.valide) { patch.manquants_nb = r.manquants; patch.manquants_bp = r.bp }
    if (decl) {
      patch.manquants_nb = r.manquants
      patch.manquants_bp = r.manquants > 0 ? r.bp : []
      patch.decl_reflex_at = now
      const man = r.manquants > 0 ? `${r.manquants} manquant(s) : ${r.bp.join(', ')}` : 'Aucun manquant'
      if (r.dates && r.dates.dry) { patch.decl_reflex_statut = 'erreur'; patch.decl_reflex_detail = `Essai : dates REFLEX remplies mais NON enregistrées (écriture désactivée sur le serveur). ${man}` }
      else if (r.manquants > 0 && !r.bp.length) { patch.decl_reflex_statut = 'erreur'; patch.decl_reflex_detail = `${r.manquants} manquant(s) mais aucune ligne Mqt cochée trouvée` }
      else { patch.decl_reflex_statut = 'fait'; patch.decl_reflex_detail = `${man}. Dates REFLEX mises à jour et vérifiées (arrivé ${String(g.heure_presentation).slice(0, 5)}, parti ${String(g.fin_dechargement).slice(0, 5)})` }
    }
    let { error } = await sb.from('groupages').update(patch).eq('id', g.id)
    if (error && /colis_attendus/.test(error.message)) { delete patch.colis_attendus; ({ error } = await sb.from('groupages').update(patch).eq('id', g.id)) }
    if (error) console.log(`  ${g.groupage} : écriture impossible (${error.message})`)
  }
} catch (err) {
  crashed = err
  console.log('Erreur :', err.message)
  for (const { g, decl } of todo) if (decl) await sb.from('groupages').update({ decl_reflex_statut: 'erreur', decl_reflex_detail: `REFLEX : ${String(err.message).slice(0, 150)}`, decl_reflex_at: new Date().toISOString() }).eq('id', g.id).eq('decl_reflex_statut', 'en_cours')
} finally { await browser.close().catch(() => {}) }
process.exit(crashed ? 1 : 0)
