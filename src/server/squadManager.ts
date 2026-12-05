import { isValidMapId, MAP_LIST } from '../shared/mapData.ts';
import {
  sanitizeSquadCode,
  SQUAD_MAX_MEMBERS,
  squadRoomCodeFor,
} from '../shared/squadUtils.ts';
import type { MapId, ServerMessage, SquadLobbyState } from '../shared/types.ts';

export interface SquadClientSink {
  send(msg: ServerMessage): void;
}

interface InternalSquadMember {
  id: string;
  name: string;
  ready: boolean;
  isLeader: boolean;
  colorIndex: number;
  sink: SquadClientSink;
}

interface InternalSquad {
  squadCode: string;
  roomCode: string;
  mapId: MapId;
  members: InternalSquadMember[];
}

export class SquadManager {
  private squads = new Map<string, InternalSquad>();
  private memberToSquad = new Map<string, string>();

  public joinSquad(
    clientId: string,
    rawSquadCode: string,
    rawName: string,
    mapId: MapId,
    rawRoomCode: string,
    sink: SquadClientSink,
  ): SquadLobbyState | null {
    const code = sanitizeSquadCode(rawSquadCode);
    if (!code) {
      sink.send({ type: 'squad:error', message: 'Enter a valid squad code (letters & numbers).' });
      return null;
    }

    const cleanName = (rawName || 'OPERATIVE').trim().slice(0, 16).toUpperCase() || 'OPERATIVE';
    const safeMap: MapId = isValidMapId(mapId) ? mapId : 'erangel';
    const defaultRoom = squadRoomCodeFor(code);
    const cleanRoom =
      (rawRoomCode || defaultRoom)
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 12) || defaultRoom;

    const existingCode = this.memberToSquad.get(clientId);
    if (existingCode && existingCode !== code) {
      this.leaveSquad(clientId);
    }

    let squad = this.squads.get(code);
    if (!squad) {
      squad = {
        squadCode: code,
        roomCode: cleanRoom,
        mapId: safeMap,
        members: [],
      };
      this.squads.set(code, squad);
    }

    const already = squad.members.find((m) => m.id === clientId);
    if (already) {
      already.name = cleanName;
      already.sink = sink;
    } else {
      if (squad.members.length >= SQUAD_MAX_MEMBERS) {
        sink.send({
          type: 'squad:error',
          message: `Squad ${code} is full (${SQUAD_MAX_MEMBERS}/${SQUAD_MAX_MEMBERS} players).`,
        });
        return null;
      }

      const usedColors = new Set(squad.members.map((m) => m.colorIndex));
      let colorIndex = 0;
      while (usedColors.has(colorIndex) && colorIndex < SQUAD_MAX_MEMBERS - 1) {
        colorIndex++;
      }

      squad.members.push({
        id: clientId,
        name: cleanName,
        ready: squad.members.length === 0,
        isLeader: squad.members.length === 0,
        colorIndex,
        sink,
      });
      this.memberToSquad.set(clientId, code);
    }

    this.broadcastState(squad);
    return this.serialize(squad);
  }

  public updateSquadSettings(
    clientId: string,
    mapId: MapId,
    rawRoomCode: string,
    rawName?: string,
  ): void {
    const code = this.memberToSquad.get(clientId);
    if (!code) return;
    const squad = this.squads.get(code);
    if (!squad) return;

    const member = squad.members.find((m) => m.id === clientId);
    if (!member) return;

    let changed = false;

    if (typeof rawName === 'string') {
      const cleanName = rawName.trim().slice(0, 16).toUpperCase() || 'OPERATIVE';
      if (member.name !== cleanName) {
        member.name = cleanName;
        changed = true;
      }
    }

    if (member.isLeader) {
      if (isValidMapId(mapId) && squad.mapId !== mapId) {
        squad.mapId = mapId;
        changed = true;
      }
      const cleanRoom = rawRoomCode
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 12);
      if (cleanRoom && squad.roomCode !== cleanRoom) {
        squad.roomCode = cleanRoom;
        changed = true;
      }
    }

    if (changed) {
      this.broadcastState(squad);
    }
  }

  public setReady(clientId: string, ready: boolean): void {
    const code = this.memberToSquad.get(clientId);
    if (!code) return;
    const squad = this.squads.get(code);
    if (!squad) return;

    const member = squad.members.find((m) => m.id === clientId);
    if (!member) return;
    member.ready = Boolean(ready);
    this.broadcastState(squad);
  }

  public launchSquad(clientId: string, mapId: MapId, rawRoomCode: string): void {
    const code = this.memberToSquad.get(clientId);
    if (!code) return;
    const squad = this.squads.get(code);
    if (!squad) return;

    if (isValidMapId(mapId)) {
      squad.mapId = mapId;
    }
    const cleanRoom = rawRoomCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 12);
    if (cleanRoom) {
      squad.roomCode = cleanRoom;
    }

    const msg: ServerMessage = {
      type: 'squad:launch',
      squadCode: squad.squadCode,
      roomCode: squad.roomCode,
      mapId: squad.mapId,
    };
    for (const m of squad.members) {
      m.sink.send(msg);
    }
  }

  public leaveSquad(clientId: string): void {
    const code = this.memberToSquad.get(clientId);
    if (!code) return;
    this.memberToSquad.delete(clientId);

    const squad = this.squads.get(code);
    if (!squad) return;

    const idx = squad.members.findIndex((m) => m.id === clientId);
    if (idx === -1) return;
    const wasLeader = squad.members[idx].isLeader;
    squad.members.splice(idx, 1);

    if (squad.members.length === 0) {
      this.squads.delete(code);
      return;
    }

    if (wasLeader) {
      squad.members[0].isLeader = true;
      squad.members[0].ready = true;
    }

    this.broadcastState(squad);
  }

  public getSquadSummary(rawCode: string): SquadLobbyState | null {
    const code = sanitizeSquadCode(rawCode);
    const squad = this.squads.get(code);
    return squad ? this.serialize(squad) : null;
  }

  public getDefaultRoomForMap(mapId: MapId): string {
    return MAP_LIST.find((m) => m.id === mapId)?.defaultRoom ?? 'ERANGEL-1';
  }

  private serialize(squad: InternalSquad): SquadLobbyState {
    return {
      squadCode: squad.squadCode,
      roomCode: squad.roomCode,
      mapId: squad.mapId,
      maxMembers: SQUAD_MAX_MEMBERS,
      members: squad.members.map((m) => ({
        id: m.id,
        name: m.name,
        ready: m.ready,
        isLeader: m.isLeader,
        colorIndex: m.colorIndex,
      })),
    };
  }

  private broadcastState(squad: InternalSquad): void {
    const state = this.serialize(squad);
    for (const m of squad.members) {
      m.sink.send({ type: 'squad:state', squad: state });
    }
  }
}
