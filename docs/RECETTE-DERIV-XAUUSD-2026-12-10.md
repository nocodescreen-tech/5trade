# Recette 5Trade · XAUUSD Deriv · 10 décembre 2026

Contrôle technique local, sans compte broker, sans ordre, sans alerte, sans changement de configuration et sans déploiement. Moteur de référence : `a6bd4fe4c5d8f8f916898726dd318420e48f62dd` (même moteur sur la branche QA).

## Provenance et qualité

Canal [WebSocket public Deriv](https://developers.deriv.com/docs/options/ws-public/), requête [`ticks_history`](https://developers.deriv.com/docs/data/ticks-history/), symbole exact `frxXAUUSD`. Coupure de collecte : 10 décembre, 22 h 56 min 24 s UTC, comparée à l’horloge Deriv. Le contrôle de clôture utilise l’heure d’ouverture plus la durée de la bougie. Contrôles : ordre strict, absence de doublons, bornes OHLC, provenance et alignement sur la grille UTC. Les trous sont conservés ; aucune bougie n’est inventée.

| Unité | Demandées | Retournées | Clôturées et alignées |
|---|---:|---:|---:|
| H4 | 300 | 215 | 213 |
| H1 | 420 | 299 | 298 |
| M15 | 650 | 431 | 430 |
| M5 | 1 000 | 953 | 952 |

Un point initial hors grille a été écarté dans chaque série de cette collecte, ainsi qu’un point H4 non clôturé par rapport à la coupure. Observation sur cette requête historique, **pas** preuve que le connecteur déployé ingère ces points : un contrôle M5 de 50 bougies reprenant les paramètres du connecteur (`adjust_start_time: 1`) a retourné des horodatages alignés. La connexion WebSocket a aussi connu un délai d’ouverture lors d’un essai supplémentaire ; ce n’est pas un constat sur Hostless.

## Rejeu technique OB 5★

Appel du moteur `api/engine/ob-five-research.js` sur chaque clôture M5, du 7 décembre 11 h 45 au 10 décembre 22 h 00 UTC, avec les séries H4/H1/M15 du même symbole et du même fournisseur. Aucune substitution de source. Aucun coût ou tampon de stop renseigné : il s’agit de vérifier la progression des conditions, pas de calculer une performance. Le contrôle du coût est après les confirmations techniques ; il n’a pas été atteint.

| Première étape refusée | Clôtures M5 |
|---|---:|
| Données insuffisantes ou clôtures décalées | 55 |
| Biais H4 non directionnel | 705 |
| Aucune zone H1 fraîche, 5★ et du bon sens au retour | 192 |
| **Total** | **952** |

**0 configuration admissible sur cet échantillon.** Ce total n’est ni un taux de réussite, ni une validation du Walk-forward, ni une preuve d’absence de configurations sur d’autres périodes.

## Restant

- Confirmer depuis l’application authentifiée le fournisseur, l’horodatage et la fraîcheur des bougies ; vérifier la reconnexion sans substitution. La disponibilité du canal public depuis le poste de recette ne le prouve pas.
- Pour un Walk-forward quantitatif : documenter une fiche exécutable versionnée, fournir spread/slippage/frais justifiés par instrument, et réserver des périodes hors échantillon conformes. Ne pas activer de fiche pour faire disparaître une erreur d’éligibilité.
