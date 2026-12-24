// Alerte mail si un import de PDF est incomplet (tournées sans tous leurs colis, import bloqué).
// Lecture seule + 1 mail maximum par anomalie (table alert_log). Destinataire : ALERT_EMAIL (défaut maxime@doneo.co).
// Appelée par pg_cron toutes les 15 min (job alerte-import-pdf) et par l'application juste après un import.
// Détection : fonction SQL public.controle_import_pdf() (colis enregistrés < colis lus dans le PDF, import resté en cours > 15 min).
// Déployée sans vérification JWT : elle ne fait que lire et n'envoie qu'un mail par anomalie.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const fr = (d: string) => d.split('-').reverse().join('/')
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, (Deno.env.get('SB_SECRET_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))!)
    const { data, error } = await admin.rpc('controle_import_pdf')
    if (error) throw new Error(error.message)
    const rows = (data || []) as { kind: string; jour: string; detail: string }[]
    if (!rows.length) return json({ anomalies: 0, sent: false })
    const key = 'import|' + rows.map((r) => `${r.kind}:${r.jour}:${r.detail}`).join('|')
    const { data: deja } = await admin.from('alert_log').select('key').eq('key', key).maybeSingle()
    if (deja) return json({ anomalies: rows.length, sent: false, note: 'déjà signalé' })
    const to = (Deno.env.get('ALERT_EMAIL') || 'maxime@doneo.co').split(',').map((s) => s.trim()).filter(Boolean)
    const jours = [...new Set(rows.map((r) => fr(r.jour)))].join(', ')
    const html = `<p>Import de PDF incomplet détecté (${esc(jours)}) :</p><ul>${rows.map((r) => `<li><b>${fr(r.jour)}</b> – ${esc(r.detail)}</li>`).join('')}</ul><p>À faire : réimporter le PDF concerné dans « Importer un PDF » (sans risque, les données existantes ne sont pas dupliquées).</p>`
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `Superflash <${Deno.env.get('FROM_EMAIL') || 'onboarding@resend.dev'}>`, to, subject: `ALERTE IMPORT PDF / ${jours} (${rows.length} anomalie(s))`, html }),
    })
    if (!res.ok) throw new Error('Envoi du mail refusé : ' + (await res.text()).slice(0, 200))
    await admin.from('alert_log').insert({ key })
    return json({ anomalies: rows.length, sent: true })
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500)
  }
})
