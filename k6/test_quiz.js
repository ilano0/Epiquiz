import http from "k6/http";
import { check, fail } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import { connectGame } from "./lib/socketio.js";

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080";
const PLAYERS = Number(__ENV.PLAYERS || 100);
const QUESTIONS = Number(__ENV.QUESTIONS || 5);
const JOIN_SPREAD_S = Number(__ENV.JOIN_SPREAD_S || 20);
const THINK_MIN_MS = Number(__ENV.THINK_MIN_MS || 500);
const THINK_MAX_MS = Number(__ENV.THINK_MAX_MS || 4000);
const STEP_PAUSE_MS = Number(__ENV.STEP_PAUSE_MS || 1000);
const LOBBY_TIMEOUT_S = Number(__ENV.LOBBY_TIMEOUT_S || JOIN_SPREAD_S + 30);
const ANSWER_WINDOW_S = Number(__ENV.ANSWER_WINDOW_S || 15);
const MAX_DURATION_S = Number(__ENV.MAX_DURATION_S || 300);

const joinDuration = new Trend("join_duration", true);
const answerAckDuration = new Trend("answer_ack_duration", true);
const questionDelivery = new Trend("question_delivery", true);
const questionRound = new Trend("question_round", true);
const playerCompleted = new Rate("player_completed");
const hostCompleted = new Rate("host_completed");
const answersAccepted = new Counter("answers_accepted");
const resultsReceived = new Counter("results_received");

export const options = {
  scenarios: {
    host: {
      executor: "per-vu-iterations",
      exec: "host",
      vus: 1,
      iterations: 1,
      maxDuration: `${MAX_DURATION_S + 30}s`,
    },
    players: {
      executor: "per-vu-iterations",
      exec: "player",
      vus: PLAYERS,
      iterations: 1,
      startTime: "3s",
      maxDuration: `${MAX_DURATION_S + 30}s`,
    },
  },
  thresholds: {
    checks: ["rate>0.99"],
    player_completed: ["rate>0.99"],
    host_completed: ["rate==1"],
    join_duration: ["p(95)<1000"],
    answer_ack_duration: ["p(95)<500"],
    question_delivery: ["p(95)<1000"],
    http_req_failed: ["rate<0.01"],
  },
};

const JSON_HEADERS = { headers: { "Content-Type": "application/json" } };

function post(path, body) {
  return http.post(`${BASE_URL}${path}`, JSON.stringify(body), JSON_HEADERS);
}

