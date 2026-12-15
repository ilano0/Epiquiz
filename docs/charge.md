# Test de charge

## Lancer le test

Le script `k6/test_quiz.js` simule une partie complète : un animateur et 100 joueurs qui rejoignent, répondent aux questions et reçoivent le classement final.

```bash
JOIN_RATE_LIMIT=1000 docker compose up -d --build
docker run --rm -i --network host -v "$PWD/k6:/k6" -w /k6 grafana/k6 run test_quiz.js
```

Tous les joueurs arrivent de la même adresse IP. Avec la limite par défaut (`JOIN_RATE_LIMIT`, 60 entrées par minute et par IP), une partie de 100 joueurs est refusée : il faut la monter à 1 000 pendant le test, puis relancer l'API sans la variable (`docker compose up -d api`).

Le test crée son propre compte (`loadtest-…@example.com`), son quiz et sa partie.

### Paramètres

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:8080` | Adresse de l'application |
| `PLAYERS` | 100 | Nombre de joueurs |
| `QUESTIONS` | 5 | Nombre de questions (choix unique, 4 réponses) |
| `JOIN_SPREAD_S` | 20 | Étalement des arrivées des joueurs, en secondes |
| `THINK_MIN_MS` / `THINK_MAX_MS` | 500 / 4000 | Temps de réflexion d'un joueur avant de répondre |
| `STEP_PAUSE_MS` | 1000 | Pause de l'animateur entre deux écrans |
| `LOBBY_TIMEOUT_S` | `JOIN_SPREAD_S` + 30 | Démarrage forcé si tous les joueurs ne sont pas arrivés |
| `ANSWER_WINDOW_S` | 15 | Délai avant que l'animateur passe la question |
| `MAX_DURATION_S` | 300 | Durée maximale de la partie |

## Seuils

| Métrique | Seuil | Mesure |
| --- | --- | --- |
| `checks` | > 99 % | Vérifications réussies (inscription, création, accusés Socket.IO) |
| `player_completed` | > 99 % | Joueurs ayant reçu `game:finished` |
| `host_completed` | 100 % | Animateur arrivé au classement final |
| `join_duration` | p95 < 1 s | Accusé de `player:join` |
| `answer_ack_duration` | p95 < 500 ms | Accusé de `answer:submit` |
| `question_delivery` | p95 < 1 s | Écart entre `serverTime` et la réception de `question:start` |
| `http_req_failed` | < 1 % | Requêtes HTTP en erreur |

## Résultats du 15 décembre 2026

Une instance de l'API, stack `docker compose` sur un poste local, 100 joueurs, 5 questions. Tous les seuils sont respectés.

| Métrique | Résultat | Seuil |
| --- | --- | --- |
| Vérifications | 100 % (711 / 711) | > 99 % |
| Joueurs arrivés au bout | 100 % (100 / 100) | > 99 % |
| Animateur arrivé au bout | 100 % (1 / 1) | 100 % |
| Requêtes HTTP en erreur | 0 % (0 / 108) | < 1 % |
| `join_duration` | moyenne 24 ms, médiane 19,5 ms, p95 49 ms, max 60 ms | p95 < 1 s |
| `answer_ack_duration` | moyenne 7,9 ms, médiane 7 ms, p95 13 ms, max 152 ms | p95 < 500 ms |
| `question_delivery` | moyenne 17,7 ms, médiane 18 ms, p95 29 ms, max 40 ms | p95 < 1 s |

### Autres mesures

| Métrique | Valeur |
| --- | --- |
| Réponses acceptées / résultats reçus | 500 / 500 |
| `question_round` (de `question:start` à `question:reveal`) | moyenne 4,04 s, p95 4,1 s |
| `http_req_duration` | médiane 6,9 ms, p95 55 ms, max 522 ms |
| `ws_connecting` | médiane 5 ms, p95 15,9 ms |
| Messages WebSocket reçus / envoyés | 9 197 (168 par seconde) / 917 |
| Données reçues / envoyées | 33 Mo / 97 Ko |
| Durée d'une session joueur | moyenne 40,7 s |

### Analyse

- Toutes les questions se terminent dès que les 100 joueurs ont répondu (environ 4 s, soit le temps de réflexion maximal), sans attendre le passage forcé de l'animateur.
- Les latences temps réel restent sous 50 ms au p95, loin des seuils : une instance suffit pour 100 joueurs.
- Une seule requête HTTP monte à 522 ms ; la médiane HTTP reste à 6,9 ms.
