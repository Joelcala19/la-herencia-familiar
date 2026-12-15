import { Client } from "colyseus.js";
const endpoint=process.env.COLYSEUS_URL||"ws://127.0.0.1:2567";
const count=Math.min(20,Math.max(1,Number(process.env.BOT_COUNT||8)));
const client=new Client(endpoint);
const rooms:any[]=[];
try {
  const joined=await Promise.all(Array.from({length:count},(_,i)=>client.joinOrCreate("village",{name:"Bot "+(i+1)})));
  rooms.push(...joined);
  const roomIds=new Set(rooms.map(r=>r.id));
  if(roomIds.size!==1) throw new Error("Los bots no han entrado en la misma sala");
  await new Promise(r=>setTimeout(r,1500));
  for(let i=0;i<rooms.length;i++) rooms[i].send("move",{dx:i%2?1:-1,dy:i%3?0:1});
  await new Promise(r=>setTimeout(r,1000));
  const counts=rooms.map(r=>r.state.players.size);
  if(counts.some(n=>n!==count)) throw new Error("Estado de jugadores incorrecto: "+counts.join(","));
  console.log("PRUEBA SUPERADA",JSON.stringify({bots:count,room:rooms[0].id,players:counts[0],movementMessages:count}));
} catch(e) { console.error("PRUEBA FALLIDA",e);process.exitCode=1; }
finally { await Promise.all(rooms.map(r=>r.leave())); }
