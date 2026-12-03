# 5TRADE — Registre de consolidation et critères d'acceptation

Mis à jour : 1 décembre 2026. Ce registre décrit les preuves disponibles, pas un pourcentage de rentabilité ou de réalisation. Les tests CI ne remplacent pas les tests navigateur, broker et marché réel. Aucune exécution réelle n'est autorisée par cette feuille de route.

## Règles de développement
- Traiter un bloc fonctionnel complet (backend, interface, persistance, tests et erreurs), sans solliciter une approbation pour chaque petite correction.
- Conserver les branches de travail et ne fusionner que lorsque les contrôles sont réussis; éviter de fusionner des PR concurrentes redondantes sans réconciliation.
- Pour chaque module, distinguer code intégré, vérification automatique et validation opérationnelle.
- Toute modification critique doit prévoir rollback, tests de non-régression et résultat vérifiable.
- Aucun signal ne constitue une promesse de gain. Les ordres réels restent suspendus jusqu'à validation indépendante et autorisation explicite.
- Les travaux sur des services réels ne sont validés qu'avec les preuves de leur fonctionnement; ne jamais enregistrer de secrets dans Git.

## Registre
| ID | Module | État / preuve | Critère restant |
|---|---|---|---|
| 01 | Décision | Partiel : moteur existant | Cohérence live/scan/chat/backtest, cycle de vie, refus expliqués |
| 02 | Marchés adaptatifs | PR #23/#25 intégrées : classement et diagnostics contextuels par classe | Calibration indépendante et mesures complémentaires |
| 03 | Stratégies | PR #17 et #20 intégrées : compatibilité commune scanner/surveillance et sélection stricte | Exécution stricte partout, éditeur, versionnement et validation |
| 04 | MTF | PR #30 fusionnée dans `main` (`b09d2c9`), CI fonctionnelle et sécurité réussies | Acceptation réelle et cohérence des anciens parcours de diagnostic/rejeu |
| 05 | SMC/ICT | Consolidé sur `refactor/5trade-pro-v2` (`cd1150c`) : BOS/CHoCH, BSL/SSL sweeps, Order Blocks, FVG/Inverse FVG, Premium/Discount/OTE sans look-ahead, câblé sur `/api/smc/analyze` | Intégration UI des preuves par stratégie et validation sur données live |
| 06 | Données live | PR #24 intégrée : archive par fournisseur et contrôle des bougies clôturées | Ingestion réelle, reprise et mesure de la fraîcheur |
| 07 | Macro | PR #20/#25 intégrées : file persistante et contrôle strict sur décision/scan | Calendrier réel, publication et livraison à valider |
| 08 | Order flow | À qualifier | Distinguer vraies données transactionnelles et estimations |
| 09 | Risque | PR #19 intégrée : CI réussie avant fusion | Validation réelle des contraintes de compte, coût, marge et plafonds |
| 10 | Positions | À valider | TP/SL, cycle de vie, journal, cohérence avec courtier démo |
| 11 | Courtiers | Exécution Deriv suspendue | Contrats, autorisations, démo, réconciliation et protection |
| 12 | Agent IA | Partiel : diagnostic protégé #17, initialisation après DB #22 | Outils, permissions, budget, vérification et refus d'invention |
| 13 | Mémoire | PR #22 intégrée : notes typées PostgreSQL/fichier, consultation/désactivation | Persistance, édition, isolation et confirmation de sauvegarde |
| 14 | Apprentissage | PR #22 intégrée : propositions persistées et promotion automatique suspendue | Données hors échantillon, promotion contrôlée, rollback |
| 15 | Skills | PR #22 intégrée : DATA_DIR, tests conservés, approbation par empreinte | Spécifications déclaratives, tests, autorisations; code arbitraire interdit |
| 16 | Temps | PR #20 intégrée : notifications de session en file persistante | Horaires broker, jours fériés et livraison réelle |
| 17 | Backtest | PR #22 intégrée : format des bougies, clôture H1 et horizon complet dans le rejeu apprentissage | Mêmes règles que live, coûts et chronologie, walk-forward |
| 18 | Statistiques | PR #23 intégrée : walk-forward et bootstrap exploratoires | Validation indépendante, biais de sélection, intervalles d'incertitude |
| 19 | Paper trading | PR #17 et #21 intégrées : observations OHLC, suivi PostgreSQL, leases et issues indisponibles explicites | Tests réels de collecte/résolution; portefeuille démo et coûts de remplissage séparés |
| 20 | Interface | PR #18 intégrée : sidebar, mode compact, indicateurs | Acceptation visuelle desktop/mobile, refonte des écrans métier |
| 21 | Pages | PR #18/#25 intégrées : routes existantes et laboratoire de recherche | Refonte des autres écrans métier et tests E2E |
| 22 | Notifications | Partiel : briefing sécurisé #14 et file PostgreSQL des alertes programmées #20 | Telegram réel, file d'attente, alertes, déduplication et livraison |
| 23 | Backend | À améliorer | Découpage modulaire sans régression, API documentée |
| 24 | Stockage | Partiel : observations PostgreSQL #17/#21 et outbox #20 | Migrations, transactions, sauvegarde et restauration testées |
| 25 | Sécurité | PR #14 et #17 intégrées | Audit des accès, CSRF/XSS/SSRF, secrets, pentest autorisé |
| 26 | Observabilité | À compléter | Santé, latence, sources, jobs, notifications, logs |
| 27 | Production | CI existante; release non validée | E2E, staging, restauration, charge, pentest et release |

