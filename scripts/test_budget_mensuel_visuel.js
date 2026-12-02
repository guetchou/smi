'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require('playwright');
const { calculerPrevision } = require('../backend/services/budget-mensuel');

async function main() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'smi-budget-visuel-'));
  const html = fs.readFileSync('frontend/dashboard.html', 'utf8');
  const slice = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
  const form = slice('<section id="budget-mensuel"', '</section>') + '</section>';
  const script = slice('function budgetMensuelLigne', 'async function loadBudget()') +
    slice('async function budgetDecisionParapheur', 'async function openParapheurDetail(id)');
  const browser = await chromium.launch({ executablePath: process.env.SMI_CHROMIUM, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ locale: "fr-FR", viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const devtools = await page.context().newCDPSession(page);
    const capture = async name => {
      const { data } = await devtools.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(data, 'base64'));
    };
    let dossier = null;
    await page.exposeFunction('budgetApi', async (url, options = {}) => {
      if (url.endsWith("/realise")) return { ok: true, data: { encaissements: 0, decaissements: 0, mouvements: [] } };
      const value = JSON.parse(options.body || '{}');
      if (options.method === 'PUT') {
        dossier = { id: 1, preparateur_id: 1, statut: 'brouillon', revision: 1,
          donnees: value, calcul: calculerPrevision({ periode: '2026-11', ...value }) };
      } else if (url.endsWith('/soumettre')) {
        Object.assign(dossier, { statut: 'soumis', parapheur_id: 25, revision: 2 });
      } else if (url.endsWith('/decision')) {
        dossier.statut = value.decision;
      }
      return { ok: true, data: dossier };
    });
    await page.setContent('<main>' + form + '<div id="pdd-content"></div></main>');
    await page.addStyleTag({ content: fs.readFileSync('frontend/tailwind.css', 'utf8') });
    const styles = [...html.matchAll(/<style[^>]*>([^]*?)<\/style>/gi)].map(match => match[1]);
    await page.addStyleTag({ content: styles.join("\n") });
    await page.addScriptTag({ content: `
      let currentUser = { id: 1, role: 'assistante_direction' };
      const hasRole = (...roles) => roles.includes(currentUser.role);
      const api = (...args) => budgetApi(...args);
      const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
      const fmt = n => new Intl.NumberFormat('fr-FR').format(n) + ' XAF';
      const showToast = () => {};
      const showConfirm = async () => true;
      const refreshParapheurFile = async () => {};
      const updateParapheurNavBadge = async () => {};
      const withLock = async (key, fn) => fn();
      const openParapheurDetail = async () => {
        document.getElementById('pdd-content').innerHTML =
          await budgetDetailParapheur({id:25,type:'prevision_mensuelle',titre:'Prévision budgétaire 2026-11'});
      };
      ` + script });
    await page.evaluate(() => chargerBudgetMensuel());
    await page.locator('#budget-mensuel-periode').fill('2026-11');
    await page.getByText('Aucune fiche pour ce mois').waitFor();
    await capture('01-avant-saisie');
    await page.getByRole('button', { name: 'Ajouter une ligne' }).click();
    await page.getByLabel('Libellé').fill('Internet du bureau');
    await page.getByLabel('Échéance').fill('2026-11-20');
    await page.getByLabel('Quantité').fill('2');
    await page.getByLabel('Prix unitaire XAF').fill('60100');
    await page.getByLabel('Solde d’ouverture XAF').fill('300000');
    await capture('02-ligne-saisie');
    await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
    await page.getByText(/120.200 XAF/).waitFor();
    assert.equal(dossier.calcul.soldeProjete, 179800);
    await capture('03-brouillon');
    await page.getByRole('button', { name: 'Transmettre au DG' }).click();
    await page.getByText('Soumis à la direction').waitFor();
    await capture('04-soumis');
    await page.evaluate(async () => {
      currentUser = { id: 2, role: 'dg' };
      document.getElementById('budget-mensuel').hidden = true;
      await openParapheurDetail();
    });
    await page.getByRole('button', { name: 'Approuver la prévision' }).waitFor();
    assert.match(await page.locator('#pdd-content').innerText(), /Internet du bureau/);
    await capture('05-revue-dg');
    await page.getByRole('button', { name: 'Approuver la prévision' }).click();
    await page.getByRole('button', { name: 'Approuver la prévision' }).waitFor({ state: 'detached' });
    assert.equal(dossier.statut, 'approuve');
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture('06-approuve-mobile');
    assert.deepEqual(errors, []);
    console.log(out);
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
