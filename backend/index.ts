import { SQL } from "bun";

const db = new SQL(Bun.env.DATABASE_URL!);
let ready = false;
let lastError: unknown = null;
for (let attempt = 0; attempt < 30; attempt++) {
  try {
    await db`CREATE TABLE IF NOT EXISTS tahona_rooms (
      code TEXT PRIMARY KEY,
      state JSONB,
      revision BIGINT NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`;
    ready = true;
    break;
  } catch (e) {
    lastError = e;
    await new Promise(r => setTimeout(r, 2000));
  }
}
if (!ready) throw new Error("PostgreSQL no está disponible tras 60 segundos: " + String(lastError));

type Client = { id: string; nick: string; presence: Record<string, unknown>; ws: any; baseline: any; baseRevision: number };
type Room = { clients: Map<string, Client>; pending: number; state: any; revision: number; history: Map<number, any>; queue: Promise<void> };
const rooms = new Map<string, Room>();
const MAX_PLAYERS = 20;
const MAX_STATE_BYTES = 850_000;
const clean = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, n);
const send = (ws: any, data: unknown) => { try { ws.send(JSON.stringify(data)); } catch {} };
const broadcast = (room: Room, data: unknown, except?: string) => {
  for (const [id, c] of room.clients) if (id !== except) send(c.ws, data);
};
const clone = (v: any) => v == null ? v : structuredClone(v);
const plain = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
function mergeChanges(base: any, incoming: any, target: any): any {
  if (same(base, incoming)) return clone(target);
  if (plain(incoming)) {
    const baseObject = plain(base) ? base : {};
    const out = plain(target) ? clone(target) : {};
    const keys = new Set([...Object.keys(baseObject), ...Object.keys(incoming)]);
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(incoming, key)) {
        if (Object.prototype.hasOwnProperty.call(baseObject, key)) delete out[key];
      } else if (!Object.prototype.hasOwnProperty.call(baseObject, key)) {
        const value = incoming[key];
        out[key] = plain(value) ? mergeChanges({}, value, out[key]) : clone(value);
      } else {
        out[key] = mergeChanges(baseObject[key], incoming[key], out[key]);
      }
    }
    return out;
  }
  if (Array.isArray(base) && Array.isArray(incoming) && Array.isArray(target) &&
      base.length === incoming.length && incoming.length === target.length) {
    return incoming.map((value, i) => mergeChanges(base[i], value, target[i]));
  }
  return clone(incoming);
}

const WORLD_KEYS = new Set(["day","time","weather","farm","ovens","boards","counters","display","up","animals","apple","gone","till","plans","fur","obras","own","shopOpen","name","$customers","$spawnT"]);
const HOST_KEYS = new Set(["day","time","weather","$customers","$spawnT"]);
function filterWorldState(input: any, isHost: boolean, baseline: any, current: any): any {
  const out: any = {};
  for (const [key, value] of Object.entries(input)) {
    if (WORLD_KEYS.has(key) && (isHost || !HOST_KEYS.has(key))) out[key] = value;
  }
  if (!isHost) for (const key of HOST_KEYS) {
    if (Object.prototype.hasOwnProperty.call(baseline ?? {}, key)) out[key] = baseline[key];
    else if (Object.prototype.hasOwnProperty.call(current ?? {}, key)) out[key] = current[key];
  }
  return out;
}

