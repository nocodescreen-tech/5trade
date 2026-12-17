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


## Incrément : crypto spot et vérification du scan

La qualification et le planificateur admettent aussi les cryptos spot natives du catalogue Binance (BTCUSDT, ETHUSDT, SOLUSDT, XRPUSDT), sous réserve de contrat exécutable, marché actif et frais spécifiques configurés. L'historique est celui du [Spot REST Binance, endpoint klines](https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/market). Les unités déclarées, le fournisseur, les clôtures, l'alignement temporel et la continuité des séries crypto restent contrôlés ; un trou n'est jamais comblé artificiellement. Les proxys de change et de métaux ne sont pas admissibles. Forex, métaux, indices réels et autres actifs à sessions nécessitent un contexte historique exact (sessions, calendrier d'annonces selon les règles du marché) rejoué à date ; le statut de ces marchés ne change pas dans cet incrément.

Le même service charge la preuve et la bibliothèque avant le scan. La recette déterministe fait passer une fiche fictive de l'observation à la surveillance qualifiée pour le marché exact au cycle suivant, sans clic. Une désactivation de la fiche ou de l'instrument retire cette preuve du plan. Le test de transition emploie un verdict de rejeu contrôlé : ce n'est ni une preuve de rentabilité ni une preuve de production. Il vérifie aussi qu'aucune publication ou exécution n'est autorisée. Le moteur de publication reste entièrement distinct.


## Pourquoi les marchés à sessions ne sont pas encore qualifiables

Les deux routes V4 indiquent maintenant pourquoi un marché est bloqué, même s'il apparaît dans le catalogue en direct. Elles ne lancent ni téléchargement, ni rejeu, ni écriture de preuve pour ces cibles. `admissibleAuRejeu` est une condition de marché, pas un résultat de stratégie.

- **Forex et métaux Deriv** : l'historique des bougies ne suffit pas. L'API officielle [Deriv Trading Times](https://developers.deriv.com/docs/system/trading-times/) décrit un calendrier de séances à date UTC et des événements spéciaux de marché. Cela ne fournit pas un calendrier complet des annonces économiques tel qu'observé au moment de chaque décision. Le correcteur actuel des trous de séance est borné au diagnostic Radar M5/M15 ; il n'est ni un contexte de rejeu des entrées/sorties ni un contrat pour toutes les unités MTF.
- **Indices réels Deriv** : certains codes du catalogue, dont `OTC_NDX`, ne sont pas classés par le moteur générique. Afficher la catégorie `indice` du catalogue, avec une classe moteur `inconnu`, ne prouve pas le contrat de marché et ne l'active pas.
- **Twelve Data** : des symboles du direct tels que `EUR/USD` sont désormais reconnaissables par le diagnostic V4, mais l'adaptateur d'archive exact de qualification n'est pas raccordé à ce fournisseur.
- Le calendrier TradingView utilisé par le serveur est borné autour du présent et le secours ForexFactory couvre la semaine courante. Une archive fiable par date, y compris ce qui était connu au moment d'une décision, n'est pas établie. Un trou de bougies, un horaire estimé ou une liste d'annonces vide ne vaut jamais preuve.

## Recette positive reproductible : preuve vers surveillance

Le correctif transmet au moteur de décision le nombre de preuves indépendantes calculé par le détecteur, les seuils de la fiche, les conditions et filtres évalués, ainsi que les contradictions. Le registre des preuves par observation est converti en tableau valide pour le contrat de signal, tout en conservant les identifiants et règles. Aucun seuil de qualification, payload HTTP ou droit de publication/exécution n’est modifié.

Lancer sur une **base PostgreSQL locale vide, créée uniquement pour cette recette** :

```sh
QUAL_FIXTURE_DATABASE_URL=postgres://postgres@127.0.0.1:55512/fixture node api/tools/check-qualification-fixture.cjs
```

Le programme refuse une adresse non locale ou une base non vide. La fiche et toutes les bougies sont fabriquées ; le symbole du catalogue ne désigne que le contrat technique testé. Aucun accès au réseau de données, au courtier ni aux notifications. Il écrit les bougies et la fiche en PostgreSQL, exécute les vrais workers nominal et stress 150 %, relit la preuve du stockage, puis vérifie le prochain cycle du vrai minuteur serveur, l’absence d’activation manuelle et la désactivation manuelle. Le registre reste brouillon, aucune publication n’est autorisée et aucun ordre n’est passé. Les résultats de cette fixture ne valident aucune stratégie réelle ni aucun déploiement.

## File automatique : vérifier avant de réserver

Avant de réserver un tour, le planificateur relit en bloc les dernières versions et applique le même contrôle de contrat que la qualification manuelle. Une fiche incomplète, une version retirée ou incompatible, un marché hors périmètre ou des coûts non vérifiables ne prennent pas le créneau d'une fiche réellement testable. Cette étape n'écrit ni fiche ni preuve. Un registre indisponible suspend le tour plutôt que de remplacer le contrat.

La réservation garde le délai et la rotation PostgreSQL, mais distingue contrat, version, coûts et risque. Après modification dûment enregistrée, la nouvelle identité peut être évaluée au prochain passage du minuteur ; elle n'hérite pas du délai de l'ancienne. Cela ne détermine ni rentabilité, ni publication, ni ordre.
