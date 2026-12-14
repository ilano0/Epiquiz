# Tests, accessibilité et messages d'erreur

## Lancer les tests

| Niveau | Dossier | Commande | Prérequis |
| --- | --- | --- | --- |
| Unitaires et intégration de l'API | `api/` | `npm test` | Aucun. Les tests d'intégration du service de partie utilisent Redis et sont ignorés sans `REDIS_URL` (`REDIS_URL=redis://localhost:6379 npm test`) |
| Unitaires du front | `web/` | `npm test` | Aucun |
| Bout en bout et accessibilité | `e2e/` | `npm test` | Application démarrée (`docker compose up -d --build`), navigateur installé une fois avec `npx playwright install chromium` |

Les tests de bout en bout visent `http://localhost:8080` par défaut ; `BASE_URL` permet de changer d'adresse. Ils créent leurs propres comptes et parties, et s'exécutent avec un seul worker à cause de la limite de 10 inscriptions ou connexions par minute et par adresse IP.

## Ce qui est couvert

- **Unitaires (Vitest)** : règles du jeu dans `api/src/game` (score, série, validation et correction des réponses, classements joueurs, équipes et tournoi), pseudos, configuration ; côté front, client HTTP et messages d'erreur, validation des questions, session du joueur, titres de page.
- **Intégration (Vitest + Redis)** : `api/src/services/games.integration.test.ts` exécute le vrai service de partie sur Redis, avec le dépôt PostgreSQL remplacé par un double. Il couvre pseudo pris, partie déjà commencée, clôture quand tout le monde a répondu, exclusion, pause et reprise, reconnexion, répartition des équipes et le mode tournoi (élimination, joueur éliminé, aucun éliminé si tous se trompent, fin anticipée, départage à la dernière question).
- **Bout en bout (Playwright)** : partie en mode tournoi avec trois joueurs, partie classique avec réponse libre, rapport et export CSV, reprise d'un joueur après rechargement, messages d'erreur.
- **Accessibilité (axe-core, WCAG 2.1 A et AA)** : connexion, inscription, saisie du code, tableau de bord, éditeur, historique, salon, question, révélation, élimination et classement final, côtés animateur et joueur. S'y ajoutent le lien d'évitement au clavier et les titres de page.

## Messages d'erreur

Les codes renvoyés par l'API (`{ "error": "invalid_credentials" }`) sont fait par `errorMessage` dans `web/src/api/client.ts`, avec une surcharge possible par écran. Une panne réseau donne « Connexion au serveur impossible. Vérifie ta connexion et réessaie. » ; un code inconnu donne le message générique. Les erreurs temps réel utilisent les messages du serveur (`MESSAGES` dans `api/src/realtime/server.ts`).
