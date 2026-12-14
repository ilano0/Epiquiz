import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError, GENERIC_ERROR } from "../api/client";
import { createGame, type GameMode } from "../api/games";
import { createQuiz, deleteQuiz, listQuizzes, type QuizSummary } from "../api/quizzes";

const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium" });

export function DashboardPage() {
  const navigate = useNavigate();
  const [quizzes, setQuizzes] = useState<QuizSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [launching, setLaunching] = useState<string | null>(null);
  const [mode, setMode] = useState<GameMode>("classic");
  const [teamCount, setTeamCount] = useState(2);
  const [search, setSearch] = useState("");

  const query = search.trim().toLowerCase();
  const visibleQuizzes =
    quizzes?.filter(
      (quiz) =>
        query === "" ||
        quiz.title.toLowerCase().includes(query) ||
        quiz.description?.toLowerCase().includes(query),
    ) ?? null;

  useEffect(() => {
    let active = true;
    listQuizzes()
      .then((list) => {
        if (active) setQuizzes(list);
      })
      .catch(() => {
        if (active) setError(GENERIC_ERROR);
      });
    return () => {
      active = false;
    };
  }, []);

  async function onCreate(event: FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      setError("Donne un titre à ton quiz.");
      return;
    }
    setError(null);
    setCreating(true);
    try {
      const quiz = await createQuiz(trimmed, "");
      navigate(`/quizzes/${quiz.id}`);
    } catch {
      setError(GENERIC_ERROR);
      setCreating(false);
    }
  }

  async function onDelete(quiz: QuizSummary) {
    if (!window.confirm(`Supprimer le quiz « ${quiz.title} » et toutes ses questions ?`)) {
      return;
    }
    setError(null);
    try {
      await deleteQuiz(quiz.id);
      setQuizzes((current) => current?.filter((item) => item.id !== quiz.id) ?? null);
    } catch {
      setError(GENERIC_ERROR);
    }
  }

  async function onLaunch(quiz: QuizSummary) {
    setError(null);
    setLaunching(quiz.id);
    try {
      const game = await createGame(quiz.id, mode, teamCount);
      navigate(`/host/${game.id}`);
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === "quiz_empty"
          ? "Ajoute au moins une question avant de lancer une partie."
          : GENERIC_ERROR,
      );
      setLaunching(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Mes quiz</h1>
          <p className="hint">Crée, modifie et prépare tes quiz avant de lancer une partie.</p>
        </div>
        <form className="create-form" onSubmit={onCreate} noValidate>
          <input
            type="text"
            aria-label="Titre du nouveau quiz"
            placeholder="Titre du nouveau quiz"
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button type="submit" className="btn-primary" disabled={creating}>
            {creating ? "Création…" : "Créer un quiz"}
          </button>
        </form>
      </div>

      <fieldset className="game-mode">
        <legend>Mode de la prochaine partie</legend>
        <label>
          <input type="radio" name="mode" checked={mode === "classic"} onChange={() => setMode("classic")} />
          Classique
        </label>
        <label>
          <input type="radio" name="mode" checked={mode === "team"} onChange={() => setMode("team")} />
          Par équipes
        </label>
        <label>
          <input type="radio" name="mode" checked={mode === "tournament"} onChange={() => setMode("tournament")} />
          Tournoi (survie)
        </label>
        {mode === "team" && (
          <label>
            Nombre d'équipes
            <select value={teamCount} onChange={(e) => setTeamCount(Number(e.target.value))}>
              {[2, 3, 4, 5, 6].map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </label>
        )}
      </fieldset>

      {error && <p role="alert">{error}</p>}

      {quizzes === null && !error && <p className="hint">Chargement…</p>}

      {quizzes?.length === 0 && (
        <p className="empty">Tu n'as pas encore de quiz. Donne un titre ci-dessus pour créer le premier.</p>
      )}

      {quizzes && quizzes.length > 0 && (
        <input
          type="search"
          className="quiz-search"
          aria-label="Rechercher un quiz"
          placeholder="Rechercher un quiz…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}

      {visibleQuizzes && quizzes && quizzes.length > 0 && visibleQuizzes.length === 0 && (
        <p className="empty">Aucun quiz ne correspond à « {search.trim()} ».</p>
      )}

      {visibleQuizzes && visibleQuizzes.length > 0 && (
        <ul className="quiz-grid">
          {visibleQuizzes.map((quiz) => (
            <li key={quiz.id} className="quiz-card">
              <h2>{quiz.title}</h2>
              {quiz.description && <p>{quiz.description}</p>}
              <p className="meta">
                {quiz.questionCount} {quiz.questionCount > 1 ? "questions" : "question"} · modifié le{" "}
                {dateFormat.format(new Date(quiz.updatedAt))}
              </p>
              <div className="card-actions">
                <button
                  type="button"
                  className="btn-launch"
                  disabled={quiz.questionCount === 0 || launching !== null}
                  title={quiz.questionCount === 0 ? "Ajoute au moins une question pour lancer une partie" : undefined}
                  onClick={() => onLaunch(quiz)}
                >
                  {launching === quiz.id ? "Lancement…" : "Lancer"}
                </button>
                <Link to={`/quizzes/${quiz.id}`} className="btn-ghost">
                  Modifier
                </Link>
                <button type="button" className="btn-ghost btn-danger" onClick={() => onDelete(quiz)}>
                  Supprimer
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
