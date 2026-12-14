# Protocole des événements temps réel

Transport : Socket.IO, adaptateur Redis, namespace `/game`. Toutes les charges utiles sont en JSON. Les noms d'événements sont en `domaine:action`.

## Principes

- Le serveur est l'unique source de vérité : état, chronomètre, score, classement.
- La bonne réponse n'est jamais envoyée avant l'événement `question:reveal`.
- Le chronomètre est piloté par le serveur : le client reçoit `endsAt` (horodatage serveur en ms) et `serverTime` pour corriger sa dérive d'horloge. Une réponse reçue après `endsAt` est refusée.
- Chaque socket rejoint la room `game:{pin}` ; l'animateur rejoint aussi `game:{pin}:host`, le joueur `game:{pin}:player:{playerId}`.
- L'état de la partie est dans Redis (`game:{pin}`), ce qui permet plusieurs instances d'API sans état.
- Les requêtes client avec accusé utilisent un callback `ack({ ok: true, ... })` ou `ack({ ok: false, error: { code, message } })`.

## Authentification des sockets

| Rôle | Handshake `auth` | Vérification |
| --- | --- | --- |
| Animateur | `{ role: "host" }` | Cookie de session `epiquiz_session` envoyé avec la poignée de main WebSocket (même origine) ; la propriété de la partie est vérifiée par `host:open` |
| Joueur | `{ role: "player" }` | Aucune à la connexion ; le PIN est vérifié par `player:join` |

Une connexion refusée reçoit `connect_error` avec le message `UNAUTHENTICATED` (cookie absent ou invalide) ou `FORBIDDEN` (rôle inconnu).

`playerToken` est un JWT signé (HS256, audience `epiquiz:player`, sujet `playerId`, PIN en charge utile, validité 24 h), délivré par `player:join`. Il identifie un joueur sans compte et sert à reprendre sa place (`player:rejoin`). Le front le garde dans `sessionStorage`.

## Cycle de vie d'une partie

```
LOBBY -> QUESTION -> REVEAL -> (LEADERBOARD) -> QUESTION ... -> FINISHED
              \-> PAUSED (animateur ou déconnexion) -> reprise vers QUESTION
```

| État | Signification |
| --- | --- |
| `LOBBY` | Salle d'attente, joueurs en arrivée |
| `QUESTION` | Question ouverte, chronomètre en cours |
| `REVEAL` | Question terminée, bonne réponse et répartition affichées |
| `LEADERBOARD` | Top 5 intermédiaire |
| `PAUSED` | Chronomètre figé |
| `FINISHED` | Classement final, podium |

Transitions implémentées (`api/src/services/games/`). Chacune est un compare-and-set atomique en Lua sur `game:{pin}` (état et index de question attendus), donc une seule instance ou commande l'emporte en cas de concurrence :

| Depuis | Déclencheur | Vers |
| --- | --- | --- |
| `LOBBY` | `host:start` (au moins un joueur) | `QUESTION` (question 1) |
| `QUESTION` | tous les joueurs présents ont répondu, y compris après une exclusion, `host:skip` ou arrivée de `endsAt` (`timeout`) | `REVEAL` |
| `QUESTION` | `host:pause`, ou déconnexion de l'animateur plus de 15 s | `PAUSED` |
| `PAUSED` | `host:resume` | `QUESTION` (temps restant conservé) |
| `REVEAL` | `host:next`, s'il reste des questions | `LEADERBOARD` |
| `REVEAL` | `host:next` après la dernière question | `FINISHED` |
| `LEADERBOARD` | `host:next` | `QUESTION` (question suivante) |
| tout état sauf `FINISHED` | `host:end` | `FINISHED` (la question en cours, non clôturée, n'est pas notée) |

À la fin de la partie, le classement, les joueurs et leurs réponses sont écrits dans PostgreSQL (tables `players` et `answers`, `games.status = 'finished'`) : c'est ce qui alimente l'historique et les rapports.

## Événements client vers serveur

### Joueur

| Événement | Charge utile | Accusé / erreurs |
| --- | --- | --- |
| `player:join` | `{ pin, nickname }` | `{ playerId, playerToken, nickname, team }` (`team` : `{ id, name, position }` en mode équipes, sinon `null`) ; `GAME_NOT_FOUND`, `GAME_STARTED`, `NICKNAME_TAKEN`, `NICKNAME_FORBIDDEN`, `VALIDATION_ERROR`, `RATE_LIMITED` ; `INVALID_STATE` si le socket a déjà rejoint |
| `player:rejoin` | `{ pin, playerToken }` | `{ playerId, nickname, state }` où `state` est l'instantané `game:state` ; `INVALID_TOKEN` (jeton illisible, d'une autre partie ou joueur exclu), `GAME_NOT_FOUND` |
| `answer:submit` | `{ questionId, choice }` | `{ received: true }` ; `QUESTION_CLOSED` (pas de question ouverte ou `questionId` différent), `ALREADY_ANSWERED`, `INVALID_CHOICE`, `FORBIDDEN` (joueur exclu) |

