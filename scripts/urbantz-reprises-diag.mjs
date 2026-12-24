// Diagnostic LECTURE SEULE : rapproche, jour par jour, les reprises / livraisons contre reprise (LCR) des PDF (application)
// avec les colis présents dans Urbantz. Résultat résumé dans le journal + rapport complet dans robot_flags.diag_reprises.
// Env : URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ; DATE_LIV = premier jour (aaaa-mm-jj)
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
const { URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATE_LIV } = process.env
for (const [k, v] of Object.entries({ URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Secret manquant : ${k}`); process.exit(1) }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
const from = DATE_LIV && /^\d{4}-\d{2}-\d{2}$/.test(DATE_LIV) ? DATE_LIV : '2026-12-15'
const days = []
for (let t = new Date(`${from}T12:00:00Z`).getTime(); ; t += 864e5) { const d = new Date(t).toISOString().slice(0, 10); if (d > today) break; if (new Date(t).getUTCDay() !== 0) days.push(d) }

const browser = await chromium.launch()
const page = await (await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris' })).newPage()
const tasks = new Map()
const TASK_RE = /(backend\.urbantz\.com|web\.urbantz\.com\/api)\/tasks?(\?|\/?$)/
let firstReq = null, lastBatch = 0
page.on('request', r => { if (!firstReq && ['xhr', 'fetch'].includes(r.resourceType()) && TASK_RE.test(r.url())) firstReq = { url: r.url(), headers: r.headers() } })
page.on('response', async r => { if (TASK_RE.test(r.url()) && ['xhr', 'fetch'].includes(r.request().resourceType())) { try { const j = await r.json(); if (Array.isArray(j)) { lastBatch = j.length; for (const t of j) tasks.set(t._id || t.id, t) } } catch {} } })
const urlFor = (d, n) => `https://web.urbantz.com/platform/c-chez-vous/tasks?mode=tasks&from=${d}&to=${d}&page=${n}&discarded=false&dateStyle=single&sort=when:up`
async function login() {
  const pwd = page.locator('input[type="password"]').first()
  for (let i = 0; i < 40; i++) { if (tasks.size || await pwd.isVisible().catch(() => false)) break; await page.waitForTimeout(500) }
  if (await pwd.isVisible().catch(() => false)) {
    await page.locator('input[type="email"], input[name="username"], input[name="email"], input[type="text"]').first().fill(URBANTZ_EMAIL)
    await page.locator('input[type="password"]').first().fill(URBANTZ_PASSWORD)
    await page.keyboard.press('Enter'); await page.waitForTimeout(6000)
  }
}
const full = []
const say = s => { console.log(s); full.push(s) }
const fetchAll = async q => { const out = []; for (let i = 0; ; i += 1000) { const { data, error } = await q().range(i, i + 999); if (error) throw new Error(error.message); out.push(...(data || [])); if ((data || []).length < 1000) break } return out }
const collectLike = (t, it) => /PICKED_UP/.test(it.status || '') || /REPRISE|ENLEV|COLLECT/i.test(`${it.name || ''} ${it.description || ''}`) || /pickup|collect/i.test(`${t.type || ''} ${t.taskType || ''}`)
try {
  let first = true, shown = false
  for (const d of days) {
    tasks.clear(); firstReq = null; lastBatch = 0
    await page.goto(urlFor(d, 0), { waitUntil: 'domcontentloaded' })
    if (first) { await login(); await page.goto(urlFor(d, 0), { waitUntil: 'domcontentloaded' }); first = false }
    for (let i = 0; i < 12 && !tasks.size; i++) await page.waitForTimeout(1500)
    if (!tasks.size) { say(`${d} : aucune tâche Urbantz`); continue }
    if (lastBatch >= 100 && firstReq) {
      const headers = Object.fromEntries(Object.entries(firstReq.headers).filter(([k]) => !/^(host|content-length|connection|accept-encoding)$/i.test(k) && !k.startsWith(':')))
      for (let n = 1; n < 30; n++) {
        const u = new URL(firstReq.url); u.searchParams.set('page', String(n))
        const resp = await page.context().request.get(u.toString(), { headers })
        const j = resp.ok() ? await resp.json().catch(() => []) : []
        if (!Array.isArray(j) || !j.length) break
        for (const t of j) tasks.set(t._id || t.id, t)
        if (j.length < 100) break
      }
    }
    // Structure Urbantz (une seule fois) : champs d'une tâche / d'un item, types, noms d'items les plus fréquents
    if (!shown) {
      shown = true
      const ts = [...tasks.values()], its = ts.flatMap(t => t.items || [])
      const cnt = a => Object.entries(a.reduce((m, x) => (m[x] = (m[x] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${k}=${v}`).join(', ')
      say(`STRUCTURE tâche : ${Object.keys(ts[0] || {}).join(',')}`)
      say(`STRUCTURE item : ${Object.keys(its[0] || {}).join(',')}`)
      say(`types de tâche : ${cnt(ts.map(t => `${t.type || ''}/${t.taskType || ''}`))}`)
      say(`statuts items : ${cnt(its.map(i => i.status))}`)
      say(`noms d'items : ${cnt(its.map(i => i.name))}`)
    }
    // Base de l'application pour ce jour
    const { data: dd } = await sb.from('delivery_dates').select('id').eq('delivery_date', d).maybeSingle()
    if (!dd) { say(`${d} : ${tasks.size} tâches Urbantz mais journée absente de l'application`); continue }
    const ps = await fetchAll(() => sb.from('parcels').select('barcode, excluded, exclusion_reason, dea, tours!inner(name, delivery_date_id)').eq('tours.delivery_date_id', dd.id).order('barcode'))
    const reprises = ps.filter(p => p.exclusion_reason === 'Reprise' && !p.dea), lcr = ps.filter(p => p.exclusion_reason === 'Livraison contre reprise')
    const appAll = new Set(ps.map(p => String(p.barcode).trim()))
    const u = new Map() // barcode Urbantz -> { status, name, round }
    const uCollect = []
    for (const t of tasks.values()) for (const it of t.items || []) {
      const bc = String(it.barcode || '').trim(); if (!bc) continue
      u.set(bc, { status: it.status, name: it.name, round: t.roundName })
      if (collectLike(t, it)) uCollect.push({ bc, status: it.status, name: it.name, round: t.roundName })
    }
    const inU = bc => u.has(bc) || u.has('7' + bc) || (bc.startsWith('7') && u.has(bc.slice(1)))
    const repAbs = reprises.filter(p => !inU(String(p.barcode).trim())), lcrAbs = lcr.filter(p => !inU(String(p.barcode).trim()))
    const urbSansApp = uCollect.filter(x => !appAll.has(x.bc) && !appAll.has(x.bc.replace(/^7/, '')))
    say(`${d} : ${tasks.size} tâches | app : ${reprises.length} reprises, ${lcr.length} LCR | reprises absentes d'Urbantz : ${repAbs.length}${repAbs.length ? ' [' + repAbs.map(p => `${p.barcode} ${String(p.tours?.name || '').split(' - ')[0]}`).join(', ') + ']' : ''} | LCR absentes d'Urbantz : ${lcrAbs.length}${lcrAbs.length ? ' [' + lcrAbs.map(p => `${p.barcode} ${String(p.tours?.name || '').split(' - ')[0]}`).join(', ') + ']' : ''} | collectes Urbantz absentes de l'app : ${urbSansApp.length}${urbSansApp.length ? ' [' + urbSansApp.map(x => `${x.bc} ${x.round || ''} ${x.status}`).join(', ') + ']' : ''}`)
  }
} finally { await browser.close().catch(() => {}) }
await sb.from('robot_flags').upsert({ key: 'diag_reprises', value: full.join('\n'), updated_at: new Date().toISOString() })
console.log('Rapport complet enregistré (robot_flags.diag_reprises)')
