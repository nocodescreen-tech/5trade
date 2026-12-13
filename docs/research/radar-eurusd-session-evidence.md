# EUR/USD : fermeture programmée ou bougie manquante ?
Diagnostic en lecture seule. Aucune modification du scanner ou du seuil de fraîcheur.

La réponse de [Deriv Trading Times](https://developers.deriv.com/docs/system/trading-times/) utilise `underlying_symbol` pour identifier `frxEURUSD`. L'ancien diagnostic cherchait exclusivement `symbol`. Le correctif accepte les deux formats sans substituer un nom affiché ni accepter des identifiants contradictoires.

## Rejeu réel du 7 décembre 2026 à 08:35 UTC
- Horaires exacts récupérés pour EUR/USD : vendredi le flux fermait à 20:55 UTC, horaire nul samedi et dimanche, lundi ouverture annoncée à 00:00 UTC. Les fenêtres de la semaine du 11 au 14 décembre ont renvoyé le même calendrier pour ces jours.
- Dernières clôtures disponibles à l'instant rejoué : 08:35 UTC en M5 et 08:30 UTC en M15. Ce n'est pas une mesure de production du 7 décembre, mais un rejeu d'OHLC réels.
- Le contrôle strict signale en critique 69,9 % de trous en M5 et 68 % en M15. Le diagnostic reventile la grille exacte : **612** emplacements M5 et **204** M15 tous couverts par une fermeture confirmée ; **0** trou en séance. Une barre M15 hors grille a été comptée séparément, sans correction d'horodatage.
- En contrôle négatif, retirer une bougie du lundi conserve un vrai trou. Une date absente, un créneau contradictoire ou une bougie qui chevauche même partiellement un marché ouvert ne se transforme jamais en fermeture confirmée.

Le défaut du calcul de couverture est donc reproductible sur un historique réel. Cela ne confirme pas ce que le service fera le 14 décembre. Valider la réouverture et garder le même seuil de fraîcheur ; ne pas appliquer ce résultat aux synthétiques, aux autres fournisseurs ou à un calendrier non confirmé.

## Correctif candidat dans le scanner
Le correctif s’applique par défaut au Radar de surveillance. Le réglage serveur `RADAR_DERIV_EURUSD_SESSION=0` rétablit l'ancien comportement sans modifier les stratégies, les réglages utilisateur ni les ordres.
- `shadow` : compte les créneaux couverts dans `couverture[unité].sessionsEURUSD` mais conserve exactement le verdict du Radar.
- `1` : retire seulement le refus « trous » si le calendrier couvre **tous** les trous de la série brute et qu'aucune autre règle de qualité n'est en échec. Le recontrôle de fraîcheur se fait après la lecture du calendrier.

Le correctif ne s'applique qu'à Deriv `frxEURUSD` en M5/M15, sur un flux direct et récent. Si un jour est ambigu, si une minute de séance manque ou si le fournisseur est indisponible, le refus ne change pas. L'appel au calendrier est borné et partagé entre les deux unités. Les ordres et la surveillance capable d'envoyer des alertes ne sont pas modifiés.

Le rejeu du 7 décembre a aussi été exécuté par `scanComplet` avec les bougies et horaires réels enregistrés et sans profil exécutable. Hors mode appliqué, 0/2 cotations passent ; en mode appliqué, 2/2 passent, toujours **0 stratégie évaluée et 0 signal**. Les tests ciblés vérifient également que le cache hors ligne, une séance lacunaire et un flux devenu périmé sont toujours refusés. Aucune configuration de production n'a été changée.

## Message en dehors de la séance
Pour le Radar de surveillance uniquement, si la péremption est le seul échec critique et que Deriv confirme la fermeture à l'instant du contrôle, le Radar précise « marché fermé selon les horaires Deriv ». L'âge reste visible ; la cotation reste refusée et aucune stratégie ne passe sur cette base. Un calendrier absent, illisible ou daté du mauvais jour ne change pas le refus. Les scans de recherche et de trading autorisé ne consultent pas ce calendrier.
