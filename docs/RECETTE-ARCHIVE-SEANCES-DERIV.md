# Séances Deriv archivées, diagnostic de recherche (pas une qualification)

Le diagnostic compare la grille d'OHLC archivée aux horaires officiels datés de l'instrument exact ([Trading Times](https://developers.deriv.com/docs/system/trading-times/) et [Ticks History](https://developers.deriv.com/docs/data/ticks-history/)). Il ne modifie aucune bougie : plages officiellement fermées, vraies absences pendant les séances, absences non vérifiées et cotations hors séance sont comptées séparément. Tout créneau qui recoupe une séance, même partiellement, reste attendu. Une contradiction de calendrier ou une cotation hors séance ne vaut pas preuve de couverture intégrale.

## Interface de recherche

- GET authentifié `/api/backtest/imported-research/market-sessions` : lit les archives PostgreSQL sans appel externe.
- POST authentifié sur la même URL : demande au serveur les séances Deriv par date et sauvegarde les réponses normalisées avec empreinte et date d'observation. Les bougies proviennent toujours de l'archive de cotations existante ; ce POST ne les télécharge pas.
- Paramètres `provider=deriv`, `symbol=frxEURUSD|frxXAUUSD`, `tf=5m|15m`, `from`, `to` en dates UTC (`to` est exclue). Maximum sept jours terminés. Un jour non récupéré reste absent et ne devient jamais fermé par défaut.
- Table additive `deriv_research_session_observations`. Les observations identiques sont dédupliquées. Si une même date contient deux preuves distinctes, aucune n'est choisie automatiquement.
- `qualification`, `macroPointInTime`, `publication` et `ordres` restent à `false`. Les horaires récupérés rétrospectivement ne constituent ni un calendrier d'annonces point-in-time ni un rejeu comparable au moteur live. Le blocage V4 Forex/métaux reste inchangé.

## Recette locale réelle

Le WebSocket Deriv a confirmé cinq dates EUR/USD M5 (11 au 15 décembre 2026 UTC) et fourni 828 bougies clôturées ; les deux jeux ont été relus depuis PostgreSQL de recette. Sur 1 440 créneaux M5, 827 sont attendus et aucun ne manque en séance. 612 absences correspondent à des fermetures attestées. Un créneau supplémentaire contient une bougie, à l'ouverture horodatée 20:55 UTC le 11 décembre exactement à la fin déclarée de la séance. Le diagnostic remonte cette divergence et refuse d'annoncer une couverture intégrale. Aucune bougie n'a été effacée ou décalée.

Le test PostgreSQL local nécessite une base vide jetable en boucle locale (`TEST_DERIV_SESSION_DATABASE_URL`). Il vérifie la relecture et la mise en quarantaine de preuves contradictoires. Les autres tests couvrent les week-ends, les données absentes, les ouvertures partielles, les périmètres erronés et l'indépendance du Radar. Sans ordre, notification, activation ou déploiement.

Interface : **Quant Lab → Simulations et outils → Séances Forex et métaux · Deriv**. La période est proposée automatiquement en UTC et la date de fin reste exclue. « Lire les archives » n'effectue aucun appel au fournisseur ; « Synchroniser les horaires » ne télécharge pas les bougies, qui doivent déjà se trouver dans l'archive Quant Lab.
