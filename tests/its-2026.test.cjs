'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { calculerItsAnnuel } = require('../backend/services/its-2026');

for (const [assiette, parts, annuel] of [
  [615000, 1, 1200],
  [1500000, 1, 89700],
  [3500000, 1, 389700],
  [5000000, 1, 689700],
  [6000000, 1, 989700],
  [3600000, 1, 409700],
  [3600000, 3, 179100],
]) {
  test('Assiette ' + assiette + ', parts ' + parts, () => {
    const brutImposable = assiette * 1.25 + 200001;
    const result = calculerItsAnnuel({ brutImposable, cotisationRetraite: 200000, parts, sousSmig: false });
    assert.deepEqual(result, { assiette, annuel, equivalentMensuelAvantArrondi: annuel / 12 });
  });
}
test('Refuse un nombre de parts absent', () => {
  assert.throws(() => calculerItsAnnuel({ brutImposable: 5000000, cotisationRetraite: 200000, sousSmig: false }), RangeError);
});

test('Le bulletin simule produit une piece ITS equilibree', () => {
  const { construire } = require('../backend/services/piece-paie');
  const brut = 400000;
  const retraite = 20000;
  const camu = 9000;
  const { equivalentMensuelAvantArrondi: its } = calculerItsAnnuel({
    brutImposable: brut * 12, cotisationRetraite: retraite * 12, parts: 3, sousSmig: false,
  });
  const net = brut - retraite - camu - its;
  const piece = construire({ id: 1, annee: 2026, mois: 12 }, [{
    brut, cnss_employe: retraite, camu_employe: camu, its, net_a_payer: net,
    cnss_patronal: 80000, camu_patronal: 18000,
  }]);
  assert.equal(its, 15325);
  assert.equal(net, 355675);
  assert.equal(piece.total_debit, 498000);
  assert.equal(piece.total_credit, 498000);
  assert.equal(piece.equilibre, true);
  assert.equal(piece.lignes.find(ligne => ligne.credit === its).libelle.slice(0, 10), 'ITS retenu');
});
