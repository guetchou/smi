# Prévision mensuelle

Un préparateur désigné regroupe les flux d'un mois. Il peut enregistrer un brouillon incomplet. La soumission fige les données en cours de revue. Le DG ou son délégataire habilité valide ou renvoie une ligne avec un motif. L'approbation crée une référence budgétaire qui ne lance aucun paiement. Un changement ultérieur passe par une nouvelle version et conserve la précédente.

| Source | Flux retenu | Contrôle |
| --- | --- | --- |
| Paie | Net, cotisations et retenues par échéance | Exclure les doublons entre le brut et ses composants. Protéger les données nominatives. |
| Achats et fournisseurs | Reste dû par facture ou engagement | Relier commande, facture et paiement sur une même ligne de suivi. |
| Dettes et avances | Principal et frais encore payables | Vérifier le montant initial et les versements déjà rattachés. |
| Clients | Encaissements attendus | Rapprocher les paiements partiels et leur date effective. |
| Trésorerie | Solde d'ouverture et flux externes | Exclure les virements internes des totaux consolidés. |
| Dolibarr | Pièce comptable confirmée | Conserver le statut comptable indépendamment du paiement. |

## Plan de livraison

1. Contrat des lignes, validation XAF, calcul des flux et protection contre les doublons.
2. Persistance des versions et des habilitations. Écran de brouillon et soumission dans le Parapheur. Retour DG sur une ligne, notification au préparateur, approbation avec historique.
3. Raccordements aux données sources et rapprochement à la ligne. Recette MySQL, Chrome et Dolibarr sandbox avant mise en production.

Recette de novembre. Les salaires totalisent 1 321 600 XAF. L'abonnement représente 120 200 XAF. Dans le scénario où 246 500 XAF ont déjà été réglés sur 400 000 XAF, le reste est 153 500 XAF. La somme des sorties est alors 4 237 446 XAF. Le Word affiche 4 237 300 XAF et l'écart de 146 XAF doit être documenté sur pièce. Les encaissements attendus et le solde d'ouverture ne sont pas fournis.
