# EMA 9/21 EUR/USD M15 — vérification prospective, sans diffusion
Début préenregistré : **2026-12-13T00:00:00Z**. Le résultat doit utiliser une clôture strictement postérieure à ce repère, provenant du symbole exact `frxEURUSD` chez Deriv. La commande n'envoie qu'une demande publique `ticks_history`, sans compte ni clé :

```sh
node api/tools/ema-eurusd-forward-evidence.js 2026-12-13T00:00:00Z
```

Une bougie doit être terminée avant le **début de la requête**, et sa clôture doit dater de moins de 15 minutes lors du contrôle. La fenêtre fixe est de 100 bougies consécutives. Le protocole ne classe pas les trous de calendrier : après une interruption, une fenêtre peut être refusée même quand le dernier prix est frais. Dans ce cas, publier le motif de continuité en recherche, pas « aucune opportunité ». Ne pas changer rétroactivement le repère ni substituer du M5, un autre fournisseur ou le cache.

Le reçu atteste une lecture à un instant, avec empreinte OHLC et identifiant stable par clôture. Il distingue « pas de croisement » d'« évaluation refusée ». Il n'inscrit rien dans le Journal et ne déclenche ni Telegram, ni ordre, ni mise en service. Une lecture valide n'établit ni la rentabilité ni la qualité d'exécution. Le replay des sorties reste séparé.

Les données publiques Deriv Options ne prouvent pas le spread, la commission ou le glissement d'exécution d'un CFD MT5. Avant de valider un coût, identifier le produit et le type de compte, puis se référer aux [spécifications CFD Deriv](https://deriv.com/trading-specifications) et à des cotations ou relevés de ce compte, sans créer d'ordre de diagnostic. Le tarif public Zero Spread n'est pas applicable par défaut à un autre compte.

Référence : [API publique Deriv ticks_history](https://developers.deriv.com/docs/data/ticks-history/).
