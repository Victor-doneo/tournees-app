// Import automatique des heures d'arrivée prévues Urbantz -> tournées du prochain jour de livraison.
// Lancé par GitHub Actions (.github/workflows/urbantz-import.yml) à 10h30 heure de Paris.
// Variables d'environnement : URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Facultatif : DATE=YYYY-MM-DD (forcer la date), DRY_RUN=1 (ne rien écrire), FORCE=1 (ignorer le contrôle d'heure)
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'

const { URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATE, DRY_RUN, FORCE } = process.env
for (const [k, v] of Object.entries({ URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) throw new Error(`Secret manquant : ${k}`)

const parisParts = () => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(p => [p.type, p.value]))
const now = parisParts()
const today = `${now.year}-${now.month}-${now.day}`
// Deux déclenchements UTC (été / hiver) : on ne travaille qu'à 10h, heure de Paris
if (!FORCE && !DATE && (Number(now.hour) < 10 || Number(now.hour) > 14)) { console.log(`Il est ${now.hour}h à Paris : import prévu entre 10h et 15h, rien à faire.`); process.exit(0) }

const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const JOB = 'urbantz_import'
// Suivi d'exécution : une ligne par automatisme (table job_runs), affichée dans « Suivi des tournées »
const report = async (ok, msg) => { if (DRY_RUN) return; try { const { error } = await sb.from('job_runs').upsert({ job: JOB, last_run: new Date().toISOString(), ok, message: String(msg || '').slice(0, 300) }); if (error) console.log('Suivi job_runs : écriture impossible -', error.message) } catch (e) { console.log('Suivi job_runs : erreur -', e?.message || e) } }
const done = async msg => { await report(true, msg); process.exit(0) }
process.on('uncaughtException', e => { report(false, e?.message || e).finally(() => { console.error(e); process.exit(1) }) })

// 1) Prochain jour de livraison avec des tournées
let day = DATE, dateRow = null
if (day) {
  dateRow = (await sb.from('delivery_dates').select('id, delivery_date').eq('delivery_date', day).maybeSingle()).data
} else {
  const { data } = await sb.from('delivery_dates').select('id, delivery_date').gt('delivery_date', today).order('delivery_date').limit(5)
  for (const d of data || []) {
    const { count } = await sb.from('tours').select('id', { count: 'exact', head: true }).eq('delivery_date_id', d.id)
    if (count) { dateRow = d; break }
  }
}
if (!dateRow) throw new Error('Aucun jour de livraison avec des tournées trouvé')
day = dateRow.delivery_date
const { data: tours, error: te } = await sb.from('tours').select('id, name, tours_references(name)').eq('delivery_date_id', dateRow.id)
if (te) throw te
const codes = tours.map(t => t.tours_references?.name || t.name)
console.log(`Jour visé : ${day} (${tours.length} tournées dans l'application)`)
// Passages multiples (GitHub retarde ou saute parfois les déclenchements) : si tout est déjà importé, on s'arrête
if (!FORCE && !DATE) {
  const { count: missing } = await sb.from('tours').select('id', { count: 'exact', head: true }).eq('delivery_date_id', dateRow.id).is('urbantz_first_arrival', null)
  if (!missing) { console.log('Heures Urbantz déjà importées pour ce jour, rien à faire.'); await done(`Heures du ${day} déjà importées`) }
}

// 2) Urbantz : connexion puis lecture des tournées du jour (réponses « /mission? » du tableau de bord)
const browser = await chromium.launch()
const page = await (await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris' })).newPage()
const missions = []
let missionReq = null
page.on('response', async r => {
  if (/(backend\.urbantz\.com|web\.urbantz\.com\/api)\/missions?(\?|\/?$)/.test(r.url()) && r.url().includes(`date=${day}`)) {
    if (!missionReq) missionReq = { url: r.url(), headers: r.request().headers() }
    try { const j = await r.json(); if (Array.isArray(j)) missions.push(...j) } catch {}
  }
})
const target = `https://web.urbantz.com/platform/c-chez-vous/dashboard/rounds?from=${day}&mode=timeline`
try {
  await page.goto(target, { waitUntil: 'domcontentloaded' })
// Attente de la page de connexion OU des données (jusqu'à 20 s) : un délai fixe de 4 s manquait parfois le formulaire quand Urbantz répondait lentement
  for (let i = 0; i < 40; i++) {
    if (missions.length) break
    if (await page.locator('input[type="password"]').first().isVisible().catch(() => false)) break
    await page.waitForTimeout(500)
  }
  await page.waitForTimeout(500)
  const pwd = page.locator('input[type="password"]').first()
  if (await pwd.isVisible().catch(() => false) || (await page.locator('input[type="email"], input[name="username"], input[name="email"]').first().isVisible().catch(() => false))) {
    console.log('Page de connexion détectée')
    const user = page.locator('input[type="email"], input[name="username"], input[name="email"], input[type="text"]').first()
    await user.fill(URBANTZ_EMAIL)
    if (!(await pwd.isVisible().catch(() => false))) { await page.keyboard.press('Enter'); await page.waitForTimeout(2000) } // connexion en deux étapes
    await page.locator('input[type="password"]').first().fill(URBANTZ_PASSWORD)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(6000)
    if (!page.url().includes('/dashboard')) await page.goto(target, { waitUntil: 'domcontentloaded' })
  }
  for (let i = 0; i < 20 && !missions.length; i++) await page.waitForTimeout(1500)
  if (!missions.length) throw new Error(`Aucune tournée lue dans Urbantz pour ${day} (connexion refusée, double authentification ou page changée ?)`)
} catch (e) {
  await page.screenshot({ path: 'urbantz-erreur.png', fullPage: true }).catch(() => {})
  await browser.close()
  throw e
}
const matchCode0 = name => { const n = String(name || '').toUpperCase().replace(/^TA830CAMION/, ''); return [...codes].sort((a, b) => b.length - a.length).find(c => { const i = n.indexOf(String(c).toUpperCase()); return i >= 0 && !/\d/.test(n[i + String(c).length] || '') }) || null }
// Diagnostic détail : DEBUG_CODE + DEBUG_DETAIL=1 -> appelle le détail de la tournée (et ses tâches) et cherche l'heure DEBUG_HHMM
if (process.env.DEBUG_CODE && process.env.DEBUG_DETAIL && missionReq) {
  const m = missions.find(x => matchCode0(x.name) === process.env.DEBUG_CODE)
  if (m) {
    const base = missionReq.url.split('/mission?')[0].replace(/\/mission.*$/, '')
    const hdr = Object.fromEntries(Object.entries(missionReq.headers).filter(([k]) => !/^(host|content-length|:)/i.test(k)))
    const hh = iso => new Date(iso).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })
    const want = process.env.DEBUG_HHMM || '07:38'
    for (const path of [`/mission/${m._id}`, `/mission/${m._id}/tracking`, `/task?mission=${m._id}`, `/task?round=${m._id}`, `/mission/${m._id}/tasks`]) {
      try {
        const resp = await page.request.get(base + path, { headers: hdr })
        const txt = await resp.text()
        let hits = []
        try { const walk = (o, pa) => { if (o == null) return; if (typeof o === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(o) && hh(o) === want) hits.push(`${pa}=${o}`); else if (typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, pa + '.' + k) }; walk(JSON.parse(txt), '') } catch {}
        if (path === `/mission/${m._id}`) { try { const j = JSON.parse(txt); const st = (j.stops || []).find(x => x.parcel?.log?.length > 2); console.log('DEBUG log colis', JSON.stringify(st?.parcel?.log || null).slice(0, 900)); console.log('DEBUG log item', JSON.stringify(st?.parcel?.items?.[0]?.log || null).slice(0, 900)); console.log('DEBUG mission.log', JSON.stringify(j.log || null).slice(0, 900)) } catch {} }
        console.log(`DEBUG détail ${path} -> HTTP ${resp.status()}, ${txt.length} car., clés : ${(() => { try { const j = JSON.parse(txt); return JSON.stringify(Array.isArray(j) ? Object.keys(j[0] || {}) : Object.keys(j)).slice(0, 400) } catch { return '?' } })()} | à ${want} : ${hits.slice(0, 8).join(' ; ') || 'aucune'}`)
      } catch (e) { console.log(`DEBUG détail ${path} : erreur ${e.message}`) }
    }
  }
}
await browser.close()

