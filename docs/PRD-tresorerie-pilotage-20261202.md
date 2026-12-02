# PRD — Refonte de « Mouvements caisse/banque » (2 décembre 2026)

## Problème

La page `/app/finance/operations` ne montre que le journal validé et trois totaux. On ne voit ni où est l'argent, ni ce qui a été dépensé aujourd'hui, ni comment le solde évolue. L'utilisateur demande de tout refaire à partir de la maquette validée (`Tala-maquettes/tresorerie-maquette.html`).

## Objectif

Deux vues dans la même page, sans changer l'adresse ni les droits :

1. **Trésorerie** (vue d'ouverture) : solde disponible, comptes, bandeau « Aujourd'hui », graphiques animés.
2. **Mouvements** : le journal actuel (tableau, filtres, actions), avec une barre de totaux et le filtre « Aujourd'hui ».

## Hors périmètre

- Aucune donnée métier modifiée. Les anomalies vues en production (approvisionnements classés en encaissements, solde d'ouverture de la caisse, BCH négative) feront l'objet d'une proposition séparée.
- Pas de nouveau statut. Les compteurs « À faire » n'affichent que ce que la base sait déjà : à approuver, éléments à vérifier, non comptabilisés (`accounting_status`), sans pièce (`piece_justificative`).

## Données

| Bloc | Source |
|---|---|
| Solde, comptes, flux du jour par compte | `GET /api/operations/positions` (existant) |
| Bandeau Aujourd'hui, journal, totaux | `GET /api/operations?debut&fin` (existant) |
| À approuver | `GET /api/operations/decaissements/pending-count` (existant) |
| Graphique combiné, cascade, donut, soldes par compte, top clients | **nouveau** `GET /api/operations/pilotage?debut&fin` — lecture seule, opérations validées, périmètre de caisse appliqué, virements internes exclus des flux |
| Objectif d'encaissement | `GET /api/budgets` ; masqué si le rôle n'y a pas accès ou si aucune prévision |

## Fichiers

- `frontend/js/pages/tresorerie-pilotage.js` (nouveau, graphiques SVG sans dépendance, même modèle que `comptabilite-generale.js`)
- `frontend/css/tresorerie-pilotage.css` (nouveau)
- `frontend/dashboard.html` : bloc `#page-operations` restructuré, chargement des deux fichiers
- `backend/routes/operations.js` : route `/pilotage`
- `tests/tresorerie_pilotage_test.js` (modèles des graphiques, échappement HTML, route en lecture seule, périmètre de caisse) ajouté à `npm test`

## Règles UX

Palette validée (entrées #257de0, sorties #f47230, objectif noir pointillé, soldes #5b6b8c), un seul axe par graphique, montants clés sur les étiquettes, unité « M XAF » affichée, animation respectant `prefers-reduced-motion`, icônes SVG (pas d'emojis), tableau en cartes sous 520 px.

## Plan

1. Branche `claude/tresorerie-pilotage` (worktree `/root/work-tresorerie`).
2. Route `/pilotage` + tests.
3. Module front + CSS + intégration dans `#page-operations`.
4. `npm test`, PR, CI.
5. Staging, recette Chrome DevTools (captures avant/après, ordinateur et 390 × 844).
6. Fusion et déploiement production, recette finale.
