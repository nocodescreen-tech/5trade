# Fractal Trend sur R_75 : lecture technique

Exécuter `node api/tools/audit-fractal-r75.cjs` pour reproduire la lecture après coup du moteur, sur les vraies bougies du flux public Deriv. Le test utilise M5 en exécution, M15 en confirmation, et uniquement des clôtures connues à la date évaluée. Aucun comblement des trous. Aucun ordre ni envoi de signal.

| Fenêtre UTC (fin exclue) | Clôtures M5 évaluées | Cassures relevées par le moteur partiel | Prix et EMA50/200 alignés | En plus, structure M15 dans le même sens |
| --- | ---: | ---: | ---: | ---: |
| 7–10 décembre 2026 | 864 | 33 | 27 | 15 |
| 10–13 décembre 2026 | 864 | 29 | 18 | 3 |
| Total | 1728 | 62 | 45 | 18 |

La relation prix/EMA50/EMA200 strictement ordonnée et l'obligation d'une structure M15 dans le même sens sont des hypothèses d'audit, non des règles définitives attribuées à la fiche. Le contraste entre les deux fenêtres interdit d'estimer une fréquence stable. Aucune de ces cassures n'est un signal validé : le pullback, les seuils ATR, les sorties et les coûts produit restent à coder et valider sur des données distinctes. Aucune rentabilité ni fréquence commerciale n'est calculée.
