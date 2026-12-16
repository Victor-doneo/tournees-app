// Chargements REFLEX (HFCG01) -> références NON VALIDÉES de TOUS les chargements de la date (VIOLET_ONLY=1 : seulement les violets), enregistrées dans reflex_prep_non_validees
// (affichées dans Anomalies de préparation). Lecture seule dans REFLEX : sélection d'un chargement + Ctrl+L (ouvre la liste de ses préparations).
// Env : REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ; facultatif DATE_LIV=jj/mm/aa (défaut : prochain jour de livraison), DRY_RUN=1 (rien n'est écrit), HEADED=1
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
const { REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BROWSER_CHANNEL, DRY_RUN } = process.env
for (const [k, v] of Object.entries({ REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Secret manquant : ${k} — étape ignorée`); process.exit(0) }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
// Jour de livraison visé : DATE_LIV (jj/mm/aa) ou le prochain jour ouvré (lendemain, dimanche -> lundi)
const demain = (() => { const d = new Date(Date.now() + 864e5); const ymd = x => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(x); let s = ymd(d); if (new Date(s + 'T12:00:00Z').getUTCDay() === 0) s = ymd(new Date(d.getTime() + 864e5)); return s })()
const dateLiv = process.env.DATE_LIV || demain.split('-').reverse().map((x, i) => i === 2 ? x.slice(2) : x).join('/')
const livComplet = `${dateLiv.split('/')[0]}/${dateLiv.split('/')[1]}/20${dateLiv.split('/')[2]}` // jj/mm/aaaa : « Liv prévue » des préparations
const jourLiv = `20${dateLiv.split('/')[2]}-${dateLiv.split('/')[1]}-${dateLiv.split('/')[0]}`
// Signatures d'icônes REFLEX (hash de l'image) : violet = chargement partiellement préparé ; « validée » = case Validée d'une préparation
const VIOLET = process.env.SIG_VIOLET || '9176824E1E00A83CCB74F6BA2E2456AB'
const VALIDEE = process.env.SIG_VALIDEE || '3FFBA7BCBA714806019E0AEDC1D717D6'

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
const chercheBox = () => page.evaluate(() => { const c = [...document.querySelectorAll('input[type=text], input:not([type])')].filter(i => { const r = i.getBoundingClientRect(); return i.offsetParent !== null && r.y < 70 && r.x > window.innerWidth * 0.5 && r.width > 40 }).sort((a, b) => b.getBoundingClientRect().x - a.getBoundingClientRect().x)[0]; return c ? c.id || null : null })
let box = await chercheBox()
for (let t = 0; t < 15 && !box; t++) { await sleep(2000); box = await chercheBox() } // page lente après la connexion : attente jusqu'à 30 s
if (!box) { console.log('Zone de recherche absente : rechargement de la page'); await page.reload().catch(() => {}); await sleep(8000); for (let t = 0; t < 10 && !box; t++) { box = await chercheBox(); if (!box) await sleep(2000) } }
if (!box) { console.log('Zone de recherche de menu introuvable'); await browser.close(); process.exit(1) }
const inp = page.locator(`[id="${box}"]`)
// Ouvre l'écran : on essaie chaque entrée de menu proposée jusqu'à voir « HFCG01 » dans la fenêtre
// Écran réellement ouvert = champ date rempli visible + grille présente (le texte « HFCG01 » apparaît aussi dans les suggestions du menu : faux positif)
const ecranOuvert = () => page.evaluate(() => [...document.querySelectorAll('input')].some(x => x.offsetParent !== null && /\d{1,2}\/\d{1,2}\/\d{2}/.test(x.value || '')))
let ouvert = false
for (const terme of ['Gestion des chargements', 'HFCG01', 'chargements']) {
  await inp.click().catch(() => {}); await inp.fill('').catch(() => {}); await inp.type(terme, { delay: 80 }).catch(() => {}); await sleep(3000)
  const cands = page.getByText(/gestion des chargements|HFCG01/i).filter({ visible: true })
  const n = await cands.count()
  console.log(`Recherche « ${terme} » : ${n} entrée(s) candidate(s)`)
  for (let i = 0; i < Math.min(n, 4) && !ouvert; i++) {
    const t = (await cands.nth(i).textContent().catch(() => '') || '').trim().slice(0, 80)
    console.log(`  essai de l'entrée ${i} : « ${t} »`)
    await cands.nth(i).dblclick().catch(() => {})
    for (let k = 0; k < 6 && !ouvert; k++) { await sleep(2000); ouvert = await ecranOuvert() }
  }
  if (ouvert) break
}
await shot('chg-1')
console.log(ouvert ? 'Écran HFCG01 ouvert' : 'Écran HFCG01 NON ouvert')
if (!ouvert) {
  // Diagnostic : qu'affiche réellement REFLEX (compte différent => écran de sélection, fenêtre d'avertissement, etc.)
  const d = await page.evaluate(() => {
    const vis = e => e.offsetParent !== null
    return {
      titres: [...document.querySelectorAll('.dijitDialogTitle, .a-window-title, [class*=Title], [class*=title]')].filter(vis).map(e => e.textContent.trim().slice(0, 60)).filter(Boolean).slice(0, 12),
      champs: [...document.querySelectorAll('input')].filter(vis).map(i => `${i.id || i.name || '?'}[${i.type}]=${(i.value || '').slice(0, 25)}`).slice(0, 15),
      boutons: [...document.querySelectorAll('button, .dijitButtonText, [role=button]')].filter(vis).map(b => (b.textContent || '').trim().slice(0, 25)).filter(Boolean).slice(0, 20),
      dialogues: [...document.querySelectorAll('.dijitDialog')].filter(vis).map(e => e.innerText.replace(/\s+/g, ' ').slice(0, 200)).slice(0, 4),
    }
  }).catch(e => ({ erreur: String(e) }))
  console.log('DIAG écran :', JSON.stringify(d))
}
const diag = await page.evaluate(() => {
  const vis = e => e.offsetParent !== null
  const n = sel => [...document.querySelectorAll(sel)].filter(vis).length
  const inputs = [...document.querySelectorAll('input')].filter(vis).map(i => `${i.id || i.name || '?'}=${(i.value || '').slice(0, 20)}`).slice(0, 12)
  const row = document.querySelector('.dgrid-row, [role=row], tr.dojoxGridRow, .a-row')
  return { dgridRow: n('.dgrid-row'), cell: n('.a-cell-inner'), roleRow: n('[role=row]'), tr: n('tr'), img: n('img'), inputs, premiereLigne: row ? row.outerHTML.slice(0, 900) : null, texte: document.body.innerText.replace(/\s+/g, ' ').slice(0, 500) }
})
console.log('Structure de la page :', JSON.stringify(diag, null, 1))
if (true) {
  const d = page.locator('input[type=text]').filter({ visible: true }).filter({ hasNot: page.locator('x') })
  const trouveDate = () => page.evaluate(() => { const i = [...document.querySelectorAll('input')].find(x => x.offsetParent !== null && /\d{1,2}\/\d{1,2}\/\d{2}/.test(x.value || '')); return i ? i.id : null })
  let cible = await trouveDate()
  for (let i = 0; i < 20 && !cible; i++) { await sleep(1500); cible = await trouveDate() } // écran lent : attente jusqu'à 30 s
  if (cible) {
    const f = page.locator(`[id="${cible}"]`)
    // une fenêtre modale REFLEX (message, avertissement) peut masquer l'écran : on la ferme, sinon on force le clic
    for (let t = 0; t < 3; t++) {
      const ok = await f.click({ timeout: 8000 }).then(() => true).catch(() => false)
      if (ok) break
      console.log(`Clic sur la date bloqué (fenêtre modale), tentative ${t + 1}/3 : Échap puis clic forcé`)
      await page.keyboard.press('Escape').catch(() => {}); await sleep(500)
      await sleep(1500)
      await f.click({ force: true, timeout: 8000 }).catch(() => {})
    }
    await f.fill(dateLiv); await f.press('Enter'); await sleep(5000); console.log('Date saisie :', dateLiv) } else { console.log('Champ date introuvable : arrêt (rien enregistré)'); await shot('chg-date'); await browser.close(); process.exit(1) }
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
const estChargement = r => /^\d{6}$/.test(r.cells[4] || '') && /^ta830camion/i.test(r.cells[5] || '')
const chg = [...new Map(g.filter(estChargement).map(r => [r.cells[4], r])).values()] // un seul chargement par code (la grille peut afficher des lignes en double)
console.log(`Chargements du ${dateLiv} : ${chg.length}`)
if (chg.length < 5) { console.log('Trop peu de chargements lus : arrêt (rien enregistré)'); await shot('chg-peu'); await browser.close(); process.exit(1) }
const parSig = new Map(); for (const r of chg) { const k = (r.sigs[10] || '(vide)').slice(0, 40); parSig.set(k, (parSig.get(k) || 0) + 1) }
console.log('Icônes % Avt :', JSON.stringify([...parSig]))
// Chargements d'un autre jour (ex. jeudi affiché avec le mercredi) : inutile de les ouvrir
const duJour = chg.filter(r => !/^\d{2}\/\d{2}\/\d{4}$/.test(r.cells[2] || '') || r.cells[2] === livComplet)
if (duJour.length !== chg.length) console.log(`Chargements d'un autre jour ignorés : ${chg.filter(r => !duJour.includes(r)).map(r => `${r.cells[6]} (${r.cells[2]})`).join(', ')}`)
const violets = process.env.VIOLET_ONLY ? duJour.filter(r => (r.sigs[10] || '').includes(VIOLET)) : duJour // par défaut : TOUS les chargements (VIOLET_ONLY=1 pour ne garder que les violets)
console.log(`Chargements à ouvrir : ${violets.length} :`, violets.map(r => r.cells[6]).join(', '))

// Fenêtre HFPE01 au-dessus de la liste des chargements : plusieurs façons de la fermer, vérifiées une à une
const boutons = () => page.evaluate(() => {
  const vis = e => e.offsetParent !== null
  const res = { boutons: [], fermer: [] }
  for (const e of document.querySelectorAll('*')) {
    if (!vis(e)) continue
    const t = e.children.length === 0 ? e.textContent.trim() : ''
    const r = e.getBoundingClientRect(); const cx = r.x + r.width / 2, cy = r.y + r.height / 2
    const top = document.elementFromPoint(cx, cy)
    const libre = !!top && (top === e || e.contains(top) || top.contains(e))
    if (/^(Quitter|Annuler|Fermer)$/i.test(t)) res.boutons.push({ t, cx, cy, libre })
    const cl = typeof e.className === 'string' ? e.className : ''
    const ti = e.getAttribute('title') || ''
    if (/close|fermer/i.test(cl + ' ' + ti) && r.width > 4 && r.width < 60) res.fermer.push({ cx, cy, libre, d: `${e.tagName}.${cl.slice(0, 40)}|${ti}` })
  }
  return res
})
const lignesOuvertes = async code => (await lireGrille()).some(r => r.cells[17] === code)
const fermerPreparations = async code => {
  const b = await boutons()
  console.log(`  fermeture : boutons ${JSON.stringify(b.boutons.map(x => `${x.t}${x.libre ? '' : '(couvert)'}@${Math.round(x.cx)},${Math.round(x.cy)}`))} | icônes fermer ${JSON.stringify(b.fermer.slice(-4).map(x => `${x.d}${x.libre ? '' : '(couvert)'}@${Math.round(x.cx)},${Math.round(x.cy)}`))}`)
  const libres = b.boutons.filter(x => x.libre && /^Quitter$/i.test(x.t))
  if (libres.length) { const p = libres[libres.length - 1]; await page.mouse.dblclick(p.cx, p.cy); await sleep(2500); if (!(await lignesOuvertes(code))) return 'bouton Quitter' }
  await page.keyboard.press('Escape'); await sleep(1500)
  if (!(await lignesOuvertes(code))) return 'touche Échap'
  const x = (await boutons()).fermer.filter(y => y.libre)
  if (x.length) { const p = x[x.length - 1]; await page.mouse.click(p.cx, p.cy); await sleep(2000); if (!(await lignesOuvertes(code))) return 'icône de fermeture' }
  return null
}

const out = [] // { tour, chargement, reference }
const recap = [] // tournée:préparations/non validées, pour le journal
for (const c of violets.filter(c => !process.env.TOURS || process.env.TOURS.split(',').includes(c.cells[6]))) {
  const code = c.cells[4], tour = c.cells[6]
  let row = (await lireGrille()).filter(estChargement).find(r => r.cells[4] === code)
  // La grille des chargements défile : on fait défiler jusqu'à ce que la ligne soit dans la zone visible (sinon le clic tombe hors écran)
  // Zone visible de la grille des chargements : environ y 230 à 640 (les lignes plus bas existent dans la page mais ne sont pas cliquables)
  for (let i = 0; i < 40 && row && (row.y > 620 || row.y < 215); i++) {
    await page.mouse.move(366, 420)
    await page.mouse.wheel(0, row.y > 620 ? Math.min(400, row.y - 400) : -300); await sleep(600)
    row = (await lireGrille()).filter(estChargement).find(r => r.cells[4] === code)
  }
  // Ligne absente de la partie affichée de la grille : on remonte tout en haut puis on redescend jusqu'à la trouver
  if (!row) {
    await page.mouse.move(366, 420); await page.mouse.wheel(0, -20000); await sleep(800)
    for (let i = 0; i < 40 && !row; i++) {
      row = (await lireGrille()).filter(estChargement).find(r => r.cells[4] === code)
      if (!row) { await page.mouse.wheel(0, 300); await sleep(500) }
    }
    for (let i = 0; i < 40 && row && (row.y > 620 || row.y < 215); i++) {
      await page.mouse.move(366, 420); await page.mouse.wheel(0, row.y > 620 ? Math.min(400, row.y - 400) : -300); await sleep(600)
      row = (await lireGrille()).filter(estChargement).find(r => r.cells[4] === code)
    }
  }
  if (!row) { console.log(`${tour} : ligne introuvable, ignoré`); continue }
  await page.mouse.click(Math.min(row.xs[5] + 40, 900), row.y + 8); await sleep(700)
  await page.keyboard.press('Control+l'); await sleep(1500)
  const seen = new Map()
  const lire = async () => { let n = 0; for (const r of await lireGrille()) { if (r.cells[17] !== code || !/^\d{8,}$/.test(r.cells[5] || '')) continue; if (/^\d{2}\/\d{2}\/\d{4}$/.test(r.cells[3] || '') && r.cells[3] !== livComplet) continue; if (!seen.has(r.cells[5])) { seen.set(r.cells[5], r); n++ } else if (!(seen.get(r.cells[5]).sigs[13] || '').includes(VALIDEE) && (r.sigs[13] || '').includes(VALIDEE)) seen.set(r.cells[5], r) /* icônes affichées en retard : on garde la lecture « validée » */ } return n }
  await lire()
  for (let i = 0; i < 14 && !seen.size; i++) { await sleep(700); await lire() } // dès que la liste s'affiche on continue (max ~10 s) // liste lente à s'afficher : on attend jusqu'à 24 s de plus
  // défilement de la liste des préparations jusqu'à ne plus rien trouver de nouveau
  const first = [...seen.values()][0]
  if (first) { let calme = 0; for (let i = 0; i < 40 && calme < 2; i++) { await page.mouse.move(first.xs[5] + 40, first.y + 10); await page.mouse.wheel(0, 700); await sleep(450); const n = await lire(); calme = n ? 0 : calme + 1 } }
  // 2e passage : retour en haut puis nouveau défilement lent, car les icônes des lignes se chargent parfois après le texte
  if (first) { await page.mouse.move(first.xs[5] + 40, first.y + 10); for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -3000); await sleep(200) } await sleep(800); await lire(); for (let i = 0, max = Math.ceil(seen.size * 28 / 450) + 2; i < max; i++) { await page.mouse.move(first.xs[5] + 40, first.y + 10); await page.mouse.wheel(0, 450); await sleep(900); await lire() } }
  if (process.env.DUMP) {
    const mark = new Set(String(process.env.MARK || '').split(','))
    for (const r of seen.values()) console.log(`  DUMP ${tour} ${mark.has(r.cells[5]) ? '*' : ' '} ${r.cells[5]} | cells[6..16]=${JSON.stringify(r.cells.slice(6, 17).map(x => String(x).slice(0, 14)))} | icônes[10..16]=${JSON.stringify(r.sigs.slice(10, 17).map(x => ((x || '').match(/sh=([0-9A-Fa-f]{6})/) || [])[1] || (x ? 'autre' : '')))}`)
  }
  // Non validée = case « Validée » VIDE (aucune icône, ou icône « vide » 95150A). Toute autre icône = étape faite.
  const hashV = r => ((r.sigs[13] || '').match(/sh=([0-9A-Fa-f]{6})/) || [])[1] || (r.sigs[13] ? 'autre' : 'aucune')
  const caseVide = r => { const h = hashV(r); return h === 'aucune' || h.toUpperCase() === '95150A' }
  const hashP = r => ((r.sigs[12] || '').match(/sh=([0-9A-Fa-f]{6})/) || [])[1] || (r.sigs[12] ? 'autre' : 'aucune')
  const nonVal = [...seen.values()].filter(r => hashV(r).toUpperCase() !== '3FFBA7')
  { const d = {}; for (const r of seen.values()) d[hashV(r)] = (d[hashV(r)] || 0) + 1; console.log(`  Icônes Validée ${tour} : ${JSON.stringify(d)}`) }
  console.log(`${tour} (${code}) : ${seen.size} préparation(s), ${nonVal.length} non validée(s)`)
  recap.push(`${tour}:${seen.size}/${nonVal.length}`)
  for (const r of nonVal) out.push({ jour_livraison: jourLiv, tour_code: tour, chargement: code, reference: r.cells[5], destinataire: r.cells[4] || null, icone_preparee: hashP(r), icone_validee: hashV(r) })
  if (!seen.size) {
    await shot(`chg-vide-${tour}`)
    console.log(`  DIAG ${tour} ligne du chargement :`, JSON.stringify(row.cells.map(x => String(x).slice(0, 20))))
    const titres = await page.evaluate(() => [...document.querySelectorAll('.dijitDialogTitle, .a-window-title, [class*=title]')].filter(e => e.offsetParent !== null).map(e => e.textContent.trim().slice(0, 50)).filter(Boolean).slice(0, 8))
    const gl = await lireGrille()
    console.log(`  DIAG ${tour} : clic à (${Math.round(row.xs[5] + 40)}, ${Math.round(row.y + 8)}) ; titres visibles : ${JSON.stringify(titres)} ; ${gl.length} lignes lues`)
    for (const r of gl.filter(r => !estChargement(r)).slice(0, 4)) console.log('  DIAG ligne :', JSON.stringify(r.cells.map(x => String(x).slice(0, 18))))
    for (const r of gl.filter(estChargement).slice(0, 2)) console.log('  DIAG chargement :', JSON.stringify(r.cells.map(x => String(x).slice(0, 18))), 'y=', r.y)
  }
  // retour à la liste des chargements
  const comment = await fermerPreparations(code)
  if (!comment) { console.log('Fenêtre des préparations non fermée : arrêt par précaution'); await shot('chg-ferme'); break }
  console.log(`  fenêtre des préparations fermée (${comment})`)
}
await browser.close()
{ const u = new Map(); for (const r of out) u.set(r.chargement + '|' + r.reference, r); if (u.size !== out.length) console.log(`Doublons retirés : ${out.length - u.size}`); out.splice(0, out.length, ...u.values()) }
console.log(`RÉCAP ${recap.length} chargement(s) lus (préparations/non validées) : ${recap.join(' ')}`)
console.log(`${out.length} référence(s) non validée(s) :`, out.slice(0, 20).map(r => `${r.tour_code}:${r.reference}`).join(', '))
if (DRY_RUN) { console.log('DRY_RUN : rien enregistré'); process.exit(0) }
{ const { error } = await sb.from('reflex_prep_non_validees').delete().eq('jour_livraison', jourLiv); if (error) { console.log('Suppression impossible (migration supabase_migration_prep_non_validees.sql lancée ?) :', error.message); process.exit(1) } }
for (let i = 0; i < out.length; i += 500) { const { error } = await sb.from('reflex_prep_non_validees').insert(out.slice(i, i + 500).map(r => ({ ...r, releve_at: new Date().toISOString() }))); if (error) { console.log('Enregistrement impossible :', error.message); process.exit(1) } }
console.log(`Enregistré pour le ${jourLiv} : ${out.length} référence(s)`)
