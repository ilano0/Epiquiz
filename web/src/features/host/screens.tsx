import { Link } from "react-router-dom";
import type { HostGame } from "../../api/games";
import type { AnswerCount, Finished, PublicQuestion, RankedPlayer, Reveal } from "../../realtime/events";
import type { Lobby } from "../../realtime/socket";
import { OptionGrid, QuestionHeader, rankLabel, RankingList } from "../game/components";

interface HostLobbyProps {
  game: HostGame;
  lobby: Lobby;
  busy: boolean;
  onKick: (playerId: string) => void;
  onStart: () => void;
}

export function HostLobby({ game, lobby, busy, onKick, onStart }: HostLobbyProps) {
  const joinUrl = `${window.location.host}/join`;
  return (
    <>
      <section className="pin-banner" aria-label="Code de la partie">
        <p className="pin-label">
          Rejoins sur <strong>{joinUrl}</strong> avec le code
        </p>
        <p className="pin-code" aria-live="polite">
          {game.pin.slice(0, 3)} {game.pin.slice(3)}
        </p>
        <p className="hint">
          {game.title} · {game.totalQuestions} {game.totalQuestions > 1 ? "questions" : "question"}
        </p>
      </section>

      <section className="lobby-players" aria-labelledby="players-title">
        <div className="lobby-head">
          <h2 id="players-title">
            <span className="player-count" aria-live="polite">
              {lobby.count}
            </span>{" "}
            {lobby.count > 1 ? "joueurs" : "joueur"}
          </h2>
          <button type="button" className="btn-primary" disabled={busy || lobby.count === 0} onClick={onStart}>
            Démarrer la partie
          </button>
        </div>
        {lobby.count === 0 ? (
          <p className="empty">En attente des joueurs…</p>
        ) : (
          <ul className="player-chips">
            {lobby.players.map((player) => (
              <li key={player.playerId} className="player-chip">
                <span>{player.nickname}</span>
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`Exclure ${player.nickname}`}
                  title="Exclure"
                  onClick={() => onKick(player.playerId)}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

interface HostQuestionProps {
  question: PublicQuestion;
  progress: AnswerCount;
  busy: boolean;
  onSkip: () => void;
}

export function HostQuestion({ question, progress, busy, onSkip }: HostQuestionProps) {
  return (
    <section className="stage">
      <QuestionHeader question={question} />
      {question.type === "text" ? (
        <p className="empty">Les joueurs saisissent leur réponse…</p>
      ) : (
        <OptionGrid options={question.options} />
      )}
      <div className="stage-bar">
        <p className="answer-count" aria-live="polite">
          <strong>{progress.answered}</strong> / {progress.total} {progress.total > 1 ? "réponses" : "réponse"}
        </p>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onSkip}>
          Terminer la question
        </button>
      </div>
    </section>
  );
}

interface HostRevealProps {
  question: PublicQuestion;
  reveal: Reveal;
  isLast: boolean;
  busy: boolean;
  onNext: () => void;
}

export function HostReveal({ question, reveal, isLast, busy, onNext }: HostRevealProps) {
  return (
    <section className="stage">
      <QuestionHeader question={question} />
      {question.type === "text" ? (
        <div className="text-reveal">
          <p>
            Réponse{(reveal.accepted?.length ?? 0) > 1 ? "s acceptées" : " attendue"} :{" "}
            <strong>{reveal.accepted?.join(" · ")}</strong>
          </p>
          <p className="hint">
            Bonnes réponses : {reveal.distribution.correct ?? 0} · Fausses : {reveal.distribution.incorrect ?? 0}
          </p>
        </div>
      ) : (
        <OptionGrid options={question.options} correct={reveal.correct} distribution={reveal.distribution} />
      )}
      <div className="stage-bar">
        <p className="answer-count">
          {reveal.answered} / {reveal.total} {reveal.total > 1 ? "joueurs ont répondu" : "joueur a répondu"}
        </p>
        <button type="button" className="btn-primary" disabled={busy} onClick={onNext}>
          {isLast ? "Résultats finaux" : "Classement"}
        </button>
      </div>
    </section>
  );
}

export function HostLeaderboard({ top, busy, onNext }: { top: RankedPlayer[]; busy: boolean; onNext: () => void }) {
  return (
    <section className="stage">
      <h1 className="stage-title">Top 5</h1>
      {top.length === 0 ? <p className="empty">Aucun joueur.</p> : <RankingList players={top} />}
      <div className="stage-bar">
        <span />
        <button type="button" className="btn-primary" disabled={busy} onClick={onNext}>
          Question suivante
        </button>
      </div>
    </section>
  );
}

export function HostFinished({ result }: { result: Finished }) {
  return (
    <section className="stage">
      <h1 className="stage-title">Classement final</h1>
      {result.podium.length > 0 && (
        <ol className="podium" aria-label="Podium">
          {result.podium.map((player) => (
            <li key={player.playerId} className={`podium-step podium-${player.rank}`}>
              <span className="podium-name">{player.nickname}</span>
              <span className="podium-score">{player.score} pts</span>
              <span className="podium-rank">{rankLabel(player.rank)}</span>
            </li>
          ))}
        </ol>
      )}
      {result.ranking.length === 0 ? <p className="empty">Aucun joueur.</p> : <RankingList players={result.ranking} />}
      <div className="stage-bar">
        <span />
        <Link to="/" className="btn-primary">
          Retour à mes quiz
        </Link>
      </div>
    </section>
  );
}