## Preuves GitHub
- [PR #14 — sécurité navigateur et briefing](https://github.com/nocodescreen-tech/5trade/pull/14)
- [PR #17 — scanner et observations prospectives](https://github.com/nocodescreen-tech/5trade/pull/17)
- [PR #18 — shell du terminal](https://github.com/nocodescreen-tech/5trade/pull/18)
- [PR #19 — exposition et dimensionnement](https://github.com/nocodescreen-tech/5trade/pull/19)
- [Exécutions CI](https://github.com/nocodescreen-tech/5trade/actions)

- [PR #20 — surveillance et notifications planifiées](https://github.com/nocodescreen-tech/5trade/pull/20)
- [PR #21 — suivi prospectif fiable](https://github.com/nocodescreen-tech/5trade/pull/21)

## Définition de terminé
Un module est terminé seulement après intégration, tests de non-régression, vérification de ses dépendances et preuves d'acceptation pertinentes. Les branches historiques #2, #5, #6, #9 et #16 doivent être réconciliées avec les changements effectivement intégrés, et non fusionnées aveuglément.

## Lot intégré — 1 décembre 2026

[PR #22](https://github.com/nocodescreen-tech/5trade/pull/22) (fusionnée après CI réussie) : apprentissage avec propositions persistées et promotion automatique suspendue, mémoire typée PostgreSQL/fichier, stockage des skills générés dans DATA_DIR, démarrage de l'agent après DB.init et plans limités aux instruments actifs. Vérifications CI réussies avant fusion ; acceptation manuelle reportée. Comparaison hors échantillon spécifique au candidat, approbation indépendante, historique vérifiable des skills et ordonnanceur durable restent à compléter.

## Recherche quantitative — 1 décembre 2026

[PR #23](https://github.com/nocodescreen-tech/5trade/pull/23) intégrée après CI : walk-forward borné, coûts connus, empreintes des profils, compatibilité timeframe, suppression des bonus historiques non validés. Recherche exploratoire, mono-timeframe, sans promotion ni exécution réelle. [PR #24](https://github.com/nocodescreen-tech/5trade/pull/24) intégrée après CI : archives par fournisseur, contrôle de clôture et empreinte des données. Les données historiques anciennes sont conservées et doivent être réingérées depuis leur source pour entrer dans cette archive. Ingestion réelle, restauration des archives et validation MTF historique restent à vérifier.

## Contexte de marché et interface de recherche — 1 décembre 2026

[PR #25](https://github.com/nocodescreen-tech/5trade/pull/25) intégrée après réussite des deux contrôles CI : diagnostic descriptif commun par classe, contrôle macro et qualité sur le parcours live, API contexte et interface walk-forward dans Journal > Backtests. Aucune calibration ni direction prédictive démontrée. Validation visuelle et réelle à effectuer.

## Broker Center — 1 décembre 2026

[PR #26](https://github.com/nocodescreen-tech/5trade/pull/26) intégrée après CI : lecture du portefeuille Options démo via OTP, vérification du type de compte auprès de Deriv, normalisation des contrats ouverts, affichage séparé du journal local, limites de lecture et refus des achats/ventes. Connexion réelle au compte démo et acceptation UI à valider.

## Centre opérationnel — 1 décembre 2026

[PR #28](https://github.com/nocodescreen-tech/5trade/pull/28) intégrée après CI : état système local, file Telegram programmée, mémoire typée avec création/désactivation, examen des compétences déclaratives et de leurs exemples, registre des candidats d’apprentissage dans l’interface. Aucun test de livraison externe ni activation automatique d’un skill ou d’un candidat.

[PR #27](https://github.com/nocodescreen-tech/5trade/pull/27) intégrée après CI : risque cumulé conservateur, refus des montants inconnus, capital/plafonds serveur, valorisation par fournisseur et clôtures fraîches. Le modèle local n'est pas une mesure de risque courtier.

## Module 04 — lot de consolidation

[PR #30](https://github.com/nocodescreen-tech/5trade/pull/30) : le direct et le flux SSE partagent leur calcul, le flux ne crée plus de position au journal, les unités de chaque stratégie sont séparées et les bougies doivent être closes à l'instant de décision. Le walk-forward utilise les historiques par fournisseur et les confirmations disponibles à chaque pas, sans bougies supérieures futures. Les données insuffisantes sont refusées. CI fonctionnelle réussie sur 2f3bdff ; la CI sécurité a signalé CVE-2026-140009 dans ws 8.22.0. Mise à jour proposée vers 8.23.0, à vérifier avec npm ci et npm audit (contrôle conservé). Aucune fusion ni acceptation en production à ce stade. Les parcours historiques anciens et l'écran de confluence doivent encore être vérifiés. Aucun ordre réel autorisé.

## Lot consolidé — cohérence des diagnostics et fondations SMC

PR #30 : correction de l'ancienne route confluence (variable non définie), projection de la décision canonique, sélection manuelle sans repli automatique, diagnostic brut non exécutable et ancien rejeu explicitement mono-timeframe. R1 distingue EQL/EQH, écarte les balayages ambigus et utilise les niveaux disponibles avant la bougie de déclenchement. R2 ne valide qu'un franchissement de clôture nouveau sur un pivot déjà confirmé. Les séries insuffisantes ne sont plus complétées avec des bougies ouvertes. Le scanner respecte le rôle d'exécution. Tests ajoutés ; CI et acceptation réelles à confirmer. Les autres règles SMC, l'intégration UI des preuves par stratégie, et la refonte complète restent ouvertes.

## Consolidation de la recherche historique

Le chargeur MTF commun couvre le rejeu manuel, le holdout et le walk-forward : profils figés, même fournisseur, bougies closes, contrôle qualité strict, couverture de chauffe, empreintes SHA-256 et preuves antérieures à chaque décision. Un rejeu incomplet n'est pas un résultat valide. Le mode automatique ancien reste exploratoire, et les résultats sans échantillon ne sont pas transformés en taux de réussite nul. Les coûts déclarés ne reproduisent pas nécessairement les exécutions réelles ; le calendrier historique reste à valider. Aucun changement de stratégie active ni ordre réel. Tests du scanner corrigés pour le nouveau motif explicite de refus. CI à confirmer avant fusion.
