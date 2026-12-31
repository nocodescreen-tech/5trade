# Guide complet : Comment rédiger et structurer une stratégie dans 5Trade

Ce guide explique exactement comment 5Trade analyse, valide et compile une fiche de stratégie, pourquoi l’icône **« À vérifier / Incomplète »** apparaît, pourquoi le backtest Walk-Forward peut la bloquer, et comment rédiger une fiche propre et testable dès le départ.

---

## 1. Pourquoi l’icône « À vérifier / Incomplète » apparaît-elle ?

Dans `api/core/knowledge-description.js` (`bilanExecutabilite`), une fiche importée passe au statut **`a_verifier`** (icône d’avertissement) dès qu’**au moins une** des conditions suivantes est vraie :

1. **`conditionsNonImplementees` non vide** : l’analyse IA a détecté une règle ou un filtre dans ton texte qu’elle ne sait pas traduire en règle native exacte (ex. : *« attendre 2 bougies de rejet »*, *« base de maximum 6 bougies »*, *« spread inférieur à X »*, *« session de Londres uniquement »*).
2. **`incertitudes` non vide** : une formulation ambiguë dans le texte laisse un doute (ex. : *« selon le contexte »*, *« TP variable »*, *« si le marché est calme »*).
3. **Aucune règle native `R1–R4` correspondante** (`regles` vide) : seules les stratégies mappées sur les règles natives `R1`–`R4` peuvent être qualifiées en exécution automatique exacte.
4. **Unités de temps (`timeframes`) absentes ou non prises en charge** par le fournisseur (ex. `W1` sur Deriv).
5. **Règle d’invalidation (Stop Loss) manquante**.
6. **Règle d’objectif (Take Profit / `objectifs`) manquante**.
7. **Interprétation indexée (`sections-indexees-source-v1`)** : l’IA marque que le contrat exécutable exact n’est pas démontré pour le trading réel.

> **Important :** Une stratégie personnalisée (comme Supply & Demand, ICT, CRT, SMC) peut afficher « À vérifier » pour le **trading réel / live**, tout en étant **100 % admissible au Backtest Walk-Forward de recherche universel**, à condition de respecter les règles de la section 2.

---

## 2. Les 2 niveaux d’admissibilité au Backtest (Walk-Forward)

| Mode | Ce qu’il exige | Ce qu’il permet |
| :--- | :--- | :--- |
| **Qualification exacte (`walk-forward-candidate.js`)** | Règles natives `R1–R4` explicites + `knowledgeReview.statut === 'valide'` + marché compatible + unité de déclenchement exacte. | Qualification complète et publication vers la surveillance/exécution. |
| **Rejeu de recherche universel (`universal-walk-forward.js` + `AdaptiveCompiler`)** | 1. Marchés déclarés compatibles avec le fournisseur<br>2. Au moins 1 opérateur reconnu du catalogue (`CONCEPT_CATALOG`)<br>3. Unité de déclenchement explicite (ex. `5m`) et toutes les unités supportées par le fournisseur<br>4. Aucun blocage non résolu dans `conditionsNonImplementees` / `incertitudes` | Backtest Walk-Forward OOS chronologique avec frais réels sur historique ou flux live. |

---

## 3. Checklist obligatoire avant d’ajouter une stratégie

Pour qu’une fiche soit propre, compréhensible par l’IA et admissible au Walk-Forward sans erreur, elle doit contenir **ces 6 blocs explicites** :

1. **Titre clair et concis** (≤ 90 caractères, sans ambiguïté).
2. **Marchés compatibles explicites** :
   - Exemples reconnus : `Indices synthétiques Deriv (R_10, R_25, R_50, R_75, R_100)`, `Forex (EURUSD, GBPUSD)`, `Métaux (XAUUSD)`, `Crypto (BTCUSDT)`.
   - Ne jamais laisser les marchés vides ou génériques.
3. **Architecture Multi-Timeframe (MTF) avec rôles explicites** :
   - Indiquer clairement quel timeframe sert à quoi :
     - **Contexte / Biais** (ex. `H4`)
     - **Structure / Zones** (ex. `H1`, `M15`)
     - **Déclenchement / Entrée** (ex. `M5` ou `5m`) — **obligatoire !**
   - Sur **Deriv**, utiliser uniquement les unités supportées : `1m`, `5m`, `15m`, `30m`, `1h`, `2h`, `4h`, `8h`, `1d` (ne pas mettre `W1` si tu veux tester sur Deriv).
4. **Conditions d’achat et de vente basées sur des concepts reconnus** :
   - Concepts reconnus nativement par `CONCEPT_CATALOG` (`api/engine/capability-resolver.js`) :
     - Structure : `HH/HL`, `LH/LL`, `Structure de marché`, `BOS`, `MSS`, `CHoCH`, `Displacement`, `Breakout Retest`
     - Contexte : `CRT`, `EMA 9/21`, `VWAP`, `POC` / `TPO` / `VAH` / `VAL`
     - Liquidité : `Wyckoff Spring`, `Turtle Soup`, `BSL` / `SSL`, `Liquidity Sweep`
     - Zones : `Supply / Demand`, `S/R` (Support / Résistance), `OB` (Order Block), `FVG`, `IFVG`, `Breaker Block`, `Mitigation Block`
     - Confirmation : `Premium / Discount`, `Fibonacci OTE`, `RSI`, `MACD`, `Bollinger Bands`, `Donchian Channels`, `ATR`
     - Exécution : `Inside Bar`, `Retest` / `Rejet` / `Confirmation`
   - **Éviter** les conditions subjectives ou mathématiques non standards (ex. *« vérifier le carnet d’ordres »*, *« bougie 3x plus grande que la moyenne des 17 dernières »*) qui poussent l’IA à remplir `conditionsNonImplementees` et à bloquer le backtest.
