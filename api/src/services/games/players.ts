import { randomUUID } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { isChoiceValid, type QuestionSnapshot, type Team } from "../../game/engine.js";
import { isNicknameForbidden, isNicknameValid, nicknameKey, normalizeNickname } from "../../game/nickname.js";
import { GAME_TTL_S, type LiveGame, type LivePlayer } from "../../repositories/gameState.js";
import type { GameContext } from "./context.js";
import { parseAnswer, toHost, toLobby } from "./emissions.js";
import { GameError } from "./errors.js";
import type { Rounds } from "./rounds.js";
import type {
  Emission,
  JoinedPlayer,
  LobbySnapshot,
  PlayerAnswerResult,
  PlayerSnapshot,
  StoredAnswer,
} from "./types.js";

export function createPlayerActions(
  { liveGames, key, requireLiveGame, standings, answerResult }: GameContext,
  { closeQuestion }: Rounds,
) {
  async function snapshotFor(game: LiveGame, player: LivePlayer): Promise<PlayerSnapshot> {
    const [teams, players, screen, scored] = await Promise.all([
      game.mode === "team" ? liveGames.getTeams(game.pin) : Promise.resolve<Team[]>([]),
      liveGames.listPlayers(game.pin),
      game.state === "LOBBY" ? Promise.resolve(null) : liveGames.getScreen(game.pin),
      liveGames.scoredPlayers(game.pin),
    ]);
    const current = await standings(game, scored);
    const entry = current.ranked.find((candidate) => candidate.playerId === player.playerId);
    const streaks = await liveGames.getStreaks(game.pin);

    let answered = false;
    let result: PlayerAnswerResult | null = null;
    if ((game.state === "QUESTION" || game.state === "PAUSED") && game.questionId) {
      answered = (await liveGames.getAnswer(game.pin, game.questionIndex, player.playerId)) !== null;
    } else if (game.state === "REVEAL" && game.questionId) {
      const stored = parseAnswer(await liveGames.getAnswer(game.pin, game.questionIndex, player.playerId));
      answered = stored.choice !== null;
      result = answerResult(game.questionId, player.playerId, stored, current);
    }

    return {
      nickname: player.nickname,
      team: teams.find((team) => team.id === player.teamId) ?? null,
      state: game.state,
      totalQuestions: game.totalQuestions,
      screen,
      answered,
      result,
      score: entry?.score ?? 0,
      rank: entry?.rank ?? null,
      totalPlayers: current.ranked.length,
      streak: streaks.get(player.playerId) ?? 0,
      eliminated: entry?.eliminated ?? false,
      survivors: current.survivors,
      serverTime: Date.now(),
      lobby: toLobby(players, teams),
    };
  }

  return {
    async join(pin: string, rawNickname: string): Promise<JoinedPlayer> {
      const nickname = normalizeNickname(rawNickname);
      if (!isNicknameValid(nickname)) {
        throw new GameError("VALIDATION_ERROR");
      }
      if (isNicknameForbidden(nickname)) {
        throw new GameError("NICKNAME_FORBIDDEN");
      }
      const player: LivePlayer = { playerId: randomUUID(), nickname, joinedAt: Date.now(), teamId: null };
      const result = await liveGames.addPlayer(pin, player, nicknameKey(nickname));
      if (result !== "OK") {
        throw new GameError(result);
      }
      const playerToken = await new SignJWT({ pin })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(player.playerId)
        .setAudience("epiquiz:player")
        .setIssuedAt()
        .setExpirationTime(`${GAME_TTL_S}s`)
        .sign(key);
      const stored = await liveGames.getPlayer(pin, player.playerId);
      const team = stored?.teamId ? ((await liveGames.getTeams(pin)).find((item) => item.id === stored.teamId) ?? null) : null;
      return { playerId: player.playerId, playerToken, nickname, team };
    },
    async rejoin(pin: string, playerToken: string): Promise<{ playerId: string; nickname: string; state: PlayerSnapshot }> {
      let playerId: string;
      try {
        const { payload } = await jwtVerify(playerToken, key, { audience: "epiquiz:player" });
        if (payload.pin !== pin || typeof payload.sub !== "string") {
          throw new Error("pin_mismatch");
        }
        playerId = payload.sub;
      } catch {
        throw new GameError("INVALID_TOKEN");
      }
      const game = await requireLiveGame(pin);
      const player = await liveGames.getPlayer(pin, playerId);
      if (!player) {
        throw new GameError("INVALID_TOKEN");
      }
      return { playerId, nickname: player.nickname, state: await snapshotFor(game, player) };
    },
    async kick(pin: string, playerId: string): Promise<{ kicked: boolean; emissions: Emission[] }> {
      const game = await requireLiveGame(pin);
      if (game.state === "FINISHED") {
        throw new GameError("INVALID_STATE");
      }
      const player = await liveGames.getPlayer(pin, playerId);
      if (!player) {
        return { kicked: false, emissions: [] };
      }
      const kicked = await liveGames.removePlayer(pin, playerId, nicknameKey(player.nickname), game.questionIndex);
      if (!kicked || game.state !== "QUESTION" || !game.questionId) {
        return { kicked, emissions: [] };
      }
      const progress = await liveGames.answerProgress(pin, game.questionIndex);
      const emissions = [toHost("answer:count", { questionId: game.questionId, ...progress })];
      if (progress.total > 0 && progress.answered >= progress.total) {
        emissions.push(...(await closeQuestion(pin, game.questionIndex, "all-answered")));
      }
      return { kicked, emissions };
    },
    async submitAnswer(pin: string, playerId: string, questionId: string, choice: unknown): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state !== "QUESTION" || game.questionId !== questionId || !game.questionType) {
        throw new GameError("QUESTION_CLOSED");
      }
      const now = Date.now();
      if (now > game.endsAt) {
        throw new GameError("QUESTION_CLOSED");
      }
      if (!isChoiceValid(game.questionType as QuestionSnapshot["type"], game.optionCount, choice)) {
        throw new GameError("INVALID_CHOICE");
      }
      const stored: StoredAnswer = {
        choice: typeof choice === "string" ? choice.trim() : choice,
        answeredAt: now,
        responseMs: Math.min(Math.max(0, now - game.startsAt), game.durationMs),
      };
      const result = await liveGames.recordAnswer(
        pin,
        game.questionIndex,
        questionId,
        playerId,
        JSON.stringify(stored),
        now,
      );
      if (result.status !== "OK") {
        throw new GameError(result.status === "NOT_A_PLAYER" ? "FORBIDDEN" : result.status);
      }

      const emissions = [toHost("answer:count", { questionId, answered: result.answered, total: result.total })];
      if (result.answered >= result.total) {
        emissions.push(...(await closeQuestion(pin, game.questionIndex, "all-answered")));
      }
      return emissions;
    },
    async lobby(pin: string): Promise<LobbySnapshot> {
      const game = await requireLiveGame(pin);
      const teams = game.mode === "team" ? await liveGames.getTeams(pin) : [];
      return toLobby(await liveGames.listPlayers(pin), teams);
    },
  };
}
