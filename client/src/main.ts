import Phaser from "phaser";
import { Client, Room } from "colyseus.js";

type PlayerState = { x: number; y: number; name: string; color: string };
type SharedState = { players: any };

const SERVER_URL = import.meta.env.VITE_COLYSEUS_URL || "ws://localhost:2567";
class BakeryScene extends Phaser.Scene {
  private client = new Client(SERVER_URL);
  private room: Room<SharedState> | null = null;
  private sprites = new Map<string, Phaser.GameObjects.Container>();
  private status!: Phaser.GameObjects.Text;
  private info!: Phaser.GameObjects.Text;
  private controls!: Phaser.GameObjects.Text;
  private playerName = "Panadero";
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private lastMoveAt = 0;
  constructor() { super("Bakery"); }
  create() {
    const { width, height } = this.scale;
    this.cameras.main.setBackgroundColor("#9acb83");
    const g = this.add.graphics();
    g.fillStyle(0x75ad68).fillRect(0, 0, 1600, 1000);
    g.fillStyle(0x8bc477);
    for (let x=0;x<1600;x+=64) for(let y=0;y<1000;y+=64) g.fillCircle(x+((y/64)%2)*20,y+20,2);
    g.fillStyle(0xb77b4c).fillRoundedRect(640, 310, 300, 210, 14);
    g.fillStyle(0x70462f).fillRect(690, 365, 200, 125);
    g.fillStyle(0xe9c27a).fillTriangle(620,320,790,210,960,320);
    this.add.text(790, 275, "PANADERÍA", {fontFamily:"monospace",fontSize:"22px",color:"#fff4d6",fontStyle:"bold"}).setOrigin(.5);
    this.add.text(width/2, 28, "LA HERENCIA FAMILIAR", {fontFamily:"monospace",fontSize:"25px",color:"#fff4d6",stroke:"#493322",strokeThickness:6}).setOrigin(.5);
    this.status=this.add.text(20, height-28, "Desconectado", {fontFamily:"monospace",fontSize:"14px",color:"#ffffff"}).setScrollFactor(0);
    this.info=this.add.text(width/2, height/2+150, "Conecta con una sala para entrar al pueblo", {fontFamily:"monospace",fontSize:"16px",color:"#30251b",backgroundColor:"#fff4d6",padding:{x:12,y:8}}).setOrigin(.5);
    this.controls=this.add.text(width-18,height-24,"WASD / FLECHAS para moverte",{fontFamily:"monospace",fontSize:"13px",color:"#fff4d6"}).setOrigin(1,.5).setScrollFactor(0);
    this.keys = this.input.keyboard!.addKeys("W,A,S,D,UP,DOWN,LEFT,RIGHT") as Record<string, Phaser.Input.Keyboard.Key>;
    this.input.keyboard?.on("keydown", (e: KeyboardEvent) => { if(e.key==="Enter" && !this.room) void this.joinRoom(); });
    this.add.text(20,70,"Pulsa ENTRAR para jugar",{fontFamily:"monospace",fontSize:"15px",color:"#30251b"}).setScrollFactor(0);
    this.input.keyboard?.on("keydown", (e: KeyboardEvent) => { if(e.key==="Escape") void this.leaveRoom(); });
    this.scale.on("resize", (size: Phaser.Structs.Size) => { this.status.setY(size.height-28); this.controls.setPosition(size.width-18,size.height-24); });
  }
  async joinRoom() {
    if(this.room) return;
    this.status.setText("Conectando…");
    try {
      this.room = await this.client.joinOrCreate<SharedState>("village", {name:this.playerName});
      const room=this.room;
      this.status.setText("Conectado · sala "+room.id);
      this.cameras.main.setBounds(0,0,1600,1000);
      this.info.setText("¡Bienvenido al pueblo! Muévete con WASD o las flechas.");
      room.state.players.onAdd((p: PlayerState, id: string) => { this.addPlayer(id,p); if(id===room.sessionId) this.cameras.main.startFollow(this.sprites.get(id)!, true, 0.12, 0.12); });
      room.state.players.onRemove((_p: PlayerState,id:string)=>{this.sprites.get(id)?.destroy();this.sprites.delete(id);});
      room.state.players.onChange((p: PlayerState, id: string)=>this.updatePlayer(id,p));
      room.onLeave(()=>{this.room=null;this.status.setText("Desconectado");this.info.setText("Te has desconectado. Pulsa ENTRAR.");});
      room.onError((code,message)=>this.status.setText("Error de sala: "+code+" "+message));
      this.room.send("hello",{name:this.playerName});
    } catch(e) { this.room=null; this.status.setText("No se pudo conectar: "+String(e)); }
  }
  private addPlayer(id:string,p:PlayerState) {
    if(this.sprites.has(id)) return;
    const body=this.add.rectangle(0,0,24,30,Number.parseInt(p.color.replace("#",""),16)).setStrokeStyle(2,0x493322);
    const label=this.add.text(0,-25,p.name,{fontFamily:"monospace",fontSize:"12px",color:"#ffffff",stroke:"#493322",strokeThickness:3}).setOrigin(.5);
    const c=this.add.container(p.x,p.y,[body,label]); this.sprites.set(id,c);
  }
  private updatePlayer(id:string,p:PlayerState) {
    const s=this.sprites.get(id); if(s) {s.setPosition(p.x,p.y); const label=s.getAt(1) as Phaser.GameObjects.Text;label.setText(p.name);}
    else this.addPlayer(id,p);
  }
  update() {
    if(!this.room) return;
    const k=this.keys;
    const dx=(k.D.isDown||k.RIGHT.isDown?1:0)-(k.A.isDown||k.LEFT.isDown?1:0);
    const dy=(k.S.isDown||k.DOWN.isDown?1:0)-(k.W.isDown||k.UP.isDown?1:0);
    const now=this.time.now;
    if((dx||dy) && now-this.lastMoveAt>=50) {this.room.send("move",{dx,dy});this.lastMoveAt=now;}
  }
  async leaveRoom() { if(this.room) {await this.room.leave();this.room=null;} }
}
const game = new Phaser.Game({type:Phaser.AUTO,parent:"game",width:960,height:600,backgroundColor:"#9acb83",scale:{mode:Phaser.Scale.RESIZE,autoCenter:Phaser.Scale.CENTER_BOTH},pixelArt:true,roundPixels:true,scene:[BakeryScene]});
const enter=document.createElement("button"); enter.textContent="ENTRAR EN EL PUEBLO"; Object.assign(enter.style,{position:"fixed",top:"75px",left:"20px",zIndex:"10",padding:"12px 18px",fontFamily:"monospace",fontWeight:"bold",background:"#7a4b2a",color:"#fff4d6",border:"2px solid #fff4d6",borderRadius:"8px",cursor:"pointer"}); enter.onclick=()=>{const scene=game.scene.getScene("Bakery") as BakeryScene; void scene.joinRoom();}; document.body.appendChild(enter);
