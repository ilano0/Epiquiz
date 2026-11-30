import type { PublicOption, PublicQuestion, RankedPlayer } from "../../realtime/events";

const SHAPES = ["▲", "◆", "●", "■", "★", "⬟"];

export function QuestionHeader({ question }: { question: PublicQuestion }) {
  return (
    <header className="question-head">
      <p className="question-index">
        Question {question.index + 1} / {question.total}
      </p>
      <h1 className="question-text">{question.text}</h1>
      {question.media && <img className="question-media" src={question.media} alt="" />}
    </header>
  );
}

interface OptionGridProps {
  options: PublicOption[];
  selected?: number[];
  correct?: number[];
  distribution?: Record<string, number>;
  disabled?: boolean;
  onPick?: (index: number) => void;
}

export function OptionGrid({ options, selected = [], correct, distribution, disabled, onPick }: OptionGridProps) {
  const revealed = correct !== undefined;
  return (
    <ul className="option-grid">
      {options.map((option) => {
        const classes = [`option`, `option-${option.index % SHAPES.length}`];
        if (selected.includes(option.index)) classes.push("selected");
        if (revealed) classes.push(correct.includes(option.index) ? "correct" : "wrong");
        const content = (
          <>
            <span className="option-shape" aria-hidden="true">
              {SHAPES[option.index % SHAPES.length]}
            </span>
            {option.media && <img className="option-media" src={option.media} alt="" />}
            <span className="option-text">{option.text}</span>
            {distribution && <span className="option-count">{distribution[String(option.index)] ?? 0}</span>}
            {revealed && correct.includes(option.index) && <span className="sr-only">(bonne réponse)</span>}
          </>
        );
        return (
          <li key={option.index}>
            {onPick ? (
              <button
                type="button"
                className={classes.join(" ")}
                aria-pressed={selected.includes(option.index)}
                disabled={disabled}
                onClick={() => onPick(option.index)}
              >
                {content}
              </button>
            ) : (
              <div className={classes.join(" ")}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function RankingList({ players, highlight }: { players: RankedPlayer[]; highlight?: string | null }) {
  return (
    <ol className="ranking">
      {players.map((player) => (
        <li key={player.playerId} className={player.playerId === highlight ? "ranking-row me" : "ranking-row"}>
          <span className="ranking-rank">{player.rank}</span>
          <span className="ranking-name">{player.nickname}</span>
          <span className="ranking-score">{player.score}</span>
        </li>
      ))}
    </ol>
  );
}

export function rankLabel(rank: number): string {
  return rank === 1 ? "1er" : `${rank}e`;
}
