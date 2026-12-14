export const GENERIC_ERROR = "Une erreur est survenue. Réessaie.";
export const NETWORK_ERROR = "Connexion au serveur impossible. Vérifie ta connexion et réessaie.";

const API_MESSAGES: Record<string, string> = {
  invalid_credentials: "E-mail ou mot de passe incorrect.",
  email_already_used: "Un compte existe déjà avec cet e-mail.",
  unauthenticated: "Ta session a expiré. Reconnecte-toi.",
  too_many_requests: "Trop de tentatives. Réessaie dans une minute.",
  invalid_input: "Certaines informations sont invalides. Vérifie le formulaire.",
  not_found: "Élément introuvable.",
  quiz_empty: "Ajoute au moins une question avant de lancer une partie.",
  quiz_has_games: "Ce quiz a déjà servi à une partie : il ne peut pas être supprimé.",
  question_limit_reached: "Ce quiz a atteint le nombre maximal de questions.",
  invalid_order: "L'ordre des questions est invalide. Recharge la page.",
  invalid_media: "Ce type de fichier n'est pas accepté.",
  file_too_large: "Ce fichier est trop volumineux.",
  game_not_found: "Aucune partie ne correspond à ce code.",
  game_started: "La partie a déjà commencé.",
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function errorMessage(err: unknown, overrides: Record<string, string> = {}): string {
  if (!(err instanceof ApiError)) {
    return GENERIC_ERROR;
  }
  if (err.code === "network_error") {
    return NETWORK_ERROR;
  }
  return overrides[err.code] ?? API_MESSAGES[err.code] ?? GENERIC_ERROR;
}

export async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, "network_error");
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code =
      typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
        ? data.error
        : "unknown_error";
    throw new ApiError(res.status, code);
  }
  return data as T;
}
