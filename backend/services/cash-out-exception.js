'use strict';

const MOTIF = 'Dérogation ponctuelle autorisée par le DG pour les deux dossiers bloqués avant transmission.';
const ECHEANCE = Date.parse('2026-12-10T00:00:00Z');
const DOSSIERS = new Map([[13, { id: 25, montant: 514075 }], [14, { id: 26, montant: 416000 }]]);

function demandeDerogation(user, operationId, montant) {
  if (Number(user?.id) !== 3 || Date.now() >= ECHEANCE) return null;
  const roles = [user.role, ...(Array.isArray(user.roles) ? user.roles : [])];
  if (!roles.some(role => ['admin', 'dg'].includes(role))) return null;
  const dossier = DOSSIERS.get(Number(operationId));
  return dossier && dossier.montant === Number(montant) ? dossier : null;
}

function derogationDossier(user, dossier) {
  if (dossier?.type !== 'decaissement' || dossier.ref_source_table !== 'operations'
      || dossier.statut !== 'en_attente_assistante' || Number(dossier.initiateur_id) !== 3) return false;
  return demandeDerogation(user, dossier.ref_source_id, dossier.montant)?.id === Number(dossier.id);
}

const MOTIF_CLOTURE = 'Dérogation ponctuelle confirmée par le DG pour lever la seconde signature sur le seul dossier 26.';

function derogationCloture(user, dossier) {
  return Number(dossier?.id) === 26 && dossier.statut === 'transmis_dg'
    && derogationDossier(user, { ...dossier, statut: 'en_attente_assistante' });
}

module.exports = { demandeDerogation, derogationDossier, derogationCloture, MOTIF, MOTIF_CLOTURE };
