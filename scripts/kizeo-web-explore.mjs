// Repérage du site web Kizeo (LECTURE SEULE : aucune saisie dans le formulaire, rien n'est envoyé).
// Env : KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY (déjà dans .env). Sortie : texte des pages + captures dans ./kizeo-shots/
import { chromium } from 'playwright'
import fs from 'node:fs'
const { KIZEO_USER, KIZEO_PASSWORD, KIZEO_COMPANY } = process.env
if (!KIZEO_USER || !KIZEO_PASSWORD || !KIZEO_COMPANY) { console.log('KIZEO_USER / KIZEO_PASSWORD manquants'); process.exit(1) }
fs.mkdirSync('kizeo-shots', { recursive: true })
const b = await chromium.launch(); const page = await (await b.newContext({ viewport: { width: 1400, height: 1000 }, locale: 'fr-FR' })).newPage()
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
  // Étape 3 : fermer les pop-ups, ouvrir « Données », repérer le formulaire et un éventuel bouton de saisie (aucun clic de saisie)
  for (const t of ['Ok', 'Me le rappeler plus tard']) await page.getByRole('button', { name: t }).first().click({ timeout: 2000 }).catch(() => {})
  await page.evaluate(() => { const a = [...document.querySelectorAll('a')].find(x => /^Données$/.test(x.innerText.trim())); if (a) a.click() }); await sleep(7000); await shot('3-donnees'); await dump('Données')
  console.log('\nTexte visible :', (await page.innerText('body').catch(() => '')).replace(/\s+/g, ' ').slice(0, 1800))
  for (const u of ['https://forms.kizeo.com/data', 'https://forms.kizeo.com/forms']) { await page.goto(u, { waitUntil: 'domcontentloaded' }).catch(() => {}); await sleep(4000); console.log('\\n>>', u, '->', page.url(), '|', (await page.innerText('body').catch(() => '')).replace(/\\s+/g, ' ').slice(0, 600)) }
  const link = page.getByText(/Envoi CMR/i).first()
  if (await link.count()) { await link.click().catch(() => {}); await sleep(5000); await shot('4-formulaire'); await dump('Formulaire Envoi CMR'); console.log('\nTexte visible :', (await page.innerText('body').catch(() => '')).replace(/\s+/g, ' ').slice(0, 1800)) } else console.log('Formulaire « Envoi CMR » non trouvé dans la page Données')
} catch (e) { console.log('ERREUR', e.message); await shot('erreur') }
await b.close()
