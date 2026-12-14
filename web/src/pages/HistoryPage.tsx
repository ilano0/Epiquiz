import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../api/client";
import { exportUrl, GAME_MODE_LABELS, listHistory, type HistoryItem } from "../api/games";

const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });

export function HistoryPage() {
  const [games, setGames] = useState<HistoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listHistory()
      .then((list) => {
        if (active) setGames(list);
      })
      .catch((err: unknown) => {
        if (active) setError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Historique des parties</h1>
          <p className="hint">Retrouve les résultats de tes parties terminées.</p>
        </div>
      </div>

      {error && <p role="alert">{error}</p>}
      {games === null && !error && <p className="hint">Chargement…</p>}
      {games?.length === 0 && <p className="empty">Aucune partie terminée pour le moment.</p>}

      {games && games.length > 0 && (
        <div className="table-wrap">
          <table className="report-table">
            <caption className="sr-only">Parties terminées</caption>
            <thead>
              <tr>
                <th scope="col">Quiz</th>
                <th scope="col">Date</th>
                <th scope="col">Mode</th>
                <th scope="col">Joueurs</th>
                <th scope="col">Questions</th>
                <th scope="col">Score moyen</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {games.map((game) => (
                <tr key={game.id}>
                  <th scope="row">{game.title}</th>
                  <td>{dateFormat.format(new Date(game.finishedAt))}</td>
                  <td>{GAME_MODE_LABELS[game.mode] ?? game.mode}</td>
                  <td>{game.playerCount}</td>
                  <td>{game.questionCount}</td>
                  <td>{game.averageScore}</td>
                  <td>
                    <div className="table-actions">
                      <Link to={`/history/${game.id}`} className="btn-ghost">
                        Rapport
                      </Link>
                      <a href={exportUrl(game.id)} className="btn-ghost" download>
                        CSV
                      </a>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
