import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const html = await readFile(join(here, "../candidate/index.html"));
const server = createServer((req, res) => {
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  } else {
    res.writeHead(404);
    res.end("Not found");
  }
});
await new Promise(resolve => server.listen(4173, "127.0.0.1", resolve));

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const errors = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const makePage = async nick => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(nick + ": " + (error.stack || error.message)));
  page.on("console", message => { if (message.type() === "error") errors.push(nick + " console: " + message.text()); });
  await page.goto("http://127.0.0.1:4173/", { waitUntil: "load", timeout: 120000 });
  await page.waitForSelector("#mp-btn", { timeout: 20000 });
  await page.click("#mp-btn");
  await page.waitForSelector("#mpcreate");
  await page.locator("#mpnick").fill(nick);
  return { context, page };
};

try {
  const a = await makePage("BotA");
  await a.page.click("#mpcreate");
  await a.page.waitForSelector("#mpbig", { timeout: 15000 });
  await a.page.click("#mpeye");
  const code = (await a.page.locator("#mpbig").textContent()).trim();
  if (!/^[A-Z0-9]{5}$/.test(code)) throw new Error("Código de sala inválido: " + code);

  const b = await makePage("BotB");
  await b.page.locator("#mpcode").fill(code);
  await b.page.click("#mpjoin");
  await b.page.waitForFunction(() => document.querySelector("#mpcnt")?.textContent.includes("2 jugadores"), null, { timeout: 15000 });
  await a.page.waitForFunction(() => document.querySelector("#mpcnt")?.textContent.includes("2 jugadores"), null, { timeout: 15000 });
  const lobbyCounts = await Promise.all([a.page, b.page].map(p => p.locator("#mppl .pc").count()));
  if (lobbyCounts.some(n => n !== 2)) throw new Error("La sala no muestra dos jugadores: " + lobbyCounts.join(","));

  // Both players create characters and enter the actual game from the room lobby.
  for (const p of [a.page, b.page]) {
    await p.click("#mpnew");
    await p.waitForSelector("#czok", { timeout: 10000 });
    await p.click("#czok");
    await p.waitForSelector("#iskip", { timeout: 10000 });
    await p.click("#iskip");
    await p.waitForFunction(() =>
      document.querySelector("#ui")?.style.display !== "none" &&
      document.querySelector("#title")?.style.display === "none"
    , null, { timeout: 20000 });
  }

  for (const p of [a.page, b.page]) {
    await p.waitForFunction(() =>
      MP.inGame && MP.room?.connected() && mpOthers().length === 1 &&
      Object.keys(MP.vis).length >= 1
    , null, { timeout: 15000 });
  }

  // The host's world clock is authoritative and must update the other player.
  const aIsHost = await a.page.evaluate(() => mpIsHost());
  const hostPage = aIsHost ? a.page : b.page;
  const guestPage = aIsHost ? b.page : a.page;
  const beforeDay = await guestPage.evaluate(() => Number(S.day));
  await hostPage.evaluate(() => { S.day = Number(S.day || 1) + 1; mpPublishWorld(S); });
  await guestPage.waitForFunction(day => Number(S.day) === day + 1, beforeDay, { timeout: 15000 });

  const state = await Promise.all([a.page, b.page].map(p => p.evaluate(() => ({
    inGame: MP.inGame,
    connected: MP.room?.connected(),
    otherPlayers: mpOthers().length,
    visiblePlayers: Object.keys(MP.vis).length,
    hasSharedState: !!MP.sharedState,
    revision: MP.sharedRev,
    day: S.day
  }))));
  if (state.some(s => !s.inGame || !s.connected || s.otherPlayers !== 1 || s.visiblePlayers < 1)) {
    throw new Error("Los dos jugadores no se ven dentro del juego: " + JSON.stringify(state));
  }

  // Real chat UI: T opens the chat and the other player receives the message.
  await a.page.keyboard.press("t");
  await a.page.waitForSelector("#mpchat", { state: "visible" });
  await a.page.locator("#mpmsg").fill("Hola desde BotA");
  await a.page.click("#mpsend");
  await b.page.waitForFunction(() => document.querySelector("#mplog")?.textContent.includes("BotA: Hola desde BotA"), null, { timeout: 10000 });

  // Real gesture UI: the second player receives the gesture in presence.
  await a.page.keyboard.press("t");
  await a.page.waitForSelector("#mpchat", { state: "visible" });
  await a.page.locator('[data-e="👋"]').click();
  await b.page.waitForFunction(() => Object.values(MP.emo).some(e => e?.k === "👋"), null, { timeout: 10000 });

  // Simulate everyone leaving. A third player must be able to recover the saved room alone.
  const expectedDay = beforeDay + 1;
  await a.context.close();
  await b.context.close();
  await sleep(1200);

  const c = await makePage("BotC");
  await c.page.locator("#mpcode").fill(code);
  await c.page.click("#mpjoin");
  await c.page.waitForSelector("#mpnew", { timeout: 12000 });
  await c.page.waitForFunction(() => MP.room?.hasSavedState?.() && !!MP.sharedState, null, { timeout: 10000 });
  const restoredLobby = await c.page.evaluate(() => ({
    players: document.querySelectorAll("#mppl .pc").length,
    hasSavedState: MP.room.hasSavedState(),
    revision: MP.sharedRev,
    savedDay: MP.sharedState?.day
  }));
  if (restoredLobby.players !== 1 || !restoredLobby.hasSavedState || restoredLobby.savedDay !== expectedDay) {
    throw new Error("La sala vacía no recuperó su partida: " + JSON.stringify(restoredLobby));
  }
  await c.page.click("#mpnew");
  await c.page.waitForSelector("#czok", { timeout: 10000 });
  await c.page.click("#czok");
  await c.page.waitForSelector("#iskip", { timeout: 10000 });
  await c.page.click("#iskip");
  await c.page.waitForFunction(() =>
    MP.inGame && Number(S.day) === expectedDay &&
    document.querySelector("#ui")?.style.display !== "none"
  , null, { timeout: 20000 });
  const reconnectGameplay = await c.page.evaluate(() => ({ inGame: MP.inGame, day: S.day, revision: MP.sharedRev }));
  await c.context.close();

  if (errors.length) throw new Error("Errores JavaScript del navegador: " + errors.join(" | "));
  console.log(JSON.stringify({
    result: "PASS",
    roomCode: code,
    lobbyPlayers: lobbyCounts,
    gameplay: state,
    chat: "BotB recibió el mensaje de BotA",
    gesture: "BotB recibió el gesto de BotA",
    reconnect: restoredLobby,
    reconnectGameplay,
    browserErrors: errors.length
  }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ result: "FAIL", error: String(error), browserErrors: errors }, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
