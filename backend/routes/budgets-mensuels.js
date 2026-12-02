'use strict';

const router = require('express').Router();
const db = require('../db');
const { hasRole } = require('../services/roles');
const { calculerPrevision } = require('../services/budget-mensuel');

const TYPE = 'prevision_mensuelle';
const TABLE = 'budget_mensuel';
const EDITABLE = ['brouillon', 'en_correction'];

function error(status, message) {
  return Object.assign(new Error(message), { status });
}

function periodeValide(periode) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(periode)) throw error(400, 'Sélectionnez un mois valide.');
  return periode;
}

const dirige = user => hasRole(user, 'admin', 'dg');
const prepare = user => hasRole(user, 'assistante_direction', 'finance');

function autoriserLecture(row, user) {
  if (row && !dirige(user) && Number(row.preparateur_id) !== Number(user.id)) {
    throw error(403, 'Cette prévision appartient à un autre préparateur.');
  }
  if (!row && !dirige(user) && !prepare(user)) throw error(403, 'Accès refusé.');
}

function lire(row) {
  if (!row) return null;
  const donnees = typeof row.donnees === 'string' ? JSON.parse(row.donnees) : row.donnees;
  return { ...row, donnees, calcul: calculerPrevision({ periode: row.periode, ...donnees }) };
}

function route(handler) {
  return async (req, res, next) => {
    try {
      res.json({ ok: true, data: await handler(req) });
    } catch (e) {
      if (e instanceof RangeError) return res.status(400).json({ error: e.message });
      if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Le dossier du mois existe déjà. Rechargez la fiche.' });
      if (e.status) return res.status(e.status).json({ error: e.message });
      next(e);
    }
  };
}

async function action(tx, dossierId, user, type, commentaire = null) {
  await tx.execute(`
    INSERT INTO parapheur_actions (parapheur_id, acteur_id, acteur_role, action_type, commentaire)
    VALUES (?, ?, ?, ?, ?)
  `, [dossierId, user.id, user.role, type, commentaire]);
}

async function notifier(tx, userId, dossier, type, titre, message) {
  await tx.execute(`
    INSERT INTO notif_messages (user_id, type, titre, message, src_table, src_id)
    VALUES (?, ?, ?, ?, 'parapheur', ?)
  `, [userId, type, titre, message, dossier]);
}

router.get('/:periode', route(async req => {
  const row = await db.queryOne('SELECT * FROM budget_mensuel WHERE periode=?', [periodeValide(req.params.periode)]);
  autoriserLecture(row, req.user);
  return lire(row);
}));

router.get('/:periode/sources/paie', route(async req => {
  const periode = periodeValide(req.params.periode);
  const row = await db.queryOne('SELECT preparateur_id FROM budget_mensuel WHERE periode=?', [periode]);
  autoriserLecture(row, req.user);
  const [annee, mois] = periode.split('-').map(Number);
  const stats = await db.queryOne(`
    SELECT COUNT(*) AS nombre,
           COALESCE(SUM(CASE WHEN COALESCE(retenue_avance,0)>0
             THEN COALESCE(net_a_verser,0) ELSE COALESCE(net_a_payer,0) END),0) AS total
    FROM bulletins_salaire
    WHERE annee=? AND mois=? AND statut='valide' AND annule_at IS NULL
  `, [annee, mois]);
  const montant = Number(stats.total);
  if (!Number.isSafeInteger(montant) || montant < 0) {
    throw error(422, 'Le total net de la paie doit être vérifié avant import.');
  }
  return {
    nombre: Number(stats.nombre),
    montant,
    ligne: montant > 0 ? { source: 'paie', reference: 'paie-net-' + periode, sens: 'decaissement',
      libelle: 'Salaires nets restant à verser', quantite: 1, prixUnitaire: montant, dejaRegle: 0 } : null,
  };
}));

