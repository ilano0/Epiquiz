import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, GENERIC_ERROR } from "../api/client";
import { exportUrl, GAME_MODE_LABELS, getGameReport, type GameReport } from "../api/games";

const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" });

function percent(value: number): string {
  return `${Math.round(value * 100)} %`;
}

function seconds(ms: number | null): string {
  return ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`;
}

export function GameReportPage() {
  const { gameId } = useParams();
  const [report, setReport] = useState<GameReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!gameId) return;
    let active = true;
    getGameReport(gameId)
      .then((data) => {
        if (active) setReport(data);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof ApiError && err.status === 404 ? "Rapport introuvable." : GENERIC_ERROR);
      });
    return () => {
      active = false;
    };
  }, [gameId]);

  if (error) {
    return (
      <>
        <p role="alert">{error}</p>
        <Link to="/history" className="back-link">
          ← Historique
        </Link>
      </>
    );
  }
  if (!report || !gameId) {
    return <p className="hint">Chargement…</p>;
  }

  const { game } = report;
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/history" className="back-link">
            ← Historique
          </Link>
          <h1>{game.title}</h1>
          <p className="hint">
            Terminée le {dateFormat.format(new Date(game.finishedAt))} · {GAME_MODE_LABELS[game.mode] ?? game.mode}
          </p>
        </div>
        <a href={exportUrl(gameId)} className="btn-primary" download>
          Exporter en CSV
        </a>
      </div>

      <dl className="stat-grid">
        <div className="stat">
          <dt>Joueurs</dt>
          <dd>{game.playerCount}</dd>
        </div>
        <div className="stat">
          <dt>Questions</dt>
          <dd>{game.questionCount}</dd>
        </div>
        <div className="stat">
          <dt>Score moyen</dt>
          <dd>{game.averageScore}</dd>
        </div>
        <div className="stat">
          <dt>Réussite globale</dt>
          <dd>{percent(game.correctRate)}</dd>
        </div>
      </dl>

      {report.teams.length > 0 && (
        <section aria-labelledby="teams-title">
          <h2 id="teams-title">Équipes</h2>
          <div className="table-wrap">
            <table className="report-table">
              <thead>
                <tr>
                  <th scope="col">Rang</th>
                  <th scope="col">Équipe</th>
                  <th scope="col">Joueurs</th>
                  <th scope="col">Score moyen</th>
                </tr>
              </thead>
              <tbody>
                {report.teams.map((team) => (
                  <tr key={team.teamId}>
                    <td>{team.rank}</td>
                    <th scope="row">{team.name}</th>
                    <td>{team.members}</td>
                    <td>{team.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="questions-title">
        <h2 id="questions-title">Questions</h2>
        <div className="table-wrap">
          <table className="report-table">
            <thead>
              <tr>
                <th scope="col">N°</th>
                <th scope="col">Question</th>
                <th scope="col">Réponses</th>
                <th scope="col">Réussite</th>
                <th scope="col">Temps moyen</th>
              </tr>
            </thead>
            <tbody>
              {report.questions.map((question) => (
                <tr key={question.position}>
                  <td>{question.position + 1}</td>
                  <th scope="row">{question.text}</th>
                  <td>
                    {question.answered} / {game.playerCount}
                  </td>
                  <td>
                    <span className="rate">
                      <span className="rate-track" aria-hidden="true">
                        <span className="rate-bar" style={{ width: `${Math.round(question.correctRate * 100)}%` }} />
                      </span>
                      {percent(question.correctRate)}
                    </span>
                  </td>
                  <td>{seconds(question.averageResponseMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="players-title">
        <h2 id="players-title">Joueurs</h2>
        {report.players.length === 0 ? (
          <p className="empty">Aucun joueur n'a participé à cette partie.</p>
        ) : (
          <div className="table-wrap">
            <table className="report-table">
              <thead>
                <tr>
                  <th scope="col">Rang</th>
                  <th scope="col">Pseudo</th>
                  {report.teams.length > 0 && <th scope="col">Équipe</th>}
                  <th scope="col">Score</th>
                  <th scope="col">Bonnes réponses</th>
                  <th scope="col">Temps moyen</th>
                </tr>
              </thead>
              <tbody>
                {report.players.map((player) => (
                  <tr key={player.id}>
                    <td>{player.rank}</td>
                    <th scope="row">
                      <Link to={`/history/${gameId}/players/${player.id}`}>{player.nickname}</Link>
                    </th>
                    {report.teams.length > 0 && <td>{player.teamName ?? "–"}</td>}
                    <td>{player.score}</td>
                    <td>
                      {player.correct} / {game.questionCount}
                    </td>
                    <td>{seconds(player.averageResponseMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
