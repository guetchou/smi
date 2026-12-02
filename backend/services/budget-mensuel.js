'use strict';

const SOURCES = new Set(['manuel', 'paie', 'achats', 'dettes', 'clients', 'tresorerie']);
const SENS = new Set(['encaissement', 'decaissement']);
const MAX_XAF = 999_999_999_999;

function xaf(value, field) {
  if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value))) {
    throw new RangeError(field + ' doit être un entier positif ou nul en XAF.');
  }
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount > MAX_XAF) {
    throw new RangeError(field + ' dépasse le montant maximal.');
  }
  return amount;
}

function normalizeLine(line, period) {
  const { source = 'manuel', sens } = line;
  const libelle = String(line.libelle ?? '').trim();
  const reference = String(line.reference ?? '').trim();
  const echeance = String(line.echeance ?? '');
  if (!SOURCES.has(source) || !SENS.has(sens) || !libelle || libelle.length > 255) {
    throw new RangeError('Chaque ligne doit avoir un libellé, une source et un sens valides.');
  }
  if (reference.length > 128 || (source !== 'manuel' && !reference)) {
    throw new RangeError('La référence stable de la source est requise et limitée à 128 caractères.');
  }
  const date = new Date(echeance + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(echeance) || !echeance.startsWith(period + '-') ||
      Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== echeance) {
    throw new RangeError('L’échéance doit correspondre à une date valide du mois.');
  }

  const quantity = xaf(line.quantite ?? 1, 'Quantité');
  if (quantity === 0) throw new RangeError('La quantité doit être supérieure à zéro.');
  const original = xaf(quantity * xaf(line.prixUnitaire, 'Prix unitaire'), 'Montant initial');
  const settled = xaf(line.dejaRegle ?? 0, 'Montant déjà réglé');
  if (settled > original) throw new RangeError('Le montant déjà réglé dépasse le montant initial.');
  return { source, sens, libelle, echeance, reference, montantInitial: original,
    dejaRegle: settled, montantPrevu: original - settled };
}

function calculerPrevision({ periode, lignes, soldeOuverture = null }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periode) || !Array.isArray(lignes)) {
    throw new RangeError('Une période AAAA-MM et une liste de lignes sont requises.');
  }
  if (soldeOuverture !== null && !Number.isSafeInteger(soldeOuverture)) {
    throw new RangeError('Le solde d’ouverture doit être un entier en XAF.');
  }
  const refs = new Set();
  const totaux = { encaissement: 0, decaissement: 0 };
  const normalized = lignes.map(raw => {
    const line = normalizeLine(raw, periode);
    if (line.reference) {
      const key = JSON.stringify([line.source, line.reference, line.sens]);
      if (refs.has(key)) throw new RangeError('Référence source déjà présente : ' + line.reference);
      refs.add(key);
    }
    totaux[line.sens] = xaf(totaux[line.sens] + line.montantPrevu, 'Total des prévisions');
    return line;
  });
  return { lignes: normalized, encaissements: totaux.encaissement, decaissements: totaux.decaissement,
    soldeProjete: soldeOuverture === null ? null
      : soldeOuverture + totaux.encaissement - totaux.decaissement };
}

module.exports = { calculerPrevision };
