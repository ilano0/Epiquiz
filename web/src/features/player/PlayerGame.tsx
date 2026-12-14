import { useEffect, useState, type FormEvent } from "react";
import type { Socket } from "socket.io-client";
import { GENERIC_ERROR } from "../../api/client";
import type {
  AnswerResult,
  Finished,
  Leaderboard,
  Paused,
  PlayerSnapshot,
  PublicQuestion,
  RankedTeam,
  RankedPlayer,
  Resumed,
  Reveal,
  Team,
} from "../../realtime/events";
import { emitWithAck, RealtimeError, type Lobby } from "../../realtime/socket";
import {
  Countdown,
  OptionGrid,
  playerPodium,
  Podium,
  QuestionHeader,
  rankLabel,
  RankingList,
  TeamBadge,
  TeamRanking,
  teamPodium,
} from "../game/components";

type PlayerPhase =
  | { kind: "waiting" }
  | { kind: "starting"; totalQuestions: number }
  | { kind: "question"; question: PublicQuestion; selected: number[]; submitted: boolean }
  | { kind: "paused"; question: PublicQuestion; remainingMs: number; submitted: boolean }
  | { kind: "reveal"; question: PublicQuestion; reveal: Reveal; result: AnswerResult | null }
  | { kind: "leaderboard"; top: RankedPlayer[]; teams?: RankedTeam[] }
  | { kind: "finished"; result: Finished };

interface PlayerGameProps {
  socket: Socket;
  playerId: string;
  nickname: string;
  team: Team | null;
  lobby: Lobby;
  snapshot: PlayerSnapshot | null;
  online: boolean;
  onLeave: () => void;
}

function phaseFromSnapshot(snapshot: PlayerSnapshot): PlayerPhase {
  const { screen, serverTime } = snapshot;
  if (!screen) return { kind: "waiting" };
  switch (screen.event) {
    case "question:start":
      return {
        kind: "question",
        question: { ...(screen.payload as PublicQuestion), serverTime },
        selected: [],
        submitted: snapshot.answered,
      };
    case "game:paused":
      return screen.question
        ? {
            kind: "paused",
            question: { ...screen.question, serverTime },
            remainingMs: (screen.payload as Paused).remainingMs,
            submitted: snapshot.answered,
          }
        : { kind: "waiting" };
    case "question:reveal":
      return screen.question
        ? { kind: "reveal", question: screen.question, reveal: screen.payload as Reveal, result: snapshot.result }
        : { kind: "waiting" };
    case "leaderboard:top":
      return { kind: "leaderboard", top: (screen.payload as Leaderboard).top, teams: (screen.payload as Leaderboard).teams };
    case "game:finished":
      return { kind: "finished", result: screen.payload as Finished };
    default:
      return { kind: "waiting" };
  }
}

