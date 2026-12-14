# Order Block 5 étoiles · protocole de recherche

Il y a deux évaluations indépendantes. Le diagnostic d'une zone se lit en étoile dans le Centre des signaux. Le rejeu travaille sur des ordres simulés uniquement. Ni l'un ni l'autre n'accède au registre d'envoi des alertes, à Telegram ou au courtier.

## Zone et preuves

1. Structure : cassure de clôture d'un pivot confirmé, BOS dans le sens de la structure préalable, CHoCH à contre-structure. Le corps mesure au moins 1,5 fois l'ATR de la série précédant la cassure (réglage technique de recherche).
2. Fraîcheur : aucune bougie après le départ n'a touché la zone. Un contact, une invalidation par clôture et un trou de données sont différenciés. La note antérieure au premier test est conservée lorsqu'elle est démontrable.
3. Balayage : SSL sous un creux confirmé pour une zone haussière ; BSL au-dessus d'un sommet confirmé pour une zone baissière. La clôture doit réintégrer le niveau. Un balayage des deux côtés ne donne pas cette preuve.
4. FVG : gap à trois bougies lié à la jambe, du même sens et dont la partie non comblée chevauche réellement la zone.
5. OTE : bande de 61,8 % à 79 %, repère intermédiaire 70,5 %. Convention de recherche : zone entière dans la bande ; les deux ancres appartiennent à la jambe formant la zone. Étoiles cumulées dans l'ordre et nombre de critères objectifs affichés séparément.

## Entrée simulée et comparaison

- H4 : biais par structure directionnelle. H1 : OB cinq étoiles confirmé avant que la bougie M5 de retour ne s'ouvre. M15 : cassure directionnelle depuis la qualification H1, clôturée avant le déclencheur.
- M5 : premier retour observable (sans trou depuis la qualification), clôture en rejet dans le sens H4, EMA20/50 alignées et clôture du bon côté de l'EMA20. Le rejet est défini pour ce test par une mèche dans la zone et une clôture directionnelle au-delà du bord proximal. Aucune utilisation de bougie future.
- Stop derrière le bord distal avec marge explicite. Utiliser la prochaine liquidité H1 confirmée non encore touchée ; ne pas sauter un objectif proche pour faire passer le ratio. Le seuil de base est 3R après coûts. Comparer les cibles fixes nettes à 2R, 3R et 4R.
- Les hypothèses de coûts incluent écart, commission et glissement aller-retour en unités de prix. Marge de stop et coûts doivent être déclarés. Le risque nominal de 0,5 % est une hypothèse de simulation, pas une taille de position chez le courtier ; les résultats sont mesurés en R.
- Le passage au seuil d'entrée à 1R est comparé avec la variante sans passage. L'ajustement ne prend effet qu'à la bougie suivante. Une bougie touchant stop et objectif sans ordre d'exécution connu est notée ambiguë ; une sortie au seuil d'entrée coûte tout de même les frais.
- Le rejeu peut lire les archives vérifiées ou une fenêtre récente du même fournisseur, au choix. Il ne fusionne jamais plusieurs sources. Le rapport indique les bougies disponibles, le nombre de cas et les issues ambiguës ; aucun échantillon vide n'est présenté comme un résultat rentable. La fenêtre récente n'est ni un test hors échantillon ni une validation de la stratégie. Les réglages de pivot, de déplacement, de rejet et d'OTE ci-dessus sont des conventions à éprouver, pas une définition universelle des order blocks.

### Lire les refus dans le Centre des signaux

Le rejeu compte le premier filtre bloquant par bougie M5 valide, avec le ratio
diagnostique 2R (le plus permissif des trois). Les bougies ignorées, les passages
admissibles avant simulation et les entrées des variantes sont distincts.
Les exemples affichent jusqu’à 20 bougies connues à l’instant de la décision,
jamais les bougies futures. Un contrôle séparé montre les cassures H1 avec
déplacement qui échouent à la règle de sortie complète. Ce compteur n’est pas
additionné aux refus M5. Les seuils, notes, conditions d’entrée et règles de
publication demeurent inchangés.

### Diagnostic du retour H1 sur R_75

Le diagnostic distingue absence de contact avec une zone connue avant la bougie M5, sens opposé au H4, zone qui n'est plus fraîche et note inférieure à cinq. Il ne modifie pas le filtre de qualification. Le rejeu en lecture seule `node api/tools/audit-ob5-r75.cjs` a évalué 1 728 clôtures M5 Deriv du 7 au 13 décembre 2026 (fin UTC exclue) : 672 sans biais H4 directionnel et 1 056 où la bougie M5 n'a touché aucune zone H1 connue. Zéro configuration confirmée. Cela ne prouve pas qu'aucune zone n'a existé, ni qu'un retournement contre le biais H4 a été évalué. Aucun envoi, risque ou ordre.
