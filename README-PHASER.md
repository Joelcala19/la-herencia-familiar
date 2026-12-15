# La herencia familiar — nueva versión Phaser + TypeScript + Colyseus

Esta rama independiente reconstruye el juego sin modificar la versión HTML original.

## Desarrollo
- Node.js 20+
- `npm install`
- `npm run dev:server`
- En otra terminal: `npm run dev`
- `npm run test:bots` (con el servidor ejecutándose)

El servidor limita cada sala a 20 jugadores. La versión inicial sincroniza presencia y movimiento; persistencia, economía, granja y guardado se incorporarán en etapas posteriores, con pruebas antes de publicar.
