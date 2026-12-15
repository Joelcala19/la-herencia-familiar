const room = "CISMSLXTTKEJ";
const url = new URL("wss://tahona-multiplayer-production.up.railway.app/ws");
url.searchParams.set("room", room);
url.searchParams.set("nick", "Debug");
const ws = new WebSocket(url);
const timer = setTimeout(() => { console.error("TIMEOUT"); process.exit(1); }, 10000);
ws.addEventListener("message", event => {
  const data = JSON.parse(event.data);
  if (data.t !== "welcome") return;
  clearTimeout(timer);
  console.log("welcome state typeof:", typeof data.state);
  console.log("welcome state constructor:", data.state?.constructor?.name);
  console.log("welcome revision:", data.revision);
  console.log("welcome state preview:", JSON.stringify(data.state).slice(0, 2500));
  let once = data.state;
  try { once = JSON.parse(once); } catch {}
  let twice = once;
  try { if (typeof twice === "string") twice = JSON.parse(twice); } catch {}
  console.log("after one JSON.parse:", typeof once, once?.constructor?.name);
  console.log("after two JSON.parse:", typeof twice, twice?.constructor?.name);
  console.log("boards keys after parse:", twice?.boards && Object.keys(twice.boards).length);
  ws.close();
});
ws.addEventListener("error", () => { clearTimeout(timer); console.error("WebSocket error"); process.exit(1); });

// Diagnostic run trigger.
