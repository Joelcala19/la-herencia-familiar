import { Server, Room } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { Schema, MapSchema, type } from "@colyseus/schema";
import { createServer } from "http";

class Player extends Schema {
  @type("string") name = "Panadero";
  @type("string") color = "#d99b58";
  @type("number") x = 800;
  @type("number") y = 600;
}
class VillageState extends Schema {
  @type({ map: Player }) players = new MapSchema<Player>();
}
class VillageRoom extends Room<VillageState> {
  maxClients = 20;
  onCreate() {
    this.setState(new VillageState());
    this.onMessage("hello",(client,payload:{name?:string})=>{const p=this.state.players.get(client.sessionId);if(p&&typeof payload?.name==="string")p.name=payload.name.slice(0,18);});
    this.onMessage("move",(client,payload:{dx?:number;dy?:number})=>{
      const p=this.state.players.get(client.sessionId); if(!p)return;
      const dx=Math.max(-1,Math.min(1,Number(payload?.dx)||0)); const dy=Math.max(-1,Math.min(1,Number(payload?.dy)||0));
      const len=Math.hypot(dx,dy)||1; p.x=Math.max(40,Math.min(1560,p.x+dx/len*4));p.y=Math.max(40,Math.min(960,p.y+dy/len*4));
    });
  }
  onJoin(client:any,options:{name?:string}) {
    const p=new Player();p.name=(typeof options?.name==="string"?options.name:"Panadero").slice(0,18);
    p.color=["#d99b58","#83b6d9","#d98282","#9c83d9","#80bd83"][this.clients.length%5];
    p.x=760+(this.clients.length%5)*30;p.y=570+Math.floor(this.clients.length/5)*30;
    this.state.players.set(client.sessionId,p);
  }
  onLeave(client:any) { this.state.players.delete(client.sessionId); }
}
const port=Number(process.env.PORT||2567);
const httpServer=createServer((req,res)=>{\n  if(req.url==="/health"){res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify({ok:true,service:"la-herencia-familiar-colyseus"}));return;}\n  res.writeHead(200,{"content-type":"text/plain"});res.end("La herencia familiar · Colyseus");\n});
const gameServer=new Server({transport:new WebSocketTransport({server:httpServer})});
gameServer.define("village",VillageRoom).filterBy(["region"]);
httpServer.listen(port,()=>console.log("Colyseus La herencia familiar listening on "+port));
