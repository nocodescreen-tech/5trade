# 5Trade Pro : audit et refonte de la chaîne des signaux

Audit de la branche `main` à partir du commit `214aecc5cd98fad8485e11184909f6e4c1014383`, de la configuration Hostless et d’exécutions locales. L’écran d’accueil de [5Trade](https://5trade.hostless.app/) et ses routes de santé publiques répondent. L’espace personnel est authentifié : aucune ligne privée de production, aucun taux de réussite réel ni aucun solde n’ont été vérifiés. Cette refonte ne passe aucun ordre.

## Constats sur la version initiale

| Défaut | Observation vérifiable | Conséquence |
|---|---|---|
| Multi-UT mais sans progression top-down | Sur H4 / H1 / M15 / M5, le test a observé M5 → H1 → M15 → H4, même détecteur à chaque UT. | La configuration existe, mais le biais, le setup et le déclenchement ne sont pas des étapes indépendantes. |
| Sélecteur automatique trop tôt | Le classement retournait plusieurs fiches, le direct ne calculait la confluence que de la première. | Une fiche suivante valable pouvait ne jamais être évaluée. |
| Parcours d’alerte en double | L’alerte recalculait après la décision une deuxième confluence et écrivait le journal avant de connaître l’issue de l’envoi. | Faux refus, écart écran/Telegram et historique pollué. |
| Scanner à 15 minutes par défaut | Les UT d’exécution des fiches n’étaient pas la source du programme de surveillance. | Une stratégie M1 peut rester invisible au scanner M15. |
| Motifs déconnectés de la configuration | Identifiants différents entre catalogue et moteur ; activation et désactivation sans effet. | Impossible d’expliquer proprement un motif affiché ou absent. |
| « Centre des signaux » lisant le mauvais champ | Le dernier scan est dans `dernier.resultats`, l’écran lisait `signaux` et chargeait l’historique des analyses. | Un scan non vide pouvait apparaître vide, et les journaux étaient confondus. |
| Journal et métriques | Clé de déduplication ancienne sans fournisseur ; `Number(null)` devenait 0 dans les métriques. | Deux fournisseurs pouvaient fusionner ; une issue inconnue pouvait compter dans la performance. |
| Fiche ≠ stratégie vérifiée | L’unique document versionné dans le dépôt avec moteur explicite était synthétique M1, R1/R3. Le complément registre durci différait. `strat_smc_xauusd` avait un complément, mais pas le document complet dans les graines du dépôt. | Une fiche en base peut exister, mais ce contenu ne prouve ni une version applicable ni sa rentabilité. Une statistique ancienne M15 ne valide pas la fiche actuelle M1. |

Le référentiel ancien a été exécuté en local : 1 723 contrôles au vert, 12 non exécutés pour dépendances externes ; suite Node 208 réussis, 4 ignorés. Cela ne réfute pas les anomalies de conception : les tests initiaux ne couvraient pas ces écarts.

## La procédure, rôle par rôle

1. **Périmètre.** Choisir précisément le symbole **et** le fournisseur. Vérifier le produit et la session du flux, les horaires/pauses, le régime et l’état des données. Une série indisponible, décalée ou provenant d’un autre fournisseur ne donne pas de décision. L’app ne fabrique ni carnet d’ordres ni volume.
2. **Horloge unique.** Prendre un instant d’évaluation traçable. À chaque UT, seules les bougies dont la clôture est connue à cet instant entrent dans les décisions. Une bougie H1 ouverte ne peut pas valider une entrée M5. Le replay applique les mêmes coupures temporelles.
3. **Contexte.** Lire la structure supérieure : direction ou neutralité de la structure et niveaux qui invalident ce biais. Le contexte n’est pas un ordre et n’a pas besoin de produire le même pattern que l’entrée.
4. **Configuration.** Identifier la zone ou le scénario propre à la fiche : par exemple retour vers une zone, prise de liquidité suivie d’un retour, ou configuration nulle. L’évidence est rattachée à sa bougie et à sa règle, avec une durée ou un contexte déterminé, pas à un simple score.
5. **Confirmation.** Exiger la preuve prévue, qui peut différer selon la stratégie. Pour une fiche formulée « cassure puis retest », le test doit refuser un retest avant la cassure. Un motif de bougie, seul, reste une observation. Le moteur ne réutilise pas une preuve d’une autre fiche.
6. **Déclenchement.** Vérifier la bougie de déclenchement fermée, la cohérence entrée/SL/TP1 et TP2/TP3 s’ils existent, le coût réellement connu pour le périmètre évalué et le ratio minimal. Le M5 peut être seulement **facultatif** si le vrai déclenchement est M15 : son absence n’invente pas un autre signal. Une invalidation, une session fermée ou une étape manquante donne une raison d’attendre ou de refuser.
7. **Risque et livraison.** La politique de risque est celle du portefeuille simulé ; elle est distincte de la lecture graphique et ne prouve pas l’état du compte broker. Une alerte nécessite la version validée, la preuve de la décision, une stratégie & une direction réconciliées, et une réservation durable de l’envoi. Même bougie et même clé = pas de nouvel envoi automatique. Un accusé inconnu reste « réception incertaine ». Pas d’ordre automatique.
8. **Historique.** Enregistrer séparément refus, observations prospectives, alertes réellement livrées et vrais trades du journal de compte. Une observation OHLC signifie uniquement « niveau touché ». Si la bougie touche à la fois des niveaux incompatibles, ne pas deviner l’ordre des événements. Afficher les versions et frais, séparer données non exploitables et résultats résolus.

### Trois configurations de recherche, pas des recommandations de marché

| Exemple de fiche | Rôles plausibles à spécifier | À ne pas faire |
|---|---|---|
| Intraday de structure sur XAUUSD spot | H4 contexte, H1 zone/setup, M15 confirmation ou déclenchement, M5 déclenchement **ou** raffinement selon la fiche. | Ne pas confondre l’or spot du fournisseur avec les futures CME ni leurs horaires. Ne pas vérifier un CPI sur un calendrier périmé. |
| Cassure / retest en swing | D1 contexte, H4 configuration et H1 déclenchement, selon le plan de la fiche. | Ne pas imposer M5, ni confirmer une cassure avec une mèche si la règle exige une clôture. |
| Synthétique Deriv | Diagnostic par contrat et fournisseur, mesure du régime, des sauts et de l’autocorrélation ; paper seulement. | Ne pas transposer CPI/FOMC, sessions de Londres/NY, « chasse aux stops » de carnet ni prétendre qu’un motif donne un avantage démontré. |

## Distinction des moteurs de marché

- **Or / métaux** : réglementation et horaires du contrat réellement lu ; dollar et rendements FRED sont des éléments descriptifs lorsque disponibles, pas un signal et pas le prix spot. Les niveaux et coûts viennent du flux concerné.
- **Forex** : devises de la paire, contexte de séance et calendrier applicable ; le rollover est une politique du fournisseur et du produit, pas une constante universelle UTC. Pas de volume centralisé inféré depuis un champ absent.
- **Indices réels** : calendrier de la place, session et pauses du produit, cours cash distinct du CFD/future. Un trou dans les bougies n’est pas une ouverture de bourse démontrée.
- **Crypto** : paire, exchange, spot ou perpétuel et identité de la source. Funding, liquidations, profondeur et spread ne sont présentés que si observés sur la bonne source.
- **Énergies** : produit, place, maturité/roll et calendrier des stocks selon données disponibles ; pas d’événement inventé si la source n’est pas intégrée.
- **Synthétiques Deriv** : données propres au contrat ; dépendance à CPI/FOMC non applicable ; repérage statistique descriptif, aucun modèle prédictif présenté comme validé.

## Ce qui doit rester séparé en production

- `GET /api/decision` : analyser et expliquer. Ce n’est pas une publication et ce n’est pas une autorisation broker.
- `GET /api/scan` : dernier repérage en lecture seule. Respect des instruments actifs et des UT de déclenchement configurées.
- `GET /api/journal-signaux` : journal des signaux, avec issues simulées. `GET /api/signal-publications` : état de la livraison réservée, envoyée ou incertaine. `GET /api/paper-observations` : observation par version, distincte du résultat de compte.
- `POST /api/signals/evaluate` : vérification consultative des niveaux saisis, jamais source d’un signal publié. Le Centre des signaux appelle le vrai moteur `/api/decision`.
- `/healthz` vérifie seulement la disponibilité de la base quand configurée ; il ne prouve pas une cotation fraîche, une livraison Telegram, une session Deriv démo ni un avantage statistique.

## Recette de passage avant généralisation

1. Sur une copie de la configuration Hostless et une base séparée, rejouer les cas : flux absent, changement de fournisseur, H4 en formation, échec des conditions H1/M15, M5 facultatif absent, conflit de direction, reprise après coupure, CPI en fenêtre bloquée, compte inactif, version changée avant publication et rejeu de la même bougie.
2. Vérifier sur un instrument réel et un synthétique que les chemins divergent volontairement. Comparer l’écran, le détail de clôture, la réserve de notification, l’accusé et l’historique après redémarrage, sans utiliser de compte réel ni lancer un ordre.
3. Séparer les données utilisées pour régler la fiche de celles utilisées pour la vérifier. Rejouer chronologiquement avec frais, analyse des cas ambigus et des trous. Mesurer taille d’échantillon, espérance nette, dispersion et pertes maximales par version × marché × fournisseur × UT. Comparer à un modèle de référence. Un bon test local ou un bon résultat historique ne suffit pas.
4. Vérifier en observation prospective avant de promouvoir une fiche. Publier une nouvelle version avec ses règles et son empreinte ; ne pas réécrire les observations antérieures ni les anciennes versions.

### Sources primaires

- [Deriv : indices synthétiques](https://deriv.com/markets/derived-indices/synthetic-indices) et [horaires des contrats](https://developers.deriv.com/docs/system/trading-times/).
- [NYSE : horaires, jours fériés et clôtures anticipées](https://www.nyse.com/trade/hours-calendars) ; [CME : spécifications des futures sur l’or](https://www.cmegroup.com/markets/metals/precious/gold/specs.html).
- [BLS : calendrier CPI](https://www.bls.gov/schedule/news_release/cpi.htm) ; [Federal Reserve : calendrier FOMC](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm).
- [EIA : calendrier du rapport hebdomadaire pétrole](https://www.eia.gov/petroleum/supply/weekly/schedule.php) ; [Coinbase Exchange : canaux de données](https://docs.cdp.coinbase.com/exchange/websocket-feed/channels).
- [QuantConnect : validation hors échantillon et biais de connaissance du futur](https://www.quantconnect.com/docs/v2/writing-algorithms/key-concepts/research-guide).

### Sauvegarde indispensable avant le premier redéploiement

- Le journal de l’ancienne version est un fichier `data/signaux-journal.json` (ou le chemin `JOURNAL_SIGNAUX_FICHIER`, s’il est configuré). Un dump PostgreSQL d’avant la migration peut être intact **sans** contenir ce fichier. Vérifier que le fichier existe sur l’instance actuelle et conserver une copie intégrale avant remplacement ; si le fichier est absent, le noter explicitement. Un écran ou les 500 dernières lignes de l’API n’est pas une sauvegarde intégrale.
- Faire aussi un dump PostgreSQL complet chiffré, puis vérifier la restauration sur une base jetable avant de changer de version. La refonte crée des tables par ajout, ne purge pas le journal et conserve une copie locale du journal avant la première fusion vérifiée en PostgreSQL. Ne pas présenter l’ancien export JSON partiel comme un dump complet.
- Première mise en ligne en observation seulement : vérifier une version de stratégie réellement publiée dans le registre et active sur le marché, puis passer la recette sur un canal de test. Ne pas transformer automatiquement les anciennes fiches en fiches validées.

### Première mise en ligne en observation

- La production démarre sans envois externes liés aux alertes **si `FIVE_TRADE_DELIVERY` est absent ou vaut `observation`**. Une valeur inconnue reste bloquée. Le scanner, les décisions, le replay et les observations prospectives restent disponibles. Le mode n'empêche pas les mails d'authentification.
- Les alertes forcées sont sans effet ; les tests sortants de Telegram/e-mail, les briefings et le polling sont bloqués. Aucun ordre courtier n'est activé. Contrôler `/api/system/operations` avec une session : mode, dernier scan, état de synchronisation du journal et files, sans prétendre à un test externe.
- En préproduction isolée, retirer les clés et destinations de production (notamment le bot et les canaux, VAPID, les identifiants du stockage de sauvegarde) et utiliser un PostgreSQL distinct. La vérification d'un envoi se fait uniquement avec un bot et un chat de test.
- Le cache actuel passe par `DATA_DIR` (ou `JOURNAL_SIGNAUX_CACHE`), pas par un répertoire de code potentiellement en lecture seule. `JOURNAL_SIGNAUX_SOURCE` peut pointer vers la copie vérifiée de l'ancien fichier, montée en lecture seule ; si ce chemin explicite ne peut pas être lu, la migration échoue sans l'écraser. Vérifier le nombre d'entrées, les clés et les issues de la sauvegarde sur la préproduction. Une copie locale produite par l'application n'est pas un substitut à une sauvegarde externe.
- Repasser en `FIVE_TRADE_DELIVERY=enabled` seulement après la recette. Le filtre par stratégie validée, le journal synchronisé et la réservation PostgreSQL restent obligatoires pour publier un signal.
