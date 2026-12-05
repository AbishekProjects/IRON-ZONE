import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { MatchRoom } from './src/server/matchRoom.ts';
import { SquadManager } from './src/server/squadManager.ts';
import { isValidMapId, MAP_LIST } from './src/shared/mapData.ts';
import type { ClientMessage, MapId, ServerMessage } from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const rooms = new Map<string, MatchRoom>();
const squadManager = new SquadManager();
const DEFAULT_ROOM = 'ERANGEL-1';
const SEEDED_ROOMS = new Set<string>();

function getOrCreateRoom(rawCode: string, requestedMap?: MapId): MatchRoom {
  const code = (rawCode || DEFAULT_ROOM).trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) || DEFAULT_ROOM;
  let room = rooms.get(code);
  if (
    room &&
    room.getHumanCount() === 0 &&
    !SEEDED_ROOMS.has(code) &&
    isValidMapId(requestedMap) &&
    room.mapId !== requestedMap
  ) {
    room = new MatchRoom(code, requestedMap);
    rooms.set(code, room);
  }
  if (!room) {
    const inferredMap: MapId = isValidMapId(requestedMap)
      ? requestedMap
      : code.includes('MIRAMAR')
        ? 'miramar'
        : code.includes('VIKENDI')
          ? 'vikendi'
          : 'erangel';
    room = new MatchRoom(code, inferredMap);
    rooms.set(code, room);
  }
  return room;
}

// Pre-seed one live public room per battleground map
for (const m of MAP_LIST) {
  SEEDED_ROOMS.add(m.defaultRoom);
  getOrCreateRoom(m.defaultRoom, m.id);
}

// Authoritative 20Hz simulation loop across all active rooms
setInterval(() => {
  for (const [code, room] of rooms) {
    if (room.getHumanCount() > 0) {
      room.tick(0.05);
    } else if (!SEEDED_ROOMS.has(code)) {
      rooms.delete(code);
    }
  }
}, 50);

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/rooms', (_req, res) => {
    const list = Array.from(rooms.values()).map((r) => r.getSummaryInfo());
    res.json({ rooms: list });
  });

  app.get('/api/squads/:code', (req, res) => {
    const squad = squadManager.getSquadSummary(req.params.code);
    res.json({ squad });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  let clientSeq = 1;

  wss.on('connection', (ws: WebSocket) => {
    const playerId = `p_${Date.now().toString(36)}_${clientSeq++}`;
    let activeRoom: MatchRoom | null = null;

    const sink = {
      send(msg: ServerMessage) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(msg));
        }
      },
    };

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(String(raw)) as ClientMessage;
        if (!parsed || typeof parsed.type !== 'string') return;

        if (parsed.type === 'squad:join') {
          squadManager.joinSquad(playerId, parsed.squadCode, parsed.name, parsed.mapId, parsed.roomCode, sink);
          return;
        }

        if (parsed.type === 'squad:update') {
          squadManager.updateSquadSettings(playerId, parsed.mapId, parsed.roomCode, parsed.name);
          return;
        }

        if (parsed.type === 'squad:ready') {
          squadManager.setReady(playerId, parsed.ready);
          return;
        }

        if (parsed.type === 'squad:deploy') {
          squadManager.launchSquad(playerId, parsed.mapId, parsed.roomCode);
          return;
        }

        if (parsed.type === 'squad:leave') {
          squadManager.leaveSquad(playerId);
          return;
        }

        if (parsed.type === 'join') {
          if (activeRoom) {
            activeRoom.removeHumanPlayer(playerId);
          }
          activeRoom = getOrCreateRoom(parsed.roomCode, parsed.mapId);
          activeRoom.addHumanPlayer(playerId, parsed.name, sink, parsed.teamId);
          return;
        }

        if (activeRoom) {
          activeRoom.handleClientMessage(playerId, parsed);
        }
      } catch {
        // Ignore malformed packets safely
      }
    });

    ws.on('close', () => {
      squadManager.leaveSquad(playerId);
      if (activeRoom) {
        activeRoom.removeHumanPlayer(playerId);
        activeRoom = null;
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`IRON ZONE server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
