import { useEffect, useState } from "react";
import type { PublicOption, PublicQuestion, RankedPlayer, RankedTeam } from "../../realtime/events";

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
      {players.map((player) => {
        const classes = ["ranking-row"];
        if (player.playerId === highlight) classes.push("me");
        if (player.eliminated) classes.push("eliminated");
        return (
          <li key={player.playerId} className={classes.join(" ")}>
            <span className="ranking-rank">{player.rank}</span>
            <span className="ranking-name">
              {player.nickname}
              {player.eliminated && <span className="hint"> · éliminé</span>}
            </span>
            <span className="ranking-score">{player.score}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function rankLabel(rank: number): string {
  return rank === 1 ? "1er" : `${rank}e`;
}

interface CountdownProps {
  endsAt: number;
  serverTime: number;
  durationMs: number;
  frozenMs?: number | null;
}

export function Countdown({ endsAt, serverTime, durationMs, frozenMs = null }: CountdownProps) {
  const [remaining, setRemaining] = useState(() => frozenMs ?? Math.max(0, endsAt - serverTime));

  useEffect(() => {
    if (frozenMs !== null) {
      setRemaining(frozenMs);
      return;
    }
    const offset = serverTime - Date.now();
    const tick = () => setRemaining(Math.max(0, endsAt - (Date.now() + offset)));
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [endsAt, serverTime, frozenMs]);

  const percent = durationMs > 0 ? Math.min(100, (remaining / durationMs) * 100) : 0;
  const urgent = frozenMs === null && remaining <= 5000;
  return (
    <div className={urgent ? "countdown urgent" : "countdown"} role="timer">
      <span className="countdown-value">{Math.ceil(remaining / 1000)} s</span>
      <span className="countdown-track" aria-hidden="true">
        <span className="countdown-bar" style={{ width: `${percent}%` }} />
      </span>
    </div>
  );
}

export interface PodiumEntry {
  id: string;
  name: string;
  detail: string;
  rank: number;
  teamPosition?: number;
}

export function Podium({ entries, label }: { entries: PodiumEntry[]; label: string }) {
  if (entries.length === 0) return null;
  return (
    <ol className="podium" aria-label={label}>
      {entries.map((entry) => (
        <li
          key={entry.id}
          className={`podium-step podium-${Math.min(entry.rank, 3)}${
            entry.teamPosition === undefined ? "" : ` team-${entry.teamPosition}`
          }`}
        >
          <span className="podium-name">{entry.name}</span>
          <span className="podium-score">{entry.detail}</span>
          <span className="podium-rank">{rankLabel(entry.rank)}</span>
        </li>
      ))}
    </ol>
  );
}

export function playerPodium(players: RankedPlayer[]): PodiumEntry[] {
  return players.map((player) => ({
    id: player.playerId,
    name: player.nickname,
    detail: `${player.score} pts`,
    rank: player.rank,
  }));
}

export function teamPodium(teams: RankedTeam[]): PodiumEntry[] {
  return teams
    .filter((team) => team.rank <= 3)
    .map((team) => ({
      id: team.teamId,
      name: team.name,
      detail: `${team.score} pts`,
      rank: team.rank,
      teamPosition: team.position,
    }));
}

export function TeamRanking({ teams, highlight }: { teams: RankedTeam[]; highlight?: string | null }) {
  return (
    <ol className="ranking team-ranking" aria-label="Classement des équipes">
      {teams.map((team) => (
        <li
          key={team.teamId}
          className={`ranking-row team-${team.position}${team.teamId === highlight ? " me" : ""}`}
        >
          <span className="ranking-rank">{team.rank}</span>
          <span className="ranking-name">
            {team.name}
            <span className="hint"> · {team.members} {team.members > 1 ? "joueurs" : "joueur"}</span>
          </span>
          <span className="ranking-score">{team.score}</span>
        </li>
      ))}
    </ol>
  );
}

export function TeamBadge({ name, position }: { name: string; position: number }) {
  return <span className={`team-badge team-${position}`}>{name}</span>;
}
