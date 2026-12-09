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
