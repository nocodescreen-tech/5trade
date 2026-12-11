# Terminal, diagnostic d’alertes et ticket papier

- Le terminal sépare symbole, unité et fournisseur. Une réponse REST hors périmètre n’alimente pas le graphique. Une série vide efface prix et repères. Une correction de l’historique recharge toute la série sans effacer le zoom dans le même périmètre.
- Les EMA 9/21 utilisent uniquement les clôtures. Le volume absent n’est pas traité comme zéro. Le profil de volume n’est pas un carnet d’ordres.
- Dans **Alertes**, **Vérifier sans envoyer** lit les blocages Telegram sans déclencher ni scan ni message. Aucun envoi externe n’est prouvé par le résultat.
- Dans **Quant Lab**, le ticket papier entre à la prochaine ouverture contiguë après la clôture choisie. Coûts estimés et protections explicites ; stop prioritaire en cas de double touche, exécution à l’ouverture au-delà du stop et statut indéterminé si une bougie manque. Aucune écriture dans le journal live, aucun ordre transmis au courtier.

## Repères

[Alertes TradingView](https://www.tradingview.com/support/solutions/43000763312-learn-how-to-configure-alerts/) : déclencheurs et fréquence explicites. Le futur test de livraison doit utiliser un canal isolé et vérifier accusé et déduplication.
[Simulateur TradingView](https://www.tradingview.com/support/solutions/43000786181-broker-emulator/) et [cTrader Market Replay](https://help.ctrader.com/ctrader/trading/market-replay/) : séparer données, ordres simulés et résultats.
[API Options Deriv](https://developers.deriv.com/docs/options/) : circuits démo et réel séparés. Le flux OHLC ne prouve ni l’exécution Options ni un accès CFD/MT5. Le ticket papier n’est pas le compte démo Deriv.

### Régression Deriv constatée en production

Quant Lab rejetait tout le rejeu frxXAUUSD M5 parce que deux bougies de début/fin de séance avaient des horodatages décalés (766 clôtures dans la réponse vérifiée). La correction écarte uniquement les quelques bougies Deriv hors des limites de l’unité, ne réécrit aucun prix ou horodatage et indique le nombre exclu. Un décalage trop fréquent ou des OHLC ou horodatages incohérents bloquent toujours la simulation.

### Fenêtre de simulation

Le rejeu utilise strictement les clôtures vérifiées lors du chargement, même si le fournisseur devient ensuite indisponible. La fenêtre ne vit que dix minutes, pour la même session, paire, source et unité. En cas de redémarrage, expiration ou éviction, rechargez les clôtures. Aucun basculement vers un autre historique.

### Choix explicite de la source du ticket

Le ticket distingue l’historique récent de l’archive PostgreSQL de la même paire, du même fournisseur et de la même unité. Aucun repli silencieux n'est autorisé. La période et le nombre de bougies vérifiées sont indiqués ; seules les clôtures suivies d’une ouverture contiguë sont sélectionnables. Le bouton rejoue la fenêtre chargée sans relire ni le fournisseur ni l’archive. La présence d’archives dépend des données déjà ingérées et le choix ne crée aucune donnée.

Les nouvelles bases créent la table d’archives via la migration 003, même si aucune ingestion n’a encore eu lieu. La migration ne peuple pas les archives et ne modifie aucune ligne préexistante. Un historique vide est signalé comme tel. L’ingestion ciblée reste une opération séparée d’administration ; elle ne doit pas être confondue avec la migration ni avec un backtest.
