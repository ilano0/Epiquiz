import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { Socket } from "socket.io-client";
import { GENERIC_ERROR } from "../api/client";
import type { HostGame } from "../api/games";
import { Logo } from "../components/Logo";
import { HostFinished, HostLeaderboard, HostLobby, HostQuestion, HostReveal } from "../features/host/screens";
import type { AnswerCount, Finished, Leaderboard, PublicQuestion, RankedPlayer, Reveal, Screen } from "../realtime/events";
import { connectGame, emitWithAck, RealtimeError, type Lobby } from "../realtime/socket";

export type HostPhase =
  | { kind: "lobby" }
  | { kind: "question"; question: PublicQuestion; progress: AnswerCount }
  | { kind: "reveal"; question: PublicQuestion; reveal: Reveal }
  | { kind: "leaderboard"; top: RankedPlayer[] }
  | { kind: "finished"; result: Finished };

interface HostOpenAck {
  game: HostGame;
  lobby: Lobby;
  screen: Screen | null;
  progress: AnswerCount | null;
}

function messageOf(err: unknown): string {
  return err instanceof RealtimeError ? err.message : GENERIC_ERROR;
}

function phaseFromScreen(screen: Screen | null, progress: AnswerCount | null, lobby: Lobby): HostPhase {
  if (!screen) return { kind: "lobby" };
  switch (screen.event) {
    case "question:start": {
      const question = screen.payload as PublicQuestion;
      return {
        kind: "question",
        question,
        progress: progress ?? { questionId: question.questionId, answered: 0, total: lobby.count },
      };
    }
    case "question:reveal":
      return screen.question
        ? { kind: "reveal", question: screen.question, reveal: screen.payload as Reveal }
        : { kind: "lobby" };
    case "leaderboard:top":
      return { kind: "leaderboard", top: (screen.payload as Leaderboard).top };
    case "game:finished":
      return { kind: "finished", result: screen.payload as Finished };
    default:
      return { kind: "lobby" };
  }
}

export function HostGamePage() {
  const { gameId } = useParams();
  const socketRef = useRef<Socket | null>(null);
  const [game, setGame] = useState<HostGame | null>(null);
  const [lobby, setLobby] = useState<Lobby>({ count: 0, players: [] });
  const [phase, setPhase] = useState<HostPhase>({ kind: "lobby" });
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState(false);

  useEffect(() => {
    const socket = connectGame("host");
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      emitWithAck<HostOpenAck>(socket, "host:open", { gameId })
        .then((opened) => {
          setGame(opened.game);
          setLobby(opened.lobby);
          setPhase(phaseFromScreen(opened.screen, opened.progress, opened.lobby));
          setError(null);
        })
        .catch((err: unknown) => {
          setError(messageOf(err));
          if (err instanceof RealtimeError && (err.code === "GAME_NOT_FOUND" || err.code === "FORBIDDEN")) {
            setFatal(true);
            socket.disconnect();
          }
        });
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", () => setError("Connexion au serveur impossible. Nouvelle tentative…"));
    socket.on("lobby:update", (snapshot: Lobby) => setLobby(snapshot));
    socket.on("question:start", (question: PublicQuestion) => {
      setGame((current) => (current ? { ...current, state: "QUESTION" } : current));
      setPhase((current) => ({
        kind: "question",
        question,
        progress: { questionId: question.questionId, answered: 0, total: current.kind === "question" ? current.progress.total : 0 },
      }));
    });
    socket.on("answer:count", (progress: AnswerCount) => {
      setPhase((current) =>
        current.kind === "question" && current.question.questionId === progress.questionId
          ? { ...current, progress }
          : current,
      );
    });
    socket.on("question:reveal", (reveal: Reveal) => {
      setPhase((current) =>
        current.kind === "question" && current.question.questionId === reveal.questionId
          ? { kind: "reveal", question: current.question, reveal }
          : current,
      );
    });
    socket.on("leaderboard:top", ({ top }: Leaderboard) => setPhase({ kind: "leaderboard", top }));
    socket.on("game:finished", (result: Finished) => {
      setGame((current) => (current ? { ...current, state: "FINISHED" } : current));
      setPhase({ kind: "finished", result });
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [gameId]);

  async function command(event: string, payload: unknown = {}) {
    const socket = socketRef.current;
    if (!socket) return;
    setBusy(true);
    try {
      await emitWithAck(socket, event, payload);
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const isLast = phase.kind === "reveal" && phase.question.index >= phase.question.total - 1;

  return (
    <div className="shell">
      <header className="topbar">
        <Logo />
        <div className="topbar-right">
          {game && !fatal && (
            <span className={connected ? "status-dot online" : "status-dot"}>
              {connected ? "En direct" : "Reconnexion…"}
            </span>
          )}
          {game && phase.kind !== "lobby" && phase.kind !== "finished" && (
            <span className="pin-chip">PIN {game.pin}</span>
          )}
          <Link to="/" className="pill-link">
            Quitter
          </Link>
        </div>
      </header>

      <main className="lobby">
        {error && <p role="alert">{error}</p>}

        {!game && !error && <p className="hint">Ouverture de la partie…</p>}

        {game && !fatal && phase.kind === "lobby" && (
          <HostLobby
            game={game}
            lobby={lobby}
            busy={busy}
            onKick={(playerId) => command("host:kick", { playerId })}
            onStart={() => command("host:start")}
          />
        )}

        {game && phase.kind === "question" && (
          <HostQuestion question={phase.question} progress={phase.progress} busy={busy} onSkip={() => command("host:skip")} />
        )}

        {game && phase.kind === "reveal" && (
          <HostReveal
            question={phase.question}
            reveal={phase.reveal}
            isLast={isLast}
            busy={busy}
            onNext={() => command("host:next")}
          />
        )}

        {game && phase.kind === "leaderboard" && (
          <HostLeaderboard top={phase.top} busy={busy} onNext={() => command("host:next")} />
        )}

        {game && phase.kind === "finished" && <HostFinished result={phase.result} />}
      </main>
    </div>
  );
}
