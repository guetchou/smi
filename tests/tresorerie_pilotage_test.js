'use strict';
/*
 * Garde — Position de trésorerie (PRD-tresorerie-pilotage-20261202).
 *
 * Ce que l'écran affirme doit être vrai :
 *  - les virements internes ne gonflent ni les encaissements ni les
 *    décaissements, mais déplacent bien les soldes ;
 *  - le pont de trésorerie retombe sur le solde de clôture, et tout écart
 *    est montré au lieu d'être absorbé ;
 *  - le périmètre de caisse d'un caissier s'applique aux flux et aux comptes ;
 *  - la route est en lecture seule et ne livre le prévisionnel qu'aux rôles
 *    qui lisent les budgets ;
 *  - le module d'écran échappe tout libellé venu de la base.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const t = require('../backend/services/tresorerie-pilotage');

const racine = path.join(__dirname, '..');

/* ── Tranches ── */
const mois = t.tranches('mois', '2026-12-02').tranches;
assert.strictEqual(mois.length, 12);
assert.deepStrictEqual([mois[11].debut, mois[11].fin, mois[11].en_cours], ['2026-12-01', '2026-12-02', true]);
assert.strictEqual(mois[0].debut, '2026-01-01');
const sem = t.tranches('semaine', '2026-12-02').tranches;
assert.deepStrictEqual([sem[7].debut, sem[7].libelle], ['2026-11-30', 'S49'], 'semaine ISO commençant le lundi');
assert.strictEqual(t.tranches('inconnue', '2026-12-02').periode, 'mois', 'période inconnue : repli sur le mois');
assert.strictEqual(t.tranches('exercice', '2026-12-02').tranches[2].libelle, '2026*');

/* ── Calcul ── */
const positions = [
  { id: 1, libelle: 'Caisse', solde_initial: 1000 },
  { id: 2, libelle: 'Banque BCH', solde_initial: 5000 },
];
const lignes = [
  { date: '2026-11-20', type_op: 'encaissement', position_id: 2, position_source_id: null, montant: 2000, nb: 1 },
  { date: '2026-12-01', type_op: 'decaissement', position_id: 1, position_source_id: null, montant: 300, nb: 1 },
  { date: '2026-12-02', type_op: 'virement', position_id: 1, position_source_id: 2, montant: 500, nb: 1 },
  { date: '2026-12-02', type_op: 'encaissement', position_id: 1, position_source_id: null, montant: 150, nb: 2 },
  { date: '2026-12-02', type_op: 'decaissement', position_id: 2, position_source_id: null, montant: 40, nb: 1 },
];
const categories = [
  { type_op: 'encaissement', libelle: 'Prestations', total: 150 },
  { type_op: 'decaissement', libelle: 'Fournitures', total: 300 },
  { type_op: 'decaissement', libelle: 'Télécoms', total: 40 },
];
const r = t.construire({ periode: 'mois', aujourdHui: '2026-12-02', positions, lignes, categories, clients: [{ libelle: '<b>X</b>', total: 150 }], controles: { non_comptabilisees: 3, sans_piece: 1 }, prevuMensuel: null, visibles: null });

assert.deepStrictEqual(r.serie[11], { libelle: 'déc.', debut: '2026-12-01', fin: '2026-12-02', en_cours: true, encaissements: 150, decaissements: 340 }, 'virement interne neutralisé dans les flux');
assert.strictEqual(r.serie[10].encaissements, 2000);
assert.deepStrictEqual(r.jour, { encaissements: 150, decaissements: 40, nb_encaissements: 2, nb_decaissements: 1, flux_net: 110 });
assert.strictEqual(r.pont.ouverture, 8000);
assert.strictEqual(r.pont.cloture, 7810);
assert.strictEqual(r.pont.ecart, undefined, 'le pont retombe sur la clôture : pas d écart');
const caisse = r.soldes_mensuels.comptes.find(c => c.id === 1);
const banque = r.soldes_mensuels.comptes.find(c => c.id === 2);
assert.strictEqual(caisse.soldes[11], 1000 - 300 + 500 + 150, 'le virement crédite la caisse');
assert.strictEqual(banque.soldes[11], 5000 + 2000 - 500 - 40, 'et débite la banque');
assert.strictEqual(banque.soldes[10], 7000, 'solde de fin novembre');
assert.strictEqual(r.previsionnel_disponible, false);
assert.strictEqual(r.controles.non_comptabilisees, 3);

/* Périmètre : un caissier limité à la caisse ne voit ni la banque ni le
   virement venu d'elle ; l'écart du pont le dit au lieu de le cacher. */
