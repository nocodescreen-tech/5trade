# Supply & Demand MTF — V1.0

## 1. Marchés compatibles

Indices synthétiques Deriv : Volatility 10, 25, 50, 75 et 100. Chaque instrument doit être qualifié séparément. Surveillance du marché 24h/24 et 7j/7.

## 2. Architecture multi-timeframe

- H4 : identification des zones majeures Supply et Demand.
- H1 : détermination de la tendance et confirmation structurelle.
- M15 : validation du rejet dans la zone.
- M5 : déclenchement et exécution.

Utiliser exclusivement des bougies clôturées pour confirmer les conditions.

## 3. Structure du marché

Un pivot haut ou bas est confirmé lorsque deux bougies de chaque côté possèdent respectivement des sommets inférieurs ou des creux supérieurs.

Un BOS haussier est confirmé par une clôture au-dessus du dernier pivot haut confirmé. Un BOS baissier est confirmé par une clôture sous le dernier pivot bas confirmé.

Le biais H1 correspond à la direction du dernier BOS confirmé. En l'absence de BOS identifiable, aucune entrée n'est autorisée.

## 4. Identification des zones

Reconnaître les quatre configurations :

- Drop Base Rally : Demand.
- Rally Base Rally : Demand.
- Rally Base Drop : Supply.
- Drop Base Drop : Supply.

La base comprend une à six bougies consécutives, dont l'amplitude totale ne dépasse pas 1 ATR(14) H4.

Les limites de la zone correspondent au plus haut et au plus bas de la base.

Le mouvement de départ doit parcourir au moins 1,5 ATR(14) H4 dans les trois bougies suivant la base, dans la direction attendue.

La zone devient exploitable uniquement après confirmation complète du mouvement de départ.

Privilégier exclusivement les zones fraîches, non retestées depuis leur confirmation.

## 5. Conditions d'achat — Demand

Toutes les conditions suivantes doivent être réunies :

- Zone Demand H4 valide.
- Biais structurel H1 haussier.
- Retour du prix dans la zone Demand.
- Rejet haussier confirmé sur M15.
- Mèche inférieure M15 au moins égale au corps de la bougie.
- Clôture M15 haussière dans la moitié supérieure de la bougie.
- BOS haussier M5 confirmé après le rejet M15.
- Déclenchement à l'ouverture de la bougie M5 suivante.

## 6. Conditions de vente — Supply

Toutes les conditions suivantes doivent être réunies :

- Zone Supply H4 valide.
- Biais structurel H1 baissier.
- Retour du prix dans la zone Supply.
- Rejet baissier confirmé sur M15.
- Mèche supérieure M15 au moins égale au corps de la bougie.
- Clôture M15 baissière dans la moitié inférieure de la bougie.
- BOS baissier M5 confirmé après le rejet M15.
- Déclenchement à l'ouverture de la bougie M5 suivante.

## 7. Expiration et retest

Le déclenchement M5 doit intervenir dans les 12 bougies suivant la confirmation M15.

Le retest supplémentaire après le BOS M5 n'est pas obligatoire dans cette version.

Après expiration, annuler le scénario. Ne pas poursuivre une entrée tardive.

## 8. Stop Loss

- Achat : sous la limite inférieure de la zone Demand, avec une marge de 0,2 ATR(14) H1.
- Vente : au-dessus de la limite supérieure de la zone Supply, avec une marge de 0,2 ATR(14) H1.

Le Stop Loss ne doit jamais être éloigné après l'ouverture.

## 9. Take Profit

- TP1 : 1R, allocation de 30 %.
- TP2 : 2R, allocation de 70 %.
- TP3 : désactivé, allocation de 0 %.

TP2 constitue l'objectif principal.

Si une zone opposée H4 empêche d'atteindre TP2, refuser l'entrée. Ne pas réallouer automatiquement les objectifs.

Le risque initial R correspond à la distance entre le prix d'entrée et le Stop Loss.

## 10. Invalidation

Annuler le scénario lorsque :

- Une bougie H4 clôture au-delà de la limite distale de la zone.
- Le biais H1 s'inverse avant l'entrée.
- Le délai de déclenchement expire.
- Le potentiel jusqu'au TP2 est insuffisant.
- Les données nécessaires sont manquantes ou non fiables.
- Les coûts estimés dépassent 15 % du risque initial.

Une seule position simultanée par instrument. Une seule entrée par zone.

## 11. Protocole de qualification

Utiliser un Walk-Forward chronologique avec séparation stricte des périodes d'entraînement et de validation.

Historique initial proposé : 90 jours, avec extension si la fréquence des configurations est insuffisante.

Entraînement initial : 30 jours.

Validation : 7 jours par fenêtre.

Intégrer le spread, les commissions et le glissement réellement disponibles ou leurs hypothèses documentées.

Calculer le Profit Factor, le drawdown maximal, l'espérance nette, le taux de réussite et la robustesse des résultats.

Ne jamais modifier les paramètres de la stratégie sur la base des résultats hors échantillon.

Le backtest et la surveillance doivent utiliser exactement le même contrat de stratégie versionné.
