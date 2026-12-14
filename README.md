# Epiquiz

Epiquiz est une plateforme de quiz en temps réel inspirée de Kahoot : un animateur crée ses quiz, lance une partie et les joueurs y répondent depuis leur téléphone avec un code à 6 chiffres ou un QR code.

## Fonctionnalités

- Éditeur de quiz : choix unique, choix multiples, vrai ou faux, réponse libre, images sur les questions et les réponses.
- Trois modes de jeu : classique, par équipes (2 à 6 équipes à score moyen) et tournoi (mode survie : une mauvaise réponse élimine, le plus rapide gagne la dernière question).
- Partie en direct : chronomètre synchronisé, score dégressif avec bonus de série, classement, podium animé, pause et reprise, exclusion d'un joueur.
- Côté joueur : écran pensé pour le mobile, QR code pour rejoindre, reconnexion transparente après une coupure ou un rechargement.
- Après la partie : historique, rapport de partie, rapport par joueur, export CSV.
- Accessibilité : audit axe (WCAG 2.1 AA) automatisé, lien d'évitement, navigation au clavier, messages d'erreur clairs en français.

## Stack

| Côté | Technologies |
| --- | --- |
| API | Node.js, Express, TypeScript, Socket.IO (adaptateur Redis) |
| Front | React, Vite, TypeScript |
| Données | PostgreSQL 18, Redis 8 (état des parties), SeaweedFS (médias, API S3) |
| Déploiement | Docker Compose derrière nginx |
| Tests | Vitest, Playwright + axe-core, k6 |

Les choix sont justifiés dans [docs/stack.md](docs/stack.md).

## Démarrage rapide

Prérequis : Docker et Docker Compose.

```bash
cp .env.example .env
docker compose up -d --build
```

Renseigne d'abord dans `.env` les valeurs marquées `jsp` (mot de passe PostgreSQL, `JWT_SECRET` d'au moins 32 caractères, clés S3). L'application est ensuite disponible sur [http://localhost:8080](http://localhost:8080) (`HTTP_PORT` pour changer de port). Les migrations de la base s'appliquent automatiquement au démarrage de l'API.

Pour vérifier le passage à l'échelle, l'API sans état peut être dupliquée :

```bash
docker compose up -d --scale api=2
```

## Développement

| Dossier | Commandes |
| --- | --- |
| `api/` | `npm install`, puis `npm run dev` (variables de `.env.example` requises, avec PostgreSQL, Redis et un stockage S3 accessibles), `npm run build`, `npm run migrate` |
| `web/` | `npm install`, puis `npm run dev` (Vite), `npm run build` |

## Tests

| Niveau | Dossier | Commande |
| --- | --- | --- |
| Unitaires et intégration de l'API | `api/` | `npm test` (ajouter `REDIS_URL=...` pour les tests d'intégration sur Redis) |
| Unitaires du front | `web/` | `npm test` |
| Bout en bout et accessibilité | `e2e/` | `npm test` (application démarrée, `npx playwright install chromium` une fois) |
| Charge (100 joueurs) | `k6/` | `k6 run k6/test_quiz.js` |

Le détail est dans [docs/tests.md](docs/tests.md).

## Structure du dépôt

```
api/      API Express + Socket.IO, logique de jeu, migrations SQL
web/      front React servi en statique par nginx
e2e/      tests Playwright (parcours, erreurs, accessibilité)
k6/       test de charge
nginx/    configuration du reverse proxy
docs/     architecture, protocole temps réel, stack, tests, planning
```

## Documentation

| Document | Contenu |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | Services, routage nginx, composants de l'API et du front |
| [docs/protocole.md](docs/protocole.md) | Événements Socket.IO, machine à états, modes de jeu, API REST |
| [docs/stack.md](docs/stack.md) | Choix techniques et alternatives étudiées |
| [docs/tests.md](docs/tests.md) | Suites de tests, accessibilité, messages d'erreur |
| [docs/issues.md](docs/issues.md) et [docs/planning.md](docs/planning.md) | Découpage du travail et planning |
