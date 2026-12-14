import { rankPlayers, rankTeams, rankTournament, type QuestionSnapshot } from "../../game/engine.js";
import type { LiveGame, ScoredPlayer } from "../../repositories/gameState.js";
import { parseAnswer } from "./emissions.js";
import { GameError } from "./errors.js";
import type { GameServiceDeps, PlayerAnswerResult, Standings, StoredAnswer } from "./types.js";

export function createGameContext({ games, liveGames, quizzes, jwtSecret }: GameServiceDeps) {
  const key = new TextEncoder().encode(jwtSecret);

  async function requireLiveGame(pin: string): Promise<LiveGame> {
    const game = await liveGames.getGame(pin);
    if (!game) {
      throw new GameError("GAME_NOT_FOUND");
    }
    return game;
  }

  async function requireQuestion(game: LiveGame, index: number): Promise<QuestionSnapshot> {
    const snapshot = await games.getQuestion(game.gameId, index);
    if (!snapshot) {
      throw new GameError("INVALID_STATE");
    }
    return snapshot;
  }

  async function standings(game: LiveGame, scored?: ScoredPlayer[]): Promise<Standings> {
    const players = scored ?? (await liveGames.scoredPlayers(game.pin));
    if (game.mode === "tournament") {
      const finalRound = game.questionIndex >= game.totalQuestions - 1;
      const [eliminated, answers] = await Promise.all([
        liveGames.getEliminated(game.pin),
        finalRound && game.questionIndex >= 0
          ? liveGames.getAnswers(game.pin, game.questionIndex)
          : Promise.resolve<Record<string, string>>({}),
      ]);
      const ranked = rankTournament(
        players.map((player) => {
          const stored = parseAnswer(answers[player.playerId]);
          return {
            playerId: player.playerId,
            nickname: player.nickname,
            score: player.score,
            joinedAt: player.joinedAt,
            eliminatedAt: eliminated.get(player.playerId) ?? null,
            lastResponseMs: stored.correct === true ? (stored.responseMs ?? null) : null,
          };
        }),
        finalRound,
      );
      return { ranked, teams: null, survivors: ranked.filter((player) => !player.eliminated).length };
    }
    const ranked = rankPlayers(players);
    if (game.mode !== "team") {
      return { ranked, teams: null, survivors: null };
    }
    return { ranked, teams: rankTeams(await liveGames.getTeams(game.pin), players), survivors: null };
  }

  function answerResult(
    questionId: string,
    playerId: string,
    stored: StoredAnswer,
    current: Standings,
  ): PlayerAnswerResult {
    const entry = current.ranked.find((player) => player.playerId === playerId);
    const team = entry?.teamId ? current.teams?.find((candidate) => candidate.teamId === entry.teamId) : undefined;
    return {
      questionId,
      correct: stored.correct ?? false,
      points: stored.points ?? 0,
      streak: stored.streak ?? 0,
      total: entry?.score ?? 0,
      rank: entry?.rank ?? null,
      totalPlayers: current.ranked.length,
      team: team ? { name: team.name, position: team.position, rank: team.rank, score: team.score } : null,
      eliminated: entry?.eliminated ?? false,
      survivors: current.survivors,
    };
  }

  return { games, liveGames, quizzes, key, requireLiveGame, requireQuestion, standings, answerResult };
}

export type GameContext = ReturnType<typeof createGameContext>;