export function setup() {
  const email = `loadtest-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  const registered = post("/api/auth/register", {
    email,
    password: "loadtest-password",
    displayName: "Load Test",
  });
  if (!check(registered, { "register 201": (r) => r.status === 201 })) {
    fail(`inscription impossible : ${registered.status} ${registered.body}`);
  }
  const cookie = `epiquiz_session=${registered.cookies.epiquiz_session[0].value}`;

  const quiz = post("/api/quizzes", { title: `Charge ${email}`, description: "Quiz de test de charge" });
  if (!check(quiz, { "quiz 201": (r) => r.status === 201 })) {
    fail(`création du quiz impossible : ${quiz.status} ${quiz.body}`);
  }
  const quizId = quiz.json("quiz.id");

  for (let index = 1; index <= QUESTIONS; index += 1) {
    const question = post(`/api/quizzes/${quizId}/questions`, {
      type: "single",
      text: `Question ${index}`,
      durationS: 30,
      points: 1000,
      options: [
        { text: "A", isCorrect: true },
        { text: "B", isCorrect: false },
        { text: "C", isCorrect: false },
        { text: "D", isCorrect: false },
      ],
    });
    if (!check(question, { "question 201": (r) => r.status === 201 })) {
      fail(`création de la question ${index} impossible : ${question.status} ${question.body}`);
    }
  }

  const game = post("/api/games", { quizId });
  if (!check(game, { "game 201": (r) => r.status === 201 })) {
    fail(`création de la partie impossible : ${game.status} ${game.body}`);
  }
  return { cookie, gameId: game.json("game.id"), pin: game.json("game.pin") };
}

export function host(data) {
  let started = false;
  let finished = false;
  let questionStartedAt = 0;
  let skipTimer;
  let lobbyTimer;
  let limitTimer;
  let client;

  function startGame() {
    if (started) {
      return;
    }
    started = true;
    clearTimeout(lobbyTimer);
    client.emit("host:start", {}, (res) => {
      check(res, { "host:start ok": (r) => r.ok });
    });
  }

  function next(delayMs) {
    setTimeout(() => client.emit("host:next", {}), delayMs);
  }

  function watchLobby(count) {
    if (count >= PLAYERS) {
      setTimeout(startGame, STEP_PAUSE_MS);
    }
  }

  client = connectGame(BASE_URL, { role: "host" }, data.cookie, {
    onConnect() {
      client.emit("host:open", { gameId: data.gameId }, (res) => {
        if (!check(res, { "host:open ok": (r) => r.ok })) {
          client.close();
          return;
        }
        watchLobby(res.lobby.count);
      });
      lobbyTimer = setTimeout(() => {
        client.emit("host:start", {}, (res) => {
          started = true;
          check(res, { "host:start after lobby timeout": (r) => r.ok });
        });
      }, LOBBY_TIMEOUT_S * 1000);
    },
    onConnectError(message) {
      check(null, { [`host connect (${message})`]: () => false });
      client.close();
    },
    onEvent(event, payload) {
      if (event === "lobby:update") {
        watchLobby(payload.count);
      } else if (event === "question:start") {
        questionStartedAt = Date.now();
        skipTimer = setTimeout(() => client.emit("host:skip", {}), ANSWER_WINDOW_S * 1000);
      } else if (event === "question:reveal") {
        clearTimeout(skipTimer);
        questionRound.add(Date.now() - questionStartedAt);
        next(STEP_PAUSE_MS);
      } else if (event === "leaderboard:top") {
        next(STEP_PAUSE_MS);
      } else if (event === "game:finished") {
        finished = true;
        check(payload, { "ranking complete": (p) => p.ranking.length > 0 });
        client.close();
      }
    },
    onClose() {
      clearTimeout(skipTimer);
      clearTimeout(lobbyTimer);
      clearTimeout(limitTimer);
      hostCompleted.add(finished);
    },
  });

  limitTimer = setTimeout(() => client.close(), MAX_DURATION_S * 1000);
}

export function player(data) {
  const joinDelayMs = Math.random() * JOIN_SPREAD_S * 1000;
  const nickname = `Joueur ${__VU}`;
  let finished = false;
  let limitTimer;
  let client;

  function answer(question) {
    const thinkMs = THINK_MIN_MS + Math.random() * (THINK_MAX_MS - THINK_MIN_MS);
    setTimeout(() => {
      const choice = [Math.floor(Math.random() * question.options.length)];
      const sentAt = Date.now();
      client.emit("answer:submit", { questionId: question.questionId, choice }, (res) => {
        answerAckDuration.add(Date.now() - sentAt);
        if (check(res, { "answer accepted": (r) => r.ok })) {
          answersAccepted.add(1);
        }
      });
    }, thinkMs);
  }

  setTimeout(() => {
    const pin = http.get(`${BASE_URL}/api/games/pin/${data.pin}`);
    check(pin, { "pin 200": (r) => r.status === 200 });

    client = connectGame(BASE_URL, { role: "player" }, null, {
      onConnect() {
        const sentAt = Date.now();
        client.emit("player:join", { pin: data.pin, nickname }, (res) => {
          joinDuration.add(Date.now() - sentAt);
          if (!check(res, { "player:join ok": (r) => r.ok })) {
            client.close();
          }
        });
      },
      onConnectError(message) {
        check(null, { [`player connect (${message})`]: () => false });
        client.close();
      },
      onEvent(event, payload) {
        if (event === "question:start") {
          questionDelivery.add(Math.max(Date.now() - payload.serverTime, 0));
          answer(payload);
        } else if (event === "answer:result") {
          resultsReceived.add(1);
        } else if (event === "game:finished") {
          finished = true;
          client.close();
        } else if (event === "player:kicked") {
          client.close();
        }
      },
      onClose() {
        clearTimeout(limitTimer);
        playerCompleted.add(finished);
      },
    });

    limitTimer = setTimeout(() => client.close(), MAX_DURATION_S * 1000);
  }, joinDelayMs);
}
