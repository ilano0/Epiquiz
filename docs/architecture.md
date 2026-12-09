# Architecture

## Vue d'ensemble

```mermaid
flowchart LR
    Client[Navigateur animateur / joueur] -->|HTTP + WebSocket| Proxy[nginx :8080]
    Proxy -->|/| Web[web : React statique]
    Proxy -->|/api| Api[api : Express + Socket.IO]
    Proxy -->|/socket.io| Api
    Api --> Db[(PostgreSQL)]
    Api --> Redis[(Redis)]
    Api --> Storage[(SeaweedFS S3)]
    Client -.->|médias via /media| Proxy
```

Le déploiement est défini dans [docker-compose.yml](../docker-compose.yml).

| Service | Image | Rôle | Réseaux | Exposé |
| --- | --- | --- | --- | --- |
| `proxy` | `nginx:1.29-alpine` | Point d'entrée unique, routage, upgrade WebSocket | `frontend` | `HTTP_PORT` (8080) |
| `web` | build `./web` | Fichiers statiques du front React | `frontend` | interne :80 |
| `api` | build `./api` | API REST, Socket.IO, logique de jeu | `frontend`, `backend` | interne :3000 |
| `db` | `postgres:18-alpine` | Données durables | `backend` | non |
| `redis` | `redis:8-alpine` | État des parties, pub/sub, limitation de débit | `backend` | non |
| `storage` | SeaweedFS (S3) | Images et médias des questions | `backend` | non |

Seul `proxy` est publié sur l'hôte. La base, Redis et le stockage ne sont joignables que depuis le réseau `backend`.

## Routage nginx

| Chemin | Destination | Remarque |
| --- | --- | --- |
| `/` | `web:80` | Repli sur `index.html` pour le routage côté client |
| `/api/` | `api:3000` | REST |
| `/socket.io/` | `api:3000` | En-têtes `Upgrade` et `Connection`, délais de lecture longs. Les en-têtes `Host` et `X-Forwarded-*` y sont redéclarés : un `proxy_set_header` dans un `location` annule ceux hérités du `server`, et l'API a besoin de l'IP du client pour la limitation de débit |
| `/media/` | `api:3000` | L'API vérifie les droits puis redirige vers une URL signée ou relaie le flux S3 |

## Composants de l'API

```
api/src
  config/        variables d'environnement validées au démarrage
  http/          routes REST, middlewares (auth, rate limit, validation, erreurs)
  realtime/      serveur Socket.IO, authentification des sockets, gestionnaires d'événements
  game/          machine à états, chronomètre, score, classement (logique pure, testable)
  repositories/  accès PostgreSQL, Redis, S3
  services/      comptes, quiz, parties, rapports, médias
```

Règles de dépendance : `http` et `realtime` appellent `services` ; `services` appellent `game` et `repositories` ; `game` ne dépend d'aucune infrastructure.

## Front

```
web/src
  pages/        connexion, tableau de bord, studio, salle d'attente, partie, rapports, rejoindre
  features/     auth, quiz-editor, host, player, reports
  realtime/     client Socket.IO, synchronisation d'horloge, reconnexion
  api/          client REST typé
```

L'écran animateur et l'écran joueur partagent le même client temps réel. L'état de la partie côté client est dérivé des événements ; le client ne calcule jamais le score ni la justesse.

### Studio de quiz

Les pages protégées (`/` et `/quizzes/:id`) partagent la mise en page `AppLayout` (en-tête, navigation, déconnexion).

