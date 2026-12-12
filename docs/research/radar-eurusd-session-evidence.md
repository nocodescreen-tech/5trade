# EUR/USD : fermeture programmée ou bougie manquante ?
Diagnostic en lecture seule. Aucune modification du scanner ou du seuil de fraîcheur.

La réponse de [Deriv Trading Times](https://developers.deriv.com/docs/system/trading-times/) utilise `underlying_symbol` pour identifier `frxEURUSD`. L'ancien diagnostic cherchait exclusivement `symbol`. Le correctif accepte les deux formats sans substituer un nom affiché ni accepter des identifiants contradictoires.

## Rejeu réel du 7 décembre 2026 à 08:35 UTC
- Horaires exacts récupérés pour EUR/USD : vendredi le flux fermait à 20:55 UTC, horaire nul samedi et dimanche, lundi ouverture annoncée à 00:00 UTC. Les fenêtres de la semaine du 11 au 14 décembre ont renvoyé le même calendrier pour ces jours.
- Dernières clôtures disponibles à l'instant rejoué : 08:35 UTC en M5 et 08:30 UTC en M15. Ce n'est pas une mesure de production du 7 décembre, mais un rejeu d'OHLC réels.
- Le contrôle strict signale en critique 69,9 % de trous en M5 et 68 % en M15. Le diagnostic reventile la grille exacte : **612** emplacements M5 et **204** M15 tous couverts par une fermeture confirmée ; **0** trou en séance. Une barre M15 hors grille a été comptée séparément, sans correction d'horodatage.
- En contrôle négatif, retirer une bougie du lundi conserve un vrai trou. Une date absente, un créneau contradictoire ou une bougie qui chevauche même partiellement un marché ouvert ne se transforme jamais en fermeture confirmée.

Le défaut du calcul de couverture est donc reproductible sur un historique réel. Cela ne confirme pas ce que le service fera le 14 décembre. Valider la réouverture et garder le même seuil de fraîcheur ; ne pas appliquer ce résultat aux synthétiques, aux autres fournisseurs ou à un calendrier non confirmé.
