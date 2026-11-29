import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Socket } from "socket.io-client";
import { ApiError, GENERIC_ERROR } from "../api/client";
import { checkPin } from "../api/games";
import { Logo } from "../components/Logo";
import { connectGame, emitWithAck, RealtimeError, waitForConnection, type Lobby } from "../realtime/socket";

type Step = "pin" | "nickname" | "lobby" | "kicked" | "lost";

interface JoinAck {
  playerId: string;
  playerToken: string;
  nickname: string;
}

export const PLAYER_SESSION_KEY = "epiquiz:player";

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
  const [step, setStep] = useState<Step>("pin");
  const [pin, setPin] = useState(() => cleanPin(params.get("pin") ?? ""));
  const [nickname, setNickname] = useState("");
  const [me, setMe] = useState<JoinAck | null>(null);
  const [lobby, setLobby] = useState<Lobby>({ count: 0, players: [] });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const playerIdRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      socketRef.current?.disconnect();
    };
  }, []);

  function closeSocket() {
    socketRef.current?.removeAllListeners();
    socketRef.current?.disconnect();
    socketRef.current = null;
  }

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

    closeSocket();
    const socket = connectGame("player", { reconnection: false });
    socketRef.current = socket;

    socket.on("lobby:update", (snapshot: Lobby) => setLobby(snapshot));
    socket.on("player:kicked", ({ playerId }: { playerId: string }) => {
      if (playerId === playerIdRef.current) {
        sessionStorage.removeItem(PLAYER_SESSION_KEY);
        setStep("kicked");
        closeSocket();
      }
    });
    socket.on("disconnect", (reason) => {
      if (!playerIdRef.current) return;
      sessionStorage.removeItem(PLAYER_SESSION_KEY);
      setStep(reason === "io server disconnect" ? "kicked" : "lost");
      closeSocket();
    });

    try {
      await waitForConnection(socket);
      const joined = await emitWithAck<JoinAck>(socket, "player:join", { pin, nickname: trimmed });
      playerIdRef.current = joined.playerId;
      sessionStorage.setItem(
        PLAYER_SESSION_KEY,
        JSON.stringify({ pin, playerId: joined.playerId, playerToken: joined.playerToken, nickname: joined.nickname }),
      );
      setMe(joined);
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
    playerIdRef.current = null;
    setMe(null);
    setLobby({ count: 0, players: [] });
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
        <section className="card join-card" aria-labelledby="join-title">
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

          {step === "lobby" && me && (
            <div className="waiting" aria-live="polite">
              <h2 id="join-title">Tu es dans la partie !</h2>
              <p className="waiting-name">{me.nickname}</p>
              <p className="hint">En attente du lancement par l'animateur…</p>
              <p className="hint">
                {lobby.count} {lobby.count > 1 ? "joueurs connectés" : "joueur connecté"}
              </p>
            </div>
          )}

          {step === "kicked" && (
            <div className="waiting">
              <h2 id="join-title">Tu as été exclu de la partie</h2>
              <p className="hint">L'animateur t'a retiré de la salle d'attente.</p>
              <button type="button" className="btn-primary" onClick={restart}>
                Rejoindre une autre partie
              </button>
            </div>
          )}

          {step === "lost" && (
            <div className="waiting">
              <h2 id="join-title">Connexion perdue</h2>
              <p className="hint">La connexion avec la partie a été interrompue.</p>
              <button type="button" className="btn-primary" onClick={restart}>
                Rejoindre à nouveau
              </button>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
