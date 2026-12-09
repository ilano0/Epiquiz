import { WebSocket } from "k6/websockets";

const NAMESPACE = "/game";
const PACKET = /^(\d)\/game,?(\d*)([\s\S]*)$/;

export function connectGame(baseUrl, auth, cookie, handlers) {
  const url = `${baseUrl.replace(/^http/, "ws")}/socket.io/?EIO=4&transport=websocket`;
  const params = cookie ? { headers: { Cookie: cookie } } : {};
  const socket = new WebSocket(url, null, params);
  const acks = new Map();
  let nextId = 1;

  const client = {
    emit(event, payload, callback) {
      const id = nextId++;
      if (callback) {
        acks.set(id, callback);
      }
      socket.send(`42${NAMESPACE},${id}${JSON.stringify([event, payload])}`);
    },
    close() {
      socket.close();
    },
  };

  socket.onmessage = (message) => {
    const data = String(message.data);
    if (data[0] === "0") {
      socket.send(`40${NAMESPACE},${JSON.stringify(auth)}`);
      return;
    }
    if (data[0] === "2") {
      socket.send("3");
      return;
    }
    if (data[0] !== "4") {
      return;
    }
    const match = PACKET.exec(data.slice(1));
    if (!match) {
      return;
    }
    const [, type, id, body] = match;
    if (type === "0") {
      handlers.onConnect?.();
    } else if (type === "2") {
      const [event, payload] = JSON.parse(body);
      handlers.onEvent?.(event, payload);
    } else if (type === "3") {
      const callback = acks.get(Number(id));
      acks.delete(Number(id));
      callback?.(JSON.parse(body)[0]);
    } else if (type === "4") {
      handlers.onConnectError?.(JSON.parse(body).message);
    }
  };

  socket.onerror = (event) => {
    handlers.onError?.(event.error);
  };

  socket.onclose = () => {
    handlers.onClose?.();
  };

  return client;
}