- `/` : tableau de bord. Liste des quiz de l'utilisateur, création par un titre, suppression avec confirmation (refusée par l'API si le quiz a déjà des parties), bouton « Lancer » (désactivé tant que le quiz n'a pas de question) qui crée une partie et ouvre sa salle d'attente.
- `/quizzes/:id` : studio. Titre et description du quiz, liste des questions (sélection, monter, descendre, supprimer) et éditeur de question pour les quatre types (`single`, `multiple`, `true_false`, `text`).

`features/quiz-editor/questions.ts` contient les limites par type et la validation du formulaire, qui reprennent les règles de l'API (voir « API des quiz ») pour afficher les erreurs avant l'envoi. L'API reste la référence : toute écriture y est revalidée. Changer le type d'une question adapte les réponses déjà saisies (une seule bonne réponse pour `single`, toutes correctes pour `text`) ; quitter `true_false` repart de réponses vides. L'ajout d'images dans le studio dépend de l'envoi des médias (issue 1.5).

### Parties en direct

`realtime/events.ts` type les charges utiles du protocole. `features/game/components.tsx` regroupe les composants partagés : en-tête de question, grille de réponses (couleur et forme par réponse, pour ne pas dépendre de la couleur seule) et liste de classement, chronomètre (`Countdown`), podium animé et classement des équipes. `realtime/socket.ts` ouvre la connexion Socket.IO sur le namespace `/game` en forçant le transport `websocket`, et transforme les accusés `{ ok: false, error }` en `RealtimeError` (code et message affichable).

- `/host/:gameId` (`pages/HostGamePage.tsx`, protégée, sans `AppLayout` pour être projetée) : écran de l'animateur, un écran par état de la partie (`features/host/screens.tsx`). Salle d'attente avec le code PIN en grand, la liste des joueurs (`lobby:update`), l'exclusion et « Démarrer la partie » (désactivé sans joueur). Pendant une question : chronomètre, texte, média, réponses et compteur `answer:count`, avec « Pause » et « Terminer la question » ; en pause, le chronomètre reste figé et « Reprendre » relance la question. « Terminer la partie » (confirmation) est disponible dans l'en-tête. En mode équipes, la salle d'attente groupe les joueurs par équipe. Révélation : bonne réponse et répartition par réponse, puis « Classement » (top 5) et « Question suivante », ou « Résultats finaux » après la dernière question. Fin : podium animé (des équipes en mode équipes), classement complet et lien vers le rapport. À chaque (re)connexion du socket, la page renvoie `host:open` et reconstruit l'écran courant à partir de `screen`, `progress` et `serverTime`.
- `/history`, `/history/:gameId` et `/history/:gameId/players/:playerId` (`pages/HistoryPage.tsx`, `GameReportPage.tsx`, `PlayerReportPage.tsx`, sous `AppLayout`) : liste des parties terminées, rapport de partie (statistiques, équipes, questions, joueurs), rapport d'un joueur et export CSV. Le tableau de bord permet de choisir le mode (classique ou équipes, 2 à 6) de la prochaine partie.
- `/join` (publique, lien « Rejoindre une partie » sur les pages de connexion et d'inscription, `?pin=` pré-remplit le code) : saisie du PIN vérifiée par `GET /api/games/pin/:pin`, puis du pseudo envoyé par `player:join`, puis `features/player/PlayerGame.tsx` : attente avec le nombre de joueurs, question (un clic envoie la réponse pour `single` et `true_false`, cases puis « Valider » pour `multiple`, saisie pour `text`), verdict avec les points, le total, le rang et la série, top 5, puis classement final. Un joueur exclu voit un écran dédié. Le socket joueur se reconnecte automatiquement et envoie `player:rejoin` à chaque connexion ; le jeton est gardé dans `sessionStorage`, ce qui permet de recharger la page sans perdre sa place. Pendant la coupure, un bandeau « Connexion perdue » s'affiche.

## Authentification

- Animateurs : inscription et connexion par email et mot de passe haché avec argon2. L'API émet un JWT signé avec `JWT_SECRET`, stocké dans un cookie `HttpOnly`, `Secure`, `SameSite=Lax`.
- Routes protégées : un middleware vérifie le JWT et rattache l'utilisateur à la requête. Les sockets animateur sont authentifiées avec le même jeton.
- Joueurs : aucun compte. Un `playerToken` signé est délivré à l'arrivée dans une partie et sert à la reconnexion.
- Rate limiting : compteurs Redis par IP sur l'authentification (10 requêtes par minute sur `/api/auth/login` et `/api/auth/register`, réponse `429` avec `Retry-After`). L'API ne fait confiance qu'à un proxy (`trust proxy` à 1) : l'IP est celle ajoutée par nginx, pas celle d'un en-tête `X-Forwarded-For` fourni par le client.
- Endpoints : `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`. Mot de passe de 8 à 128 caractères ; `login` renvoie la même erreur pour un e-mail inconnu et un mauvais mot de passe. Le cookie est `Secure` quand `PUBLIC_URL` commence par `https://`.

## API des quiz

Toutes les routes exigent un animateur connecté. Un quiz n'est visible et modifiable que par son propriétaire : l'accès au quiz d'un autre utilisateur renvoie `404`, comme un quiz inexistant.

| Méthode | Chemin | Rôle |
| --- | --- | --- |
| `GET` | `/api/quizzes` | Liste des quiz de l'utilisateur avec le nombre de questions, du plus récemment modifié au plus ancien |
| `POST` | `/api/quizzes` | Crée un quiz (`title`, `description` facultative) |
| `GET` | `/api/quizzes/:id` | Quiz avec ses questions et leurs réponses, dans l'ordre |
| `PATCH` | `/api/quizzes/:id` | Modifie `title` et ou `description` |
| `DELETE` | `/api/quizzes/:id` | Supprime le quiz et ses questions ; `409 quiz_has_games` s'il a déjà des parties |
| `POST` | `/api/quizzes/:id/questions` | Ajoute une question à la fin |
| `PUT` | `/api/quizzes/:id/questions/:questionId` | Remplace une question et ses réponses |
| `DELETE` | `/api/quizzes/:id/questions/:questionId` | Supprime une question et renumérote les suivantes |
| `PUT` | `/api/quizzes/:id/questions/order` | Réordonne : `questionIds` doit contenir toutes les questions du quiz, une fois chacune |

Règles de validation d'une question (`400 invalid_input` avec le détail par champ) :

| Type | Réponses | Bonnes réponses |
| --- | --- | --- |
| `single` | 2 à 6 | exactement 1 |
| `multiple` | 2 à 6 | au moins 1 |
| `true_false` | exactement 2 | exactement 1 |
| `text` | 1 à 10 réponses acceptées | toutes |

## Médias

Les images sont stockées dans le bucket S3 `S3_BUCKET` (créé au démarrage de l'API s'il n'existe pas, avec nouvelles tentatives le temps que le stockage démarre).

| Méthode | Chemin | Description |
| --- | --- | --- |
| `POST` | `/api/media` | Animateur connecté. Corps binaire brut avec `Content-Type` `image/png`, `image/jpeg`, `image/gif` ou `image/webp`. Répond `201` avec `{ media: { key, url, contentType, size } }` |
| `GET` | `/media/:key` | Public, pour que les joueurs voient les images sans compte. Relaie le flux S3 avec `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff` et une CSP `default-src 'none'` |

Validation à l'envoi :

- Taille de 1 octet à 5 Mo, sinon `413 file_too_large`.
- Le type est vérifié sur les octets du fichier (signature PNG, JPEG, GIF ou WebP), pas seulement sur l'en-tête : un type non pris en charge, un fichier qui ne correspond pas au type annoncé ou un fichier vide renvoie `415 invalid_media`. Le SVG est refusé.
- La clé est générée par le serveur (`<uuid>.<extension>`), jamais dérivée du nom du fichier. `GET /media/:key` renvoie `404` pour toute clé qui n'a pas ce format.
- 60 envois par fenêtre de 10 minutes et par adresse IP (`429 too_many_requests`).

La clé retournée est destinée aux colonnes `media_key` des questions et des réponses ; leur rattachement dans le studio relève de l'issue 1.6.

## API des parties

| Méthode | Chemin | Description |
| --- | --- | --- |
| `POST` | `/api/games` | Animateur connecté. Crée une partie pour `quizId`, avec `mode` (`classic` par défaut ou `team`) et `teamCount` (2 à 6, pour `team`) : `201` avec `{ game: { id, pin, quizId, title, totalQuestions, state, mode, teams } }` ; `404 not_found` si le quiz n'existe pas ou appartient à un autre utilisateur ; `409 quiz_empty` s'il n'a aucune question |
| `GET` | `/api/games/history`, `/api/games/:id/report`, `/api/games/:id/players/:playerId/report`, `/api/games/:id/export.csv` | Animateur connecté. Historique, rapports et export CSV des parties terminées (voir « Historique et rapports » dans `docs/protocole.md`) |
| `GET` | `/api/games/pin/:pin` | Public. Vérifie un PIN avant la saisie du pseudo : `200` avec `{ game: { pin, state } }` ; `404 game_not_found` ; `409 game_started` ; `429 too_many_requests` après 10 PIN erronés en une minute |

Création d'une partie :

1. Un PIN à 6 chiffres est tiré avec `crypto.randomInt` puis réservé par `SET pin:{pin} NX EX 86400`. S'il est déjà pris, un autre est tiré (20 essais au plus).
2. La partie et ses questions figées (`game_questions.question_snapshot`, bonnes réponses comprises, qui ne quittent jamais le serveur) sont écrites dans une transaction. L'index unique `games_active_pin_unique` reste le dernier garde-fou : un conflit libère la réservation Redis et relance un tirage.
3. L'état temps réel est créé dans `game:{pin}` avec l'état `LOBBY`.

Le reste du cycle de vie passe par Socket.IO (voir `docs/protocole.md`). Les questions jouées sont relues depuis `game_questions` (à l'ouverture et à la clôture de chaque question) : les bonnes réponses ne sont jamais copiées dans Redis ni envoyées avant `question:reveal`. `games.status` passe à `running` (avec `started_at`) au démarrage et à `finished` (avec `finished_at`) à la fin, ce qui libère le PIN dans l'index `games_active_pin_unique`.

La logique sans infrastructure (question publique, validation et évaluation des réponses, répartition, score, classement) est dans `api/src/game/engine.ts`. Le service des parties (`api/src/services/games.ts`, qui assemble les modules de `api/src/services/games/` : `setup.ts` pour la création, le PIN et l'ouverture animateur, `players.ts` pour les actions des joueurs et la reprise, `control.ts` pour les commandes de l'animateur et le chronomètre, `rounds.ts` pour l'ouverture, la clôture des questions et la fin de partie, `context.ts` pour les accès communs) renvoie une liste d'émissions (`{ to: game | host | player, event, payload }`) que `realtime/server.ts` se contente de distribuer dans les rooms.

`realtime/server.ts` branche l'adaptateur `@socket.io/redis-adapter` sur deux connexions Redis dédiées (publication et abonnement), ce qui relaie les diffusions, les rooms et `disconnectSockets` entre instances.


## Données durables : PostgreSQL

```mermaid
erDiagram
    USERS ||--o{ QUIZZES : possède
    QUIZZES ||--o{ QUESTIONS : contient
    QUESTIONS ||--o{ OPTIONS : propose
    QUIZZES ||--o{ GAMES : "est joué dans"
    USERS ||--o{ GAMES : anime
    GAMES ||--o{ PLAYERS : accueille
    GAMES ||--o{ GAME_QUESTIONS : "fige"
    GAME_QUESTIONS ||--o{ ANSWERS : reçoit
    PLAYERS ||--o{ ANSWERS : donne
    GAMES ||--o{ TEAMS : "regroupe"
    TEAMS ||--o{ PLAYERS : "compose"
```

| Table | Colonnes principales |
| --- | --- |
| `users` | `id` uuid, `email` unique, `password_hash`, `display_name`, `created_at` |
| `quizzes` | `id`, `owner_id` vers `users`, `title`, `description`, `created_at`, `updated_at` |
| `questions` | `id`, `quiz_id`, `position`, `type` (`single`, `multiple`, `true_false`, `text`), `text`, `media_key`, `duration_s`, `points`, `settings` jsonb |
| `options` | `id`, `question_id`, `position`, `text`, `media_key`, `is_correct` |
| `games` | `id`, `quiz_id`, `host_id`, `pin`, `mode` (`classic`, `team`, `homework`), `status` (`lobby`, `running`, `finished`), `started_at`, `finished_at` |
| `game_questions` | `id`, `game_id`, `position`, `question_snapshot` jsonb : copie figée de la question et de ses options au lancement |
| `teams` | `id`, `game_id`, `name` |
| `players` | `id`, `game_id`, `team_id` nullable, `nickname`, `final_score`, `final_rank`, `joined_at`, contrainte unique (`game_id`, `lower(nickname)`) |
| `answers` | `id`, `game_question_id`, `player_id`, `choice` jsonb, `is_correct`, `response_ms`, `points`, `streak`, unique (`game_question_id`, `player_id`) |

Choix de conception :

- `game_questions.question_snapshot` fige le contenu : modifier un quiz après coup ne change ni l'historique ni les rapports.
- La contrainte unique sur `answers` garantit une seule réponse par joueur et par question, même avec plusieurs instances.
- Les parties et réponses sont écrites en base à la fin de la partie ; pendant la partie, elles vivent dans Redis.
- Index : `games(host_id, finished_at desc)`, `answers(player_id)`, `players(game_id)`.
- Les suppressions de quiz utilisent `on delete restrict` si des parties existent, pour préserver l'historique.
- Le PIN est unique parmi les parties non terminées (index unique partiel sur `games(pin)`) et vérifié par `^[0-9]{6}$`.
- Les unicités de position (`questions`, `options`) sont différées pour permettre de réordonner dans une transaction.

### Migrations

Les migrations sont des fichiers SQL numérotés dans `api/migrations/` (`001_schema.sql`). Au démarrage, l'API applique celles qui manquent dans une transaction, sous un verrou consultatif PostgreSQL, ce qui reste sûr avec `--scale api=2`. L'historique est dans la table `schema_migrations`. `npm run migrate` dans `api/` les applique à la demande. Pour changer le schéma, ajouter un nouveau fichier ; ne jamais modifier un fichier déjà appliqué.

## État temps réel : Redis

| Clé | Type | Contenu | Durée de vie |
| --- | --- | --- | --- |
| `game:{pin}` | hash | état, index de question, nombre de questions, titre, `hostId`, `gameId`, `quizId`, mode ; pendant une question : `questionId`, `questionType`, `optionCount`, `startsAt`, `endsAt`, `durationMs` ; en pause : `remainingMs` | 24 h, prolongées à chaque arrivée de joueur et à chaque transition |
| `game:{pin}:players` | hash | `playerId` vers JSON (pseudo, heure d'arrivée) | idem |
| `game:{pin}:teams` | hash | `teamId` vers `position` suivi du séparateur « barre verticale » et du nom (mode équipes) | idem |
| `game:{pin}:playerTeams` | hash | `playerId` vers `teamId` | idem |
| `game:{pin}:nicknames` | set | pseudos en minuscules, garantit l'unicité | idem |
| `game:{pin}:q:{index}:answers` | hash | `playerId` vers JSON : choix, `answeredAt`, `responseMs`, puis `correct` et `points` à la clôture (une entrée par joueur présent, même sans réponse) | idem |
| `game:{pin}:scores` | sorted set | score par joueur, source du classement | idem |
| `game:{pin}:streaks` | hash | `playerId` vers nombre de bonnes réponses consécutives | idem |
| `game:{pin}:screen` | string | dernier événement diffusé à la room (`{ event, payload, question? }`), pour reconstruire l'écran de l'animateur | idem |
| `game:timers` | sorted set | échéances des questions en cours (membre `{pin}:{index}`, score `endsAt`) ; le retrait atomique par `ZREM` sert de verrou de clôture | une entrée par question ouverte |
| `pin:{pin}` | string | `gameId`, garantit l'unicité du PIN | idem |
| `rl:{route}:{ip}` | compteur | limitation de débit (`auth`, `pin`, `join`, `media-upload`) | fenêtre fixe propre à chaque route |

Le canal pub/sub de l'adaptateur Socket.IO relaie les diffusions entre instances de l'API.

## API sans état

Aucune donnée de partie ou de session n'est gardée en mémoire dans un processus : tout passe par Redis et PostgreSQL. Une instance peut donc être arrêtée ou dupliquée (`docker compose up --scale api=2`). Conséquence pour le temps réel : le transport `websocket` est forcé côté client, ce qui évite l'affinage de session sur nginx. Le proxy doit résoudre le service `api` par DNS Docker pour répartir les connexions.

## Flux principal d'une partie

```mermaid
sequenceDiagram
    participant H as Animateur
    participant A as API
    participant R as Redis
    participant P as Joueurs
    participant D as PostgreSQL
    H->>A: POST /api/games (quiz)
    A->>D: fige les questions
    A->>R: crée game:{pin}
    A-->>H: pin, gameId
    P->>A: player:join (pin, pseudo)
    A->>R: pseudo unique, joueur
    H->>A: host:next
    A->>R: échéance de question
    A-->>P: question:start
    P->>A: answer:submit
    A->>R: réponse, score
    A-->>P: question:reveal, answer:result
    H->>A: host:end
    A->>D: écrit joueurs, réponses, scores
    A-->>P: game:finished
```

