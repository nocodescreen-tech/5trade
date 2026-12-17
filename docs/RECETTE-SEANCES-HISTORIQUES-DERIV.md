# Preuve de séances UTC Deriv, sans qualification

Le nouvel adaptateur lit `trading_times` sur le [WebSocket public Deriv](https://developers.deriv.com/docs/system/trading-times/). Une preuve est liée à la date UTC echo, à l'identifiant fournisseur de l'instrument et aux plages retournées. Pas d'inférence par jour de semaine. Une plage manquante, ambiguë, hors ordre, une identité différente ou un marché ouvert pendant le trou ne prouvent pas une fermeture. Le marqueur de fin quotidienne 23:59:59 est représenté par la borne exclusive du lendemain.

Recette du 17 décembre : réponse officielle datée du 13 décembre (EUR/USD fermé) et du 16 décembre (EUR/USD, XAU/USD et OTC_NDX). La coupure XAU/USD entre 22h00 et 23h00 UTC et la fermeture EUR/USD du dimanche ont été attestées. Les empreintes sont des empreintes du contenu, pas des signatures Deriv.

Ce composant n'élargit pas l'admission V4 : la disponibilité d'horaires ne prouve pas l'intégrité d'un historique complet, la couverture des jours nécessaires ni la disponibilité des annonces macro connues à la date du rejeu. Aucun branchement au scanner, aucune publication, aucun compte ou ordre.
