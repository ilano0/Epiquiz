import { useEffect, useState, type FormEvent } from "react";
import type { Socket } from "socket.io-client";
import { GENERIC_ERROR } from "../../api/client";
import type {
  AnswerResult,
  Finished,
  Leaderboard,
  PublicQuestion,
  RankedPlayer,
  Reveal,
} from "../../realtime/events";
import { emitWithAck, RealtimeError, type Lobby } from "../../realtime/socket";
import { OptionGrid, QuestionHeader, rankLabel, RankingList } from "../game/components";

type PlayerPhase =
  | { kind: "waiting" }
  | { kind: "starting"; totalQuestions: number }
  | { kind: "question"; question: PublicQuestion; selected: number[]; submitted: boolean }
  | { kind: "reveal"; question: PublicQuestion; reveal: Reveal; result: AnswerResult | null }
  | { kind: "leaderboard"; top: RankedPlayer[] }
  | { kind: "finished"; result: Finished };

interface PlayerGameProps {
  socket: Socket;
  playerId: string;
  nickname: string;
  lobby: Lobby;
}

export function PlayerGame({ socket, playerId, nickname, lobby }: PlayerGameProps) {
  const [phase, setPhase] = useState<PlayerPhase>({ kind: "waiting" });
  const [lastResult, setLastResult] = useState<AnswerResult | null>(null);
  const [textAnswer, setTextAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const onStarted = ({ totalQuestions }: { totalQuestions: number }) =>
      setPhase({ kind: "starting", totalQuestions });
    const onQuestion = (question: PublicQuestion) => {
      setError(null);
      setTextAnswer("");
      setPhase({ kind: "question", question, selected: [], submitted: false });
    };
    const onReveal = (reveal: Reveal) =>
      setPhase((current) =>
        current.kind === "question" && current.question.questionId === reveal.questionId
          ? { kind: "reveal", question: current.question, reveal, result: null }
          : current,
      );
    const onResult = (result: AnswerResult) => {
      setLastResult(result);
      setPhase((current) =>
        current.kind === "reveal" && current.question.questionId === result.questionId
          ? { ...current, result }
          : current,
      );
    };
    const onLeaderboard = ({ top }: Leaderboard) => setPhase({ kind: "leaderboard", top });
    const onFinished = (result: Finished) => setPhase({ kind: "finished", result });

    socket.on("game:started", onStarted);
    socket.on("question:start", onQuestion);
    socket.on("question:reveal", onReveal);
    socket.on("answer:result", onResult);
    socket.on("leaderboard:top", onLeaderboard);
    socket.on("game:finished", onFinished);
    return () => {
      socket.off("game:started", onStarted);
      socket.off("question:start", onQuestion);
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

  if (phase.kind === "waiting") {
    return (
      <div className="waiting" aria-live="polite">
        <h2>Tu es dans la partie !</h2>
        <p className="waiting-name">{nickname}</p>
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
        <h2>C'est parti !</h2>
        <p className="hint">
          {phase.totalQuestions} {phase.totalQuestions > 1 ? "questions" : "question"}, prépare-toi…
        </p>
      </div>
    );
  }

  if (phase.kind === "question") {
    const { question, selected, submitted } = phase;
    return (
      <div className="play">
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
        <div className={result?.correct ? "verdict good" : "verdict bad"} aria-live="polite">
          {result === null ? (
            <h2>Résultats…</h2>
          ) : (
            <>
              <h2>{result.correct ? "Bonne réponse !" : "Raté !"}</h2>
              <p className="verdict-points">+{result.points} pts</p>
              <p className="hint">
                Total : {result.total} pts
                {result.rank !== null && ` · ${rankLabel(result.rank)} sur ${result.totalPlayers}`}
                {result.streak > 1 && ` · série de ${result.streak}`}
              </p>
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
        <h2>Top 5</h2>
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
  return (
    <div className="play">
      <div className="verdict good" aria-live="polite">
        <h2>Partie terminée</h2>
        {me && (
          <p className="verdict-points">
            {rankLabel(me.rank)} sur {phase.result.ranking.length} · {me.score} pts
          </p>
        )}
      </div>
      <RankingList players={phase.result.ranking.slice(0, 10)} highlight={playerId} />
    </div>
  );
}
