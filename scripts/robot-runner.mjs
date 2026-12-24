// Exécute les tâches demandées dans la table robot_jobs (liste fixe, aucune commande libre).
// Lancé chaque minute par cron (run-jobs.sh). Env : SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (+ identifiants REFLEX / Urbantz du .env)
import { createClient } from '@supabase/supabase-js'
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.log('Secrets Supabase manquants'); process.exit(0) }
const sb = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

// Tâches autorisées : script(s) à lancer, dans l'ordre. DATE_LIV : format jj/mm/aa pour REFLEX (chargements), aaaa-mm-jj pour les contrôles.
const SCRIPTS = { chargements: 'reflex-chargements.mjs', urbantz_prep: 'urbantz-prep-controle.mjs', reflex_prep: 'reflex-prep-controle.mjs', kizeo_explore: 'kizeo-explore.mjs', groupage_explore: 'reflex-groupage-explore.mjs', kizeo_web_explore: 'kizeo-web-explore.mjs', kizeo_att_essai: 'kizeo-att.mjs', kizeo_att: 'kizeo-att.mjs', groupages_lecture: 'reflex-groupages.mjs', kizeo_att_colis: 'kizeo-att-colis.mjs', urbantz_reprises_diag: 'urbantz-reprises-diag.mjs' }
const JOBS = { chargements: ['chargements'], urbantz_prep: ['urbantz_prep'], reflex_prep: ['reflex_prep'], prep_full: ['chargements', 'urbantz_prep', 'reflex_prep'], prep_light: ['chargements', 'urbantz_prep', 'reflex_prep'], kizeo_explore: ['kizeo_explore'], groupage_explore: ['groupage_explore'], kizeo_web_explore: ['kizeo_web_explore'], kizeo_att_essai: ['kizeo_att_essai'], kizeo_att: ['groupages_lecture', 'kizeo_att'], kizeo_att_colis: ['kizeo_att_colis'], urbantz_reprises_diag: ['urbantz_reprises_diag'], groupages_lecture: ['groupages_lecture'] }
const frDate = j => { const [y, m, d] = j.split('-'); return `${d}/${m}/${y.slice(2)}` }

const { data: pend, error } = await sb.from('robot_jobs').select('*').eq('status', 'pending').order('created_at').limit(20)
if (error) { console.log('Lecture impossible :', error.message); process.exit(0) }
// Type de tâche inconnu de cette version du runner : on le laisse « pending » (une version plus récente le traitera) et on passe à la suivante
const job = (pend || []).find(j => Array.isArray(JOBS[j.job]))
if (!job) process.exit(0)
// Réservation : un seul exécutant (la mise à jour ne réussit que si la tâche est encore « pending »)
const { data: got } = await sb.from('robot_jobs').update({ status: 'running', started_at: new Date().toISOString(), log: 'Démarrage…' }).eq('id', job.id).eq('status', 'pending').select()
if (!got?.length) process.exit(0)

let log = ''
const push = async (txt, force) => {
  log += txt
  if (log.length > 60000) log = log.slice(-60000)
  if (force || Date.now() - (push.t || 0) > 15000) { push.t = Date.now(); await sb.from('robot_jobs').update({ log: log.slice(-8000) }).eq('id', job.id) }
}
const download = async f => {
  const r = await fetch(`https://api.github.com/repos/Victor-doneo/tournees-app/contents/scripts/${f}?ref=main`, { headers: { Accept: 'application/vnd.github.raw' } })
  if (!r.ok) throw new Error(`téléchargement de ${f} impossible (${r.status})`)
  writeFileSync(f, await r.text())
}
const run = (script, env) => new Promise(resolve => {
  const p = spawn('node', [script], { env: { ...process.env, ...env } })
  const to = setTimeout(() => { p.kill('SIGKILL'); push('\n[délai de 90 min dépassé : arrêt]\n') }, 90 * 60 * 1000)
  p.stdout.on('data', d => push(String(d))); p.stderr.on('data', d => push(String(d)))
  p.on('close', code => { clearTimeout(to); resolve(code) })
})

let ok = true
try {
  for (const step of JOBS[job.job]) {
    const f = SCRIPTS[step]
    await download(f)
    await push(`\n=== ${step} (${job.jour}) ===\n`, true)
    const envStep = { DATE_LIV: step === 'chargements' ? frDate(job.jour) : job.jour, ...(step === 'kizeo_explore' ? { FORM_NAME: '02 - Colis sans', COMPACT: '1' } : {}), ...(step === 'kizeo_att_colis' && job.jour === '2000-01-01' ? { MODE: 'explore' } : {}), ...(step === 'kizeo_att_essai' ? { FORCE: '1', DATE_TEST: job.jour, KIZEO_ATT_ESSAI: '1' } : {}), ...(step === 'kizeo_web_explore' ? { FORM_ID: '1036271' } : {}), ...(step === 'groupage_explore' ? { GROUPAGE: '230803', JOURS: '7' } : {}) }
    let code = await run(f, envStep)
    if (code !== 0) { await push(`\n[${step} : échec (code ${code}), nouvelle tentative dans 90 s]\n`, true); await new Promise(r => setTimeout(r, 90000)); await push(`\n=== ${step} (${job.jour}) — 2e tentative ===\n`, true); code = await run(f, envStep) }
    if (code !== 0) { ok = false; await push(`\n[${step} : échec, code ${code}]\n`); break }
    // Le robot chargements s'arrête sans rien enregistrer en cas de problème (code 1) ; sinon on enchaîne
  }
} catch (e) { ok = false; await push(`\n[erreur : ${e.message}]\n`) }
await sb.from('robot_jobs').update({ status: ok ? 'done' : 'error', finished_at: new Date().toISOString(), log: log.slice(-8000) }).eq('id', job.id)
