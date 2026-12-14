import { useEffect } from "react";
import { matchPath, useLocation } from "react-router-dom";

const TITLES: [string, string][] = [
  ["/login", "Connexion"],
  ["/register", "Créer un compte"],
  ["/join", "Rejoindre une partie"],
  ["/host/:gameId", "Partie en cours"],
  ["/quizzes/:id", "Édition du quiz"],
  ["/history/:gameId/players/:playerId", "Rapport du joueur"],
  ["/history/:gameId", "Rapport de la partie"],
  ["/history", "Historique"],
  ["/", "Mes quiz"],
];

export function titleFor(pathname: string): string {
  const found = TITLES.find(([pattern]) => matchPath({ path: pattern, end: true }, pathname));
  return found ? `${found[1]} · Epiquiz` : "Epiquiz";
}

export function DocumentTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = titleFor(pathname);
  }, [pathname]);
  return null;
}
