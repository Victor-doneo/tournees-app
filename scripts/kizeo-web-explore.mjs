// Repérage du site web Kizeo (LECTURE SEULE : aucune saisie dans le formulaire, rien n'est envoyé).
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY (déjà dans .env). Sortie : texte des pages + captures dans ./kizeo-shots/
import { chromium } from 'playwright'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY } = process.env
if (!KIZEO_USER || !KIZEO_PASSWORD || !KIZEO_COMPANY) { console.log('KIZEO_USER / KIZEO_PASSWORD manquants'); process.exit(1) }
fs.mkdirSync('kizeo-shots', { recursive: true })
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'fr-FR' }); let page = await ctx.newPage()
const sleep = ms => new Promise(r => setTimeout(r, ms))
const shot = async n => { await page.screenshot({ path: `kizeo-shots/${n}.png` }).catch(() => {}) }
const dump = async t => {
  console.log(`\n##### ${t} | ${page.url()}`)
  const inputs = await page.evaluate(() => [...document.querySelectorAll('input,select,textarea,button,a')].filter(e => e.offsetParent).slice(0, 60).map(e => `${e.tagName.toLowerCase()} id=${e.id} name=${e.name || ''} type=${e.type || ''} href=${e.getAttribute('href') || ''} txt=${(e.innerText || e.value || e.placeholder || '').trim().slice(0, 50)}`))
  console.log(inputs.join('\n'))
}
try {
  await page.goto('https://www.kizeoforms.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(3000); await shot('1-accueil'); await dump('accueil')
  // Connexion en 2 étapes : code entreprise > Continuer, puis identifiant / mot de passe
  await page.fill('#code_ent', KIZEO_COMPANY || ''); await page.click('#connectButton'); await sleep(5000); await shot('1b-etape2'); await dump('étape 2 (identifiants)')
  const f = async (re, v) => { for (const i of await page.locator('input:visible').all()) { const a = ((await i.getAttribute('name')) || '') + ((await i.getAttribute('id')) || '') + ((await i.getAttribute('type')) || '') + ((await i.getAttribute('placeholder')) || ''); if (re.test(a)) { await i.fill(v); return true } } return false }
  console.log('mdp', await f(/pass|mdp/i, KIZEO_PASSWORD), 'user', await f(/user|login|ident|mail|email/i, KIZEO_USER))
  await page.keyboard.press('Enter'); await sleep(6000); await shot('2-apres-connexion'); await dump('après connexion')
  // Étape 3 : le formulaire « 04 - Envoi CMR » (id 884501) est une web-app que l'on ouvre directement. RIEN n'est rempli ni envoyé.
  await page.goto(`https://forms.kizeo.com/webapp/webapp/index.php?lang=fr&formId=${process.env.FORM_ID || 884501}&planningStart=&planningEnd=&draftEnabled=false#new`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await sleep(10000)
  await shot('9-webapp'); console.log('URL :', page.url(), '| titre :', await page.title().catch(() => ''))
  const champs = await page.evaluate(() => [...document.querySelectorAll('input,textarea,select,[role=combobox],[contenteditable=true],button')].filter(e => e.offsetParent || e.type === 'file').map(e => { const lab = e.closest('[class*=field],[class*=question],.form-group,li,div')?.innerText?.trim().replace(/\s+/g, ' ').slice(0, 70) || ''; return `${e.tagName.toLowerCase()}#${e.id} type=${e.type || ''} name=${e.name || ''} class=${(e.className || '').toString().slice(0, 40)} ph=${e.placeholder || ''} | ${lab}` }))
  console.log('\nCHAMPS DU FORMULAIRE (' + champs.length + ') :'); console.log(champs.join('\n'))
console.log('\nTexte du formulaire :', (await page.innerText('body').catch(() => '')).replace(/\s+/g, ' ').slice(0, 3000))
} catch (e) { console.log('ERREUR', e.message); await shot('erreur') }
await b.close()
