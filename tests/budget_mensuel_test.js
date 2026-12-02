'use strict';

const assert = require('node:assert/strict');
const { calculerPrevision } = require('../backend/services/budget-mensuel');
const periode = '2026-11';
const line = (libelle, prixUnitaire, more) => ({
  libelle, prixUnitaire, sens: 'decaissement', echeance: '2026-11-30', ...more,
});
const salaires = [250000, 150000, 120000, 110000, 130000, 130000, 60000, 130000, 60400, 60400, 60400, 60400];
const paie = salaires.map((prix, i) => line('Salaire ' + (i + 1), prix, {
  source: 'paie', reference: 'bulletin-' + (i + 1),
}));
assert.equal(calculerPrevision({ periode, lignes: paie }).decaissements, 1321600);
const autres = [615146, 300000, 250000, 50000, 7000, 25000, 50000, 30000, 725000, 340000, 250000]
  .map((prix, i) => line('Poste ' + (i + 1), prix));
const internet = line('Internet', 60100, { quantite: 2 });
const frais = line('Frais de gestion', 400000, { dejaRegle: 246500 });
const resultat = calculerPrevision({ periode, lignes: [...paie, ...autres, internet, frais] });
assert.equal(resultat.decaissements, 4237446);
assert.equal(resultat.lignes.at(-2).montantPrevu, 120200);
assert.equal(resultat.lignes.at(-1).montantPrevu, 153500);
assert.equal(resultat.soldeProjete, null);
assert.equal(calculerPrevision({ periode, soldeOuverture: 1200000, lignes: [
  line('Client', 500000, { sens: 'encaissement' }), frais
] }).soldeProjete, 1546500);
assert.throws(() => calculerPrevision({ periode, lignes: [paie[0], paie[0]] }), /déjà présente/);
assert.throws(() => calculerPrevision({ periode, lignes: [line('Date invalide', 1, { echeance: '2026-11-31' })] }), /valid/);
assert.throws(() => calculerPrevision({ periode, lignes: [line('Trop-perçu', 1, { dejaRegle: 2 })] }), /dépasse/);
console.log('Prévisions mensuelles : novembre, soldes, dates et doublons vérifiés.');
