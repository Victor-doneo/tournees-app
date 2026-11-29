// Diagnostic Kizeo (lecture seule) : liste les formulaires et affiche les champs de « 04 - Envoi CMR ».
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY (ceux de la page de connexion Kizeo). Ne modifie rien dans Kizeo.
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY, FORM_NAME } = process.env
for (const [k, v] of Object.entries({ KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY })) if (!v) { console.log(`Variable manquante : ${k}`); process.exit(1) }
const base = 'https://www.kizeoforms.com/rest/v3'
const lr = await fetch(`${base}/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: KIZEO_USER, password: KIZEO_PASSWORD, company: KIZEO_COMPANY }) })
const lj = await lr.json().catch(() => ({}))
const token = lj?.data?.token
if (!token) { console.log('Connexion Kizeo refusée :', lr.status, JSON.stringify(lj).slice(0, 300)); process.exit(1) }
console.log('Connecté à Kizeo (API)')
const h = { Authorization: token }
const forms = (await (await fetch(`${base}/forms`, { headers: h })).json())?.forms || []
console.log(`${forms.length} formulaire(s) :`)
for (const f of forms) console.log(`  ${f.id}  ${f.name}`)
const want = (FORM_NAME || '04 - Envoi CMR').toLowerCase()
const f = forms.find(x => String(x.name).toLowerCase().includes(want)) || forms.find(x => /envoi\s*cmr/i.test(x.name))
if (!f) { console.log(`Formulaire « ${FORM_NAME || '04 - Envoi CMR'} » introuvable`); process.exit(0) }
const def = (await (await fetch(`${base}/forms/${f.id}`, { headers: h })).json())?.form || {}
console.log(`\n=== Champs de « ${f.name} » (id ${f.id}) ===`)
const walk = (fields, d = 0) => { for (const [k, v] of Object.entries(fields || {})) {
  console.log(`${'  '.repeat(d)}- ${k} | ${v.type || ''} | « ${v.caption || ''} »${v.required ? ' | obligatoire' : ''}${v.items ? ' | choix : ' + (Array.isArray(v.items) ? v.items.map(i => i.name || i).join(', ') : Object.keys(v.items).join(', ')) : ''}`)
  if (v.fields) walk(v.fields, d + 1) } }
const fl = def.fields || def.pages?.flatMap(p => Object.entries(p.fields || {})) || {}
walk(Array.isArray(fl) ? Object.fromEntries(fl) : fl)
// 3 dernières réponses (pour voir des valeurs réelles) — champs seulement, sans photos
const dr = await fetch(`${base}/forms/${f.id}/data/advanced`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ onlyFinished: true, order: [{ col: 'creation', type: 'DESC' }], limit: 3 }) })
const dj = await dr.json().catch(() => ({}))
console.log('\n=== 3 dernières réponses ===')
for (const r of (dj?.data || []).slice(0, 3)) { const o = {}; for (const [k, v] of Object.entries(r.fields || {})) { const val = v?.value; o[k] = typeof val === 'string' && val.length > 80 ? val.slice(0, 80) + '…' : val }; console.log(JSON.stringify(o)) }
