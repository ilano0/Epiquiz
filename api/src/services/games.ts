import { createGameContext } from "./games/context.js";
import { createControlActions } from "./games/control.js";
import { createPlayerActions } from "./games/players.js";
import { createRounds } from "./games/rounds.js";
import { createSetupActions } from "./games/setup.js";
import type { GameServiceDeps } from "./games/types.js";

export { EmptyQuizError, GAME_ERROR_CODES, GameError, type GameErrorCode } from "./games/errors.js";
export type * from "./games/types.js";

export function createGameService(deps: GameServiceDeps) {
  const context = createGameContext(deps);
  const rounds = createRounds(context);
  return {
    ...createSetupActions(context),
    ...createPlayerActions(context, rounds),
    ...createControlActions(context, rounds),
  };
}

export type GameService = ReturnType<typeof createGameService>;
