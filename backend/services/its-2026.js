'use strict';

// CGI 2026, articles 116, 116 A and 116 G.
// Earnings and deductible retirement contributions are confirmed upstream.
function calculerItsAnnuel({ brutImposable, cotisationRetraite, parts, sousSmig }) {
  if (!Number.isSafeInteger(brutImposable) || brutImposable <= 0 ||
      !Number.isSafeInteger(cotisationRetraite) || cotisationRetraite < 0 ||
      cotisationRetraite >= brutImposable ||
      !Number.isInteger(parts * 2) || parts < 1 || parts > 6.5 ||
      typeof sousSmig !== 'boolean') {
    throw new RangeError('Parametres fiscaux annuels invalides.');
  }
  const assiette = Math.floor((brutImposable - cotisationRetraite) / 1250) * 1000;
  const quotient = assiette / parts;
  const tranches = [
    [615000, 1500000, 0.10],
    [1500000, 3500000, 0.15],
    [3500000, 5000000, 0.20],
    [5000000, Infinity, 0.30],
  ];
  const parPart = tranches.reduce((total, [debut, fin, taux]) =>
    total + Math.max(0, Math.min(quotient, fin) - debut) * taux, 1200);
  const annuel = sousSmig ? Math.max(1200, parPart * parts) : parPart * parts;
  return { assiette, annuel, equivalentMensuelAvantArrondi: annuel / 12 };
}

module.exports = { calculerItsAnnuel };
