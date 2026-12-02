'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('../backend/node_modules/express');
const mysql = require('../backend/node_modules/mysql2/promise');

const port = Number(process.env.MYSQL_PORT);
const dbName = 'budget_mensuel_banc';
assert.ok(port && port !== 3306, 'Un port MySQL isolé est requis');
Object.assign(process.env, {
  DB_DRIVER: 'mysql', MYSQL_HOST: '127.0.0.1', MYSQL_DATABASE: dbName,
  MYSQL_USER: 'root', MYSQL_PASSWORD: 'budget_recette',
});

async function main() {
  const c = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root',
    password: process.env.MYSQL_PASSWORD, database: dbName, multipleStatements: true });
  try {
    await c.query(`
      CREATE TABLE users (id INT PRIMARY KEY, role VARCHAR(40), actif INT);
      INSERT INTO users VALUES (1,'assistante_direction',1),(2,'dg',1),(3,'finance',1);
      CREATE TABLE bulletins_salaire (annee INT, mois INT, statut VARCHAR(20), annule_at DATETIME,
        retenue_avance DECIMAL(15,2), net_a_verser DECIMAL(15,2), net_a_payer DECIMAL(15,2));
      INSERT INTO bulletins_salaire VALUES
        (2026,11,'valide',NULL,0,120000,120000),
        (2026,11,'valide',NULL,5000,55000,60000),
        (2026,11,'paye',NULL,0,30000,30000),
        (2026,11,'valide',NOW(),0,10000,10000),
        (2026,11,'brouillon',NULL,0,20000,20000);

      CREATE TABLE cnss_declarations (id INT PRIMARY KEY, date_limite DATE, statut VARCHAR(20), total_du INT, montant_paye INT);
      CREATE TABLE dgi_declarations (id INT PRIMARY KEY, date_limite DATE, statut VARCHAR(20), total_irpp INT, montant_paye INT);
      INSERT INTO cnss_declarations VALUES (1,'2026-11-15','deposee',60000,10000),(2,'2026-11-16','payee',35000,35000),
        (3,'2026-12-01','deposee',42000,0);
      INSERT INTO dgi_declarations VALUES (1,'2026-11-20','en_attente',26000,6000),(2,'2026-11-25','rejetee',15000,0);
      CREATE TABLE factures_fournisseurs (id INT PRIMARY KEY, numero_facture_fournisseur VARCHAR(30),
        date_echeance DATE, statut VARCHAR(30), montant_ttc INT, montant_paye INT, reste_a_payer INT);
      CREATE TABLE factures_clients (id INT PRIMARY KEY, numero VARCHAR(30), type VARCHAR(30), date_echeance DATE,
        statut VARCHAR(30), montant_ttc INT, montant_paye INT, reste_a_payer INT);
      INSERT INTO factures_fournisseurs VALUES (1,'FF-1','2026-11-20','partiellement_payee',400000,246500,153500),
        (2,'FF-2','2026-11-21','payee',10000,10000,0);
      INSERT INTO factures_clients VALUES (1,'FC-1','definitive','2026-11-22','emise',200000,50000,150000),
        (2,'FC-2','proforma','2026-11-23','emise',9000,0,9000);
      CREATE TABLE operations (id INT PRIMARY KEY, libelle VARCHAR(50), type_op VARCHAR(30),
         statut VARCHAR(20), accounting_status VARCHAR(20));
      CREATE TABLE cash_ledger (id INT PRIMARY KEY, operation_id INT, montant INT, created_at DATETIME, type_mouvement VARCHAR(20));
      CREATE TABLE accounting_entries (id INT PRIMARY KEY, source_module VARCHAR(30), source_record_id INT, status VARCHAR(20));
      CREATE TABLE audit_logs (id INT PRIMARY KEY, table_name VARCHAR(30), record_id INT, action VARCHAR(50), details JSON);
      INSERT INTO operations VALUES (1,'depense','decaissement','valide','synced'),(2,'recette','encaissement','valide','pending'),
        (3,'transfert','virement','valide','pending'),(4,'exclu','decaissement','annule','pending');
      INSERT INTO cash_ledger VALUES (1,1,153500,'2026-11-20','debit'),(2,2,150000,'2026-11-21','credit'),
        (3,3,10000,'2026-11-24','debit'),(4,3,10000,'2026-11-24','credit'),(5,4,19000,'2026-11-25','debit');
      INSERT INTO accounting_entries VALUES (1,'cash_disbursement',1,'posted');
      INSERT INTO audit_logs VALUES (1,'accounting_entries',1,'cash_disbursement_exported',JSON_OBJECT('reference','SMI-DEC-1-1','piece_num',15));
      ALTER TABLE factures_fournisseurs ADD operation_id INT;
      UPDATE factures_fournisseurs SET operation_id=1 WHERE id=1;
      ALTER TABLE bulletins_salaire ADD operation_id INT;
      CREATE TABLE factures_clients_paiements (facture_id INT, operation_id INT);
      CREATE TABLE cnss_paiements (declaration_id INT, operation_id INT);
      CREATE TABLE dgi_paiements (declaration_id INT, operation_id INT);
      INSERT INTO factures_clients_paiements VALUES (1,2);
      INSERT INTO audit_logs VALUES (2,'factures_fournisseurs',1,'PAIEMENT',JSON_OBJECT('operation_id',1));
    `);
    const schema = fs.readFileSync(require.resolve('../backend/migrations/012_workflow.sql'), 'utf8');
    await c.query(schema.slice(schema.indexOf('CREATE TABLE parapheur'), schema.indexOf('CREATE TABLE parapheur_interim')));
    const notifs = fs.readFileSync(require.resolve('../backend/migrations/005_notifications.sql'), 'utf8');
    await c.query(notifs.slice(notifs.indexOf('CREATE TABLE notif_messages'), notifs.indexOf('CREATE INDEX idx_notifmsg_user_statut')));
    await c.query(fs.readFileSync(require.resolve('../backend/migrations/061_budget_mensuel.sql'), 'utf8'));
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      const id = Number(req.headers['x-test-user']);
      const roles = { 1: 'assistante_direction', 2: 'dg', 3: 'finance' };
      if (!roles[id]) return res.sendStatus(401);
      req.user = { id, role: roles[id] };
      next();
    });
    app.use('/api/budgets/mensuels', require('../backend/routes/budgets-mensuels'));
    const srv = app.listen(0, '127.0.0.1');
    await new Promise(resolve => srv.once('listening', resolve));
    try {
      const base = 'http://127.0.0.1:' + srv.address().port + '/api/budgets/mensuels/2026-11';
      async function call(user, method, suffix = '', body) {
        const r = await fetch(base + suffix, { method, headers: {
          'x-test-user': String(user), 'content-type': 'application/json' },
          body: body == null ? undefined : JSON.stringify(body) });
        return [r.status, await r.json()];
      }
      const [paieStatus, paie] = await call(1, 'GET', '/sources/paie');
      assert.equal(paieStatus, 200);
      assert.deepEqual([paie.data.nombre, paie.data.montant], [2, 175000]);
      assert.equal(paie.data.ligne.reference, 'paie-net-2026-11');
      const [declStatus, decl] = await call(1, 'GET', '/sources/declarations');
      assert.equal(declStatus, 200);
      assert.deepEqual(decl.data.lignes.map(l => [l.reference, l.echeance, l.prixUnitaire - l.dejaRegle]),
        [['cnss-declaration-1', '2026-11-15', 50000], ['dgi-declaration-1', '2026-11-20', 20000]]);
      const [facturesStatus, factures] = await call(1, 'GET', '/sources/factures');
      assert.equal(facturesStatus, 200);
      assert.deepEqual(factures.data.lignes.map(l => [l.reference, l.sens, l.prixUnitaire - l.dejaRegle]),
        [['facture-achats-1', 'decaissement', 153500], ['facture-clients-1', 'encaissement', 150000]]);
      assert.equal((await call(1, 'GET', '/realise'))[0], 403);
      const [realiseStatus, realise] = await call(2, 'GET', '/realise');
      assert.equal(realiseStatus, 200);
      assert.deepEqual([realise.data.encaissements, realise.data.decaissements], [150000,153500]);
      assert.equal(realise.data.mouvements.length, 2);
      assert.equal(realise.data.mouvements[0].dolibarr_reference, 'SMI-DEC-1-1');
      assert.equal(realise.data.mouvements[0].dolibarr_piece, 15);
      const lignes = [{ libelle: 'Internet', sens: 'decaissement', echeance: '2026-11-20',
        prixUnitaire: 60100, quantite: 2 }];
      const [code, initial] = await call(1, 'PUT', '', { lignes, soldeOuverture: 300000 });
      assert.equal(code, 200, JSON.stringify(initial));
      assert.equal(initial.data.calcul.soldeProjete, 179800);
      const importees = [...lignes, ...factures.data.lignes];
      const [majStatus, maj] = await call(1, 'PUT', '', { lignes: importees, revision: initial.data.revision });
      assert.equal(majStatus, 200);
      const liens = (await call(2, 'GET', '/realise'))[1].data.rapprochements;
      assert.deepEqual(liens.map(l => [l.reference,l.realise,l.mouvements.length]),
        [['facture-achats-1',153500,1],['facture-clients-1',150000,1]]);
      initial.data.revision = maj.data.revision;

      assert.equal((await call(3, 'GET'))[0], 403);
      assert.equal((await call(3, 'GET', '/sources/paie'))[0], 403);
      const [submitted, submission] = await call(1, 'POST', '/soumettre', { revision: initial.data.revision });
      assert.equal(submitted, 200, JSON.stringify(submission));
      assert.equal((await call(1, 'PUT', '', { lignes, revision: initial.data.revision }))[0], 409);
      const revision = (await call(2, 'GET'))[1].data.revision;
      assert.equal((await call(2, 'POST', '/decision', { decision: 'en_correction', revision, motif: 'Préciser Internet' }))[0], 200);
      const correction = (await call(1, 'GET'))[1].data;
      assert.equal(correction.statut, 'en_correction');
      const r = (await call(1, 'PUT', '', { lignes, revision: correction.revision }))[1].data;
      const repeat = (await call(1, 'POST', '/soumettre', { revision: r.revision }))[1].data;
      assert.equal(repeat.parapheur_id, submission.data.parapheur_id);
      const relecture = (await call(2, 'GET'))[1].data;
      assert.equal((await call(2, 'POST', '/decision', { decision: 'approuve', revision: relecture.revision }))[0], 200);
      const finale = (await call(1, 'GET'))[1].data;
      assert.equal(finale.statut, 'approuve');
      assert.equal((await call(1, 'PUT', '', { lignes, revision: finale.revision }))[0], 409);
      const [[p]] = await c.query('SELECT statut FROM parapheur WHERE id=?', [repeat.parapheur_id]);
      assert.equal(p.statut, 'approuve');
      const [a] = await c.query('SELECT action_type FROM parapheur_actions ORDER BY id');
      assert.deepEqual(a.map(x => x.action_type), ['soumis', 'retour_correction', 'soumis', 'approuve']);
      const [n] = await c.query('SELECT user_id FROM notif_messages ORDER BY id');
      assert.deepEqual(n.map(x => x.user_id), [2, 1, 2, 1]);
      console.log('MySQL : brouillon, protection, retour, nouvelle soumission, approbation et notifications vérifiés.');
    } finally { await new Promise(resolve => srv.close(resolve)); }
  } finally { await c.end(); }
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
