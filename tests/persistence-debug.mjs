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
  console.log("boards keys:", data.state?.boards && Object.keys(data.state.boards).length);
  ws.close();
});
ws.addEventListener("error", () => { clearTimeout(timer); console.error("WebSocket error"); process.exit(1); });

// Diagnostic run trigger.
