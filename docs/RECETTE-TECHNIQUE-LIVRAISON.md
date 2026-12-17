# Recette technique Telegram + email

Le test coordonné utilise les **destinataires déjà configurés pour l'envoi automatique** et une référence UUID commune, sans se substituer à un vrai signal qualifié. Aucun signal, trade, ordre ou ligne du Journal de trading n'est créé. Le registre dédié `delivery_test_runs` ne contient ni jeton, ni destination, ni contenu libre.

- Dans **Alertes → Recette [TEST]**, lis le message, coche la confirmation, puis envoie les deux tests. « Relire la dernière recette » n’envoie aucun message.
- Déclenchement API explicite par le propriétaire authentifié, uniquement si le mode de livraison existant l'autorise : `POST /api/alerts/test-chain` avec `{"confirmation":"TEST_TELEGRAM_EMAIL"}`. Aucun autre champ n'est accepté.
- Les deux canaux doivent être configurés. Aucune adresse de secours, aucun changement de mode ou de destinataire n'est effectué.
- PostgreSQL réserve au plus une tentative par cinq minutes avant tout transport. Les messages [TEST] portent le même identifiant. Pas de relance automatique, notamment en cas de réponse ambiguë, délai dépassé ou perte du processus.
- Le propriétaire peut relire la dernière tentative avec `GET /api/alerts/test-chain`, ou une référence précise avec `GET /api/alerts/test-chain/:id`. Les indicateurs par canal signifient seulement qu'un prestataire a accepté le message. La réponse garde `receiptConfirmed:false` : la réception se contrôle avec le même UUID dans la boîte Gmail et le chat Telegram prévus.
- `completed` signifie que les résultats techniques ont été enregistrés, pas que les deux canaux ont réussi. `uncertain` ne doit pas être assimilé à un échec prouvé ni à une réussite.

Tests sans notifications réelles ni ordres :
`node --test api/tests/alerts-test-chain.test.js api/tests/alerts-env-and-test-channel.test.js api/tests/delivery-rollout.test.js`.
