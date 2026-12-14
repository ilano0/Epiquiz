import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { Socket } from "socket.io-client";
import { GENERIC_ERROR } from "../api/client";
import type { HostGame } from "../api/games";
import { Logo } from "../components/Logo";
import { SkipLink } from "../components/SkipLink";
import {
  HostFinished,
  HostLeaderboard,
  HostLobby,
  HostPaused,
  HostQuestion,
  HostReveal,
} from "../features/host/screens";
import type {
  AnswerCount,
  Finished,
  Leaderboard,
  Paused,
  PublicQuestion,
  RankedPlayer,
  RankedTeam,
  Resumed,
  Reveal,
  Screen,
} from "../realtime/events";
import { connectGame, emitWithAck, RealtimeError, type Lobby } from "../realtime/socket";

export type HostPhase =
  | { kind: "lobby" }
  | { kind: "question"; question: PublicQuestion; progress: AnswerCount }
  | { kind: "reveal"; question: PublicQuestion; reveal: Reveal }
  | { kind: "paused"; question: PublicQuestion; progress: AnswerCount; reason: Paused["reason"]; remainingMs: number }
  | { kind: "leaderboard"; top: RankedPlayer[]; teams?: RankedTeam[]; survivors?: number }
  | { kind: "finished"; result: Finished };

interface HostOpenAck {
  game: HostGame;
  lobby: Lobby;
  screen: Screen | null;
  progress: AnswerCount | null;
  serverTime: number;
}

function messageOf(err: unknown): string {
  return err instanceof RealtimeError ? err.message : GENERIC_ERROR;
}

function phaseFromScreen(
  screen: Screen | null,
  progress: AnswerCount | null,
  lobby: Lobby,
  serverTime: number,
): HostPhase {
  if (!screen) return { kind: "lobby" };
  switch (screen.event) {
    case "question:start": {
      const question = { ...(screen.payload as PublicQuestion), serverTime };
      return {
        kind: "question",
        question,
        progress: progress ?? { questionId: question.questionId, answered: 0, total: lobby.count },
      };
    }
    case "game:paused": {
      if (!screen.question) return { kind: "lobby" };
      const paused = screen.payload as Paused;
      return {
        kind: "paused",
        question: { ...screen.question, serverTime },
        progress: progress ?? { questionId: screen.question.questionId, answered: 0, total: lobby.count },
        reason: paused.reason,
        remainingMs: paused.remainingMs,
      };
    }
    case "question:reveal":
      return screen.question
        ? { kind: "reveal", question: screen.question, reveal: screen.payload as Reveal }
        : { kind: "lobby" };
    case "leaderboard:top":
      return {
        kind: "leaderboard",
        top: (screen.payload as Leaderboard).top,
        teams: (screen.payload as Leaderboard).teams,
        survivors: (screen.payload as Leaderboard).survivors,
      };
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
  const [lobby, setLobby] = useState<Lobby>({ count: 0, players: [], teams: [] });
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
          setPhase(phaseFromScreen(opened.screen, opened.progress, opened.lobby, opened.serverTime));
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
    socket.on("game:paused", ({ reason, remainingMs }: Paused) => {
      setGame((current) => (current ? { ...current, state: "PAUSED" } : current));
      setPhase((current) =>
        current.kind === "question" ? { kind: "paused", question: current.question, progress: current.progress, reason, remainingMs } : current,
      );
    });
    socket.on("game:resumed", ({ endsAt, serverTime }: Resumed) => {
      setGame((current) => (current ? { ...current, state: "QUESTION" } : current));
      setPhase((current) =>
        current.kind === "paused"
          ? { kind: "question", question: { ...current.question, endsAt, serverTime }, progress: current.progress }
          : current,
      );
    });
    socket.on("leaderboard:top", ({ top, teams, survivors }: Leaderboard) =>
      setPhase({ kind: "leaderboard", top, teams, survivors }),
    );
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

  async function onEnd() {
    if (window.confirm("Terminer la partie maintenant ? Le classement actuel sera conservé.")) {
      await command("host:end");
    }
  }

  const isLast =
    phase.kind === "reveal" &&
    (phase.reveal.tournament?.ended ?? phase.question.index >= phase.question.total - 1);

  return (
    <div className="shell">
      <SkipLink />
      <header className="topbar">
        <Logo />
        <div className="topbar-right">
          {game && !fatal && (
            <span className={connected ? "status-dot online" : "status-dot"}>
              {connected ? "En direct" : "Reconnexion…"}
            </span>
          )}
          {game && phase.kind !== "lobby" && phase.kind !== "finished" && (
            <>
              <span className="pin-chip">PIN {game.pin}</span>
              <button type="button" className="pill-link" disabled={busy} onClick={onEnd}>
                Terminer la partie
              </button>
            </>
          )}
          <Link to="/" className="pill-link">
            Quitter
          </Link>
        </div>
      </header>

      <main className="lobby" id="contenu" tabIndex={-1}>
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
          <HostQuestion
            question={phase.question}
            progress={phase.progress}
            busy={busy}
            onSkip={() => command("host:skip")}
            onPause={() => command("host:pause")}
          />
        )}

        {game && phase.kind === "paused" && (
          <HostPaused
            question={phase.question}
            progress={phase.progress}
            reason={phase.reason}
            remainingMs={phase.remainingMs}
            busy={busy}
            onResume={() => command("host:resume")}
          />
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
          <HostLeaderboard
            top={phase.top}
            teams={phase.teams}
            survivors={phase.survivors}
            busy={busy}
            onNext={() => command("host:next")}
          />
        )}

        {game && phase.kind === "finished" && <HostFinished result={phase.result} gameId={game.id} />}
      </main>
    </div>
  );
}
