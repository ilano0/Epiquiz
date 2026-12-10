import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Socket } from "socket.io-client";
import { ApiError, GENERIC_ERROR } from "../api/client";
import { checkPin } from "../api/games";
import { Logo } from "../components/Logo";
import { PlayerGame } from "../features/player/PlayerGame";
import { clearSession, resumableSession, saveSession, type StoredSession } from "../features/player/session";
import { useWakeLock } from "../features/player/useWakeLock";
import type { PlayerSnapshot, Team } from "../realtime/events";
import { connectGame, emitWithAck, RealtimeError, waitForConnection, type Lobby } from "../realtime/socket";

type Step = "pin" | "nickname" | "resuming" | "lobby" | "kicked";

interface JoinAck {
  playerId: string;
  playerToken: string;
  nickname: string;
  team: Team | null;
}

interface RejoinAck {
  playerId: string;
  nickname: string;
  state: PlayerSnapshot & { lobby: Lobby };
}

const EMPTY_LOBBY: Lobby = { count: 0, players: [], teams: [] };

const PIN_ERRORS: Record<string, string> = {
  game_not_found: "Aucune partie ne correspond à ce code.",
  game_started: "La partie a déjà commencé.",
  too_many_requests: "Trop de tentatives. Réessaie dans une minute.",
};

function cleanPin(value: string): string {
  return value.replace(/\D/g, "").slice(0, 6);
}

