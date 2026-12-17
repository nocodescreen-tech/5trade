# Diagnostic macro historique — Deriv Forex / XAUUSD

La décision se base sur l'heure UTC de clôture, pas l'heure courante. Le moteur de
recherche ne lit que les révisions publiquement connues à cet instant. Une
annulation ou un report plus tardif n'est pas rétroactif. L'absence d'une annonce
dans les preuves reçues n'est jamais une preuve que le calendrier est vide.
Le résultat ne contient ni valeur publiée ni prévision.

`evaluateHistoricalMacro` n'est ni un calendrier complet, ni un fournisseur,
ni une porte d'admission. Ce premier lot ne modifie pas la politique live,
la qualification, le scanner, la publication ou les ordres en production.

Cas reproductible : [calendrier BLS de décembre 2026](https://www.bls.gov/schedule/2026/12_sched_list.htm),
dernière modification le 7 décembre, et [communiqué archivé](https://www.bls.gov/news.release/archives/ppi_12152026.htm).
PPI américain le 15 décembre à 13:30 UTC, dans la période EUR/USD M5 examinée.
Le test utilise des **horodatages de décision M5**, pas des prix de bougies.
Avec l'hypothèse diagnostique 30 min avant / 15 min après, 10 clôtures entre
13:00 et 13:45 UTC inclus sont dans la fenêtre. Ce paramètre n'est pas appliqué
aux fiches ni au moteur opérationnel.

```sh
node --test api/tests/historical-macro.test.js
```

La qualification sur le Forex et les métaux reste distincte : il faut une
archive versionnée des calendriers pertinents pour les deux devises, la preuve
de couverture, la couverture des séances et les coûts, puis un rejeu réel sans
fuite de données. Un communiqué archivé ne suffit pas.