// 3) Rapprochement par code de tournée : « TA830camionMNS75 L… » -> « MNS75 »
const hhmm = iso => iso ? new Date(iso).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }) : null
const matchCode = name => {
  const n = String(name || '').toUpperCase().replace(/^TA830CAMION/, '')
  return [...codes].sort((a, b) => b.length - a.length).find(c => { const i = n.indexOf(String(c).toUpperCase()); return i >= 0 && !/\d/.test(n[i + String(c).length] || '') }) || null
}
// Diagnostic : DEBUG_CODE=TKN1 affiche les champs horaires de la tournée Urbantz correspondante (pour repérer « l'heure de début »)
if (process.env.DEBUG_CODE) {
  const m = missions.find(x => matchCode(x.name) === process.env.DEBUG_CODE)
  if (!m) console.log(`DEBUG ${process.env.DEBUG_CODE} : tournée introuvable parmi ${missions.map(x => x.name).slice(0, 10).join(' | ')}`)
  else {
    const pick = (o, path = '') => Object.entries(o || {}).flatMap(([k, v]) => v && typeof v === 'object' && !Array.isArray(v) ? pick(v, path + k + '.') : /start|begin|depart|time|hour|date|arriv|when|begin/i.test(k) && !Array.isArray(v) ? [[path + k, v]] : [])
    console.log('DEBUG champs de la tournée', m.name, JSON.stringify(Object.keys(m)))
    console.log('DEBUG horaires', JSON.stringify(pick(m)))
    // Recherche de la valeur « 07:38 » (ou DEBUG_HHMM) n'importe où dans la tournée : chemin du champ qui la contient
    const want = process.env.DEBUG_HHMM || '07:38', hits = []
    const walk = (o, path) => {
      if (o == null) return
      if (typeof o === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(o) && hhmm(o) === want) hits.push(`${path} = ${o}`)
      else if (typeof o === 'number' && o > 1e9 && o < 3e9 && hhmm(new Date(o * 1000).toISOString()) === want) hits.push(`${path} = ${o} (s)`)
      else if (typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`)
    }
    walk(m, 'mission')
    console.log(`DEBUG valeurs à ${want} :`, hits.length ? hits.slice(0, 12).join(' ; ') : 'aucune')
    const act = m.activity
    console.log('DEBUG activity', JSON.stringify(act).slice(0, 600))
    console.log('DEBUG début (Paris)', hhmm(m.startTime), '| fin', hhmm(m.endTime), '| arrivées des stops :', (m.stops || []).map(st => `${st.type[0]}${hhmm(st.arriveTime)}`).join(' '))
    for (const st of (m.stops || []).slice(0, 3)) console.log('DEBUG stop', st.type, JSON.stringify(pick(st)))
  }
}
const found = {}
for (const m of missions) {
  const hub = (m.stops || []).find(s => s.type === 'hub'), first = (m.stops || []).find(s => s.type === 'delivery')
  const code = matchCode(m.name)
  if (code && first?.arriveTime) found[code] = { first: hhmm(first.arriveTime), hub: hhmm(hub?.arriveTime) }
}
const upd = tours.map(t => ({ t, u: found[t.tours_references?.name || t.name] })).filter(x => x.u)
console.log(`${missions.length} tournées Urbantz, ${upd.length}/${tours.length} tournées rapprochées`)
if (!upd.length) throw new Error('Aucune tournée rapprochée : vérifier les noms de tournées')
if (DRY_RUN) { console.log('DRY_RUN : rien écrit. Aperçu :', upd.slice(0, 5).map(x => `${x.t.tours_references?.name || x.t.name} ${x.u.first}`).join(', ')); process.exit(0) }

// 4) Écriture
for (const { t, u } of upd) {
  const { error } = await sb.from('tours').update({ urbantz_first_arrival: u.first, urbantz_hub_depart: u.hub || null }).eq('id', t.id)
  if (error) throw error
}
console.log(`OK : ${upd.length} tournées mises à jour pour le ${day}`)
await report(true, `${upd.length} tournées mises à jour pour le ${day}`)
