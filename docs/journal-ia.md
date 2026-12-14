# Journal d'utilisation de l'IA

Outil utilisé : GitHub Copilot dans VS Code (mode agent), avec des sessions de travail datées.

Règle que j'ai imposée à l'IA dès le 18/11 : aucun commentaire dans les fichiers du dépôt, pas d'env et (code, configuration).

## 1. Front

Méthode : le front a été fait avec l'IA à partir de captures d'écran de la maquette visuelle. Je fournissais l'image de l'écran voulu et l'IA produisait la page correspondante.

### Pages de connexion et d'inscription (19/11)

- **Demandé** : les pages de connexion et d'inscription.
- **Produit** : les pages `LoginPage` et `RegisterPage`.
- **Corrigé ou rejeté** : j'ai demandé de restyler la page de connexion pour qu'elle ressemble à l'image de référence que j'avais fournie (thème violet sombre) et police demandé.
- **Appris** : donner une image de référence est plus efficace que de décrire un style en mots.

### Tableau de bord et studio de quiz (20/11)

- **Demandé** : les pages du tableau de bord et du studio.
- **Produit** : les composants du formulaire de question, de la liste des questions et des détails du quiz.
- **Corrigé ou rejeté** : j'ai fait supprimer le fichier `errors.ts` du front. L'IA m'a prévenu de la conséquence : les messages d'erreur détaillés disparaissent au profit d'un message unique (« Une erreur est survenue. Réessaie. »). J'ai aussi demandé la police Plus Jakarta Sans.
- **Appris** : l'IA signale les conséquences d'une suppression si je lui demande. Ce message unique est un choix à revoir avant le rendu, car le sujet demande des messages d'erreur clairs (planning du jeudi 10/12).

### Écrans de jeu en temps réel (30/11)

- **Demandé** : les écrans du déroulé d'une partie.
- **Produit** : les types d'événements temps réel côté front, l'écran animateur, l'écran joueur avec verdict, top 5, classement final et podium.
- **Appris** : à relire.

### Reconstruire l'image après une modification

- **Constat** : un texte « Alex » restait affiché alors que le code source disait « Ilan ». L'image Docker du front était périmée.
- **Appris** : après avoir modifié le front, il faut reconstruire l'image avec `docker compose up -d --build`.

## 2. Documentation

Méthode : j'ai écrit le planning à la main, puis je l'ai donné à l'IA comme base pour produire les issues et l'architecture.

### Planning

- **Demandé** : mettre mon planning dans un fichier, puis le rendre « plus approfondi ».
- **Produit** : une première version sous forme de tableau, avec une colonne « Réel / écarts ».
- **Corrigé ou rejeté** : tableau refusé, je voulais « juste du texte », une section par semaine et par jour. Le planning actuel est celui de [planning.md](./planning.md).
- **Appris** : il faut écrire le périmètre exact et le format attendu dans la demande, sinon on perd des allers-retours.

### Issues et architecture

- **Demandé** : les documents de conception à partir du planning : stack, architecture, protocole temps réel et issues.
- **Produit** : [stack.md](./stack.md), [architecture.md](./architecture.md), [protocole.md](./protocole.md) et [issues.md](./issues.md). La première version comptait 14, 14 et 13 issues par step.
- **Corrigé ou rejeté** : j'ai demandé moins d'issues, plus grosses (6, 5 et 4), et j'ai fait retirer toutes les estimations en heures.
- **Appris** : une issue doit correspondre à un lot de travail que je peux pousser en une pull request. Trop d'issues rend le suivi plus lourd que le travail lui-même.

### Valeurs recommandées

- **Demandé** : un fichier qui regroupe toutes les valeurs utiles (limites, temps d'attente, nombres maximum).
- **Produit** : une première version qui expliquait son utilité et son rôle.
- **Corrigé ou rejeté** : refusé, je ne voulais pas une explication mais un document pour commencer le projet, du type « pour 100 joueurs, je te conseille ces valeurs ». Le résultat est [valeurs.md](./valeurs.md) : hypothèses de départ, puis une valeur conseillée et une raison courte pour chaque réglage. L'IA a signalé un écart avec le code : elle conseille `JOIN_RATE_LIMIT` à 200, alors que l'API utilise 60 par défaut, ce qui bloquerait une classe de 100 élèves sur le même réseau.

## 3. Ce que j'ai refusé

- **Messages d'erreur détaillés du front** : j'ai fait retirer `errors.ts`. Raison : à compléter.
- **Planning sous forme de tableau** : rejeté deux fois. Raison : trop complexe et hors format, je voulais « juste du texte ».
- **14 issues par step avec estimations en heures** : refusé. Raison : trop complexe pour un projet de quatre semaines, et des estimations en heures que je ne peux pas tenir. Résultat : 6, 5 et 4 issues.
- **Document des valeurs sous forme d'explication** : rejeté. Raison : je voulais des recommandations à suivre pour 100 joueurs, pas une description de code seulement des donnés.
