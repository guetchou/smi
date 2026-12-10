'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { calculerItsAnnuel, simulerBulletinIts } = require('../backend/services/its-2026');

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
  const simulation = calculerItsAnnuel({
    brutImposable: 4800000, cotisationRetraite: 240000, parts: 3, sousSmig: false,
  });
  const mensuel = { mois: 12, brut: 400000, cnss_employe: 20000, camu_employe: 9000,
    cnss_patronal: 80000, camu_patronal: 18000 };
  const { bulletin, piece } = simulerBulletinIts(mensuel, simulation);
  assert.equal(bulletin.its, 15325);
  assert.equal(bulletin.net_a_payer, 355675);
  assert.equal(piece.total_debit, 498000);
  assert.equal(piece.total_credit, 498000);
  assert.equal(piece.equilibre, true);
  assert.equal(piece.lignes.find(ligne => ligne.credit === bulletin.its).libelle.slice(0, 10), 'ITS retenu');
  assert.throws(() => simulerBulletinIts({ ...mensuel, mois: 13 }, simulation), RangeError);
  assert.throws(() => simulerBulletinIts({ ...mensuel, brut: 100 }, simulation), RangeError);
});
