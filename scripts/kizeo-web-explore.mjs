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
  // Étape 3 : page de saisie ; ouverture de la liste déroulante des formulaires puis du formulaire « 04 - Envoi CMR ». RIEN n'est rempli ni envoyé ; les brouillons ne sont pas touchés.
  await page.evaluate(() => { for (const b of document.querySelectorAll('button')) if (/^(Ok|Me le rappeler plus tard)$/.test(b.innerText.trim())) b.click() }); await sleep(1500)
  await page.goto('https://forms.kizeo.com/data/create', { waitUntil: 'domcontentloaded' }); await sleep(5000)
  const vis = async t => { const l = await page.evaluate(() => [...document.querySelectorAll('a,button,li,input,select,textarea,[role=combobox],[role=option],[role=listbox],span,div,label')].filter(e => e.offsetParent && (e.children.length === 0 || /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName)) && ((e.innerText || e.value || e.placeholder || e.id || '').trim().length < 70)).map(e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.getAttribute('role') ? '[' + e.getAttribute('role') + ']' : ''}${e.type && e.tagName === 'INPUT' ? '(' + e.type + ')' : ''}:${(e.innerText || e.value || e.placeholder || '').trim()}${e.getAttribute('aria-label') ? ' aria=' + e.getAttribute('aria-label') : ''}`)); console.log(`\n--- ${t} (${l.length}) | ${page.url()} ---\n` + [...new Set(l)].slice(0, 120).join('\n')) }
  await vis('page de saisie')
  // ouvre la liste déroulante (premier champ de sélection visible)
  const dd = page.locator('[role=combobox], select, input[placeholder], .select, [class*=select]').first()
  console.log('liste déroulante trouvée :', await dd.count()); await dd.click({ timeout: 4000 }).catch(e => console.log('clic liste impossible', e.message)); await sleep(2500)
  await vis('liste ouverte'); await shot('5-liste')
  const opt = page.locator('div,li,span').filter({ hasText: /^\s*04 - Envoi CMR\s*$/ }).last()
  console.log('option 04 trouvée :', await opt.count())
  await opt.click({ timeout: 5000 }).catch(e => console.log('clic option impossible', e.message)); await sleep(7000)
  await vis('après clic sur 04 - Envoi CMR'); await shot('6-formulaire')
  // Après sélection du formulaire, un bouton « Saisir des données » ouvre la saisie (le menu du haut est un <div>, le bouton est un <button>)
  const bSaisir = page.locator('button:has-text("Saisir des données"), [role=button]:has-text("Saisir des données")').last()
  console.log('bouton « Saisir des données » :', await bSaisir.count())
  if (await bSaisir.count()) { await bSaisir.click({ timeout: 5000 }).catch(e => console.log('clic bouton impossible', e.message)); await sleep(8000); await vis('après clic sur le bouton Saisir des données'); await shot('7b-saisie') }
  const formOuvert = async () => /Date de R|Photo CMR|N° de Tourn/i.test(await page.innerText('body').catch(() => ''))
  // Boutons visibles : libellé, aria, titre, icône (RIEN n'est cliqué ici)
  const btns = await page.evaluate(() => [...document.querySelectorAll('button,[role=button],a.v-btn')].filter(e => e.offsetParent).map((e, i) => ({ i, txt: (e.innerText || '').trim().slice(0, 40), aria: e.getAttribute('aria-label') || '', title: e.getAttribute('title') || '', cls: (e.className || '').toString().slice(0, 80), icon: (e.querySelector('i,svg,span[class*=mdi]')?.className?.baseVal ?? e.querySelector('i,svg,span[class*=mdi]')?.className ?? '').toString().slice(0, 60) })))
  console.log('\nBoutons visibles :'); for (const x of btns) console.log(JSON.stringify(x))
  if (await formOuvert()) console.log('\n>>> FORMULAIRE OUVERT')
  else {
    const ok = /add|plus|open|play|arrow|forward|chevron|create|nouve|new|start|next|right|check-circle/i, ko = /delete|trash|close|clear|send|save|valid|envoyer|enregistr|suppr|feedback|cancel/i
    const cand = btns.filter(x => { const t = `${x.txt} ${x.aria} ${x.title} ${x.icon} ${x.cls}`; return ok.test(t) && !ko.test(t) })
    console.log('\nBoutons candidats :', JSON.stringify(cand))
    if (cand.length === 1) { await page.locator('button,[role=button],a.v-btn').filter({ has: page.locator(':scope') }).evaluateAll((els, i) => { const v = els.filter(e => e.offsetParent); v[i] && v[i].click() }, cand[0].i).catch(e => console.log('clic impossible', e.message)); await sleep(7000); await vis('après clic sur le bouton candidat'); await shot('8-apres-bouton'); console.log((await formOuvert()) ? '\n>>> FORMULAIRE OUVERT' : '\n>>> formulaire toujours fermé') }
    else console.log('\n>>> pas de bouton candidat unique : aucun clic effectué')
  }
  if (await formOuvert()) {
    const champs = await page.evaluate(() => [...document.querySelectorAll('input,textarea,select,[role=combobox],[contenteditable=true]')].filter(e => e.offsetParent || e.type === 'file').map(e => `${e.tagName.toLowerCase()}#${e.id} type=${e.type || ''} name=${e.name || ''} ph=${e.placeholder || ''} aria=${e.getAttribute('aria-label') || ''}`))
    console.log('\nCHAMPS DU FORMULAIRE :'); console.log(champs.join('\n'))
    console.log('\nTexte du formulaire :', (await page.innerText('body').catch(() => '')).replace(/\s+/g, ' ').slice(0, 2500))
  }
} catch (e) { console.log('ERREUR', e.message); await shot('erreur') }
await b.close()