export function JoinPage() {
  const [params] = useSearchParams();
  const [step, setStep] = useState<Step>(() => (resumableSession(cleanPin(params.get("pin") ?? "")) ? "resuming" : "pin"));
  const [pin, setPin] = useState(() => cleanPin(params.get("pin") ?? ""));
  const [nickname, setNickname] = useState("");
  const [me, setMe] = useState<{ playerId: string; nickname: string; team: Team | null } | null>(null);
  const [snapshot, setSnapshot] = useState<PlayerSnapshot | null>(null);
  const [lobby, setLobby] = useState<Lobby>(EMPTY_LOBBY);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const sessionRef = useRef<StoredSession | null>(null);

  function closeSocket() {
    socketRef.current?.removeAllListeners();
    socketRef.current?.disconnect();
    socketRef.current = null;
  }

  function dropSession() {
    sessionRef.current = null;
    clearSession();
  }

  function rejoin(socket: Socket) {
    const session = sessionRef.current;
    if (!session) return;
    emitWithAck<RejoinAck>(socket, "player:rejoin", { pin: session.pin, playerToken: session.playerToken })
      .then((rejoined) => {
        if (socketRef.current !== socket) return;
        setMe({ playerId: rejoined.playerId, nickname: rejoined.nickname, team: rejoined.state.team });
        setLobby(rejoined.state.lobby);
        setSnapshot(rejoined.state);
        setOnline(true);
        setStep("lobby");
      })
      .catch((err: unknown) => {
        if (socketRef.current !== socket) return;
        if (err instanceof RealtimeError && err.code === "TIMEOUT") {
          socket.disconnect().connect();
          return;
        }
        dropSession();
        closeSocket();
        setStep(err instanceof RealtimeError && err.code === "INVALID_TOKEN" ? "kicked" : "pin");
      });
  }

  function openSocket(): Socket {
    closeSocket();
    const socket = connectGame("player");
    socketRef.current = socket;

    socket.on("lobby:update", (next: Lobby) => setLobby(next));
    socket.on("player:kicked", ({ playerId }: { playerId: string }) => {
      if (playerId === sessionRef.current?.playerId) {
        dropSession();
        setStep("kicked");
        closeSocket();
      }
    });
    socket.on("disconnect", (reason) => {
      if (!sessionRef.current) return;
      if (reason === "io server disconnect") {
        dropSession();
        setStep("kicked");
        closeSocket();
        return;
      }
      setOnline(false);
    });
    socket.on("connect", () => rejoin(socket));
    return socket;
  }

  useEffect(() => {
    const stored = resumableSession(cleanPin(params.get("pin") ?? ""));
    if (stored && step === "resuming") {
      sessionRef.current = stored;
      openSocket();
    }
    return () => {
      closeSocket();
    };
  }, []);

  useEffect(() => {
    function refresh() {
      const socket = socketRef.current;
      if (!socket || !sessionRef.current) return;
      if (socket.connected) {
        rejoin(socket);
      } else {
        socket.connect();
      }
    }
    function onVisibility() {
      if (document.visibilityState === "visible") refresh();
    }
    function onOffline() {
      if (sessionRef.current) setOnline(false);
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("offline", onOffline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useWakeLock(step === "lobby");

  useEffect(() => {
    if (step !== "pin" || pin.length !== 6) return;
    setBusy(true);
    checkPin(pin)
      .then(() => setStep("nickname"))
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? (PIN_ERRORS[err.code] ?? GENERIC_ERROR) : GENERIC_ERROR),
      )
      .finally(() => setBusy(false));
  }, []);

  async function onPinSubmit(event: FormEvent) {
    event.preventDefault();
    if (pin.length !== 6) {
      setError("Le code de la partie contient 6 chiffres.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await checkPin(pin);
      setStep("nickname");
    } catch (err) {
      setError(err instanceof ApiError ? (PIN_ERRORS[err.code] ?? GENERIC_ERROR) : GENERIC_ERROR);
    } finally {
      setBusy(false);
    }
  }

  async function onNicknameSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = nickname.trim();
    if (trimmed.length < 2 || trimmed.length > 20) {
      setError("Ton pseudo doit faire entre 2 et 20 caractères.");
      return;
    }
    setError(null);
    setBusy(true);

    sessionRef.current = null;
    const socket = openSocket();

    try {
      await waitForConnection(socket);
      const joined = await emitWithAck<JoinAck>(socket, "player:join", { pin, nickname: trimmed });
      sessionRef.current = saveSession({
        pin,
        playerId: joined.playerId,
        playerToken: joined.playerToken,
        nickname: joined.nickname,
      });
      setMe({ playerId: joined.playerId, nickname: joined.nickname, team: joined.team });
      setSnapshot(null);
      setOnline(true);
      setStep("lobby");
    } catch (err) {
      closeSocket();
      if (err instanceof RealtimeError) {
        setError(err.code === "CONNECTION_FAILED" ? "Connexion au serveur impossible." : err.message);
        if (err.code === "GAME_NOT_FOUND" || err.code === "GAME_STARTED") {
          setStep("pin");
        }
      } else {
        setError(GENERIC_ERROR);
      }
    } finally {
      setBusy(false);
    }
  }

  function restart() {
    closeSocket();
    dropSession();
    setMe(null);
    setSnapshot(null);
    setLobby(EMPTY_LOBBY);
    setNickname("");
    setError(null);
    setStep("pin");
  }

  return (
    <div className="shell">
      <header className="topbar">
        <Logo />
        <Link to="/login" className="pill-link">
          Espace animateur
        </Link>
      </header>

      <main className="join">
        <section
          className={step === "lobby" ? "card join-card playing" : "card join-card"}
          aria-labelledby={step === "lobby" ? undefined : "join-title"}
          aria-label={step === "lobby" ? "Partie en cours" : undefined}
        >
          {step === "pin" && (
            <>
              <h2 id="join-title">Rejoindre une partie</h2>
              <form onSubmit={onPinSubmit} noValidate>
                <label>
                  Code de la partie
                  <input
                    className="pin-input"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="123456"
                    value={pin}
                    onChange={(e) => setPin(cleanPin(e.target.value))}
                    autoFocus
                  />
                </label>
                {error && <p role="alert">{error}</p>}
                <button type="submit" className="btn-primary" disabled={busy}>
                  {busy ? "Vérification…" : "Valider"}
                </button>
              </form>
            </>
          )}

          {step === "nickname" && (
            <>
              <h2 id="join-title">Choisis ton pseudo</h2>
              <p className="hint join-pin">Partie {pin}</p>
              <form onSubmit={onNicknameSubmit} noValidate>
                <label>
                  Pseudo
                  <input
                    type="text"
                    autoComplete="nickname"
                    placeholder="Ton pseudo"
                    maxLength={20}
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    autoFocus
                  />
                </label>
                {error && <p role="alert">{error}</p>}
                <button type="submit" className="btn-primary" disabled={busy}>
                  {busy ? "Connexion…" : "C'est parti !"}
                </button>
                <button type="button" className="btn-ghost" onClick={restart} disabled={busy}>
                  Changer de code
                </button>
              </form>
            </>
          )}

          {step === "resuming" && (
            <div className="waiting" aria-live="polite">
              <h2 id="join-title">Reconnexion à la partie…</h2>
              <p className="hint">Nous retrouvons ta place.</p>
              <button type="button" className="btn-ghost" onClick={restart}>
                Annuler
              </button>
            </div>
          )}

          {step === "lobby" && me && socketRef.current && (
            <PlayerGame
              socket={socketRef.current}
              playerId={me.playerId}
              nickname={me.nickname}
              team={me.team}
              lobby={lobby}
              snapshot={snapshot}
              online={online}
              onLeave={restart}
            />
          )}

          {step === "kicked" && (
            <div className="waiting">
              <h2 id="join-title">Tu n'es plus dans la partie</h2>
              <p className="hint">L'animateur t'a retiré de la partie ou elle est terminée.</p>
              <button type="button" className="btn-primary" onClick={restart}>
                Rejoindre une autre partie
              </button>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
