'use strict';

const { calculerItsAnnuel } = require('../backend/services/its-2026');

function lireMontant(valeur) {
  if (!/^\d+$/.test(valeur ?? '')) throw new RangeError('Montants entiers en FCFA requis.');
  return Number(valeur);
}

try {
  const args = process.argv.slice(2);
  const [brut, retraite, parts, sousSmig] = args;
  if (args.length !== 4 || !/^[01]$/.test(sousSmig)) {
    throw new RangeError('Indiquer le brut, la retraite, les parts et le statut sous SMIG (0 ou 1).');
  }
  const entree = {
    brutImposable: lireMontant(brut),
    cotisationRetraite: lireMontant(retraite),
    parts: Number(parts),
    sousSmig: sousSmig === '1',
  };
  const resultat = calculerItsAnnuel(entree);
  console.log(JSON.stringify({ ...entree, ...resultat }, null, 2));
} catch (error) {
  console.error(error.message);
  console.error('Usage: node scripts/simuler-its-2026.cjs BRUT_ANNUEL RETRAITE_ANNUELLE PARTS SOUS_SMIG');
  process.exitCode = 1;
}