export function PlayerGame({ socket, playerId, nickname, team, lobby, snapshot, online, onLeave }: PlayerGameProps) {
  const [phase, setPhase] = useState<PlayerPhase>({ kind: "waiting" });
  const [lastResult, setLastResult] = useState<AnswerResult | null>(null);
  const [eliminated, setEliminated] = useState(false);
  const [textAnswer, setTextAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!snapshot) return;
    setError(null);
    setEliminated(snapshot.eliminated);
    setPhase((current) => {
      const next = phaseFromSnapshot(snapshot);
      if (
        next.kind === "question" &&
        current.kind === "question" &&
        next.question.questionId === current.question.questionId
      ) {
        return { ...next, selected: current.selected, submitted: next.submitted || current.submitted };
      }
      return next;
    });
    if (snapshot.rank !== null) {
      setLastResult({
        questionId: "",
        correct: false,
        points: 0,
        streak: snapshot.streak,
        total: snapshot.score,
        rank: snapshot.rank,
        totalPlayers: snapshot.totalPlayers,
        team: null,
        eliminated: snapshot.eliminated,
        survivors: snapshot.survivors,
      });
    }
  }, [snapshot]);

  useEffect(() => {
    const onStarted = ({ totalQuestions }: { totalQuestions: number }) =>
      setPhase({ kind: "starting", totalQuestions });
    const onQuestion = (question: PublicQuestion) => {
      setError(null);
      setTextAnswer("");
      setPhase({ kind: "question", question, selected: [], submitted: false });
    };
    const onPaused = ({ remainingMs }: Paused) =>
      setPhase((current) =>
        current.kind === "question"
          ? { kind: "paused", question: current.question, remainingMs, submitted: current.submitted }
          : current,
      );
    const onResumed = ({ endsAt, serverTime }: Resumed) =>
      setPhase((current) =>
        current.kind === "paused"
          ? {
              kind: "question",
              question: { ...current.question, endsAt, serverTime },
              selected: [],
              submitted: current.submitted,
            }
          : current,
      );
    const onReveal = (reveal: Reveal) =>
      setPhase((current) =>
        (current.kind === "question" || current.kind === "paused") && current.question.questionId === reveal.questionId
          ? { kind: "reveal", question: current.question, reveal, result: null }
          : current,
      );
    const onResult = (result: AnswerResult) => {
      setLastResult(result);
      if (result.eliminated) setEliminated(true);
      setPhase((current) =>
        current.kind === "reveal" && current.question.questionId === result.questionId
          ? { ...current, result }
          : current,
      );
    };
    const onLeaderboard = ({ top, teams }: Leaderboard) => setPhase({ kind: "leaderboard", top, teams });
    const onFinished = (result: Finished) => setPhase({ kind: "finished", result });

    socket.on("game:started", onStarted);
    socket.on("question:start", onQuestion);
    socket.on("game:paused", onPaused);
    socket.on("game:resumed", onResumed);
    socket.on("question:reveal", onReveal);
    socket.on("answer:result", onResult);
    socket.on("leaderboard:top", onLeaderboard);
    socket.on("game:finished", onFinished);
    return () => {
      socket.off("game:started", onStarted);
      socket.off("question:start", onQuestion);
      socket.off("game:paused", onPaused);
      socket.off("game:resumed", onResumed);
      socket.off("question:reveal", onReveal);
      socket.off("answer:result", onResult);
      socket.off("leaderboard:top", onLeaderboard);
      socket.off("game:finished", onFinished);
    };
  }, [socket]);

  async function submit(question: PublicQuestion, choice: number[] | string) {
    setSending(true);
    setError(null);
    try {
      await emitWithAck(socket, "answer:submit", { questionId: question.questionId, choice });
      setPhase((current) =>
        current.kind === "question" && current.question.questionId === question.questionId
          ? { ...current, submitted: true }
          : current,
      );
    } catch (err) {
      if (err instanceof RealtimeError && err.code === "ALREADY_ANSWERED") {
        setPhase((current) => (current.kind === "question" ? { ...current, submitted: true } : current));
      } else {
        setError(err instanceof RealtimeError ? err.message : GENERIC_ERROR);
      }
    } finally {
      setSending(false);
    }
  }

  function onPick(index: number) {
    if (phase.kind !== "question" || phase.submitted) return;
    if (phase.question.type === "multiple") {
      const selected = phase.selected.includes(index)
        ? phase.selected.filter((value) => value !== index)
        : [...phase.selected, index];
      setPhase({ ...phase, selected });
      return;
    }
    setPhase({ ...phase, selected: [index] });
    void submit(phase.question, [index]);
  }

  function onSubmitMultiple() {
    if (phase.kind !== "question" || phase.selected.length === 0) return;
    void submit(phase.question, [...phase.selected].sort((a, b) => a - b));
  }

  function onSubmitText(event: FormEvent) {
    event.preventDefault();
    if (phase.kind !== "question" || textAnswer.trim().length === 0) return;
    void submit(phase.question, textAnswer.trim());
  }

  const banner = !online && (
    <p className="offline-banner" role="status">
      Connexion perdue, reconnexion en cours…
    </p>
  );

  if (phase.kind === "waiting") {
    return (
      <div className="waiting" aria-live="polite">
        {banner}
        <h2>Tu es dans la partie !</h2>
        <p className="waiting-name">{nickname}</p>
        {team && <TeamBadge name={team.name} position={team.position} />}
        <p className="hint">En attente du lancement par l'animateur…</p>
        <p className="hint">
          {lobby.count} {lobby.count > 1 ? "joueurs connectés" : "joueur connecté"}
        </p>
      </div>
    );
  }

  if (phase.kind === "starting") {
    return (
      <div className="waiting" aria-live="polite">
        {banner}
        <h2>C'est parti !</h2>
        <p className="hint">
          {phase.totalQuestions} {phase.totalQuestions > 1 ? "questions" : "question"}, prépare-toi…
        </p>
      </div>
    );
  }

  if (phase.kind === "paused") {
    return (
      <div className="play">
        {banner}
        <Countdown
          endsAt={phase.question.endsAt}
          serverTime={phase.question.serverTime}
          durationMs={phase.question.durationMs}
          frozenMs={phase.remainingMs}
        />
        <QuestionHeader question={phase.question} />
        <div className="verdict bad" role="status">
          <h2>Partie en pause</h2>
          <p className="hint">
            {phase.submitted ? "Ta réponse est enregistrée. " : ""}Le chronomètre reprendra avec l'animateur.
          </p>
        </div>
      </div>
    );
  }

  if (phase.kind === "question" && eliminated) {
    return (
      <div className="play">
        {banner}
        <Countdown
          endsAt={phase.question.endsAt}
          serverTime={phase.question.serverTime}
          durationMs={phase.question.durationMs}
        />
        <QuestionHeader question={phase.question} />
        <div className="verdict bad" aria-live="polite">
          <h2>Tu es éliminé</h2>
          <p className="hint">Tu regardes la suite du tournoi.</p>
        </div>
      </div>
    );
  }

  if (phase.kind === "question") {
    const { question, selected, submitted } = phase;
    return (
      <div className="play">
        {banner}
        <Countdown endsAt={question.endsAt} serverTime={question.serverTime} durationMs={question.durationMs} />
        <QuestionHeader question={question} />
        {submitted ? (
          <div className="waiting" aria-live="polite">
            <h2>Réponse envoyée</h2>
            <p className="hint">En attente des autres joueurs…</p>
          </div>
        ) : question.type === "text" ? (
          <form className="text-answer" onSubmit={onSubmitText}>
            <label>
              Ta réponse
              <input
                type="text"
                maxLength={200}
                autoComplete="off"
                value={textAnswer}
                onChange={(e) => setTextAnswer(e.target.value)}
                autoFocus
              />
            </label>
            <button type="submit" className="btn-primary" disabled={sending || textAnswer.trim().length === 0}>
              Envoyer
            </button>
          </form>
        ) : (
          <>
            {question.type === "multiple" && <p className="hint">Plusieurs réponses possibles.</p>}
            <OptionGrid options={question.options} selected={selected} disabled={sending} onPick={onPick} />
            {question.type === "multiple" && (
              <button
                type="button"
                className="btn-primary"
                disabled={sending || selected.length === 0}
                onClick={onSubmitMultiple}
              >
                Valider
              </button>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    );
  }

  if (phase.kind === "reveal") {
    const { question, reveal, result } = phase;
    return (
      <div className="play">
        {banner}
        <div className={result?.correct ? "verdict good" : "verdict bad"} aria-live="polite">
          {result === null ? (
            eliminated ? (
              <>
                <h2>Tu es éliminé</h2>
                {reveal.tournament && (
                  <p className="hint">
                    {reveal.tournament.survivors} {reveal.tournament.survivors > 1 ? "survivants" : "survivant"} en
                    lice
                  </p>
                )}
              </>
            ) : (
              <h2>Résultats…</h2>
            )
          ) : (
            <>
              <h2>{result.eliminated ? "Éliminé !" : result.correct ? "Bonne réponse !" : "Raté !"}</h2>
              {result.survivors === null && <p className="verdict-points">+{result.points} pts</p>}
              {result.survivors !== null && (
                <p className="hint">
                  {result.eliminated
                    ? "Une mauvaise réponse et c'est fini."
                    : `Tu es toujours en lice, ${result.survivors} ${result.survivors > 1 ? "survivants" : "survivant"}.`}
                </p>
              )}
              <p className="hint">
                Total : {result.total} pts
                {result.rank !== null && ` · ${rankLabel(result.rank)} sur ${result.totalPlayers}`}
                {result.streak > 1 && ` · série de ${result.streak}`}
              </p>
              {result.team && (
                <p className="hint">
                  {result.team.name} : {rankLabel(result.team.rank)} avec {result.team.score} pts
                </p>
              )}
            </>
          )}
        </div>
        {question.type === "text" ? (
          <p className="text-reveal">
            Réponse attendue : <strong>{reveal.accepted?.join(" · ")}</strong>
          </p>
        ) : (
          <OptionGrid options={question.options} correct={reveal.correct} />
        )}
      </div>
    );
  }

  if (phase.kind === "leaderboard") {
    return (
      <div className="play">
        {banner}
        {phase.teams && phase.teams.length > 0 && (
          <>
            <h2>Équipes</h2>
            <TeamRanking teams={phase.teams} highlight={team?.id} />
          </>
        )}
        <h2>{lastResult?.survivors != null ? `${lastResult.survivors} en lice` : "Top 5"}</h2>
        <RankingList players={phase.top} highlight={playerId} />
        {lastResult?.rank != null && !phase.top.some((entry) => entry.playerId === playerId) && (
          <p className="hint">
            Tu es {rankLabel(lastResult.rank)} sur {lastResult.totalPlayers} avec {lastResult.total} pts.
          </p>
        )}
      </div>
    );
  }

  const me = phase.result.ranking.find((entry) => entry.playerId === playerId);
  const teams = phase.result.teams ?? [];
  const myTeam = teams.find((entry) => entry.teamId === team?.id);
  return (
    <div className="play">
      {banner}
      <div className="verdict good" aria-live="polite">
        <h2>{me && !me.eliminated && me.rank === 1 && lastResult?.survivors != null ? "Tu as gagné !" : "Partie terminée"}</h2>
        {me && (
          <p className="verdict-points">
            {rankLabel(me.rank)} sur {phase.result.ranking.length} · {me.score} pts
          </p>
        )}
        {myTeam && (
          <p className="hint">
            {myTeam.name} : {rankLabel(myTeam.rank)} avec {myTeam.score} pts
          </p>
        )}
      </div>
      <Podium
        label="Podium"
        entries={teams.length > 0 ? teamPodium(teams) : playerPodium(phase.result.podium)}
      />
      <RankingList players={phase.result.ranking.slice(0, 10)} highlight={playerId} />
      <button type="button" className="btn-primary" onClick={onLeave}>
        Quitter la partie
      </button>
    </div>
  );
}
