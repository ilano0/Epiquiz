import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, GENERIC_ERROR } from "../api/client";
import { getPlayerReport, type PlayerReport } from "../api/games";

export function PlayerReportPage() {
  const { gameId, playerId } = useParams();
  const [report, setReport] = useState<PlayerReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!gameId || !playerId) return;
    let active = true;
    getPlayerReport(gameId, playerId)
      .then((data) => {
        if (active) setReport(data);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof ApiError && err.status === 404 ? "Rapport introuvable." : GENERIC_ERROR);
      });
    return () => {
      active = false;
    };
  }, [gameId, playerId]);

  const backTo = `/history/${gameId ?? ""}`;

  if (error) {
    return (
      <>
        <p role="alert">{error}</p>
        <Link to={backTo} className="back-link">
          ← Rapport de la partie
        </Link>
      </>
    );
  }
  if (!report) {
    return <p className="hint">Chargement…</p>;
  }

  const { player } = report;
  return (
    <>
      <div className="page-head">
        <div>
          <Link to={backTo} className="back-link">
            ← Rapport de la partie
          </Link>
          <h1>{player.nickname}</h1>
          <p className="hint">
            {report.game.title}
            {player.teamName && ` · ${player.teamName}`}
          </p>
        </div>
      </div>

      <dl className="stat-grid">
        <div className="stat">
          <dt>Rang</dt>
          <dd>
            {player.rank} / {player.totalPlayers}
          </dd>
        </div>
        <div className="stat">
          <dt>Score</dt>
          <dd>{player.score}</dd>
        </div>
        <div className="stat">
          <dt>Bonnes réponses</dt>
          <dd>
            {report.questions.filter((question) => question.correct).length} / {report.questions.length}
          </dd>
        </div>
      </dl>

      <div className="table-wrap">
        <table className="report-table">
          <caption className="sr-only">Réponses de {player.nickname}</caption>
          <thead>
            <tr>
              <th scope="col">N°</th>
              <th scope="col">Question</th>
              <th scope="col">Réponse</th>
              <th scope="col">Résultat</th>
              <th scope="col">Temps</th>
              <th scope="col">Points</th>
              <th scope="col">Série</th>
            </tr>
          </thead>
          <tbody>
            {report.questions.map((question) => (
              <tr key={question.position}>
                <td>{question.position + 1}</td>
                <th scope="row">{question.text}</th>
                <td>{question.answered ? question.choice : "Pas de réponse"}</td>
                <td className={question.correct ? "result-good" : "result-bad"}>
                  {question.correct ? "Juste" : `Faux (attendu : ${question.correctAnswer})`}
                </td>
                <td>{question.responseMs === null ? "–" : `${(question.responseMs / 1000).toFixed(1)} s`}</td>
                <td>{question.points}</td>
                <td>{question.streak}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