router.get('/:periode/sources/declarations', route(async req => {
  const periode = periodeValide(req.params.periode);
  const row = await db.queryOne('SELECT preparateur_id FROM budget_mensuel WHERE periode=?', [periode]);
  autoriserLecture(row, req.user);
  const debut = periode + '-01';
  const [annee, mois] = periode.split('-').map(Number);
  const fin = new Date(Date.UTC(annee, mois, 1)).toISOString().slice(0, 10);
  const declarations = await db.query(`
    SELECT id, 'cnss' AS origine, date_limite, total_du AS du, montant_paye
    FROM cnss_declarations
    WHERE date_limite>=? AND date_limite<? AND statut IN ('en_attente','deposee')
    UNION ALL
    SELECT id, 'dgi' AS origine, date_limite, total_irpp AS du, montant_paye
    FROM dgi_declarations
    WHERE date_limite>=? AND date_limite<? AND statut IN ('en_attente','deposee')
    ORDER BY date_limite, origine, id
  `, [debut, fin, debut, fin]);
  const lignes = declarations.flatMap(d => {
    const prixUnitaire = Number(d.du);
    const dejaRegle = Number(d.montant_paye ?? 0);
    if (!Number.isSafeInteger(prixUnitaire) || !Number.isSafeInteger(dejaRegle) || dejaRegle < 0 || prixUnitaire < 0) {
      throw error(422, 'Vérifiez les montants de la déclaration ' + d.origine.toUpperCase() + ' n° ' + d.id + '.');
    }
    if (prixUnitaire <= dejaRegle) return [];
    return [{ source: 'paie', reference: d.origine + '-declaration-' + d.id,
      sens: 'decaissement', libelle: d.origine === 'cnss' ? 'Déclaration CNSS / CAMU' : 'Déclaration DGI / IRPP',
      echeance: String(d.date_limite).slice(0, 10), quantite: 1, prixUnitaire, dejaRegle }];
  });
  return { lignes };
}));

router.get('/:periode/sources/factures', route(async req => {
  const periode = periodeValide(req.params.periode);
  autoriserLecture(await db.queryOne('SELECT preparateur_id FROM budget_mensuel WHERE periode=?', [periode]), req.user);
  const debut = periode + '-01';
  const [annee, mois] = periode.split('-').map(Number);
  const fin = new Date(Date.UTC(annee, mois, 1)).toISOString().slice(0, 10);
  const factures = await db.query(`
    SELECT id, 'achats' AS source, 'decaissement' AS sens,
           numero_facture_fournisseur AS numero, date_echeance, montant_ttc, montant_paye, reste_a_payer
    FROM factures_fournisseurs
    WHERE date_echeance>=? AND date_echeance<? AND statut IN ('validee','partiellement_payee')
      AND reste_a_payer>0
    UNION ALL
    SELECT id, 'clients' AS source, 'encaissement' AS sens,
           numero, date_echeance, montant_ttc, montant_paye, reste_a_payer
    FROM factures_clients
    WHERE date_echeance>=? AND date_echeance<? AND statut IN ('emise','envoyee','partiellement_payee','en_retard')
      AND type NOT IN ('proforma','avoir') AND reste_a_payer>0
    ORDER BY date_echeance, source, id
  `, [debut, fin, debut, fin]);
  const lignes = factures.map(f => {
    const prixUnitaire = Number(f.montant_ttc);
    const dejaRegle = Number(f.montant_paye);
    const reste = Number(f.reste_a_payer);
    if (![prixUnitaire, dejaRegle, reste].every(Number.isSafeInteger) ||
        dejaRegle < 0 || prixUnitaire - dejaRegle !== reste) {
      throw error(422, 'Vérifiez le reste dû de la facture ' + f.numero + '.');
    }
    return { source: f.source, reference: 'facture-' + f.source + '-' + f.id,
      sens: f.sens, libelle: ((f.source === 'achats' ? 'Facture fournisseur ' : 'Facture client ') + f.numero).slice(0, 255),
      echeance: String(f.date_echeance).slice(0, 10), quantite: 1, prixUnitaire, dejaRegle };
  });
  return { lignes };
}));

