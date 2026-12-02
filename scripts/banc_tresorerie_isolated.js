'use strict';
/*
 * Banc isolé — vue « Position de trésorerie » (PRD-tresorerie-pilotage-20261202).
 *
 * Un serveur réel sur une base SQLite jetable, un compte finance fictif et
 * douze mois de flux fictifs (encaissements clients, salaires, loyer,
 * télécoms, un virement interne, des opérations du jour). Le banc vérifie
 * la route /api/operations/pilotage puis, avec --garder, laisse le serveur
 * ouvert pour la recette visuelle : l'adresse et le jeton de session sont
 * écrits dans <dossier>/acces.json (jamais affichés).
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.TEST_PORT || 3363);
const garder = process.argv.includes('--garder');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smi-tresorerie-'));
const dbPath = path.join(tempDir, 'smi-tresorerie.db');
const logPath = path.join(tempDir, 'server.log');
const baseURL = `http://127.0.0.1:${port}`;
const env = { ...process.env, NODE_ENV: 'test', PORT: String(port), JWT_SECRET: crypto.randomBytes(32).toString('hex'), DB_DRIVER: 'sqlite', DB_PATH: dbPath };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const iso = d => d.toISOString().slice(0, 10);
const jour = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return iso(d); };

function seed() {
  Object.assign(process.env, env);
  const db = require('../backend/database');
  const admin = db.prepare("SELECT password_hash FROM users WHERE email='admin@topcenter.cg'").get();
  const userId = Number(db.prepare(`INSERT INTO users (nom,prenom,email,login_identifier,password_hash,role,roles,actif)
    VALUES ('FINANCE','Banc','finance.banc@topcenter.cg','finance.banc',?,'finance','["finance"]',1)`).run(admin.password_hash).lastInsertRowid);
  const caisse = db.prepare("SELECT id FROM positions WHERE type='caisse' ORDER BY id LIMIT 1").get().id;
  const banque = db.prepare("SELECT id FROM positions WHERE type='banque' ORDER BY id LIMIT 1").get().id;
  db.prepare('UPDATE positions SET solde_initial = 1500000 WHERE id = ?').run(caisse);
  db.prepare('UPDATE positions SET solde_initial = 9000000 WHERE id = ?').run(banque);
  const cat = (nom, type) => {
    const r = db.prepare('SELECT id FROM categories WHERE nom = ? AND type = ?').get(nom, type);
    return r ? r.id : Number(db.prepare('INSERT INTO categories (nom, type, actif) VALUES (?, ?, 1)').run(nom, type).lastInsertRowid);
  };
  const C = {
    presta: cat('Prestations de services', 'encaissement'), autres: cat('Autres produits', 'encaissement'),
    salaires: cat('Salaires', 'decaissement'), soustrait: cat('Sous-traitance', 'decaissement'), loyer: cat('Loyer', 'decaissement'),
    telecom: cat('Télécoms', 'decaissement'), fourni: cat('Fournitures', 'decaissement'), transport: cat('Transport', 'decaissement'),
  };
  const ins = db.prepare(`INSERT INTO operations (date, num_piece, libelle, tiers, montant, type_op, position_id, position_source_id,
      categorie_id, mode_reglement, statut, treasury_status, accounting_status, budget_status, allocation_status, piece_justificative, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'virement_bancaire', 'valide', 'synced', ?, 'pending', 'pending', ?, ?)`);
  let k = 0;
  const op = (date, libelle, tiers, montant, type, pos, cat, { src = null, compta = 'synced', piece = 'piece.pdf' } = {}) =>
    ins.run(date, `BANC-${++k}`, libelle, tiers, montant, type, pos, src, cat, compta, piece, userId);
  const clients = ['Client Alpha', 'Client Bêta', 'Client Gamma', 'Client Delta', 'Client Epsilon', 'Client Zêta'];
  for (let m = 11; m >= 0; m--) {
    const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - m);
    const y = d.getFullYear(), mo = String(d.getMonth() + 1).padStart(2, '0');
    const j = n => `${y}-${mo}-${String(n).padStart(2, '0')}`;
    if (j(5) > jour(0)) continue;
    clients.forEach((c, i) => { if (j(3 + i * 4) <= jour(1)) op(j(3 + i * 4), 'Règlement facture', c, 3600000 - i * 520000 + m * 41000, 'encaissement', banque, C.presta); });
    if (j(12) <= jour(1)) op(j(12), 'Produits divers', 'Divers', 380000, 'encaissement', caisse, C.autres);
    if (j(27) <= jour(1)) op(j(27), 'Salaires du mois', 'Personnel', 3450000, 'decaissement', banque, C.salaires);
    if (j(15) <= jour(1)) op(j(15), 'Sous-traitance', 'Prestataire', 1400000, 'decaissement', banque, C.soustrait, { compta: 'pending' });
    if (j(5) <= jour(1)) op(j(5), 'Loyer bureau', 'Bailleur', 650000, 'decaissement', banque, C.loyer);
    if (j(10) <= jour(1)) op(j(10), 'Facture télécoms', 'Opérateur', 514075, 'decaissement', banque, C.telecom);
    if (j(18) <= jour(1)) op(j(18), 'Fournitures', 'Papeterie', 185000, 'decaissement', caisse, C.fourni, { piece: null });
    if (j(20) <= jour(1)) op(j(20), 'Transfert banque vers caisse', null, 300000, 'virement', caisse, null, { src: banque });
  }
  op(jour(0), 'Encaissement espèces', 'Client Epsilon', 300000, 'encaissement', caisse, C.presta);
  op(jour(0), 'Eau et consommables', 'Boutique', 50000, 'decaissement', caisse, C.fourni, { piece: null, compta: 'pending' });
  op(jour(0), 'Carburant véhicule', 'Station', 45000, 'decaissement', caisse, C.transport);
  op(jour(0), 'Paiement facture télécoms', 'Opérateur', 514075, 'decaissement', banque, C.telecom, { compta: 'pending' });
  const annee = new Date().getFullYear();
  const bud = db.prepare('INSERT INTO budgets (categorie_id, annee, mois, montant_prevu) VALUES (?, ?, ?, ?)');
  for (const a of [annee - 1, annee]) for (let mo = 1; mo <= 12; mo++) bud.run(C.presta, a, mo, 13500000 + mo * 150000);
  db.close();

  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const tete = b64({ alg: 'HS256', typ: 'JWT' });
  const corps = b64({ id: userId, email: 'finance.banc@topcenter.cg', role: 'finance', roles: ['finance'], nom: 'FINANCE', prenom: 'Banc', jti: 'banc-tresorerie', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 4 * 3600 });
  return `${tete}.${corps}.${crypto.createHmac('sha256', env.JWT_SECRET).update(`${tete}.${corps}`).digest('base64url')}`;
}

async function main() {
  const jeton = seed();
  const log = fs.openSync(logPath, 'a');
  const server = spawn(process.execPath, ['backend/server.js'], { cwd: root, env, stdio: ['ignore', log, log] });
  // Interrompu (Ctrl+C, kill) : le serveur part avec le banc, pas d'orphelin.
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.kill('SIGTERM'); process.exit(130); });
  try {
    let ok = false;
    for (let i = 0; i < 60 && !ok; i++) { try { ok = (await fetch(`${baseURL}/api/health`)).ok; } catch (_) {} if (!ok) await sleep(250); }
    if (!ok) throw new Error('serveur indisponible');
    const erreurs = [];
    for (const periode of ['jour', 'semaine', 'mois', 'trimestre', 'exercice']) {
      const r = await fetch(`${baseURL}/api/operations/pilotage?periode=${periode}`, { headers: { Authorization: `Bearer ${jeton}` } });
      const d = await r.json();
      if (!r.ok) { erreurs.push(`${periode} : HTTP ${r.status} ${d.error || ''}`); continue; }
      const enc = d.pont.encaissements.reduce((s, x) => s + x.montant, 0), dec = d.pont.decaissements.reduce((s, x) => s + x.montant, 0);
      const ecart = Math.round(d.pont.cloture - d.pont.ouverture - enc + dec - (d.pont.ecart || 0));
      console.log(`[${periode}] tranches=${d.serie.length} prévisionnel=${d.previsionnel_disponible} ouverture=${d.pont.ouverture} clôture=${d.pont.cloture} jour=${JSON.stringify(d.jour)}`);
      if (ecart !== 0) erreurs.push(`${periode} : le pont ne retombe pas sur la clôture (${ecart})`);
      if (!d.previsionnel_disponible) erreurs.push(`${periode} : prévisionnel absent pour un compte finance`);
    }
    const j = (await (await fetch(`${baseURL}/api/operations/pilotage?periode=jour`, { headers: { Authorization: `Bearer ${jeton}` } })).json()).jour;
    if (j.decaissements !== 609075 || j.nb_decaissements !== 3 || j.encaissements !== 300000) erreurs.push('flux du jour inattendus : ' + JSON.stringify(j));
    if (erreurs.length) throw new Error(erreurs.join(' ; '));
    console.log('banc_tresorerie_isolated: OK');
    if (garder) {
      fs.writeFileSync(path.join(tempDir, 'acces.json'), JSON.stringify({ url: baseURL, jeton }), { mode: 0o600 });
      console.log(`Serveur gardé ouvert sur ${baseURL} — accès dans ${path.join(tempDir, 'acces.json')}`);
      await new Promise(() => {});
    }
  } finally {
    if (!garder) server.kill('SIGTERM');
  }
}
main().catch(e => {
  console.error(e.message);
  try { console.error(fs.readFileSync(logPath, 'utf8').split('\n').slice(-20).join('\n')); } catch (_) {}
  process.exit(1);
});
