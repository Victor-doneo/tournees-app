// Diagnostic Kizeo (lecture seule) : liste les formulaires et affiche les champs de « 04 - Envoi CMR ».
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY (ceux de la page de connexion Kizeo). Ne modifie rien dans Kizeo.
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, FORM_NAME } = process.env
for (const [k, v] of Object.entries({ KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY })) if (!v) { console.log(`Variable manquante : ${k}`); process.exit(1) }
const COMPACT = process.env.COMPACT || process.env.FORM_NAME // avec un nom de formulaire demandé : journal compact
const base = 'https://www.kizeoforms.com/rest/v3'
const lr = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: KIZEO_USER, password: KIZEO_PASSWORD, company: KIZEO_COMPANY }) })
const lj = await lr.json().catch(() => ({}))
const token = lj?.data?.token
if (!token) { console.log('Connexion Kizeo refusée :', lr.status, JSON.stringify(lj).slice(0, 300)); process.exit(1) }
console.log('Connecté à Kizeo (API)')
const h = { Authorization: token }
const forms = (await (await fetch(`${base}/forms`, { headers: h })).json())?.forms || []
console.log(`${forms.length} formulaire(s) :`)
for (const f of forms) if (!COMPACT || /^(0\d|1|2|3|4)\s*-/.test(f.name)) console.log(`  ${f.id}  ${f.name}`)
const want = (FORM_NAME || '04 - Envoi CMR').toLowerCase()
const f = forms.find(x => String(x.name).toLowerCase().includes(want)) || forms.find(x => /envoi\s*cmr/i.test(x.name))
if (!f) { console.log(`Formulaire « ${FORM_NAME || '04 - Envoi CMR'} » introuvable`); process.exit(0) }
const def = (await (await fetch(`${base}/forms/${f.id}`, { headers: h })).json())?.form || {}
console.log(`\n=== Champs de « ${f.name} » (id ${f.id}) ===`)
const lab = it => (it && typeof it === 'object' ? (it.name ?? it.caption ?? it.label ?? JSON.stringify(it)) : it)
const items = v => { const it = v.items ?? v.choices; if (!it) return ''; const arr = Array.isArray(it) ? it : Object.values(it); return ' | choix : ' + arr.map(lab).slice(0, 40).join(' ; ') }
const fl = def.fields || {}
console.log('(clés du formulaire :', Object.keys(def).join(', '), ')')
const walk = (fields, d = 0) => { for (const [k, v] of Object.entries(fields || {})) {
  console.log(`${'  '.repeat(d)}- ${k} | ${v.type || ''} | « ${v.caption || ''} »${v.required ? ' | obligatoire' : ''}${items(v)}`)
  if (['reference', 'select', 'choice'].includes(v.type)) if (!COMPACT) console.log(`${'  '.repeat(d)}    brut : ${JSON.stringify(v).slice(0, 400)}`)
  if (v.fields) walk(v.fields, d + 1) } }
walk(Array.isArray(fl) ? Object.fromEntries(fl) : fl)
// 3 dernières réponses (pour voir des valeurs réelles) — champs seulement, sans photos
if (!COMPACT) {
const dr = await fetch(`${base}/forms/${f.id}/data/advanced`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ onlyFinished: true, order: [{ col: 'creation', type: 'DESC' }], limit: 3 }) })
const dj = await dr.json().catch(() => ({}))
console.log('\n=== 3 dernières réponses (structure brute, tronquée) ===')
console.log('statut', dr.status, '| clés :', Object.keys(dj || {}).join(', '))
for (const r of (dj?.data || []).slice(0, 3)) { console.log(JSON.stringify(r, (k, v) => (typeof v === 'string' && v.length > 60 ? v.slice(0, 60) + '…' : v)).slice(0, 1500)) }

}

// Liste externe utilisée par le champ « SR » (les champs Mail plateforme / MZ / RDS en dépendent)
const srList = COMPACT ? null : def.fields?.sr?.list_id
if (srList) {
  const lr2 = await fetch(`${base}/lists/${srList}`, { headers: h })
  const lj2 = await lr2.json().catch(() => ({}))
  const items = lj2?.list?.items || lj2?.items || []
  console.log(`\n=== Liste du champ SR (id ${srList}, statut ${lr2.status}, ${items.length} lignes) ===`)
  for (const it of items.slice(0, 80)) console.log(JSON.stringify(it).slice(0, 160))
}

// Cinq déclarations les plus récentes de TA830 : valeurs réellement saisies (sans photos)
{
  const r0 = await fetch(`${base}/forms/${f.id}/data/advanced`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ onlyFinished: true, limit: 1 }) })
  const total = Number((await r0.json().catch(() => ({})))?.recordsTotal || 0)
  const r1 = await fetch(`${base}/forms/${f.id}/data/advanced`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ onlyFinished: true, limit: Math.min(total || 3000, 20000) }) })
  const all = (await r1.json().catch(() => ({})))?.data || []
  all.sort((a, b) => String(b._create_time).localeCompare(String(a._create_time)))
  const mine = all.filter(x => JSON.stringify(x).includes('TA830'))
  console.log(`\n=== 5 dernières déclarations TA830 (sur ${all.length} lues, total ${total}) ===`)
  for (const x of mine.slice(0, 5)) {
    const o = { _create_time: x._create_time, _answer_time: x._answer_time, _user_name: x._user_name }
    for (const [k, v] of Object.entries(x)) if (!k.startsWith('_')) o[k] = typeof v === 'string' && v.length > 70 ? v.slice(0, 70) + '…' : v
    console.log(JSON.stringify(o))
  }
}

// Envois automatiques configurés sur le formulaire (mails à l'enregistrement) : pour savoir si un essai préviendrait quelqu'un
console.log('\n=== Mails / exports automatiques du formulaire ===')
console.log('emails :', JSON.stringify(def.emails || []).slice(0, 1500))
console.log('exports :', JSON.stringify(def.exports || []).slice(0, 600))
console.log('droits utilisateur :', JSON.stringify(def.currentUserRights || {}).slice(0, 400))
