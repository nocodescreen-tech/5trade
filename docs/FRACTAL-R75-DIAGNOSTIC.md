# Fractal Trend sur R_75 : lecture technique

Exécuter `node api/tools/audit-fractal-r75.cjs` pour reproduire la lecture après coup du moteur, sur les vraies bougies du flux public Deriv. Le test utilise M5 en exécution, M15 en confirmation, et uniquement des clôtures connues à la date évaluée. Aucun comblement des trous. Aucun ordre ni envoi de signal.

| Fenêtre UTC (fin exclue) | Clôtures M5 évaluées | Cassures relevées par le moteur partiel | Prix et EMA50/200 alignés | En plus, structure M15 dans le même sens |
| --- | ---: | ---: | ---: | ---: |
| 7–10 décembre 2026 | 864 | 33 | 27 | 15 |
| 10–13 décembre 2026 | 864 | 29 | 18 | 3 |
| Total | 1728 | 62 | 45 | 18 |

La relation prix/EMA50/EMA200 strictement ordonnée et l'obligation d'une structure M15 dans le même sens sont des hypothèses d'audit, non des règles définitives attribuées à la fiche. Le contraste entre les deux fenêtres interdit d'estimer une fréquence stable. Aucune de ces cassures n'est un signal validé : le pullback, les seuils ATR, les sorties et les coûts produit restent à coder et valider sur des données distinctes. Aucune rentabilité ni fréquence commerciale n'est calculée.

## Troisième fenêtre, règles inchangées

Du 4 au 7 décembre (fin UTC exclue), le même audit sur 864 clôtures M5 vérifiées donne 16 cassures, 7 alignées avec l'hypothèse EMA stricte, et 4 également alignées avec la structure M15. Empreinte des séries préparées : `9cb3794fb822c8fc69d2137e1c1ad4e34290dc675d04be340478634313765ee4`. Il s’agit toujours de lectures partielles : pas de qualification du pullback, des sorties ni du rendement net, et aucun envoi ou ordre.

Le statut du Radar provient de la décision du moteur : une confirmation M15 valable ne compense pas un ATR M5 nul ou un historique insuffisant. Aucune cassure après évaluation reste distincte de « non évaluée ».

Le contrat de diagnostic serveur `fractal-m5-m15-v1` versionne uniquement ce contrôle de données et de structure, ni les alertes ni une stratégie complète.

Sur cette troisième fenêtre, la simulation expérimentale de la PR #90, rejouée à paramètres inchangés (recherche du retour sur 12 barres, zone 0,5 ATR, marge 0,1 ATR, objectif 2R, limite 24 barres), ne trouve aucun retour qualifié après les filtres : aucun scénario à clôturer. Sur les deux premières fenêtres, elle produisait trois scénarios au total, un objectif et deux stops, soit 0R avant frais. Les règles exactes de la fiche (zone, gestion des sorties et coûts) restent non validées. Cette variante n'est pas retenue pour publication.
