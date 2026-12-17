# Recette S/R Retest Deriv : confirmation de structure

La fiche d'origine sépare le rebond du scénario cassure-retest. Une bougie de rejet M15 n'est pas une confirmation M5. Le moteur de recherche V2 exige, pour un rebond, une structure antérieure opposée formée de pivots déjà confirmés, puis une clôture qui franchit le pivot dans l'autre sens. Après une cassure et un premier retest M15, la clôture de confirmation doit franchir un pivot dans le sens du retest. Même quand deux rôles partagent une unité dans une variante, une même bougie ne remplit pas successivement les deux étapes. Aucune bougie ouverte ou future n'est utilisée.

En production, la fiche S/R déclarait « indices » dans ses métadonnées alors que sa description cite les synthétiques Deriv. La branche ne modifie pas cette fiche ni son registre : elle ne transforme pas un résultat de recherche en qualification exacte ou en autorisation de publier. Le moteur de recherche demeure limité aux Volatility Deriv couvertes en M5. Step Index et Range Break ne sont pas validés.

Hypothèses maintenues et documentées : pivots à deux bougies, espacements et délais du préréglage, stop derrière la zone avec marge de 0,25 ATR, sortie simulée intégrale au TP2 (la fiche ne donne pas d'allocations). Le plafond de risque de 0,5 % figure dans le plan ; aucune taille de position de compte réel ni ordre n'est envoyé. La tendance H4 est observée, sans filtre inventé.

Tests : structure haussière et baissière, distinction retournement/continuation, pas de confirmation sur simple mèche, pas d'auto-confirmation sur une même bougie, horloges D1/M30, gaps et horodatages futurs, appel HTTP de recherche sans effet sur les alertes. La version de la variante a changé pour ne pas réutiliser les anciennes preuves.

Rejeu local du 17 décembre, R_75, données historiques publiques Deriv : 1 999 M5 reçues, dont 1 939 évaluables après chauffe, avec 949 M15, 329 H1 et 159 H4. Sept fenêtres d'entraînement, cinq détections cumulées (les fenêtres peuvent se recouvrir), aucune fenêtre de validation démarrée. Rentabilité non mesurable : qualification non établie. Coûts de recette déclarés, aucune preuve issue d'un compte et aucune publication.
