# Qualification exacte V4 — incrément 1

Le catalogue intégré reste un comparateur de recherche ; ni un alias, ni un titre, ni le résultat d'un modèle ne valide une fiche importée. Le serveur relit le contrat exécutable et sa version avant et après le rejeu. L'API ne prend que l'identité de la fiche et du marché ; les résultats et les seuils ne viennent pas du client.

| Exigence | Implémentation | Preuve prévue |
| --- | --- | --- |
| Fiche et marchés exacts | Contrat immuable, empreinte du profil, instrument, fournisseur, unité | tests de version, de fournisseur et de données manquantes |
| Historique | Archives PostgreSQL, synchronisation Deriv au besoin, couverture MTF stricte | tests sans données, tests MTF et anti-look-ahead existants |
| Robustesse | Deux Walk-Forward isolés, coûts stressés à 150 %, stabilité (au moins deux fenêtres positives et deux tiers des fenêtres évaluées), borne basse à 5 % du bootstrap par blocs positive | tests de réussite/échec ; aucune preuve de rentabilité prétendue |
| Surveillance | File serveur, tentative au plus tôt toutes les six heures par cible, priorité aux moins récemment évaluées. Le scanner silencieux distingue une preuve qualifiée d'une observation et respecte la désactivation de la bibliothèque | tests de file durable PostgreSQL et exactitude des statuts |
| Autorisations | Aucune mutation du registre vers « validée », aucun accès ni appel de passage d'ordre, aucun changement des autorisations de publication | tests du service et des routes |

Périmètre opérationnel initial : contrats exécutables et versionnés sur indices synthétiques Deriv actifs, avec frais positifs configurés. Le rejeu spécialisé des fiches non compilables reste de la recherche ; aucun résultat de variante ne les promeut. Le contexte historique des autres marchés et la validation croisée live/rejeu ne sont pas prouvés. Le bootstrap n'est pas une estimation de rendement futur. Un résultat plus récent négatif remplace le statut précédent ; une preuve de plus de 24 h, une fiche modifiée ou désactivée, un changement de configuration des coûts ou du risque n'active plus le statut qualifié.

Un cycle automatique démarre après le serveur, sans navigateur, seulement sur PostgreSQL ; une cible est prise toutes les dix minutes. Les tables sont additives. `QUALIFICATION_EXACTE_V4=0` arrête le planificateur sans effacer les preuves. `/api/v4/qualify` lance le rejeu exact sur une cible ; le statut se lit avec l'identifiant de fiche et les paramètres de marché. Le scanner ne publie pas et le moteur de livraison conserve ses propres règles.

Tests locaux : `node --test api/tests/operational-qualification.test.js api/tests/walk-forward-candidate.test.js api/tests/scan-selection.test.js`. Le test PostgreSQL nécessite une base de recette `TEST_DATABASE_URL` ; ne pas pointer sur la production. Une CI verte ne vaut ni activation sur des données utilisateur ni validation sur Hostless.