Format de `choice` selon le type de question, sinon `INVALID_CHOICE` :

| Type | `choice` | Réponse juste si |
| --- | --- | --- |
| `single`, `true_false` | tableau d'un seul indice | l'indice est la bonne réponse |
| `multiple` | tableau d'indices distincts, au moins un | l'ensemble est exactement celui des bonnes réponses |
| `text` | texte de 1 à 200 caractères | il égale une réponse acceptée, sans tenir compte de la casse, des accents ni des espaces superflus |

Une réponse est enregistrée par `HSETNX` dans le même script Lua que la vérification de l'état et de l'échéance (`endsAt`) : une seule réponse par joueur et par question, et aucune réponse acceptée après la clôture, la pause ou l'échéance (`QUESTION_CLOSED`).

### Animateur

| Événement | Charge utile | Effet |
| --- | --- | --- |
| `host:open` | `{ gameId }` | Attache l'animateur à la partie (rooms `game:{pin}` et `game:{pin}:host`). Accusé : `{ game: { id, pin, quizId, title, totalQuestions, state, mode, teams }, lobby: { count, players, teams }, screen, progress, serverTime }` ; `GAME_NOT_FOUND` si la partie n'existe pas, est terminée ou appartient à un autre utilisateur. `screen` est le dernier événement diffusé (`{ event, payload, question? }`, `question` accompagnant `question:reveal` et `game:paused`) et `progress` le compteur `answer:count` pendant une question ou une pause : l'écran animateur se reconstruit après un rechargement. `serverTime` sert à recaler le chronomètre |
| `host:start` | `{}` | `LOBBY` vers première question ; `NO_PLAYERS` sans joueur |
| `host:kick` | `{ playerId }` | Exclut un joueur : libère son pseudo, émet `player:kicked`, déconnecte ses sockets puis émet `lobby:update`. Accusé : `{ kicked }` (`false` si le joueur n'existe plus) |
| `host:pause` | `{}` | Fige le chronomètre pendant une question (`INVALID_STATE` sinon) ; émet `game:paused` |
| `host:resume` | `{}` | Reprend avec le temps restant ; émet `game:resumed` |
| `host:skip` | `{}` | Termine la question en cours immédiatement (`reason: "skipped"`) |
| `host:next` | `{}` | Depuis `REVEAL` : top 5 (`leaderboard:top`), ou fin de partie après la dernière question. Depuis `LEADERBOARD` : question suivante |
| `host:end` | `{}` | Termine la partie depuis n'importe quel état et émet `game:finished` |

Toute commande `host:*` d'un socket non animateur est refusée avec `FORBIDDEN`. Une commande incompatible avec l'état courant est refusée avec `INVALID_STATE`.

## Événements serveur vers client

### Diffusion à toute la room `game:{pin}`

| Événement | Charge utile |
| --- | --- |
| `lobby:update` | `{ count, players: [{ playerId, nickname, teamId }], teams: [{ id, name, position }] }` (`teams` vide hors mode équipes) |
| `player:kicked` | `{ playerId }` (le joueur concerné est déconnecté) |
| `game:started` | `{ totalQuestions }` |
| `question:start` | `{ questionId, index, total, type, text, media, options: [{ index, text, media }], durationMs, startsAt, endsAt, serverTime }` sans aucun indicateur de justesse. `options` est vide pour `text`, car ce sont les réponses acceptées. `media` est une URL `/media/{clé}` ou `null` |
| `question:end` | `{ questionId, reason: "timeout" \| "all-answered" \| "skipped" }` |
| `question:reveal` | `{ questionId, correct: [indices], accepted?: [textes], distribution, answered, total }`. Pour `text` : `correct` est vide, `accepted` liste les réponses acceptées et `distribution` vaut `{ correct, incorrect }`. Sinon `distribution` compte les choix par indice (`{ "0": n, "1": n }`, chaque case cochée compte pour `multiple`) |
| `leaderboard:top` | `{ top: [{ rank, playerId, nickname, score, teamId }], teams? }` (5 premiers ; `teams` : classement des équipes en mode équipes), sur `host:next` depuis `REVEAL` |
| `game:paused` | `{ reason: "host" \| "host-disconnected", remainingMs }` |
| `game:resumed` | `{ endsAt, serverTime }` : le chronomètre repart avec le temps restant |
| `game:finished` | `{ ranking: [{ rank, playerId, nickname, score, teamId }], podium: [...], teams? }` ; `podium` contient les joueurs de rang 1 à 3 (ex aequo compris). En mode équipes, `teams` classe les équipes et le podium affiché est celui des équipes |

### Animateur uniquement (`game:{pin}:host`)

| Événement | Charge utile |
| --- | --- |
| `answer:count` | `{ questionId, answered, total }` |

### Joueur uniquement (`game:{pin}:player:{playerId}`)

| Événement | Charge utile |
| --- | --- |
| `answer:result` | `{ questionId, correct, points, streak, total, rank, totalPlayers, team }` envoyé après `question:reveal` à chaque joueur, même sans réponse (`correct: false`, `points: 0`). `total` est le score cumulé, `streak` le nombre de bonnes réponses consécutives, `team` (`{ name, position, rank, score }` ou `null`) la position de son équipe |

`game:state` n'est pas diffusé : c'est l'instantané renvoyé dans l'accusé de `player:rejoin`, `{ nickname, team, state, totalQuestions, screen, answered, result, score, rank, totalPlayers, streak, serverTime, lobby }`. `screen` est le dernier événement diffusé à la room (`question:start`, `game:paused`, `question:reveal`, `leaderboard:top` ou `game:finished`, avec la même charge utile que l'événement), `answered` indique si le joueur a déjà répondu à la question en cours et `result` reprend `answer:result` pendant `REVEAL`.

## Pseudos

- Espaces de début et de fin retirés, espaces multiples réduits à un seul.
- 2 à 20 caractères : lettres (accents compris), chiffres, espace, `_`, `.`, `'`, `-`, en commençant par une lettre ou un chiffre. Sinon `VALIDATION_ERROR`.
- Unicité sans tenir compte de la casse (`Alice` et `ALICE` sont le même pseudo), garantie par le set Redis `game:{pin}:nicknames`. Un pseudo est libéré quand son joueur est exclu.
- Filtre des pseudos injurieux (`api/src/game/nickname.ts`) : la comparaison se fait sans accents, avec le leet speak ramené aux lettres (`s4l0pe`), sans la ponctuation (`f.d.p`) et sans les lettres répétées (`fuuuck`). Les racines longues sont cherchées dans tout le pseudo, les mots courts uniquement en mot entier pour éviter les faux positifs (`Député`, `Technique`). Sinon `NICKNAME_FORBIDDEN`.

## Séquence d'une question

```
Animateur            Serveur                       Joueurs
   |  host:next  ------>|                            |
   |                    |-- question:start --------->|  (tous)
   |                    |   (endsAt = now + durée)   |
   |                    |<------- answer:submit -----|
   |<-- answer:count ---|--- ack { received } ------>|
   |                    |  fin : timeout / tous ont répondu / host:skip
   |                    |-- question:end ----------->|
   |                    |-- question:reveal -------->|
   |                    |-- answer:result ---------->|  (individuel)
   |  host:next  ------>|                            |
   |                    |-- leaderboard:top -------->|
```

Classement : tri par score décroissant puis par ordre d'arrivée. Des scores égaux partagent le même rang (1, 1, 3).

## Chronomètre

- À `question:start`, le serveur enregistre `startsAt`, `endsAt` et `durationMs` dans `game:{pin}` et inscrit l'échéance dans le set trié Redis `game:timers` (membre `{pin}:{index}`, score `endsAt`), dans le même script Lua que la transition d'état.
- Chaque instance de l'API interroge `game:timers` toutes les 200 ms. Un script Lua retire atomiquement les échéances dépassées : le `ZREM` sert de verrou de clôture, donc une seule instance clôture la question. La clôture reste protégée par le compare-and-set `QUESTION` vers `REVEAL` et ne s'exécute pas avant `endsAt`. Comme l'échéance est dans Redis, un redémarrage ou un changement d'instance ne perd aucune question.
- Une réponse est refusée avec `QUESTION_CLOSED` si `now > endsAt`, si la partie n'est plus en `QUESTION` ou si `questionId` n'est plus la question ouverte. Le contrôle de l'échéance est refait dans le script Lua qui enregistre la réponse. Le temps de réponse retenu est `now - startsAt`, plafonné à `durationMs`.
- Pause : `remainingMs = endsAt - now` est conservé, l'échéance est retirée de `game:timers`. À la reprise, `startsAt = now - (durationMs - remainingMs)` et `endsAt = now + remainingMs`, donc le temps de réponse reste mesuré sur le temps réellement écoulé.
- Le client calcule `offset = serverTime - Date.now()` à la réception, puis affiche `endsAt - (Date.now() + offset)`. Après un rechargement, `serverTime` vient de l'accusé de `host:open` ou de `player:rejoin`.

## Score

Les paramètres sont centralisés dans `api/src/game/engine.ts`. Une réponse fausse ou absente rapporte 0. Une réponse juste rapporte :

`points = round(base * (0,5 + 0,5 * (1 - tempsDeRéponse / durée))) + min(sérieAvant, 5) * 50`

où `base` est le nombre de points de la question et `sérieAvant` le nombre de bonnes réponses consécutives précédant celle-ci : le bonus commence à la deuxième bonne réponse d'affilée et plafonne à 250. Une mauvaise réponse ou une absence remet la série à zéro. Le temps de réponse est borné à la durée de la question.

## Reconnexion et déconnexions

- Joueur : le socket se reconnecte automatiquement ; à chaque `connect` après l'entrée dans la partie, le client envoie `player:rejoin` avec `playerToken` et reçoit l'instantané `game:state` dans l'accusé, ce qui rétablit les rooms et l'écran (question en cours avec le temps restant, pause, résultat, classement). Après un rechargement de page, le jeton gardé dans `sessionStorage` permet de reprendre la partie. Une réponse déjà envoyée n'est pas rejouable (`ALREADY_ANSWERED`). Un jeton d'une autre partie, illisible ou d'un joueur exclu est refusé (`INVALID_TOKEN`).
- Un joueur déconnecté reste dans la partie et le classement ; il n'est pas retiré du compteur sauf exclusion.
- Animateur : à la déconnexion, une période de grâce de 15 s démarre ; passé ce délai, s'il n'y a toujours aucun socket dans la room `game:{pin}:host` (vérifié sur toutes les instances), une question en cours passe en `PAUSED` avec `reason: "host-disconnected"`. Hors question (`REVEAL`, `LEADERBOARD`), rien n'avance sans l'animateur, donc aucune pause n'est nécessaire. À la reconnexion, `host:open` renvoie l'écran en pause et l'animateur reprend explicitement avec `host:resume`.

## Mode équipes

- Choisi à la création de la partie (`POST /api/games` avec `mode: "team"` et `teamCount` de 2 à 6). Les équipes (`Équipe Rouge`, `Bleue`, `Verte`, `Jaune`, `Orange`, `Violette`) sont enregistrées dans `teams` et dans Redis (`game:{pin}:teams`).
- Règle d'affectation : à `player:join`, le joueur rejoint l'équipe qui compte le moins de joueurs (la première en cas d'égalité), dans le même script Lua que l'ajout du joueur, donc sans course entre deux arrivées simultanées. L'équipe est renvoyée dans l'accusé et dans `lobby:update`, et enregistrée dans `players.team_id`.
- Score : chaque joueur marque comme en mode classique. Le score d'une équipe est la moyenne arrondie des scores de ses joueurs, pour ne pas avantager une équipe plus nombreuse après des exclusions. Les équipes sans joueur ne sont pas classées. Égalité : même rang, puis ordre des équipes.
- Écrans : salle d'attente en colonnes par équipe, classement des équipes dans `leaderboard:top` et `game:finished`, podium des équipes, rang de l'équipe dans `answer:result`.

## Mode tournoi

- Choisi à la création de la partie (`POST /api/games` avec `mode: "tournament"`). Chacun joue pour soi, sans équipe. Le mode est autorisé par la migration `002_tournament_mode.sql`.
- Élimination : à la clôture d'une question, tout joueur encore en lice qui n'a pas la bonne réponse (fausse ou absente) est éliminé. Si tous les joueurs en lice se trompent, personne n'est éliminé. Les éliminés sont stockés dans `game:{pin}:eliminated` (index de la question d'élimination), ne reçoivent plus `answer:result`, ne comptent plus dans `answer:count` et reçoivent `ELIMINATED` s'ils tentent de répondre.
- Fin : la partie s'arrête après la révélation de la dernière question, ou dès qu'il reste un seul joueur en lice (`host:next` termine alors la partie).
- Classement : les joueurs en lice passent devant les éliminés ; les éliminés sont classés du plus tardif au plus précoce, puis par score. À la dernière question, plusieurs joueurs en lice sont départagés par le temps de réponse le plus court ; avant, par le score. Les rangs sont uniques.
- Charges utiles : `question:reveal` ajoute `tournament: { eliminated: [pseudos], survivors, ended }`, `leaderboard:top` ajoute `survivors`, les entrées de classement ont `eliminated`, `answer:result` et l'instantané de `player:rejoin` ajoutent `eliminated` et `survivors`.

## Codes d'erreur

`GAME_NOT_FOUND`, `GAME_STARTED`, `NICKNAME_TAKEN`, `NICKNAME_FORBIDDEN`, `INVALID_TOKEN`, `RATE_LIMITED`, `FORBIDDEN`, `INVALID_STATE`, `NO_PLAYERS`, `QUESTION_CLOSED`, `ALREADY_ANSWERED`, `INVALID_CHOICE`, `ELIMINATED`, `VALIDATION_ERROR`, `INTERNAL_ERROR`.

Chaque erreur d'accusé contient aussi un `message` en français, affichable tel quel.

## Limites de débit

- Saisie du PIN : 10 PIN erronés par minute et par IP (`rl:pin:{ip}`), compteur partagé entre `GET /api/games/pin/:pin` et `player:join`. Seuls les échecs comptent : une classe entière derrière la même IP peut rejoindre, mais pas énumérer les PIN. Une fois la limite atteinte, même un PIN valide est refusé jusqu'à la fin de la fenêtre.
- `player:join` : 60 tentatives par minute et par IP par défaut (`rl:join:{ip}`, réglable avec la variable `JOIN_RATE_LIMIT` de l'API, voir `docs/charge.md`), contre l'inondation d'une salle d'attente.
- L'IP est la dernière entrée de `X-Forwarded-For` posée par nginx, comme pour Express (`trust proxy` à 1).
- `answer:submit` : une seule réponse acceptée par joueur et par question.
- Charge utile maximale d'un événement : 4 Ko (`maxHttpBufferSize`) ; au-delà, le serveur ferme la connexion.

## Historique et rapports

Ces routes REST, réservées à l'animateur connecté et limitées à ses parties terminées, lisent PostgreSQL ; une partie inconnue ou d'un autre utilisateur donne `404 not_found`.

| Méthode | Chemin | Réponse |
| --- | --- | --- |
| `GET` | `/api/games/history` | `{ games: [{ id, title, mode, pin, startedAt, finishedAt, playerCount, questionCount, averageScore }] }`, de la plus récente à la plus ancienne (200 maximum) |
| `GET` | `/api/games/:id/report` | `{ report: { game, teams, questions, players } }` : statistiques globales (réussite globale, score moyen), classement des équipes, par question le nombre de réponses, le taux de réussite, le temps moyen et la répartition des choix, par joueur le rang, le score, les bonnes réponses et le temps moyen |
| `GET` | `/api/games/:id/players/:playerId/report` | `{ report: { game, player, questions } }` : pour chaque question la réponse donnée, la bonne réponse, le temps, les points et la série |
| `GET` | `/api/games/:id/export.csv` | Fichier CSV UTF-8 avec BOM, séparateur `;`, une ligne par joueur et par question (`Rang;Pseudo;Équipe;Score;Question;Intitulé;Réponse;Correct;Temps (ms);Points;Série`). Les cellules commençant par `=`, `+`, `-`, `@`, une tabulation ou un retour chariot sont préfixées d'une apostrophe pour empêcher l'exécution de formules dans un tableur |
