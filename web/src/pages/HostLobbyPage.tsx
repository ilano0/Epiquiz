import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { Socket } from "socket.io-client";
import type { HostGame } from "../api/games";
import { Logo } from "../components/Logo";
import { connectGame, emitWithAck, RealtimeError, type Lobby, type LobbyPlayer } from "../realtime/socket";
import { GENERIC_ERROR } from "../api/client";

function messageOf(err: unknown): string {
  return err instanceof RealtimeError ? err.message : GENERIC_ERROR;
}

export function HostLobbyPage() {
  const { gameId } = useParams();
  const socketRef = useRef<Socket | null>(null);
  const [game, setGame] = useState<HostGame | null>(null);
  const [lobby, setLobby] = useState<Lobby>({ count: 0, players: [] });
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState(false);

  useEffect(() => {
    const socket = connectGame("host");
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      emitWithAck<{ game: HostGame; lobby: Lobby }>(socket, "host:open", { gameId })
        .then(({ game: opened, lobby: snapshot }) => {
          setGame(opened);
          setLobby(snapshot);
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

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [gameId]);

  async function onKick(player: LobbyPlayer) {
    const socket = socketRef.current;
    if (!socket) return;
    try {
      await emitWithAck(socket, "host:kick", { playerId: player.playerId });
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const joinUrl = `${window.location.host}/join`;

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
          <Link to="/" className="pill-link">
            Quitter
          </Link>
        </div>
      </header>

      <main className="lobby">
        {error && <p role="alert">{error}</p>}

        {!game && !error && <p className="hint">Ouverture de la partie…</p>}

        {game && !fatal && (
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
              <h2 id="players-title">
                <span className="player-count" aria-live="polite">
                  {lobby.count}
                </span>{" "}
                {lobby.count > 1 ? "joueurs" : "joueur"}
              </h2>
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
                        onClick={() => onKick(player)}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
