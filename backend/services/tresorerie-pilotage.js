'use strict';
/*
 * Position de trésorerie — agrégats en lecture seule pour l'écran
 * Finance > Mouvements caisse/banque (PRD-tresorerie-pilotage-20261202).
 *
 * Règles :
 *  - seules les opérations validées comptent ;
 *  - les virements internes sont neutralisés dans les flux (ils déplacent
 *    l'argent entre comptes, ils n'en créent pas) mais pas dans les soldes ;
 *  - le périmètre de caisse de l'utilisateur s'applique comme dans le
 *    journal : un flux n'est compté que si tous ses comptes sont visibles ;
 *  - aucune écriture. Les calculs de dates se font sur des chaînes
 *    AAAA-MM-JJ en UTC pour ne dépendre d'aucun fuseau.
 */

const PERIODES = ['jour', 'semaine', 'mois', 'trimestre', 'exercice'];
const NB_PERIODES = { jour: 8, semaine: 8, mois: 12, trimestre: 5, exercice: 3 };
const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const JOUR = 86400000;

const arrondi = v => Math.round((Number(v) || 0) * 100) / 100;
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const versDate = s => new Date(String(s).slice(0, 10) + 'T00:00:00Z');
const versIso = d => d.toISOString().slice(0, 10);
const ajouterJours = (s, n) => versIso(new Date(versDate(s).getTime() + n * JOUR));
const dateDe = v => (v instanceof Date ? versIso(v) : String(v || '').slice(0, 10));