router.get('/:periode/realise', route(async req => {
  if (!dirige(req.user)) throw error(403, 'Réservé à la direction.');
  const periode = periodeValide(req.params.periode);
  const debut = periode + '-01';
  const [annee, mois] = periode.split('-').map(Number);
  const fin = new Date(Date.UTC(annee, mois, 1)).toISOString().slice(0, 10);
  const lignes = await db.query(`
    SELECT o.id, o.libelle, o.type_op, l.montant, l.created_at,
           o.accounting_status,
           (SELECT a.details
            FROM accounting_entries e
            JOIN audit_logs a ON a.table_name='accounting_entries' AND a.record_id=e.id
              AND a.action='cash_disbursement_exported'
            WHERE e.source_module='cash_disbursement' AND e.source_record_id=o.id
              AND e.status='posted' AND o.accounting_status='synced'
            ORDER BY a.id DESC LIMIT 1) AS confirmation
    FROM cash_ledger l JOIN operations o ON o.id=l.operation_id
    WHERE l.created_at>=? AND l.created_at<? AND o.statut='valide'
      AND ((o.type_op='encaissement' AND l.type_mouvement='credit')
        OR (o.type_op='decaissement' AND l.type_mouvement='debit'))
    ORDER BY l.created_at, l.id
  `, [debut, fin]);
  const totaux = { encaissement: 0, decaissement: 0 };
  const mouvements = lignes.map(({ confirmation, ...m }) => {
    totaux[m.type_op] += Number(m.montant);
    let piece = confirmation;
    if (typeof piece === 'string') {
      try { piece = JSON.parse(piece); } catch { piece = null; }
    }
    return { ...m, dolibarr_reference: piece?.reference || null, dolibarr_piece: piece?.piece_num || null };
  });
  const dossier = await db.queryOne('SELECT * FROM budget_mensuel WHERE periode=?', [periode]);
  const previsions = lire(dossier)?.calcul.lignes || [];
  const regroupement = new Map();
  if (mouvements.length && previsions.some(l => l.reference)) {
    const liens = await db.query(`
      SELECT CONCAT('facture-clients-', facture_id) AS reference, operation_id
        FROM factures_clients_paiements WHERE operation_id IS NOT NULL
      UNION
      SELECT CONCAT('facture-achats-', id), operation_id
        FROM factures_fournisseurs WHERE operation_id IS NOT NULL
      UNION
      SELECT CONCAT('facture-achats-', record_id), JSON_EXTRACT(details, '$.operation_id')
        FROM audit_logs WHERE table_name='factures_fournisseurs' AND action='PAIEMENT'
          AND JSON_VALID(details)=1
      UNION
      SELECT CONCAT('cnss-declaration-', declaration_id), operation_id
        FROM cnss_paiements WHERE operation_id IS NOT NULL
      UNION
      SELECT CONCAT('dgi-declaration-', declaration_id), operation_id
        FROM dgi_paiements WHERE operation_id IS NOT NULL
      UNION
      SELECT ?, operation_id FROM bulletins_salaire
        WHERE annee=? AND mois=? AND statut='paye' AND annule_at IS NULL AND operation_id IS NOT NULL
    `, ['paie-net-' + periode, annee, mois]);
    const mouvementsParOperation = new Map();
    for (const mouvement of mouvements) {
      const id = Number(mouvement.id);
      if (!mouvementsParOperation.has(id)) mouvementsParOperation.set(id, []);
      mouvementsParOperation.get(id).push(mouvement);
    }
    for (const lien of liens) {
      const id = Number(lien.operation_id);
      if (!mouvementsParOperation.has(id)) continue;
      if (!regroupement.has(lien.reference)) regroupement.set(lien.reference, new Map());
      regroupement.get(lien.reference).set(id, mouvementsParOperation.get(id));
    }
  }
  const rapprochements = previsions.filter(l => l.reference).map(l => {
    const lies = [...(regroupement.get(l.reference)?.values() || [])].flat().filter(m => m.type_op === l.sens);
    return { reference: l.reference, libelle: l.libelle, sens: l.sens, montantPrevu: l.montantPrevu,
      realise: lies.reduce((s, m) => s + Number(m.montant), 0), mouvements: lies };
  });
  return { encaissements: totaux.encaissement, decaissements: totaux.decaissement, mouvements, rapprochements };
}));

router.put('/:periode', route(req => db.transaction(async tx => {
  const periode = periodeValide(req.params.periode);
  const { lignes, soldeOuverture = null, revision } = req.body || {};
  if (!Array.isArray(lignes) || lignes.length > 500 || lignes.some(line => !line || typeof line !== 'object')) {
    throw error(400, 'La fiche accepte jusqu’à 500 lignes.');
  }
  calculerPrevision({ periode, lignes, soldeOuverture });
  const donnees = JSON.stringify({ lignes, soldeOuverture });
  const row = await tx.queryOne('SELECT * FROM budget_mensuel WHERE periode=? FOR UPDATE', [periode]);
  if (!row) {
    if (!prepare(req.user)) throw error(403, 'Une habilitation de préparation est nécessaire.');
    await tx.execute('INSERT INTO budget_mensuel (periode, preparateur_id, donnees) VALUES (?, ?, ?)',
      [periode, req.user.id, donnees]);
  } else {
    if (Number(row.preparateur_id) !== Number(req.user.id)) throw error(403, 'Seul le préparateur peut modifier la fiche.');
    if (!EDITABLE.includes(row.statut) || Number(row.revision) !== Number(revision)) {
      throw error(409, 'La fiche a changé ou est en revue. Rechargez-la.');
    }
    await tx.execute('UPDATE budget_mensuel SET donnees=?, revision=revision+1 WHERE id=?', [donnees, row.id]);
  }
  return lire(await tx.queryOne('SELECT * FROM budget_mensuel WHERE periode=?', [periode]));
})));

