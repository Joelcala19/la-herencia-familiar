const BASE = "wss://tahona-multiplayer-production.up.railway.app/ws";
const room = "CI" + Math.random().toString(36).slice(2, 12).toUpperCase();
const clients = [];

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const fail = message => { throw new Error(message); };

function connect(nick, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const url = new URL(BASE);
    url.searchParams.set("room", room);
    url.searchParams.set("nick", nick);
    const ws = new WebSocket(url);
    const messages = [];
    const localState = { boards: {} };
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { ws.close(); } catch {}
      reject(new Error("Timeout esperando welcome para " + nick));
    }, timeoutMs);

    ws.addEventListener("message", event => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      messages.push(data);
      if (data.t === "welcome") {
        localState.boards = structuredClone(data.state?.boards || {});
      }
      if (data.t === "state" || data.t === "state:ack") {
        if (data.state?.boards) localState.boards = structuredClone(data.state.boards);
        ws.send(JSON.stringify({ t: "state:seen", revision: data.revision || 0 }));
      }
      if (data.t === "welcome" && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ws, nick, id: data.id, messages, welcome: data, localState });
      }
    });
    ws.addEventListener("error", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error("Error WebSocket al conectar " + nick));
      }
    });
    ws.addEventListener("close", event => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error("Cierre antes de welcome: " + event.code + " " + event.reason));
      }
    });
  });
}

async function waitFor(predicate, description, timeoutMs = 12000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await sleep(50);
  }
  fail("Timeout: " + description);
}

try {
  // 20 conexiones reales y comprobación del límite.
  const opened = await Promise.all(
    Array.from({ length: 20 }, (_, i) => connect("Bot" + String(i + 1).padStart(2, "0")))
  );
  clients.push(...opened);
  if (opened.length !== 20 || opened.some(c => c.welcome.maxPlayers !== 20)) {
    fail("La sala no confirmó el límite de 20 jugadores.");
  }

  // Presencia: el movimiento/ubicación de un jugador debe llegar a los demás.
  opened[0].ws.send(JSON.stringify({
    t: "presence",
    data: { n: "Bot01", m: "home", x: 123, y: 456, d: 2 }
  }));
  await waitFor(
    () => opened.slice(1).every(c => c.messages.some(m =>
      m.t === "presence" && m.peer === opened[0].id &&
      m.presence?.x === 123 && m.presence?.y === 456
    )),
    "presencia/movimiento recibido por los otros 19 jugadores"
  );

  // Mensaje de chat/evento: todos los demás jugadores deben recibirlo.
  const nonce = "chat-" + room;
  opened[0].ws.send(JSON.stringify({ t: "emit", topic: "audit:chat", data: { nonce } }));
  await waitFor(
    () => opened.slice(1).every(c => c.messages.some(m =>
      m.t === "emit" && m.topic === "audit:chat" && m.data?.nonce === nonce
    )),
    "evento recibido por los otros 19 jugadores"
  );

  // 20 cambios simultáneos independientes en el estado compartido.
  opened.forEach((c, i) => {
    const key = "ci_" + i;
    const fullBoards = { ...c.localState.boards, [key]: { owner: i, marker: room + "_" + i } };
    c.localState.boards = fullBoards;
    c.ws.send(JSON.stringify({
      t: "state:set",
      state: { boards: fullBoards }
    }));
  });
  await waitFor(
    () => opened.every(c => c.messages.some(m => m.t === "state:ack")),
    "20 confirmaciones de escritura del estado"
  );
  const finalAck = opened.flatMap(c => c.messages)
    .filter(m => m.t === "state:ack" && m.state?.boards)
    .sort((a, b) => (b.revision || 0) - (a.revision || 0))[0];
  if (!finalAck || Array.from({ length: 20 }, (_, i) =>
      finalAck.state.boards["ci_" + i]?.marker === room + "_" + i
    ).some(ok => !ok)) {
    fail("No se conservaron los 20 cambios simultáneos.");
  }

  // El jugador 21 debe ser rechazado.
  let rejected21 = false;
  try {
    const extra = await connect("Bot21", 4000);
    clients.push(extra);
  } catch {
    rejected21 = true;
  }
  if (!rejected21) fail("El servidor aceptó un jugador número 21.");

  // Cerrar los 20 y volver a entrar: el estado debe recuperarse desde PostgreSQL.
  for (const c of clients) { try { c.ws.close(); } catch {} }
  clients.length = 0;
  await sleep(800);
  const reconnect = await connect("Persistencia");
  clients.push(reconnect);
  const restored = reconnect.welcome.state?.boards;
  if (!restored || Array.from({ length: 20 }, (_, i) =>
      restored["ci_" + i]?.marker === room + "_" + i
    ).some(ok => !ok)) {
    fail("La sala no recuperó los 20 cambios guardados en PostgreSQL.");
  }

  console.log(JSON.stringify({
    result: "PASS",
    room,
    connected: 20,
    maxPlayers: 20,
    presence: "20/20",
    broadcast: "20/20",
    simultaneousStateChanges: "20/20",
    player21Rejected: true,
    persistenceAfterReconnect: "20/20",
    finalRevision: finalAck.revision
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ result: "FAIL", room, error: String(error) }, null, 2));
  process.exitCode = 1;
} finally {
  for (const c of clients) { try { c.ws.close(); } catch {} }
}
