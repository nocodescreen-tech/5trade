# Rejeu OB 5★ dans le Quant Lab

## Lancer la simulation

1. Dans **Quant Lab**, saisis l’instrument et choisis son fournisseur (par exemple `frxXAUUSD` / `deriv`).
2. Ouvre **Rejeu OB 5 étoiles · simulation**, sous le Walk-forward. Le même formulaire existe dans **Centre des signaux**.
3. Choisis explicitement l’historique récent du fournisseur ou les archives vérifiées. Il n’y a pas de repli automatique.
4. Saisis un coût aller-retour et une marge de stop en unités de prix, puis clique sur **Comparer en simulation**. Ces valeurs sont des hypothèses ; le formulaire ne mesure pas le coût d’exécution réel.
5. Lis les dates des bougies, les raisons de refus et les six variantes : 2R, 3R, 4R, chacune avec ou sans retour au prix d’entrée à 1R.

## Ce que le résultat signifie

- Le rejeu évalue la configuration fixe du moteur OB 5★ embarqué (H4, H1, M15, M5 et EMA 20/50). Il ne prétend pas exécuter les règles d’une fiche importée.
- Le Walk-forward des stratégies importées reste séparé et conserve ses contrôles d’admissibilité.
- Une fenêtre sans setup, une source indisponible et une sortie ambiguë ne sont pas des gains ni des pertes. Une fenêtre sans setup ne donne pas d’espérance mesurable.
- Le rejeu est une lecture historique. Il ne modifie aucun statut, ne publie aucune alerte et n’exécute aucun ordre.
