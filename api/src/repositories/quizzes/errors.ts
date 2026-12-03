export class QuizInUseError extends Error {
  constructor() {
    super("quiz_has_games");
  }
}

export class QuestionLimitError extends Error {
  constructor() {
    super("question_limit_reached");
  }
}

export class InvalidOrderError extends Error {
  constructor() {
    super("invalid_order");
  }
}
