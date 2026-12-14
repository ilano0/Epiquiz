import { Link } from "react-router-dom";
import { usePublicUrl } from "../../api/config";
import type { HostGame } from "../../api/games";
import type { AnswerCount, Finished, PublicQuestion, RankedPlayer, RankedTeam, Reveal } from "../../realtime/events";
import type { Lobby, LobbyPlayer } from "../../realtime/socket";
import { JoinQrCode } from "../game/JoinQrCode";
import {
  Countdown,
  OptionGrid,
  playerPodium,
  Podium,
  QuestionHeader,
  RankingList,
  TeamRanking,
  teamPodium,
} from "../game/components";

interface HostLobbyProps {
  game: HostGame;
  lobby: Lobby;
  busy: boolean;
  onKick: (playerId: string) => void;
  onStart: () => void;
}

function PlayerChip({ player, onKick }: { player: LobbyPlayer; onKick: (playerId: string) => void }) {
  return (
    <li className="player-chip">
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
  );
}

export function HostLobby({ game, lobby, busy, onKick, onStart }: HostLobbyProps) {
  const publicUrl = usePublicUrl() ?? window.location.origin;
  const joinUrl = `${publicUrl.replace(/^https?:\/\//, "")}/join`;
  const teams = lobby.teams;
  return (
    <>
      <section className="pin-banner" aria-label="Code de la partie">
        <div className="pin-banner-text">
          <p className="pin-label">
            Rejoins sur <strong>{joinUrl}</strong> avec le code
          </p>
          <p className="pin-code" aria-live="polite">
            {game.pin.slice(0, 3)} {game.pin.slice(3)}
          </p>
          <p className="hint">
            {game.title} · {game.totalQuestions} {game.totalQuestions > 1 ? "questions" : "question"}
            {game.mode === "team" && ` · ${teams.length} équipes`}
            {game.mode === "tournament" && " · tournoi : une erreur et tu es éliminé"}
          </p>
        </div>
        <JoinQrCode pin={game.pin} />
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
        ) : teams.length > 0 ? (
          <div className="team-columns">
            {teams.map((team) => {
              const members = lobby.players.filter((player) => player.teamId === team.id);
              return (
                <section key={team.id} className={`team-column team-${team.position}`} aria-label={team.name}>
                  <h3>
                    {team.name} <span className="hint">({members.length})</span>
                  </h3>
                  <ul className="player-chips">
                    {members.map((player) => (
                      <PlayerChip key={player.playerId} player={player} onKick={onKick} />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : (
          <ul className="player-chips">
            {lobby.players.map((player) => (
              <PlayerChip key={player.playerId} player={player} onKick={onKick} />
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
  onPause: () => void;
}

export function HostQuestion({ question, progress, busy, onSkip, onPause }: HostQuestionProps) {
  return (
    <section className="stage">
      <Countdown endsAt={question.endsAt} serverTime={question.serverTime} durationMs={question.durationMs} />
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
        <div className="stage-actions">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onPause}>
            Pause
          </button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={onSkip}>
            Terminer la question
          </button>
        </div>
      </div>
    </section>
  );
}

interface HostPausedProps {
  question: PublicQuestion;
  progress: AnswerCount;
  reason: "host" | "host-disconnected";
  remainingMs: number;
  busy: boolean;
  onResume: () => void;
}

export function HostPaused({ question, progress, reason, remainingMs, busy, onResume }: HostPausedProps) {
  return (
    <section className="stage">
      <Countdown
        endsAt={question.endsAt}
        serverTime={question.serverTime}
        durationMs={question.durationMs}
        frozenMs={remainingMs}
      />
      <QuestionHeader question={question} />
      <div className="verdict bad" role="status">
        <h2>Partie en pause</h2>
        <p className="hint">
          {reason === "host-disconnected"
            ? "La connexion de l'animateur a été perdue. Reprends quand tout est prêt."
            : "Le chronomètre est figé. Les joueurs ne peuvent plus répondre."}
        </p>
      </div>
      <div className="stage-bar">
        <p className="answer-count">
          <strong>{progress.answered}</strong> / {progress.total} {progress.total > 1 ? "réponses" : "réponse"}
        </p>
        <button type="button" className="btn-primary" disabled={busy} onClick={onResume}>
          Reprendre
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
      {reveal.tournament && (
        <div className="verdict bad" aria-live="polite">
          <h2>
            {reveal.tournament.eliminated.length === 0
              ? "Aucun éliminé"
              : `${reveal.tournament.eliminated.length} ${reveal.tournament.eliminated.length > 1 ? "éliminés" : "éliminé"}`}
          </h2>
          {reveal.tournament.eliminated.length > 0 && <p className="hint">{reveal.tournament.eliminated.join(", ")}</p>}
          <p className="hint">
            {reveal.tournament.survivors} {reveal.tournament.survivors > 1 ? "survivants" : "survivant"}
          </p>
        </div>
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

interface HostLeaderboardProps {
  top: RankedPlayer[];
  teams?: RankedTeam[];
  survivors?: number;
  busy: boolean;
  onNext: () => void;
}

export function HostLeaderboard({ top, teams, survivors, busy, onNext }: HostLeaderboardProps) {
  return (
    <section className="stage">
      {teams && teams.length > 0 && (
        <>
          <h1 className="stage-title">Équipes</h1>
          <TeamRanking teams={teams} />
        </>
      )}
      <h1 className="stage-title">{survivors === undefined ? "Top 5" : `${survivors} ${survivors > 1 ? "survivants" : "survivant"}`}</h1>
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

export function HostFinished({ result, gameId }: { result: Finished; gameId: string }) {
  const hasTeams = result.teams !== undefined && result.teams.length > 0;
  return (
    <section className="stage">
      <h1 className="stage-title">{hasTeams ? "Équipe victorieuse" : "Classement final"}</h1>
      <Podium
        label="Podium"
        entries={hasTeams ? teamPodium(result.teams ?? []) : playerPodium(result.podium)}
      />
      {hasTeams && <TeamRanking teams={result.teams ?? []} />}
      {hasTeams && <h2 className="stage-subtitle">Classement individuel</h2>}
      {result.ranking.length === 0 ? <p className="empty">Aucun joueur.</p> : <RankingList players={result.ranking} />}
      <div className="stage-bar">
        <Link to={`/history/${gameId}`} className="btn-ghost">
          Voir le rapport
        </Link>
        <Link to="/" className="btn-primary">
          Retour à mes quiz
        </Link>
      </div>
    </section>
  );
}