const c = t.construire({ periode: 'mois', aujourdHui: '2026-12-02', positions, lignes, categories: [categories[0], categories[1]], clients: [], controles: {}, prevuMensuel: null, visibles: [1] });
assert.deepStrictEqual(c.soldes_mensuels.comptes.map(x => x.id), [1]);
assert.strictEqual(c.serie[11].decaissements, 300, 'les décaissements de la banque restent hors périmètre');
assert.strictEqual(c.jour.encaissements, 150);
assert.strictEqual(c.pont.ecart, 500, 'le virement entrant depuis un compte invisible apparaît comme écart');

/* Prévisionnel au prorata des jours, tranche en cours comptée en entier. */
const prev = new Map([['2026-12', 3100], ['2026-11', 3000]]);
const pr = t.construire({ periode: 'mois', aujourdHui: '2026-12-02', positions, lignes, categories, clients: [], controles: {}, prevuMensuel: prev, visibles: null });
assert.strictEqual(pr.previsionnel_disponible, true);
assert.strictEqual(pr.serie[11].previsionnel, 3100);
assert.strictEqual(pr.serie[10].previsionnel, 3000);
const prj = t.construire({ periode: 'jour', aujourdHui: '2026-12-02', positions, lignes, categories, clients: [], controles: {}, prevuMensuel: prev, visibles: null });
assert.strictEqual(prj.serie[7].previsionnel, 100);

/* Regroupement : quatre natures plus « Autres ». */
const g = t.regrouper([1, 2, 3, 4, 5, 6].map(i => ({ libelle: 'N' + i, total: i * 10 })), 4, 'Autres');
assert.deepStrictEqual(g.map(x => x.libelle), ['N6', 'N5', 'N4', 'N3', 'Autres']);
assert.strictEqual(g[4].montant, 30);
assert.strictEqual(t.regrouper([{ libelle: null, total: 5 }], 4, 'A')[0].libelle, 'Non affecté');

/* ── Route ── */
const route = fs.readFileSync(path.join(racine, 'backend/routes/operations.js'), 'utf8');
const bloc = route.slice(route.indexOf("router.get('/pilotage'"), route.indexOf("router.get('/next-ref'"));
assert(bloc.includes('assignedCashboxIds(req.user'), 'la route applique le périmètre de caisse');
assert(/avecPrevisionnel: hasRole\(req\.user, 'admin', 'finance', 'dg'\)/.test(bloc), 'prévisionnel réservé aux rôles budget');
const service = fs.readFileSync(path.join(racine, 'backend/services/tresorerie-pilotage.js'), 'utf8');
assert(!/\b(INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP)\b/.test(service.replace(/\/\*[\s\S]*?\*\//g, '')), 'le service ne fait que lire');
assert(/statut = 'valide'/.test(service), 'seules les opérations validées comptent');

/* ── Écran ── */
const ecran = require('../frontend/js/pages/tresorerie-pilotage');
assert(!ecran.barresClients([{ libelle: '<img src=x onerror=alert(1)>', montant: 10 }]).includes('<img'), 'libellé client échappé');
assert(!ecran.legendeRepartition([{ libelle: '<script>', montant: 1 }]).includes('<script>'), 'libellé de nature échappé');
assert.deepStrictEqual(ecran.echelle(9.4), { max: 10, pas: 2 });
assert.deepStrictEqual(ecran.echelle(0), { max: 1, pas: 0.2 });
assert.strictEqual(ecran.unite(18640500).diviseur, 1e6);
assert.strictEqual(ecran.unite(420000).libelle, 'k XAF');
const html = fs.readFileSync(path.join(racine, 'frontend/dashboard.html'), 'utf8');
const page = html.slice(html.indexOf('id="page-operations"'), html.indexOf('id="page-salaires"'));
assert(page.includes('id="ops-vue-tresorerie"') && page.includes('id="ops-vue-journal"'), 'les deux vues sont dans la page');
assert(page.includes('<span class="ops-workspace-title">Position de trésorerie</span>'), 'onglet Position de trésorerie');
assert(html.includes('<script src="/js/pages/tresorerie-pilotage.js"></script>'), 'module chargé');
assert(html.includes('<link rel="stylesheet" href="/css/tresorerie-pilotage.css">'), 'styles chargés');
const js = fs.readFileSync(path.join(racine, 'frontend/js/pages/tresorerie-pilotage.js'), 'utf8');
assert(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(js + page), 'aucun emoji dans l écran');
assert(/prefers-reduced-motion/.test(fs.readFileSync(path.join(racine, 'frontend/css/tresorerie-pilotage.css'), 'utf8')), 'animations coupées si l utilisateur le demande');

console.log('tresorerie_pilotage_test: OK');