router.post('/:periode/soumettre', route(req => db.transaction(async tx => {
  const periode = periodeValide(req.params.periode);
  const row = await tx.queryOne('SELECT * FROM budget_mensuel WHERE periode=? FOR UPDATE', [periode]);
  if (!row || Number(row.preparateur_id) !== Number(req.user.id)) throw error(403, 'Réservé au préparateur.');
  if (!EDITABLE.includes(row.statut) || Number(row.revision) !== Number(req.body?.revision)) {
    throw error(409, 'Enregistrez ou rechargez votre fiche avant de la transmettre.');
  }
  const { calcul } = lire(row);
  if (!calcul.encaissements && !calcul.decaissements) throw error(400, 'Ajoutez au moins un flux avant de transmettre.');
  const titre = 'Prévision budgétaire ' + periode;
  let dossierId = row.parapheur_id;
  if (dossierId) {
    await tx.execute("UPDATE parapheur SET statut='transmis_dg', montant=?, updated_at=NOW() WHERE id=?",
      [calcul.decaissements, dossierId]);
  } else {
    const dossier = await tx.execute(`
      INSERT INTO parapheur (type,titre,initiateur_id,statut,montant,ref_source_table,ref_source_id)
      VALUES (?, ?, ?, 'transmis_dg', ?, ?, ?)
    `, [TYPE, titre, req.user.id, calcul.decaissements, TABLE, row.id]);
    dossierId = dossier.insertId;
  }
  await tx.execute("UPDATE budget_mensuel SET statut='soumis', parapheur_id=?, revision=revision+1 WHERE id=?", [dossierId, row.id]);
  await action(tx, dossierId, req.user, 'soumis');
  const destinataires = await tx.query("SELECT id FROM users WHERE actif=1 AND role IN ('dg','admin') AND id<>?", [req.user.id]);
  for (const u of destinataires) await notifier(tx, u.id, dossierId, 'NOTIF_BUDGET_SOUMIS', titre, 'Une prévision mensuelle attend votre décision.');
  return { parapheur_id: dossierId };
})));

router.post('/:periode/decision', route(req => db.transaction(async tx => {
  if (!dirige(req.user)) throw error(403, 'Réservé à la direction.');
  const periode = periodeValide(req.params.periode);
  const { decision, revision } = req.body || {};
  const motif = String(req.body?.motif || '').trim();
  if (!['approuve', 'en_correction'].includes(decision) || motif.length > 1000 || (decision === 'en_correction' && !motif)) {
    throw error(400, 'La demande de correction doit préciser la ligne et le motif.');
  }
  const row = await tx.queryOne('SELECT * FROM budget_mensuel WHERE periode=? FOR UPDATE', [periode]);
  if (!row || row.statut !== 'soumis' || Number(row.revision) !== Number(revision)) throw error(409, 'La version à examiner a changé.');
  if (Number(row.preparateur_id) === Number(req.user.id)) throw error(403, 'Le préparateur ne peut pas approuver sa propre fiche.');
  await tx.execute('UPDATE budget_mensuel SET statut=?, revision=revision+1 WHERE id=?', [decision, row.id]);
  await tx.execute('UPDATE parapheur SET statut=?, updated_at=NOW() WHERE id=?', [decision, row.parapheur_id]);
  await action(tx, row.parapheur_id, req.user, decision === 'approuve' ? 'approuve' : 'retour_correction', motif || null);
  await notifier(tx, row.preparateur_id, row.parapheur_id, 'NOTIF_BUDGET_DECISION',
    decision === 'approuve' ? 'Prévision mensuelle approuvée' : 'Prévision mensuelle à corriger',
    motif || 'La direction a approuvé votre prévision.');
  return { statut: decision };
})));

module.exports = router;
