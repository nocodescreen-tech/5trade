# Fractal Trend sur R_75 : lecture technique

Exécuter `node api/tools/audit-fractal-r75.cjs` pour reproduire la lecture après coup du moteur, sur les vraies bougies du flux public Deriv. Le test utilise M5 en exécution, M15 en confirmation, et uniquement des clôtures connues à la date évaluée. Aucun comblement des trous. Aucun ordre ni envoi de signal.

| Fenêtre UTC (fin exclue) | Clôtures M5 évaluées | Cassures relevées par le moteur partiel | Prix et EMA50/200 alignés | En plus, structure M15 dans le même sens |
| --- | ---: | ---: | ---: | ---: |
| 7–10 décembre 2026 | 864 | 33 | 27 | 15 |
| 10–13 décembre 2026 | 864 | 29 | 18 | 3 |
| Total | 1728 | 62 | 45 | 18 |

La relation prix/EMA50/EMA200 strictement ordonnée et l'obligation d'une structure M15 dans le même sens sont des hypothèses d'audit, non des règles définitives attribuées à la fiche. Le contraste entre les deux fenêtres interdit d'estimer une fréquence stable. Aucune de ces cassures n'est un signal validé : le pullback, les seuils ATR, les sorties et les coûts produit restent à coder et valider sur des données distinctes. Aucune rentabilité ni fréquence commerciale n'est calculée.

## Variante de retour sur zone et de sortie

Hypothèse figée avant le rejeu : revisite, dans les 12 bougies M5 précédant la cassure, d'une zone de ±0,5 ATR autour du pivot opposé déjà confirmé. Direction confirmée en M15 et ordre strict prix/EMA50/EMA200. Entrée simulée à l'ouverture suivante, stop de l'autre côté du pivot à 0,1 ATR, objectif 2R, sortie à la clôture après 24 bougies si aucun niveau n'est touché. Pour une bougie ambiguë le stop est prioritaire ; un trou de données censure le cas. Le scénario n'est ni un ordre, ni une affirmation de fidélité intégrale à la fiche originale.

| Fenêtre UTC (fin exclue) | Retours sur zone | Objectifs | Stops | Résultat brut |
| --- | ---: | ---: | ---: | ---: |
| 7–10 décembre 2026 | 2 | 1 | 1 | +1R |
| 10–13 décembre 2026 | 1 | 0 | 1 | −1R |
| Total | 3 | 1 | 2 | 0R |

R désigne le risque initial simulé. Pas de coûts ni d'exécution réelle ; trois cas ne valident pas la stratégie. Ne pas publier cette variante. Le script permet de réexaminer les mêmes données sans anticiper les clôtures.
