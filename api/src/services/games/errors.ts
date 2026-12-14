export const GAME_ERROR_CODES = [
  "GAME_NOT_FOUND",
  "GAME_STARTED",
  "NICKNAME_TAKEN",
  "NICKNAME_FORBIDDEN",
  "INVALID_TOKEN",
  "RATE_LIMITED",
  "FORBIDDEN",
  "INVALID_STATE",
  "VALIDATION_ERROR",
  "NO_PLAYERS",
  "QUESTION_CLOSED",
  "ALREADY_ANSWERED",
  "INVALID_CHOICE",
  "ELIMINATED",
] as const;
export type GameErrorCode = (typeof GAME_ERROR_CODES)[number];

export class GameError extends Error {
  readonly code: GameErrorCode;

  constructor(code: GameErrorCode) {
    super(code);
    this.code = code;
  }
}

export class EmptyQuizError extends Error {
  constructor() {
    super("quiz_empty");
  }
}