5. **Invalidation (Stop Loss) chiffrée** :
   - Exemple : `Stop Loss au-delà de la ligne distale de la zone avec tampon 0.2 ATR`.
6. **Take Profit / Objectifs chiffrés** :
   - Exemple : `TP1 à 1.5R (prise partielle) et TP2 à 2.5R (objectif principal)`.

---

## 4. Comment fonctionne la stratégie Supply & Demand (résumé de recherche)

La méthode **Supply & Demand (Offre et Demande)** repose sur le repérage des zones où un déséquilibre massif entre acheteurs et vendeurs a provoqué un départ rapide du prix, laissant des ordres institutionnels non exécutés :

- **Les 4 figures de zones :**
  - **Demande (achat) :** `DBR` (*Drop-Base-Rally*, retournement haussier) et `RBR` (*Rally-Base-Rally*, continuation haussière).
  - **Offre (vente) :** `RBD` (*Rally-Base-Drop*, retournement baissier) et `DBD` (*Drop-Base-Drop*, continuation baissière).
- **Délimitation de la zone :**
  - **Ligne proximale** (bord intérieur, entrée) : corps le plus haut de la base (Demande) ou corps le plus bas de la base (Offre).
  - **Ligne distale** (bord extérieur, invalidation) : mèche extrême de la base.
- **Critères de qualité :**
  - **Base compacte** (1 à 6 bougies d’indécision) suivie d’un **départ impulsif** (*leg-out*).
  - **Fraîcheur (F1)** : privilégier les zones jamais retestées.
- **Approche Multi-Timeframe (HTF → LTF) :**
  - Identifier la structure et les zones fraîches en **H4 / H1**, attendre le retour du prix dans la zone en **M15**, puis valider l’entrée par un **BOS / CHoCH + Retest** en **M5**.
- **Gestion du risque :**
  - **Stop Loss** au-delà de la ligne distale + marge de volatilité (`ATR`).
  - **Take Profit** avec ratio minimum **1:2** (ex. `TP1` partiel à `1.5R`, `TP2` à `2.5R`, ou prochaine zone opposée).
  - **Invalidation** : une clôture nette au-delà de la ligne distale invalide la zone.

---

## 5. Fiche prête à copier-coller : Supply & Demand MTF (Deriv)

Supprime ton ancienne fiche *Institutional Supply & Demand Pro* dans l’application, puis colle **exactement** le texte ci-dessous dans le champ d’ajout de stratégie (et sélectionne `Volatility 75 (R_75)` / `deriv` / `5m` dans le Walk-Forward) :

```markdown
# Supply and Demand MTF (H4 - H1 - M15 - M5)

## Marchés compatibles & Horaires
Indices synthétiques Deriv : R_10, R_25, R_50, R_75, R_100.
Session et horaires de trading : 24h/24 et 7j/7 (marchés synthétiques continus, sans restriction de session).

## Architecture Multi-Timeframe
- Contexte H4 : structure de marché (HH/HL ou LH/LL) et identification des zones Supply / Demand fraîches (RBR, DBR, RBD, DBD). Une zone « fraîche » est une zone jamais touchée ni pénétrée par le prix depuis sa formation (premier retour uniquement).
- Structure H1 : confirmation du biais directionnel par BOS (clôture au-delà du dernier pivot H1).
- Zone M15 : attente du retour du prix dans la zone Supply / Demand H4 avec rejet explicite (mèche pénétrant la zone suivie d’une clôture M15 à l’extérieur de la zone dans le sens du trade) ou CHoCH par clôture M15.
- Déclenchement M5 : entrée sur BOS M5 (clôture au-delà du pivot) suivi d’un retest confirmé (retour sur le niveau cassé sans clôture inverse, puis bougie M5 clôturant dans le sens du trade).

## Conditions d'achat
1. Structure H4 haussière (HH/HL) et zone Demand fraîche (DBR ou RBR, jamais touchée depuis sa création).
2. Biais H1 aligné à la hausse (BOS haussier par clôture H1).
3. Retour du prix sur la ligne proximale de la zone Demand en M15 avec rejet (mèche dans la zone, clôture M15 au-dessus de la ligne proximale) ou CHoCH haussier par clôture.
4. Déclenchement M5 sur BOS haussier et retest confirmé (retour sur le niveau sans clôture dessous, puis clôture M5 haussière).

## Conditions de vente
1. Structure H4 baissière (LH/LL) et zone Supply fraîche (RBD ou DBD, jamais touchée depuis sa création).
2. Biais H1 aligné à la baisse (BOS baissier par clôture H1).
3. Retour du prix sur la ligne proximale de la zone Supply en M15 avec rejet (mèche dans la zone, clôture M15 sous la ligne proximale) ou CHoCH baissier par clôture.
4. Déclenchement M5 sur BOS baissier et retest confirmé (retour sur le niveau sans clôture dessus, puis clôture M5 baissière).

## Invalidation
Stop Loss placé au-delà de la ligne distale de la zone avec un tampon de 0.2 ATR(14) (période 14 sur H1). Une clôture au-delà de la ligne distale invalide le scénario.

## Take Profit
TP1 à 1.5R (prise de profit partielle) et TP2 à 2.5R (objectif principal ou zone opposée).
```

> **Vérification technique :** Cette structure a été testée avec `AdaptiveCompiler` et `UniversalWalkForward.decrire` sur `R_75` (`deriv`, `5m`) : elle compile les 6 opérateurs (`HH_HL_LH_LL`, `CHOCH`, `BOS`, `SUPPLY_DEMAND`, `ATR`, `RETEST`) avec `researchExecutable: true` et `eligible: true` sur les unités `4h`, `1h`, `15m`, `5m`.