function aujourdHuiLocal(now = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

function debutSemaine(s) {
  const d = versDate(s), dow = d.getUTCDay();
  return ajouterJours(s, -(dow === 0 ? 6 : dow - 1));
}
function finMois(a, m) { return versIso(new Date(Date.UTC(a, m, 0))); }
function numeroSemaine(s) {
  const d = versDate(s);
  const jeudi = new Date(d.getTime() + (3 - ((d.getUTCDay() + 6) % 7)) * JOUR);
  const premierJeudi = new Date(Date.UTC(jeudi.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((jeudi - premierJeudi) / JOUR - 3 + ((premierJeudi.getUTCDay() + 6) % 7)) / 7);
}

/** Découpe en tranches : la dernière est celle en cours et s'arrête à aujourd'hui. */
function tranches(periode, aujourdHui) {
  if (!PERIODES.includes(periode)) periode = 'mois';
  const n = NB_PERIODES[periode];
  const [a, m] = aujourdHui.split('-').map(Number);
  const out = [];
  for (let k = n - 1; k >= 0; k--) {
    let debut, fin, libelle;
    if (periode === 'jour') {
      debut = fin = ajouterJours(aujourdHui, -k);
      const d = versDate(debut);
      libelle = k === 0 ? 'Auj.' : `${d.getUTCDate() === 1 ? '1er' : d.getUTCDate()} ${MOIS_COURTS[d.getUTCMonth()]}`;
    } else if (periode === 'semaine') {
      debut = ajouterJours(debutSemaine(aujourdHui), -7 * k);
      fin = ajouterJours(debut, 6);
      libelle = 'S' + numeroSemaine(debut);
    } else if (periode === 'mois') {
      const d = new Date(Date.UTC(a, m - 1 - k, 1));
      debut = versIso(d);
      fin = finMois(d.getUTCFullYear(), d.getUTCMonth() + 1);
      libelle = MOIS_COURTS[d.getUTCMonth()];
    } else if (periode === 'trimestre') {
      const q0 = Math.floor((m - 1) / 3) - k;
      const d = new Date(Date.UTC(a, q0 * 3, 1));
      const q = Math.floor(d.getUTCMonth() / 3) + 1;
      debut = versIso(d);
      fin = finMois(d.getUTCFullYear(), d.getUTCMonth() + 3);
      libelle = `T${q} ${String(d.getUTCFullYear()).slice(2)}`;
    } else {
      debut = `${a - k}-01-01`;
      fin = `${a - k}-12-31`;
      libelle = String(a - k);
    }
    const enCours = k === 0;
    if (enCours && fin > aujourdHui) fin = aujourdHui;
    out.push({ debut, fin, libelle: enCours && periode !== 'jour' && periode !== 'mois' && periode !== 'semaine' ? libelle + '*' : libelle, en_cours: enCours });
  }
  return { periode, tranches: out };
}

/** Variation de solde d'un compte pour une ligne agrégée (date, type, comptes, montant). */
function effets(ligne) {
  const m = num(ligne.montant);
  const pos = Number(ligne.position_id), src = ligne.position_source_id == null ? null : Number(ligne.position_source_id);
  if (ligne.type_op === 'encaissement') return [[pos, m]];
  if (ligne.type_op === 'decaissement') return [[pos, -m]];
  if (ligne.type_op === 'virement') return src == null ? [[pos, m]] : [[pos, m], [src, -m]];
  return [];
}

function fluxVisible(ligne, visibles) {
  if (visibles === null) return true;
  if (!visibles.has(Number(ligne.position_id))) return false;
  return ligne.position_source_id == null || visibles.has(Number(ligne.position_source_id));
}

/** Solde cumulé des comptes visibles à la fin de chaque date demandée. */
function soldesAuxDates(positions, lignes, dates) {
  const ordre = [...dates].sort();
  const parDate = [...lignes].sort((x, y) => dateDe(x.date).localeCompare(dateDe(y.date)));
  const solde = new Map(positions.map(p => [Number(p.id), num(p.solde_initial)]));
  const res = new Map();
  let i = 0;
  for (const d of ordre) {
    while (i < parDate.length && dateDe(parDate[i].date) <= d) {
      for (const [id, v] of effets(parDate[i])) if (solde.has(id)) solde.set(id, solde.get(id) + v);
      i++;
    }
    res.set(d, new Map([...solde].map(([k, v]) => [k, arrondi(v)])));
  }
  return res;
}

/** Garde les n plus gros postes et regroupe le reste sous « autre ». */
function regrouper(postes, n, autre) {
  const tries = postes.filter(p => num(p.total) > 0).sort((x, y) => num(y.total) - num(x.total));
  const tete = tries.slice(0, n).map(p => ({ libelle: p.libelle || 'Non affecté', montant: arrondi(p.total) }));
  const reste = tries.slice(n).reduce((s, p) => s + num(p.total), 0);
  if (reste > 0) tete.push({ libelle: autre, montant: arrondi(reste), autre: true });
  return tete;
}

/** Répartit le prévisionnel mensuel sur les tranches, au prorata des jours. */
function prevuParTranche(tranchesListe, prevuMensuel) {
  if (!prevuMensuel || !prevuMensuel.size || ![...prevuMensuel.values()].some(v => v > 0)) return null;
  return tranchesListe.map(t => {
    let total = 0;
    for (let d = t.debut; d <= (t.en_cours ? finTrancheComplete(t) : t.fin); d = ajouterJours(d, 1)) {
      const [a, m] = d.split('-').map(Number);
      const jours = versDate(finMois(a, m)).getUTCDate();
      total += num(prevuMensuel.get(`${a}-${m}`)) / jours;
    }
    return arrondi(total);
  });
}
// L'objectif d'une tranche en cours reste celui de la tranche entière :
// comparer 10 jours de réalisé à 10 jours d'objectif se lit déjà sur l'écart.
function finTrancheComplete(t) { return t.fin_complete || t.fin; }

/**
 * Assemble la réponse à partir des lignes brutes. Fonction pure : la route
 * fait les requêtes, ce calcul est testé sans base.
 */
function construire({ periode, aujourdHui, positions, lignes, categories, clients, controles, prevuMensuel, visibles }) {
  const { periode: p, tranches: ts } = tranches(periode, aujourdHui);
  // Fin complète de la tranche en cours, pour le prévisionnel.
  const derniere = ts[ts.length - 1];
  if (p === 'semaine') derniere.fin_complete = ajouterJours(derniere.debut, 6);
  else if (p === 'mois') { const [a, m] = derniere.debut.split('-').map(Number); derniere.fin_complete = finMois(a, m); }
  else if (p === 'trimestre') { const [a, m] = derniere.debut.split('-').map(Number); derniere.fin_complete = finMois(a, m + 2); }
  else if (p === 'exercice') derniere.fin_complete = derniere.debut.slice(0, 4) + '-12-31';

  const vis = visibles ? new Set(visibles.map(Number)) : null;
  const comptes = positions.filter(x => vis === null || vis.has(Number(x.id)));
  const flux = lignes.filter(l => l.type_op !== 'virement' && fluxVisible(l, vis));

  const serie = ts.map(t => {
    let enc = 0, dec = 0;
    for (const l of flux) {
      const d = dateDe(l.date);
      if (d < t.debut || d > t.fin) continue;
      if (l.type_op === 'encaissement') enc += num(l.montant); else dec += num(l.montant);
    }
    return { libelle: t.libelle, debut: t.debut, fin: t.fin, en_cours: t.en_cours, encaissements: arrondi(enc), decaissements: arrondi(dec) };
  });
  const prevu = prevuParTranche(ts, prevuMensuel);
  if (prevu) serie.forEach((s, i) => { s.previsionnel = prevu[i]; });

  // Jour : bandeau « Flux du jour »
  const jour = { encaissements: 0, decaissements: 0, nb_encaissements: 0, nb_decaissements: 0 };
  for (const l of flux) {
    if (dateDe(l.date) !== aujourdHui) continue;
    if (l.type_op === 'encaissement') { jour.encaissements += num(l.montant); jour.nb_encaissements += num(l.nb); }
    else { jour.decaissements += num(l.montant); jour.nb_decaissements += num(l.nb); }
  }
  jour.encaissements = arrondi(jour.encaissements);
  jour.decaissements = arrondi(jour.decaissements);
  jour.flux_net = arrondi(jour.encaissements - jour.decaissements);

  // Pont de trésorerie sur la tranche en cours
  const veille = ajouterJours(derniere.debut, -1);
  const [aC, mC] = aujourdHui.split('-').map(Number);
  const datesSoldes = [veille, derniere.fin];
  const finsDeMois = [];
  for (let k = 11; k >= 0; k--) {
    const d = new Date(Date.UTC(aC, mC - 1 - k, 1));
    const fm = k === 0 ? aujourdHui : finMois(d.getUTCFullYear(), d.getUTCMonth() + 1);
    finsDeMois.push({ libelle: MOIS_COURTS[d.getUTCMonth()], date: fm });
    datesSoldes.push(fm);
  }
  const soldes = soldesAuxDates(comptes, lignes, datesSoldes);
  const total = d => [...(soldes.get(d) || new Map()).values()].reduce((s, v) => s + v, 0);
  const ouverture = arrondi(total(veille));
  const cloture = arrondi(total(derniere.fin));
  const enc = regrouper(categories.filter(c => c.type_op === 'encaissement'), 2, 'Autres encaissements');
  const dec = regrouper(categories.filter(c => c.type_op === 'decaissement'), 4, 'Autres décaissements');
  const ecart = arrondi(cloture - ouverture - enc.reduce((s, x) => s + x.montant, 0) + dec.reduce((s, x) => s + x.montant, 0));
  const pont = { debut: derniere.debut, fin: derniere.fin, ouverture, cloture, encaissements: enc, decaissements: dec };
  // Virements avec un compte hors périmètre, ou opérations non catégorisées
  // absentes des postes : l'écart est montré, jamais absorbé en silence.
  if (Math.abs(ecart) >= 1) pont.ecart = ecart;

  const soldes_mensuels = {
    mois: finsDeMois.map(f => f.libelle),
    comptes: comptes.map(c => ({ id: Number(c.id), libelle: c.libelle || c.code || 'Compte', couleur: c.couleur || null, soldes: finsDeMois.map(f => soldes.get(f.date)?.get(Number(c.id)) ?? 0) })),
  };

  return {
    periode: p,
    aujourd_hui: aujourdHui,
    serie,
    previsionnel_disponible: Boolean(prevu),
    jour,
    pont,
    repartition_decaissements: regrouper(categories.filter(c => c.type_op === 'decaissement'), 4, 'Autres'),
    principaux_clients: (clients || []).slice(0, 5).map(c => ({ libelle: c.libelle || 'Tiers non renseigné', montant: arrondi(c.total) })),
    soldes_mensuels,
    controles: {
      non_comptabilisees: num(controles?.non_comptabilisees),
      sans_piece: num(controles?.sans_piece),
      depuis: aujourdHui.slice(0, 4) + '-01-01',
    },
  };
}

/** Requêtes + calcul. `allowedIds` vaut null pour un accès global. */
async function lirePilotage(db, { periode, allowedIds, avecPrevisionnel, now } = {}) {
  const aujourdHui = aujourdHuiLocal(now);
  const { periode: p, tranches: ts } = tranches(periode, aujourdHui);
  const derniere = ts[ts.length - 1];

  const scope = (where, params) => {
    if (allowedIds === null || allowedIds === undefined) return where;
    if (!allowedIds.length) return where + ' AND 1=0';
    const ph = allowedIds.map(() => '?').join(',');
    params.push(...allowedIds, ...allowedIds);
    return where + ` AND o.position_id IN (${ph}) AND (o.position_source_id IS NULL OR o.position_source_id IN (${ph}))`;
  };

  const positions = await db.query('SELECT id, code, libelle, couleur, solde_initial FROM positions WHERE actif = 1 ORDER BY ordre');
  // Toutes les dates : les soldes partent du solde initial. Agrégé par jour,
  // le volume reste de l'ordre de quelques milliers de lignes.
  const lignes = await db.query(`
    SELECT o.date, o.type_op, o.position_id, o.position_source_id, SUM(o.montant) AS montant, COUNT(*) AS nb
    FROM operations o
    WHERE o.statut = 'valide' AND o.date <= ?
    GROUP BY o.date, o.type_op, o.position_id, o.position_source_id
  `, [aujourdHui]);

  const pc = [derniere.debut, derniere.fin];
  const categories = await db.query(`
    SELECT o.type_op, c.nom AS libelle, SUM(o.montant) AS total
    FROM operations o LEFT JOIN categories c ON c.id = o.categorie_id
    ${scope("WHERE o.statut = 'valide' AND o.type_op IN ('encaissement','decaissement') AND o.date >= ? AND o.date <= ?", pc)}
    GROUP BY o.type_op, c.id, c.nom
  `, pc);

  const pk = [derniere.debut, derniere.fin];
  const clients = await db.query(`
    SELECT COALESCE(NULLIF(TRIM(o.tiers), ''), 'Tiers non renseigné') AS libelle, SUM(o.montant) AS total
    FROM operations o
    ${scope("WHERE o.statut = 'valide' AND o.type_op = 'encaissement' AND o.date >= ? AND o.date <= ?", pk)}
    GROUP BY COALESCE(NULLIF(TRIM(o.tiers), ''), 'Tiers non renseigné')
    ORDER BY total DESC
    LIMIT 5
  `, pk);

  const pctl = [aujourdHui.slice(0, 4) + '-01-01', aujourdHui];
  const controles = await db.queryOne(`
    SELECT
      COALESCE(SUM(CASE WHEN o.accounting_status NOT IN ('synced','cancelled','not_applicable') THEN 1 ELSE 0 END), 0) AS non_comptabilisees,
      COALESCE(SUM(CASE WHEN o.type_op = 'decaissement' AND (o.piece_justificative IS NULL OR o.piece_justificative = '') THEN 1 ELSE 0 END), 0) AS sans_piece
    FROM operations o
    ${scope("WHERE o.statut = 'valide' AND o.date >= ? AND o.date <= ?", pctl)}
  `, pctl);

  let prevuMensuel = null;
  if (avecPrevisionnel) {
    const annees = [...new Set(ts.flatMap(t => [Number(t.debut.slice(0, 4)), Number(t.fin.slice(0, 4))]))];
    const lignesPrevu = await db.query(`
      SELECT b.annee, b.mois, SUM(b.montant_prevu) AS montant
      FROM budgets b JOIN categories c ON c.id = b.categorie_id
      WHERE c.type = 'encaissement' AND b.annee IN (${annees.map(() => '?').join(',')})
      GROUP BY b.annee, b.mois
    `, annees);
    prevuMensuel = new Map(lignesPrevu.map(r => [`${Number(r.annee)}-${Number(r.mois)}`, num(r.montant)]));
  }

  return construire({
    periode: p, aujourdHui, positions, lignes, categories, clients, controles, prevuMensuel,
    visibles: allowedIds === undefined ? null : allowedIds,
  });
}

module.exports = { PERIODES, tranches, soldesAuxDates, regrouper, prevuParTranche, construire, lirePilotage, aujourdHuiLocal };
