# Diagnostic chronologique H4 / H1 / M15 / M5 (recherche)

Le worker de rejeu accepte le type interne `smc-mtf-research`. Il teste de 1 à 64 séquences proposées et datées. Il ne détecte pas lui-même les niveaux et scénarios de départ, ne publie rien et n'est raccordé ni au compte ni au chemin de qualification opérationnelle. Aucune fiche propriétaire n'est intégrée au code ni aux tests.

Les quatre séries doivent provenir du même instrument et fournisseur ; chacune porte son unité, est chronologique et continue, et est tronquée aux clôtures disponibles. Le diagnostic :

1. Vérifie que la direction H4 est déjà démontrée à l'ouverture du sweep. La variante déclarée réclame des swings concordants et une dernière cassure de clôture concordante, avec fenêtre de pivot et profondeur renseignées.
2. Vérifie que la bougie d'ancrage H1 fournie est déjà clôturée, en lit la zone (corps ou mèches explicitement choisis) et applique le lien déclaré avec le sweep. Ce calcul ne prouve pas à lui seul la qualification métier de cette zone.
3. Réutilise le composant M15 documenté dans `RECETTE-COMPOSANT-M15-SWEEP-GAP-OB.md` : sweep + réintégration, cassure distincte, déplacement, gap, recouvrement OB, premier retest et invalidations.
4. À partir de cette clôture M15, exige une clôture M5 de rejet puis une autre clôture de cassure directionnelle. La variante choisie exige un seuil explicite de mèche/corps, les fenêtres de pivot et le délai. En cas de comblement ou de cassure opposée avant confirmation, ou de perte du biais / zone supérieure, ne produit pas de confirmation. Une clôture supérieure ou M15 manquante ne peut pas être remplacée. Un événement plus tardif ne change pas la confirmation déjà obtenue.

Le résultat positif n'indique que `CONFIRMATION_OBSERVED`. La date d'ouverture M5 suivante est informative, son prix n'est pas lu ni synthétisé. Les résultats ne sont ni des signaux ni des preuves de qualification. Restent à fournir et à vérifier sous contrat : provenance et identification autonome des niveaux/zone, définition exacte des seuils non déclarés, arbitrage d'invalidation propre à la fiche, règles de risque/coûts et gestion des parts de sortie quand un objectif facultatif n'est pas accessible.
