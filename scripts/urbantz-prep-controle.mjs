// Contrôle Urbantz des références non validées (table reflex_prep_non_validees) : statut du colis, nom du client, date du dernier retour.
// Lit les tâches Urbantz des N derniers jours (défaut 12) jusqu'au jour de livraison. Lecture seule.
// Env : URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY ; facultatif DATE_LIV=aaaa-mm-jj, DAYS=12, BPS=a,b, DRY_RUN=1
import { chromium } from 'playwright'
import { createClient } from '@supabase/supabase-js'
const { URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATE_LIV, DRY_RUN } = process.env
for (const [k, v] of Object.entries({ URBANTZ_EMAIL, URBANTZ_PASSWORD, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) if (!v) { console.log(`Secret manquant : ${k} — étape ignorée`); process.exit(0) }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
let jour = DATE_LIV
if (!jour) { const { data } = await sb.from('reflex_prep_non_validees').select('jour_livraison').order('jour_livraison', { ascending: false }).limit(1); jour = data?.[0]?.jour_livraison }
if (!jour) { console.log('Aucune référence non validée en base : rien à contrôler'); process.exit(0) }
const { data: refs, error: re } = await sb.from('reflex_prep_non_validees').select('reference').eq('jour_livraison', jour)
if (re) { console.log('Lecture impossible :', re.message); process.exit(1) }
const bps = new Set([...new Set((refs || []).map(r => r.reference))].filter(b => !process.env.BPS || process.env.BPS.split(',').includes(b)))
console.log(`${bps.size} référence(s) à contrôler dans Urbantz (livraison du ${jour})`)
if (!bps.size) process.exit(0)
const DAYS = Number(process.env.DAYS || 12)
const days = []
for (let i = DAYS; i >= 0; i--) days.push(new Date(new Date(`${jour}T12:00:00Z`).getTime() - i * 864e5).toISOString().slice(0, 10))

const browser = await chromium.launch()
const page = await (await browser.newContext({ locale: 'fr-FR', timezoneId: 'Europe/Paris' })).newPage()
const tasks = new Map()
const TASK_RE = /(backend\.urbantz\.com|web\.urbantz\.com\/api)\/tasks?(\?|\/?$)/
let firstReq = null, lastBatch = 0
page.on('request', r => { if (!firstReq && ['xhr', 'fetch'].includes(r.resourceType()) && TASK_RE.test(r.url())) firstReq = { url: r.url(), headers: r.headers() } })
page.on('response', async r => {
  if (TASK_RE.test(r.url()) && ['xhr', 'fetch'].includes(r.request().resourceType())) {
    try { const j = await r.json(); if (Array.isArray(j)) { lastBatch = j.length; for (const t of j) tasks.set(t._id || t.id, t) } } catch {}
  }
})
const urlFor = (d, n) => `https://web.urbantz.com/platform/c-chez-vous/tasks?mode=tasks&from=${d}&to=${d}&page=${n}&discarded=false&dateStyle=single&sort=when:up`
const info = new Map() // bp -> [{ d, statut, client, round }]
async function login() {
  const pwd = page.locator('input[type="password"]').first()
  for (let i = 0; i < 40; i++) { if (tasks.size || await pwd.isVisible().catch(() => false)) break; await page.waitForTimeout(500) }
  if (await pwd.isVisible().catch(() => false)) {
    await page.locator('input[type="email"], input[name="username"], input[name="email"], input[type="text"]').first().fill(URBANTZ_EMAIL)
    await page.locator('input[type="password"]').first().fill(URBANTZ_PASSWORD)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(6000)
  }
}
try {
  let first = true
  for (const d of days) {
    tasks.clear(); firstReq = null; lastBatch = 0
    await page.goto(urlFor(d, 0), { waitUntil: 'domcontentloaded' })
    if (first) { await login(); await page.goto(urlFor(d, 0), { waitUntil: 'domcontentloaded' }); first = false }
    for (let i = 0; i < 12 && !tasks.size; i++) await page.waitForTimeout(1500)
    if (!tasks.size) { console.log(`${d} : aucune tâche`); continue }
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
    let hit = 0
    for (const t of tasks.values()) for (const it of t.items || []) {
      const bp = String(it.barcode || '').trim()
      if (!bps.has(bp)) continue
      hit++
      const l = info.get(bp) || []; l.push({ d, statut: it.status || '?', client: t.contact?.person || t.contact?.name || '', round: t.roundName || '' }); info.set(bp, l)
    }
    console.log(`${d} : ${tasks.size} tâches, ${hit} référence(s) concernée(s)`)
  }
} finally { await browser.close().catch(() => {}) }

const out = new Map()
for (const bp of bps) {
  const l = (info.get(bp) || []).sort((a, b) => a.d.localeCompare(b.d))
  if (!l.length) { out.set(bp, { urbantz_statut: 'ABSENT', urbantz_client: null, urbantz_date: null, urbantz_retour_date: null }); console.log(`${bp} : absent d'Urbantz sur ${DAYS} jours`); continue }
  const last = l[l.length - 1]
  const ret = l.filter(x => /NOT_DELIVERED|PICKED|FAIL|CANCEL|RETURN/i.test(x.statut)).pop()
  out.set(bp, { urbantz_statut: last.statut, urbantz_client: (l.filter(x => x.client).pop() || {}).client || null, urbantz_date: last.d, urbantz_retour_date: ret ? ret.d : null })
  console.log(`${bp} : ${l.map(x => `${x.d} ${x.statut}${x.round ? ' ' + x.round : ''}`).join(' | ')} -> ${last.statut}${out.get(bp).urbantz_client ? ' (' + out.get(bp).urbantz_client + ')' : ''}`)
}
if (DRY_RUN) { console.log('DRY_RUN : rien enregistré'); process.exit(0) }
let n = 0
for (const [bp, v] of out) {
  const { error } = await sb.from('reflex_prep_non_validees').update({ ...v, urbantz_controle_at: new Date().toISOString() }).eq('jour_livraison', jour).eq('reference', bp)
  if (error) { console.log('Enregistrement impossible (migration supabase_migration_prep_controle.sql lancée ?) :', error.message); process.exit(1) }
  n++
}
console.log(`${n} référence(s) mise(s) à jour`)
