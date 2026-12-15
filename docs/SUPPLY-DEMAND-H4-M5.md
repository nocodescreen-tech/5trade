# Supply/Demand sur indices synthétiques Deriv

Depuis Quant Lab, choisir un indice Deriv actif et ouvrir le diagnostic Supply/Demand. Les données sont vérifiées sur H4, H1, M15 et M5 avant toute évaluation. Aucune hypothèse n'est enregistrée dans la fiche et le diagnostic ne produit ni ordre ni alerte.

Règles traduites : quatre séquences RBR/DBR/DBD/RBD ; base 1–6 bougies ; impulsion H1 d'au moins 1,5 ATR(14) depuis la base et franchissement à la clôture ; invalidation H1 ; biais H4 ; premier retour observé et rejet M15 ; confirmation M5 à la clôture ou après retest ; marge 0,25 ATR et objectifs 1R/2R/3R, avec filtre 2R sur le potentiel et plafond de risque 0,5 %. Le diagnostic ne calcule pas de taille de contrat Deriv.

Conventions de recherche à fournir : largeur des pivots, taille ATR maximale de la base, mesure du rejet par le rapport mèche/corps, unité ATR pour la marge du stop et mode d'entrée. Le mode retest exige en plus une tolérance et un délai. La base retenue est la plus courte admissible qui précède le départ ; la fraîcheur est définie comme premier retour observé, seulement si la fenêtre couvre le départ. Une cassure de clôture en sens inverse invalide le retest.

Ce qui reste séparé : classement facultatif FVG / Order Block / Sweep / OTE, parité complète du rejeu Walk-Forward, preuve historique et bascule vers une version publiable. L’alignement H4 est une condition stricte de ce diagnostic, pas un score qui compense l’absence de confirmation. Aucun résultat historique ne prouve une performance future.
