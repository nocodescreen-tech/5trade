# Six stratégies de recherche · Quant Lab

Les stratégies ci-dessous sont des hypothèses codées et versionnées, pas des conseils, ni des modèles validés sur un marché. Elles ne sont ni ajoutées au scan ni activables en direct.

| Fiche v1.0.0 | Famille | Déclencheur à la clôture |
|---|---|---|
| EMA 9/21 | Tendance | Croisement EMA 9 / EMA 21, pas simple présence au-dessus/en-dessous |
| Donchian 20 | Cassure | Clôture au-delà du canal des 20 barres précédentes |
| Bollinger 20/2 | Retour à la moyenne | Réintégration après une clôture hors bande |
| RSI 14 + EMA 50 | Reprise de tendance | RSI remonte au-dessus de 45 en hausse ou repasse sous 55 en baisse ; prix et pente de l’EMA alignés |
| Inside bar | Compression | Clôture hors de la bougie mère après une bougie intérieure stricte |
| Balayage 10 | Fausse cassure | Mèche au-delà d’un extrême des 10 barres précédentes, réintégration à la clôture ; exclusion des doubles balayages |

## Mode d’emploi et conventions

Le même catalogue est disponible dans **Stratégies**. Les six fiches sont actives pour les simulations à la demande, avec choix de la paire active et de l’unité directement sur cette page. La mention « Exécution vérifiée sur cette fenêtre » apparaît après un résultat valide ; elle ne signifie ni validation live ni rentabilité.

Dans **Quant Lab**, choisir un instrument actif et son fournisseur exact dans les contrôles existants, puis une unité (M5, M15, H1 ou H4). Dans **Stratégies de recherche · simulation**, choisir les stratégies, la source et saisir le coût total aller-retour estimé, dans la même unité que le cours. Les six utilisent la même série de bougies et la même convention d’exécution, chacune avec sa position simulée indépendante. Le Walk-forward des fiches importées n’est pas affecté.

- Historique récent : 800 bougies au plus ; archives : 2 400 au plus. Pas de substitution de source. Seules les bougies clôturées sont utilisées. Le résultat indique la fenêtre et l’empreinte SHA-256 de la série OHLC.
- Après 100 bougies de chauffe, entrée à l’ouverture suivante, stop de 1,5 ATR(14), objectif net 2R, durée maximale de 24 bougies. Une ouverture défavorable au-delà du stop est prise au prix d’ouverture. En cas de double touche dans une bougie dont l’ouverture est entre les seuils, le stop est retenu.
- Aucune entrée n’est simulée après un trou immédiatement après la décision. Une position traversant une discontinuité de l’historique est comptée séparément et son issue n’est pas inventée. Les métriques ne concernent que les positions résolues ; aucun profit factor sans perte et aucune métrique de performance sans clôture.
- Le coût (frais, spread et slippage) est une hypothèse constante entrée par l’utilisateur. Pas de vente réelle, pas d’optimisation ni de classement. Un rejeu court ne prouve ni la rentabilité ni la robustesse.

## Contrôle sur données Deriv réelles, hors production

Test de fonctionnement du moteur local : instrument `frxXAUUSD`, source Deriv publique `ticks_history`, 799 clôtures M5 du 8 décembre 2026 02:25 UTC (première ouverture) au 11 décembre 2026 00:00 UTC (dernière clôture).
Empreinte : `d0148298533d05337a4fdad1b1faa098599b00cfb9d8ad584f36f72a3e422528`. Coût de test de 0,10 en unités de prix, arbitraire, non mesuré.

| Stratégie | Détections | Simulations clôturées |
|---|---:|---:|
| EMA 9/21 | 19 | 19 |
| Donchian 20 | 37 | 33 |
| Bollinger 20/2 | 39 | 36 |
| RSI 14 + EMA 50 | 15 | 15 |
| Inside bar | 24 | 21 |
| Balayage 10 | 49 | 45 |

Ce tableau atteste uniquement que les six parcours d’exécution ont produit des cas sur cet échantillon, pas que ces cas ont gagné.

## API authentifiée

`GET /api/backtest/research-strategies` renvoie le catalogue, la version, les unités et les conventions.
`POST /api/backtest/research-strategies` accepte `symbol`, `provider`, `tf`, `source` (`direct` ou `archive`), `strategyIds` et `coutPrix` numérique. La réponse retourne la provenance, l’empreinte de l’historique, les cas simulés et les résultats agrégés par stratégie. Cette requête calcule sans écrire dans les registres.

## Observer le flux dans le Centre des signaux

**Six stratégies · observation du flux** exécute les mêmes règles sur la dernière clôture vérifiée du couple instrument/fournisseur sélectionné. Pas de signal pendant une bougie ouverte, ni si la clôture est périmée, récente mais discontinue ou provient d’un cache ou d’un autre fournisseur. La réponse indique l’heure, la version et le motif. Même lorsqu’un motif est détecté, le diagnostic reste non éligible aux alertes externes : il ne l’inscrit pas au scan ni au registre et ne place aucun ordre.
