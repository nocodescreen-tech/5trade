# OB 5 étoiles sur R_75 : contrôle du moteur Radar

Le script de lecture seule `node api/tools/audit-ob5-r75.cjs` rejoue le même diagnostic OB aligné H4 que le Radar. Il utilise R_75 du flux public Deriv, H4 pour le biais, H1 pour la zone, M15 pour la structure et M5 pour le déclenchement. À chaque M5, seules les clôtures déjà disponibles sont passées au moteur, sur au plus 300 bougies contiguës par unité. Aucune interpolation.

| Fenêtre UTC (fin exclue) | M5 évaluées | Biais H4 non directionnel | Pas de zone H1 fraîche et compatible au retour | Confirmations |
| --- | ---: | ---: | ---: | ---: |
| 7–10 décembre 2026 | 864 | 481 | 383 | 0 |
| 10–13 décembre 2026 | 864 | 191 | 673 | 0 |
| Total | 1 728 | 672 | 1 056 | 0 |

Les refus comptent des clôtures, pas des zones uniques. Les deux fenêtres utilisent la même convention, sans retoucher les seuils. Rien n'a atteint l'étape de confirmation M15 : aucune simulation de rendement, de sorties ou de frais n'est justifiée sur cet échantillon. Ce test ne couvre pas les retournements contre le biais H4 ni d'autres instruments. Aucun signal ou ordre n'a été envoyé.
