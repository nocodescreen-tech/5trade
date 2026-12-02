# 5TRADE PRO V2.0 — Rapport de Performance

Date : 2026-12-02  
Branche : `refactor/5trade-pro-v2`

## 1. Métriques cibles (Lot 23)

- API non-IA : P95 ≤ 300 ms sous charge définie.
- LCP frontend : ≤ 2,5 s dans des conditions documentées.
- Zéro fuite mémoire connue sur les tests prolongés.
- Zéro boucle de requêtes incontrôlée.

## 2. Mesures initiales

- Taille du bundle frontend compilé : `frontend/build/app.js` = 548 Ko, `frontend/build/reactbits.js` = 84 Ko.
- Mesures de latence API et charge CPU/RAM à relever lors du Lot 23.
