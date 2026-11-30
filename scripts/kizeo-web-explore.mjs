// Repérage du site web Kizeo (LECTURE SEULE : aucune saisie dans le formulaire, rien n'est envoyé).
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY (déjà dans .env). Sortie : texte des pages + captures dans ./kizeo-shots/
import { chromium } from 'playwright'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY } = process.env
if (!KIZEO_USER || !KIZEO_PASSWORD) { console.log('KIZEO_USER / KIZEO_PASSWORD manquants'); process.exit(1) }
fs.mkdirSync('kizeo-shots', { recursive: true })
const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'fr-FR' })).newPage()
const sleep = ms => new Promise(r => setTimeout(r, ms))
const shot = async n => { await page.screenshot({ path: `kizeo-shots/${n}.png` }).catch(() => {}) }
const dump = async t => {
  console.log(`\n##### ${t} | ${page.url()}`)
  const inputs = await page.evaluate(() => [...document.querySelectorAll('input,select,textarea,button,a')].filter(e => e.offsetParent).slice(0, 60).map(e => `${e.tagName.toLowerCase()} id=${e.id} name=${e.name || ''} type=${e.type || ''} txt=${(e.innerText || e.value || e.placeholder || '').trim().slice(0, 50)}`))
  console.log(inputs.join('\n'))
}
try {
  await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(3000); await shot('1-accueil'); await dump('accueil')
  const f = async (re, v) => { const l = page.locator('input:visible').filter({ has: page.locator('xpath=.') }); const all = await page.locator('input:visible').all()
    for (const i of all) { const a = ((await i.getAttribute('name')) || '') + ((await i.getAttribute('id')) || '') + ((await i.getAttribute('placeholder')) || ''); if (re.test(a)) { await i.fill(v); return true } } return false }
  console.log('société', await f(/company|societe|soci/i, KIZEO_COMPANY || ''), 'user', await f(/user|login|ident|mail/i, KIZEO_USER), 'mdp', await f(/pass|mdp/i, KIZEO_PASSWORD))
  await page.keyboard.press('Enter'); await sleep(6000); await shot('2-apres-connexion'); await dump('après connexion')
  console.log('\nTexte visible :', (await page.innerText('body').catch(() => '')).replace(/\s+/g, ' ').slice(0, 1500))
} catch (e) { console.log('ERREUR', e.message); await shot('erreur') }
await b.close()
