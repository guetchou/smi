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
