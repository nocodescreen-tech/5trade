# 5TRADE PRO — Release Candidate: validation avant publication

Branche: refactor/5trade-pro-v2. PR #31. La production reste sur main.
Dernière base validée: a690ff7b6b1c3ee6c19f4a6f4b7848588102a7d5.
CI 461: 1664 vérifications réussies, 12 non testées; Node: 146 réussies, 1 ignorée.
Audit dépendances 115: réussi. Ce n'est pas un pentest ni une preuve de rentabilité.

## Contrôles obligatoires
- [ ] CI verte sur le HEAD exact après les derniers changements.
- [ ] Revue du diff et compilation du frontend dans l'image réellement déployée.
- [ ] Smoke tests navigateur desktop/mobile: inscription, OTP, connexion, déconnexion, navigation, terminal, radars, journal, stratégie, backtest, alertes.
- [ ] Vérifier la sélection stricte du marché/TF, fraîcheur et provenance; aucun résultat ancien ne doit être présenté comme nouveau.
- [ ] Tester les fournisseurs réels (NVIDIA, vision, Deriv en démo, email, Telegram) sans consigner les secrets.
- [ ] Vérifier la compatibilité des états du scanner avec le radar et la pagination.
- [ ] Vérifier les frais, taille de position, invalidation, TP et absence de promesse de rendement.
- [ ] Valider un dump PostgreSQL complet, restauration dans une base jetable et vérification des données. L'export applicatif historique n'est pas un dump complet.
- [ ] Vérifier volumes persistants et configuration Hostless, HTTPS, origine, proxy, rotation des identifiants exposés.
- [ ] Audit autorisé sur staging: contrôle d'accès, CSRF, XSS, SSRF, fichiers, quotas, sessions, erreurs, secrets, dépendances.
- [ ] Mesures CPU/RAM/latence sous charge définie, absence de fuites et tests de dégradation.
- [ ] Confirmer les sauvegardes R2 privées, la rétention et le plan de retour arrière.
- [ ] Maintenir les ordres Deriv réels désactivés.
- [ ] Approbation explicite de la release avant fusion et déploiement.

## Retour arrière
Identifier le SHA exact du déploiement actuel et conserver son image.
Ne pas restaurer une base sur la production sans sauvegarde indépendante et validation.
En cas d'échec après livraison, revenir à l'image validée; évaluer séparément les migrations et les écritures intervenues.

## Limites
Application historique mono-compte et quotas locaux au processus; ne pas présenter une isolation multi-tenant ou une protection distribuée comme acquise.
Thème clair et couverture E2E navigateur non validés. Aucun ordre réel ni résultat financier garanti.
