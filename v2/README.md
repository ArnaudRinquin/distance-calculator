# Distances des déplacements (v2)

Tableur web pour remplir les distances des déplacements professionnels :
on colle les lignes depuis Excel, l’outil calcule la **distance routière** (F) et la **distance aérienne** (G)
aller par personne, puis l’aller/retour par personne (H = 2 × km retenus) et total (I = H × nombre de personnes).
On recopie F → I dans Excel en un clic, ou on exporte le tableau complet (Excel / CSV).

Colonnes attendues (ordre du fichier « Evènements pro.xlsx ») :
A Evènement · B Nombre de personnes · C Nuité hotel · D Départ · E Arrivée · F–I calculées · J Mode de transport principal.

## Données

Uniquement des services gratuits, sans clé, appelés depuis le navigateur :

| Besoin | Service | Remarque |
|---|---|---|
| Adresse française précise (« 49 boulevard Preuilly 37000 Tours ») | [IGN Géoplateforme](https://data.geopf.fr/geocodage) (BAN) | très précis |
| Lieux, villes, étranger, fautes de frappe (« Ruan nouranda canada ») | [Photon](https://photon.komoot.io) (OpenStreetMap) | usage raisonnable ; bloque les IP trop gourmandes |
| Secours si Photon ne répond pas | [Nominatim](https://nominatim.openstreetmap.org) | 1 requête/s, pas de tolérance aux fautes |
| Distance routière | [OSRM](https://project-osrm.org) serveur de démonstration | pas de garantie de service |
| Distance aérienne | calcul local (orthodromie) | — |

Garde-fous : un lieu trouvé dans une autre ville que celle indiquée est signalé et remplacé par le centre-ville ;
une route impossible (océan) donne **n/a**, jamais un faux chiffre (OSRM « recolle » sinon le point sur la route la plus proche, à des milliers de km).
Les résultats sont mis en cache dans le navigateur ; chaque lieu peut être corrigé à la main (le choix est mémorisé pour toutes les lignes qui ont le même texte).

## Développement

```bash
cd v2
pnpm install
pnpm dev          # http://localhost:4321
pnpm test         # tests unitaires (hors ligne)
pnpm test:live    # vraies API sur les lignes d’exemple
pnpm test:e2e     # Playwright, vraies API (pnpm exec playwright install chromium la 1re fois)
pnpm build        # astro check + build statique → dist/
```

Déploiement : Netlify, configuré par `netlify.toml` à la racine du dépôt (`base = "v2"`).
