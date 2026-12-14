# Valeurs recommandées pour Epiquiz

Ce document fixe les valeurs à utiliser avant de commencer le développement. Elles sont prévues pour la cible suivante :

| Hypothèse | Valeur |
|---|---|
| Joueurs par partie | **100** |
| Contexte | Une classe ou un amphi, souvent derrière **une seule adresse IP** (réseau de l'école) |
| Questions par quiz | 10 à 30 en moyenne |
| Durée d'une partie | 10 à 30 minutes |
| Hébergement | Une seule machine (Docker Compose), avec possibilité d'ajouter des instances d'API |

Unités : `_S` pour les secondes, `_MS` pour les millisecondes, `_BYTES` pour les octets.

## 1. Comptes

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| Durée de session d'un hôte | **7 jours** | Un enseignant ne se reconnecte pas à chaque cours. |
| Mot de passe | **8 à 128 caractères** | 8 au minimum pour la sécurité. 128 au maximum, sinon un mot de passe géant ralentit le hachage. |
| Email | **254 caractères max** | Maximum autorisé par la norme. |
| Nom affiché | **1 à 50 caractères** | Reste lisible à l'écran. |
| Secret JWT | **32 caractères min** | En dessous, les jetons sont trop faciles à falsifier. Refuser de démarrer sinon. |

## 2. Limitation de débit

Compter par adresse IP, dans Redis.

| Action | Limite conseillée | Fenêtre | Pourquoi |
|---|---|---|---|
| Inscription / connexion | **10** | 60 s | Bloque les essais de mots de passe en masse, sans gêner un humain. |
| PIN inexistant | **10** | 60 s | Ne compter que les échecs. Un million de PIN possibles à 10 essais par minute rend la devinette impossible. |
| Rejoindre une partie | **200** | 60 s | 100 joueurs sur la même IP, plus de la marge pour les reconnexions et les pseudos refusés. Rendre la valeur réglable par variable d'environnement (`JOIN_RATE_LIMIT`). |
| Envoi d'images | **60** | 600 s | Un enseignant prépare quelques images par quiz, pas des centaines. |

## 3. Quiz

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| Questions par quiz | **100 max** | Couvre largement une séance. Au-delà, la partie devient trop longue. |
| Titre | **1 à 120 caractères** | |
| Description | **1 000 caractères max** | |
| Texte d'une question | **1 à 500 caractères** | Doit tenir sur l'écran projeté. |
| Texte d'une réponse | **1 à 200 caractères** | Doit tenir dans un bouton sur téléphone. |
| Durée d'une question | **5 à 300 s, 20 s par défaut** | 5 s pour les questions éclair, 5 min pour un calcul. 20 s convient à la plupart des questions. |
| Points d'une question | **0 à 10 000, 1 000 par défaut** | 0 pour une question sans enjeu. |

Réponses par type de question :

| Type | Réponses | Bonnes réponses |
|---|---|---|
| Choix unique | **2 à 6** | exactement 1 |
| Choix multiples | **2 à 6** | au moins 1 |
| Vrai ou faux | **2** | exactement 1 |
| Réponse libre | **1 à 10** réponses acceptées | toutes |

Pas plus de 6 réponses : au-delà, les boutons deviennent trop petits sur téléphone. Prévoir 6 couleurs ou formes pour les distinguer.

Appliquer ces règles à la fois dans le front (pour guider la saisie) et dans l'API (pour la sécurité). Doubler les plus importantes par des `CHECK` en base.

## 4. Médias

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| Taille d'une image | **5 Mo max** | Une photo de téléphone tient dedans. 100 joueurs qui chargent l'image représentent au pire 500 Mo de trafic par question. |
| Formats | **PNG, JPEG, GIF, WebP** | Vérifier le type sur le contenu du fichier, pas sur son extension. |
| Attente du stockage au démarrage | **15 essais × 2 s** | Environ 30 s, assez pour que le stockage démarre, assez court pour détecter une vraie panne. |

## 5. Parties

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| PIN | **6 chiffres** | 1 million de combinaisons : facile à taper, difficile à deviner. |
| Essais pour trouver un PIN libre | **20** | Même avec des milliers de parties ouvertes, la probabilité d'échouer 20 fois de suite est quasi nulle. |
| Durée de vie d'une partie en mémoire | **24 h** depuis la dernière activité | Couvre une journée de cours. Libère la mémoire si l'hôte abandonne la partie. |
| Validité du jeton d'un joueur | **24 h** | La même valeur que la partie : un jeton ne doit pas survivre à sa partie. |
| Pseudo | **2 à 20 caractères** | Doit tenir dans le classement. Filtrer les mots interdits. |
| Pseudo reçu avant vérification | **100 caractères max** | Rejeter tout de suite un texte énorme avant de l'analyser. |
| Réponse libre d'un joueur | **200 caractères max** | |
| Équipes | **2 à 6, 2 par défaut** | Avec 100 joueurs, 6 équipes font environ 17 joueurs chacune. Répartir automatiquement dans l'équipe la moins remplie. |
| Classement entre deux questions | **Top 5** | Lisible sur l'écran projeté. Chaque joueur voit son propre rang sur son téléphone. |
| Podium final | **3** | |

## 6. Score

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| Part minimale des points | **50 %** | Une bonne réponse donnée au dernier moment rapporte la moitié des points. La rapidité compte, mais la justesse reste l'essentiel. |
| Bonus de série | **50 points** par bonne réponse consécutive | Récompense la régularité. |
| Plafond de série | **5** | Bonus de 250 points maximum, pour qu'un joueur en tête ne devienne pas inrattrapable. |

Formule :

```
points × (0,5 + 0,5 × (1 − temps écoulé / durée)) + min(série, 5) × 50
```

## 7. Temps réel

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| Vérification des chronos | **toutes les 200 ms** | Une question se ferme au plus 0,2 s après la fin du temps. Imperceptible pour un humain, très peu coûteux pour le serveur. |
| Chronos traités par vérification | **20** | Évite qu'une vérification dure trop longtemps si beaucoup de parties se terminent en même temps. |
| Délai avant pause si l'hôte se déconnecte | **15 s** | Une page rechargée ou un Wi-Fi qui saute ne doit pas couper la partie des 100 joueurs. |
| Taille d'un message reçu | **4 Ko max** | Les messages du jeu font quelques dizaines d'octets. Tout message plus gros est suspect. |
| Jeton de reconnexion | **1 024 caractères max** | |
| Attente d'une réponse du serveur (navigateur) | **8 s** | Au-delà, afficher une erreur au joueur au lieu d'attendre sans fin. |
| Rafraîchissement du chrono à l'écran | **200 ms** | Assez fluide pour l'œil. |

Objectifs de performance avec 100 joueurs :

| Mesure | Objectif (p95) |
|---|---|
| Rejoindre une partie | **< 1 s** |
| Enregistrement d'une réponse | **< 500 ms** |
| Arrivée d'une question sur les téléphones | **< 1 s** |
| Joueurs qui terminent la partie | **> 99 %** |

Attention à la salle d'attente : si chaque arrivée renvoie la liste complète des joueurs à tout le monde, 100 arrivées représentent de l'ordre de 100 × 100 pseudos envoyés.

## 8. Taille des requêtes

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| Corps JSON | **1 Mo max** | Un quiz complet fait quelques dizaines de Ko. |
| Corps accepté par nginx | **10 Mo max** | Plus large que l'API, pour que ce soit l'API qui refuse et renvoie un message d'erreur clair. |

## 9. Base de données et Redis

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| Connexions PostgreSQL par instance d'API | **10** | Pendant une partie, les réponses passent par Redis, pas par PostgreSQL. 10 suffit largement, et laisse de la place sous la limite de 100 connexions de PostgreSQL si on ajoute des instances. |
| Où stocker la partie en cours | **Redis** | 100 réponses dans la même seconde : il faut la vitesse de la mémoire. |
| Où stocker les quiz, comptes, rapports | **PostgreSQL** | Données qui doivent durer. |
| Opérations « vérifier puis écrire » | **Transaction SQL ou script Lua Redis** | Évite les doublons quand 100 joueurs agissent en même temps (pseudo pris, double réponse…). |

## 10. Démarrage, arrêt et infrastructure

| Réglage | Valeur conseillée | Pourquoi |
|---|---|---|
| Arrêt propre de l'API | **10 s max** | Au-delà, forcer l'arrêt pour ne pas bloquer un redéploiement. |
| Vérification de santé de PostgreSQL | **toutes les 5 s, délai 3 s, 10 essais** | L'API ne démarre que quand la base répond. |
| Délai d'inactivité WebSocket dans nginx | **3 600 s** | La valeur par défaut (60 s) couperait les joueurs pendant une longue question ou une pause. |
| Résolution des noms de conteneurs dans nginx | **toutes les 10 s** | Un conteneur redémarré est retrouvé sans relancer nginx. |
| Cache des fichiers JS et CSS | **1 an** | Leur nom change à chaque build. Ne jamais mettre `index.html` en cache. |
| Ports | **API 3000, accès public 8080** | |

## 11. Valeurs réglables sans toucher au code

Prévoir ces réglages en variables d'environnement, car ils dépendent du lieu de déploiement :

| Variable | Valeur conseillée |
|---|---|
| `PORT` | 3000 |
| `HTTP_PORT` | 8080 |
| `JOIN_RATE_LIMIT` | 200 pour 100 joueurs derrière une seule IP. Monter à 1 000 pour les tests de charge. |

Toutes les autres valeurs peuvent être écrites en dur dans le code, sous forme de constantes nommées.
