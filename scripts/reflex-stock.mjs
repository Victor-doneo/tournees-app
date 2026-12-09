// Relevé du STOCK REFLEX (LECTURE SEULE) : « Gestion des GEI » (HFGEG1) -> GEI -> OK -> défilement de toute la grille.
// Enregistre un relevé par jour dans stock_snapshots / stock_runs (Supabase). Se déclenche après l'envoi du mail de fin de journée (stock_triggers) ; repli à 22h30.
// Env : REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ; facultatif DRY_RUN=1 (rien n'est écrit)
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
const { REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BROWSER_CHANNEL, DRY_RUN } = process.env
for (const [k, v] of Object.entries({ REFLEX_USER, REFLEX_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Secret manquant : ${k} — étape ignorée`); process.exit(0) }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
// Déclenchement : le mail de fin de journée a été envoyé aujourd'hui (stock_triggers) et le relevé n'a pas encore été fait après cet envoi.
// Repli : à partir de 22h30, si rien n'a été relevé aujourd'hui, on lance quand même. FORCE=1 : lancement immédiat.
// Extraction « spot » : demandée depuis l'onglet Stock (stock_spot.demandee_at > releve_at, moins de 30 min). Écrite à part, supprimée au relevé du soir.
let spot = false
if (!process.env.FORCE) {
  const [{ data: trg, error: te }, { data: run }, { data: sp }] = await Promise.all([
    sb.from('stock_triggers').select('sent_at').eq('jour', today).maybeSingle(),
    sb.from('stock_runs').select('updated_at').eq('jour', today).maybeSingle(),
    sb.from('stock_spot').select('demandee_at, releve_at').eq('id', 1).maybeSingle(),
  ])
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number)
  const tard = hm[0] * 60 + hm[1] >= 22 * 60 + 30
  if (te) console.log('stock_triggers illisible (migration supabase_migration_stock_trigger.sql lancée ?) :', te.message)
  const attendu = trg?.sent_at ? !run || Date.parse(run.updated_at) < Date.parse(trg.sent_at) : (tard && !run)
  const spotDemande = sp?.demandee_at && Date.now() - Date.parse(sp.demandee_at) < 30 * 60000 && (!sp.releve_at || Date.parse(sp.releve_at) < Date.parse(sp.demandee_at))
  if (!attendu && !spotDemande) process.exit(0) // rien à faire pour l'instant (silencieux)
  if (attendu) console.log(trg?.sent_at ? `Mail de fin de journée envoyé à ${trg.sent_at} : relevé du stock` : 'Repli 22h30 : relevé du stock sans envoi du mail')
  else { spot = true; console.log('Extraction spot demandée : relevé du stock') }
} else if (process.env.SPOT) spot = true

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
if (!(await hit.count())) { console.log('Entrée HFGEG1 introuvable'); await shot('stock-menu'); await browser.close(); process.exit(1) }
await hit.dblclick().catch(() => {}); await sleep(8000)
// Radio « GEI » (cochée par défaut)
const radio = page.locator('input[type=radio]').first()
if (await radio.count() && !(await radio.isChecked().catch(() => true))) await radio.click().catch(() => {})
const ok = page.locator('button, .dijitButtonNode, .dijitButtonText', { hasText: /^OK$/ }).filter({ visible: true }).first()
await ok.dblclick().catch(() => {}); await sleep(6000)

const lire = () => page.evaluate(() => {
  const cells = [...document.querySelectorAll('.a-cell-inner')].filter(e => e.offsetParent !== null).map(e => { const r = e.getBoundingClientRect(); return { y: Math.round(r.y), x: Math.round(r.x), t: e.textContent.trim() } })
  const rows = {}
  for (const c of cells) (rows[c.y] = rows[c.y] || []).push(c)
  return Object.values(rows).map(cs => cs.sort((a, b) => a.x - b.x).map(c => c.t))
})
// Colonnes : [0]C [1]Article(GEI) [2]VL [3]Prp [4]Qua [5]Libellé [6]Quantité [7]Prp/Prl [8]Etat [9]Motif [10]Dépôt [11]? [12]Empl. actuel … [17]Date de réception
const stock = new Map()
const collect = async () => { let n = 0; for (const v of await lire()) { if (!/^\d{6,}$/.test(v[1] || '')) continue; const k = v[1] + '|' + (v[12] || ''); if (!stock.has(k)) { stock.set(k, v); n++ } } return n }
await collect()
console.log(`Première page : ${stock.size} lignes`)
// Flèche « charger » : image en bas à droite de l'écran
const arrow = (await page.evaluate(() => [...document.querySelectorAll('img')].filter(e => { const r = e.getBoundingClientRect(); return e.offsetParent !== null && r.y > window.innerHeight * 0.6 && r.x > window.innerWidth * 0.4 && r.width < 80 && r.height < 60 }).map(e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })))[0] || { x: 1234, y: 717 }
let calme = 0
for (let i = 1; i <= 200 && calme < 10; i++) {
  if (i === 2 || i % 4 === 0) { await page.mouse.click(arrow.x, arrow.y); await sleep(3500) } // chargement des lignes suivantes
  await page.mouse.move(700, 450); await page.mouse.wheel(0, 1500); await sleep(2200)
  const n = await collect()
  calme = n ? 0 : calme + 1
  if (i % 5 === 0) console.log(`  passage ${i} : ${stock.size} lignes`)
}
console.log(`Stock relevé : ${stock.size} GEI`)
await browser.close()
if (stock.size < 20) { console.log('Trop peu de lignes lues : relevé non enregistré'); process.exit(1) }

const lignes = [...stock.values()].map(v => ({ jour: today, reference: v[1], designation: v[5] || null, quantite: Number(String(v[6] || '').replace(',', '.')) || null, emplacement: v[12] || null,
  extra: { vl: v[2], prp: v[3], qualite: v[4], prp_prl: v[7], etat: v[8], motif: v[9], depot: v[10], date_reception: v[17] || null } }))
console.log('Exemple :', JSON.stringify(lignes[0]))
if (DRY_RUN) { console.log('DRY_RUN : rien enregistré'); process.exit(0) }
if (spot) {
  { const { error } = await sb.from('stock_spot_snapshots').delete().gte('id', 0); if (error) { console.log('Suppression de l\'extraction spot impossible :', error.message); process.exit(1) } }
  for (let i = 0; i < lignes.length; i += 500) {
    const { error } = await sb.from('stock_spot_snapshots').insert(lignes.slice(i, i + 500).map(({ jour, ...l }) => l))
    if (error) { console.log('Enregistrement spot impossible :', error.message); process.exit(1) }
  }
  await sb.from('stock_spot').upsert({ id: 1, releve_at: new Date().toISOString(), lignes: lignes.length }, { ignoreDuplicates: false })
  console.log(`Extraction spot enregistrée : ${lignes.length} lignes`); process.exit(0)
}
// Garde-fou : un relevé nettement plus petit que le précédent est suspect (lecture interrompue) : on ne remplace pas
const { data: prev } = await sb.from('stock_runs').select('jour, lignes').lt('jour', today).order('jour', { ascending: false }).limit(1)
if (prev?.[0] && stock.size < prev[0].lignes * 0.5) { console.log(`Relevé suspect (${stock.size} lignes contre ${prev[0].lignes} le ${prev[0].jour}) : non enregistré`); process.exit(1) }
{ const { error } = await sb.from('stock_snapshots').delete().eq('jour', today); if (error) { console.log('Suppression du relevé du jour impossible :', error.message); process.exit(1) } }
for (let i = 0; i < lignes.length; i += 500) {
  const { error } = await sb.from('stock_snapshots').insert(lignes.slice(i, i + 500))
  if (error) { console.log('Enregistrement impossible :', error.message); process.exit(1) }
}
await sb.from('stock_runs').upsert({ jour: today, lignes: lignes.length, colonnes: ['GEI', 'VL', 'Prp', 'Qualité', 'Libellé', 'Quantité', 'Dépôt', 'Emplacement', 'Date de réception'], updated_at: new Date().toISOString() })
console.log(`Relevé du ${today} enregistré : ${lignes.length} lignes`)
// Le relevé du soir remplace l'extraction spot : elle est supprimée
await sb.from('stock_spot_snapshots').delete().gte('id', 0)
await sb.from('stock_spot').upsert({ id: 1, demandee_at: null, releve_at: null, lignes: 0 })
