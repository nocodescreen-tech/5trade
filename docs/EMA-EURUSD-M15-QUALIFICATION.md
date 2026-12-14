# EMA 9/21 + Structure : preuve de détection, pas autorisation de publier

Le 14 décembre 2026, le moteur EMA + Structure de 5Trade a été rejoué en lecture seule sur les clôtures réelles EUR/USD M15 du flux public Deriv du 7 au 11 décembre. Fenêtre : 60 à 300 bougies alignées et continues ; aucune bougie remplie artificiellement, aucun futur utilisé par le détecteur. Audit conservateur sans réutilisation avant une coupure, donc pas une reproduction de la passerelle de jours fériés du Radar.

- 468 clôtures reçues et alignées dans la fenêtre, 409 évaluables ; 59 écartées faute d'historique continu. Une bougie hors-grille exclue.
- 23 croisements EMA 9/21 observés sur les 409 clôtures, dont 4 dans le sens de la structure et 19 écartés. Ces quatre événements historiques ne sont pas des alertes.
- Empreinte SHA-256 de la série normalisée, historique de calcul inclus : `cd218c5e29c03f1aa1763baa8a9721a8a45fef201af3749d76d25dc1d20a53df`.

Un brouillon peut être limité au symbole exact `symbol:frxeurusd:deriv` et à une unité d'exécution M15, sans faire hériter les autres paires ou fournisseurs de ces observations. Ce changement n'enregistre ni n'active une stratégie. Ne pas remplacer la règle complète par R9 seul : R9 ne vérifie pas la structure. Il reste à transcrire les sorties et à mesurer coûts, glissement et invalidations sur un échantillon distinct avant toute publication ou affirmation de performance. L'audit ci-dessus ne calcule ni rentabilité ni taux de réussite et n'a envoyé ni signal ni ordre.