Bun.serve({
  port: Number(Bun.env.PORT || 3000),
  fetch(req, server) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") console.log("[WS_DIAG] request", JSON.stringify({ upgrade: req.headers.get("upgrade"), connection: req.headers.get("connection"), origin: req.headers.get("origin"), url: url.pathname + url.search }));
    if (url.pathname === "/health") return Response.json({ ok: true, service: "la-tahona-multiplayer", database: ready });
    if (url.pathname === "/ws" && req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const room = clean(url.searchParams.get("room"), 12).toUpperCase();
      const nick = clean(url.searchParams.get("nick"), 12) || "Panadero";
      if (!/^[A-Z0-9]{4,12}$/.test(room)) return new Response("Código de sala no válido", { status: 400 });
      const clients = rooms.get(room) ?? { clients: new Map<string, Client>(), pending: 0, state: undefined, revision: 0, history: new Map<number, any>(), queue: Promise.resolve() };
      if (clients.clients.size + clients.pending >= MAX_PLAYERS) return new Response("La sala está completa (máximo 20)", { status: 409 });
      rooms.set(room, clients);
      clients.pending++;
      const id = crypto.randomUUID();
      if (server.upgrade(req, { data: { room, id, nick } })) return undefined;
      clients.pending = Math.max(0, clients.pending - 1);
      if (!clients.clients.size && !clients.pending) rooms.delete(room);
      return new Response("No se pudo abrir WebSocket", { status: 400 });
    }
    return new Response("La Tahona del Valle · servidor multijugador", { status: 200 });
  },
  websocket: {
    async open(ws) {
      console.log("[WS_DIAG] open", JSON.stringify({ room: ws.data?.room, id: ws.data?.id }));
      const { room: code, id, nick } = ws.data as { room: string; id: string; nick: string };
      const clients = rooms.get(code)!;
      try {
        const rows = await db`SELECT state, revision FROM tahona_rooms WHERE code = ${code}`;
        const saved = rows[0] ?? null;
        let restoredState = saved?.state ?? null;
        for (let depth = 0; depth < 2 && typeof restoredState === "string"; depth++) {
          try { restoredState = JSON.parse(restoredState); } catch { break; }
        }
        if (clients.state === undefined) {
          clients.state = restoredState;
          clients.revision = Number(saved?.revision ?? 0);
          if (clients.state != null) clients.history.set(clients.revision, clone(clients.state));
        }
        const client: Client = { id, nick, presence: { n: nick, m: "lobby" }, ws, baseline: clone(clients.state), baseRevision: clients.revision };
        clients.clients.set(id, client);
        clients.pending = Math.max(0, clients.pending - 1);
      send(ws, { t: "welcome", id, maxPlayers: MAX_PLAYERS, players: [...clients.clients.values()].map(c => ({ peer: c.id, presence: c.presence })), state: clients.state, revision: clients.revision });
      broadcast(clients, { t: "joined", player: { peer: id, presence: client.presence } }, id);
      } catch (error) {
        clients.pending = Math.max(0, clients.pending - 1);
        try { ws.close(1011, "No se pudo cargar la sala"); } catch {}
        if (!clients.clients.size && !clients.pending) rooms.delete(code);
      }
    },
    async message(ws, raw) {
      const d = ws.data as { room: string; id: string; nick: string };
      const clients = rooms.get(d.room);
      const client = clients?.clients.get(d.id);
      if (!clients || !client) return;
      let msg: any;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      if (msg.t === "presence" && msg.data && typeof msg.data === "object") {
        const patch = msg.data as Record<string, unknown>;
        for (const [k, v] of Object.entries(patch)) {
          if (k === "n") client.presence.n = clean(v, 12) || client.nick;
          else if (["m", "x", "y", "d", "l", "c", "e", "k", "s", "o"].includes(k)) client.presence[k] = v;
        }
        broadcast(clients, { t: "presence", peer: d.id, presence: client.presence }, d.id);
      } else if (msg.t === "emit" && typeof msg.topic === "string" && msg.topic.length <= 20) {
        broadcast(clients, { t: "emit", peer: d.id, topic: msg.topic, data: msg.data }, d.id);
      } else if (msg.t === "state:set" && msg.state && typeof msg.state === "object") {
        const body = JSON.stringify(msg.state);
        if (Buffer.byteLength(body, "utf8") > MAX_STATE_BYTES) return send(ws, { t: "error", code: "state_too_large" });
        const task = async () => {
          const base = client.baseline ?? {};
          const current = clients.state ?? {};
          const hostId = [...clients.clients.keys()].sort()[0];
          const incoming = filterWorldState(msg.state, d.id === hostId, base, current);
          const merged = mergeChanges(base, incoming, current);
          const mergedBody = JSON.stringify(merged);
          if (Buffer.byteLength(mergedBody, "utf8") > MAX_STATE_BYTES) { send(ws, { t: "error", code: "state_too_large" }); return; }
          const rows = await db`
            INSERT INTO tahona_rooms (code, state, revision, updated_at)
            VALUES (${d.room}, ${mergedBody}::jsonb, 1, NOW())
            ON CONFLICT (code) DO UPDATE SET state = EXCLUDED.state, revision = tahona_rooms.revision + 1, updated_at = NOW()
            RETURNING revision
          `;
          clients.state = merged;
          const revision = Number(rows[0].revision);
          clients.revision = revision;
          clients.history.set(revision, clone(merged));
          while (clients.history.size > 100) clients.history.delete(clients.history.keys().next().value!);
          broadcast(clients, { t: "state", state: merged, revision, from: d.id }, d.id);
          send(ws, { t: "state:ack", state: merged, revision });
        };
        clients.queue = clients.queue.then(task).catch(error => { send(ws, { t: "error", code: "state_write_failed", message: String(error).slice(0, 180) }); });
      } else if (msg.t === "state:seen" && Number.isSafeInteger(msg.revision)) {
        const revision = Number(msg.revision);
        const snapshot = clients.history.get(revision);
        if (snapshot !== undefined && revision >= client.baseRevision) {
          client.baseline = clone(snapshot);
          client.baseRevision = revision;
        }
      } else if (msg.t === "ping") send(ws, { t: "pong", at: Date.now() });
    },
    close(ws) {
      console.log("[WS_DIAG] close", JSON.stringify({ room: ws.data?.room, id: ws.data?.id }));
      const d = ws.data as { room: string; id: string };
      const clients = rooms.get(d.room);
      if (!clients) return;
      clients.clients.delete(d.id);
      broadcast(clients, { t: "left", peer: d.id });
      if (!clients.clients.size && !clients.pending) rooms.delete(d.room);
    }
  }
});
