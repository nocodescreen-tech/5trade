# 5Trade · Recette des tracés V3 · incrément 1

PR [#189](https://github.com/nocodescreen-tech/5trade/pull/189), branche `feat/chart-geometry-v2`. Les tracés restent des observations. Ce changement ne déclenche ni signal, ni ordre, ni notification et ne touche aucun compte de courtage.

## Livré dans cet incrément

- `frontend/src/features/chart-auto-draw.js` : sépare les supports/résistances, zones locales, triangles, lignes de tendance, Fibonacci et CRT. Les pivots exigent deux voisines clôturées de chaque côté, chronologiquement adjacentes.
- `frontend/src/features/chart-fibonacci.js` : impulsion confirmée par une clôture au-delà d'une structure déjà visible, pivot d'arrivée confirmé, déplacement minimum de 1,5 ATR antérieur à la cassure. Avec origine A et extrémité B, retracement = B + (A − B) × ratio ; extension à deux points = A + (B − A) × ratio ; projection à trois points = C + (B − A) × ratio, C étant la correction confirmée. Golden Zone 0,618–0,65 et OTE 0,62–0,79 sont des bandes distinctes. Une clôture au-delà de l'origine invalide sans déplacer les ancrages.
- `frontend/src/features/chart-trendlines.js` : deux ancrages temps/prix réels, pente calculée sur le temps, troisième contact indépendant dans 0,35 ATR, transitions candidate/confirmée/cassée/retestée/fausse cassure. La cassure exige une clôture au-delà de la tolérance. L'historique est calculé pour l'échantillon courant, non sauvegardé en base.
- `frontend/src/features/chart-crt.js` : High, Low, (High + Low) / 2, Ouverture et Clôture de référence. Balayage d'un seul bord puis réintégration sur bougie clôturée ; confirmation sur une autre clôture au-delà d'un pivot de structure connu avant le sweep. Double sweep ambigu rejeté. Limite temporelle et invalidation explicites. Profils graphiques locaux et W1/D1, D1/H1, H4/M15, H4/M5, H1/M5, M15/M1 proposés comme observations facultatives ; pas de bougies d'une autre unité substituées en cas de manque. Le navigateur contrôle le couple instrument/fournisseur de la réponse.
- `frontend/src/app.jsx`, `frontend/build/app.js`, `frontend/index.html` : neuf interrupteurs de tracé séparés, compteurs par catégorie, persistance locale des préférences, actions Tout afficher/Tout masquer/Réinitialiser. Un changement de marché ne recycle pas les bougies du marché précédent.
- `api/tests/chart-{auto-draw,crt,fibonacci,trendlines}.test.js`, `tools/test-chart-geometry-browser.py` : preuve algorithmique et recette Chromium sur données de test déterministes ; aucune route de trading exécutée en production.

## Reproduire

```sh
npm --prefix api ci --omit=dev
npm test
node --test api/tests/*.test.js
node frontend/build.js
python3 -m http.server 8791 --bind 127.0.0.1 -d frontend
# Dans un autre terminal avec Playwright Python et Chromium :
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/chemin/chromium python3 tools/test-chart-geometry-browser.py
```

Les captures Chromium au format desktop et mobile portent sur Fibonacci, Golden Zone et OTE sur chandeliers fictifs. Le test vérifie des tracés réellement peints sur le canvas, l'indépendance des boutons, le rechargement des préférences et l'absence de débordement horizontal. Les prix exacts et l'orientation sont vérifiés à part par les tests mathématiques. Ce n'est pas une validation de marché ou un test sur téléphone physique.

## Contrôle distinct sur bougies historiques

Lecture publique Deriv, sans connexion à un compte (17 décembre, UTC) : R_75, 209 clôtures M15 du 15 décembre 06:45 au 17 décembre 10:45 ; 209 clôtures H4 du 12 novembre 12:00 au 17 décembre 04:00 (horodatages d’ouverture). Le rejeu local a calculé 3 supports/résistances, 20 niveaux/projections Fibonacci et 2 trendlines. La référence CRT H4 ouverte à 04:00 a été correctement associée au M15, puis invalidée faute de réintégration sur la bougie de balayage. Ce contrôle du moteur ne prouve ni le rendu sur ces données ni la rentabilité.

## Restant à qualifier ou implémenter

- Recette navigateur sur historique réel et vérification graphique des références HTF, du zoom, du déplacement, du comportement en thème clair, ainsi que des changements de marché et d'unité sur toute l'interface.
- Cycles persistants PostgreSQL, réconciliation après redémarrage, registre et inspection universels, réglages associés aux fiches, sessions CRT métier et tests live/backtest sur la même version.
- Catalogue restant (structure interne/externe, canaux, SMC/ICT complet, chandeliers, indicateurs et figures restants), plus auto-compilation et qualification réellement unifiées. Les fonctionnalités déjà présentes ailleurs dans l'application n'ont pas été qualifiées par cet incrément.
- Aucun statut commercial ou rendement ne découle de ces tests. Rester en brouillon jusqu'à la validation du commit exact et des contrôles requis, et ne pas déployer avant vérification de la sauvegarde.

## Retour arrière

Sur la branche de PR, annuler le commit de l'incrément avec `git revert <sha>`, sans réécrire l'historique. En cas de mise en production ultérieure, repromouvoir le dernier SHA sain relevé sur Hostless et revérifier Terminal, données, alertes et santé. Cet incrément ne modifie pas de schéma PostgreSQL ; ne pas restaurer les données en cas de simple régression graphique.
