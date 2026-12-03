export const MAX_QUESTIONS_PER_QUIZ = 100;

export const QUESTION_TYPES = ["single", "multiple", "true_false", "text"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export interface OptionInput {
  text: string;
  isCorrect: boolean;
}

export interface QuestionInput {
  type: QuestionType;
  text: string;
  durationS: number;
  points: number;
  options: OptionInput[];
}

export interface Option {
  id: string;
  position: number;
  text: string;
  mediaKey: string | null;
  isCorrect: boolean;
}

export interface Question {
  id: string;
  position: number;
  type: QuestionType;
  text: string;
  mediaKey: string | null;
  durationS: number;
  points: number;
  settings: Record<string, unknown>;
  options: Option[];
}

export interface QuizSummary {
  id: string;
  title: string;
  description: string;
  questionCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Quiz {
  id: string;
  title: string;
  description: string;
  createdAt: Date;
  updatedAt: Date;
  questions: Question[];
}
