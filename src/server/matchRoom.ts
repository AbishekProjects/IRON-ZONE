import {
  type BallisticProjectile,
  calculateMitigatedDamage,
  checkProjectileHitPlayer,
  computeZoneState,
  createProjectile,
  isOutsideBlueZone,
  stepProjectile,
} from '../shared/ballistics.ts';
import {
  generateInitialLoot,
  getMapData,
  groundHeightAt,
  PLAYABLE_RADIUS,
  resolvePlayerMovement,
  traceWorldObstruction,
} from '../shared/mapData.ts';
import type {
  AirdropState,
  ClientMessage,
  KillFeedEvent,
  LootItem,
  MapId,
  MatchSummary,
  PlayerNetState,
  ServerMessage,
  Vec3,
  WeaponId,
  ZoneState,
} from '../shared/types.ts';
import { WEAPONS } from '../shared/weapons.ts';

export interface ClientSink {
  send(msg: ServerMessage): void;
}

type BotArchetype = 'assault' | 'marksman' | 'skirmisher' | 'warden';

interface ServerPlayer extends PlayerNetState {
  archetype?: BotArchetype;
  sink?: ClientSink;
  joinedAt: number;
  lastFireTime: number;
  longestKill: number;
  eliminatedBy: string;
  aiWaypointX: number;
  aiWaypointZ: number;
  aiNextDecisionAt: number;
  aiBurstRemaining: number;
  aiStrafeDir: number;
  aiAimLockTimer: number;
  zoneDamageAccum: number;
}

const BOT_NAMES = [
  'KESTREL-07',
  'VANGUARD',
  'NOMAD-9',
  'FROSTBYTE',
  'SPECTRE',
  'ROOK-4',
  'JACKAL',
  'STRIKER',
  'WARDEN-2',
  'IRONCLAD',
  'FALCON-X',
  'CIPHER',
];

const TARGET_COMBATANTS = 12;

export class MatchRoom {
  public readonly roomCode: string;
  public readonly mapId: MapId;
  private players = new Map<string, ServerPlayer>();
  private loot = new Map<string, LootItem>();
  private projectiles: BallisticProjectile[] = [];
  private elapsedSec = 0;
  private targetZoneX = 0;
  private targetZoneZ = 0;
  private zone: ZoneState;
  private airdrop: AirdropState | null = null;
  private airdropCount = 0;
  private nextId = 1;
  private matchEnded = false;

  constructor(roomCode: string, mapId: MapId = 'erangel') {
    this.roomCode = roomCode;
    this.mapId = mapId;
    this.zone = computeZoneState(0, 0, 0);
    this.resetMatch();
  }

  public getHumanCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (!p.isBot) count++;
    }
    return count;
  }

  public getAliveCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (p.alive) count++;
    }
    return count;
  }

  public getSummaryInfo() {
    return {
      roomCode: this.roomCode,
      mapId: this.mapId,
      humans: this.getHumanCount(),
      alive: this.getAliveCount(),
      total: this.players.size,
      phase: this.zone.phase,
    };
  }

  public resetMatch(): void {
    // Keep existing human clients connected, rebuild bots/loot/zone
    const existingHumans: Array<{ id: string; name: string; teamId: string | null; sink?: ClientSink }> = [];
    for (const p of this.players.values()) {
      if (!p.isBot) {
        existingHumans.push({ id: p.id, name: p.name, teamId: p.teamId, sink: p.sink });
      }
    }

    this.players.clear();
    this.loot.clear();
    this.projectiles = [];
    this.elapsedSec = 0;
    this.airdrop = null;
    this.airdropCount = 0;
    this.matchEnded = false;

    // Pick deterministic-range safe final circle within center 45m
    const angle = Math.random() * Math.PI * 2;
    const dist = 10 + Math.random() * 28;
    this.targetZoneX = Math.cos(angle) * dist;
    this.targetZoneZ = Math.sin(angle) * dist;
    this.zone = computeZoneState(0, this.targetZoneX, this.targetZoneZ);

    for (const item of generateInitialLoot(this.mapId)) {
      this.loot.set(item.id, item);
    }

    const spawnPoints = getMapData(this.mapId).spawnPoints;
    const teamSpawnAnchor = new Map<string, { x: number; z: number; yaw: number; count: number }>();

    // Re-add existing humans grouped cleanly by squad/team
    existingHumans.forEach((h, idx) => {
      let sx: number;
      let sz: number;
      let syaw: number;

      if (h.teamId && teamSpawnAnchor.has(h.teamId)) {
        const anchor = teamSpawnAnchor.get(h.teamId)!;
        const offsetIdx = anchor.count++;
        const offsetAngle = (offsetIdx * Math.PI * 0.65) + 0.4;
        const resolved = resolvePlayerMovement(
          anchor.x + Math.cos(offsetAngle) * 3.0,
          anchor.z + Math.sin(offsetAngle) * 3.0,
          groundHeightAt(anchor.x, anchor.z, this.mapId),
          0.48,
          this.mapId,
        );
        sx = resolved.x;
        sz = resolved.z;
        syaw = anchor.yaw;
      } else {
        const sp = spawnPoints[idx % spawnPoints.length];
        sx = sp.x;
        sz = sp.z;
        syaw = sp.yaw;
        if (h.teamId) {
          teamSpawnAnchor.set(h.teamId, { x: sx, z: sz, yaw: syaw, count: 1 });
        }
      }

      const y = groundHeightAt(sx, sz, this.mapId);
      const spPlayer = this.createPlayerRecord(h.id, h.name, false, sx, y, sz, syaw, h.sink, h.teamId);
      this.players.set(h.id, spPlayer);
    });

    this.fillBots();

    // Notify re-added humans with fresh welcome payload
    for (const p of this.players.values()) {
      if (!p.isBot && p.sink) {
        this.sendWelcome(p);
      }
    }
  }

  private fillBots(): void {
    const archetypes: BotArchetype[] = ['assault', 'marksman', 'skirmisher', 'warden'];
    const botWeapons: Record<BotArchetype, WeaponId> = {
      assault: 'm416',
      marksman: 'sks',
      skirmisher: 'ump45',
      warden: 'm416',
    };
    const spawnPoints = getMapData(this.mapId).spawnPoints;

    let botIndex = 0;
    // Start bot spawns from index 3 so spawns 0..2 remain open for humans
    while (this.players.size < TARGET_COMBATANTS) {
      const id = `bot_${this.nextId++}`;
      const arch = archetypes[botIndex % archetypes.length];
      const sp = spawnPoints[(3 + botIndex) % spawnPoints.length];
      // Add slight scatter so bots never stack
      const sx = sp.x + ((botIndex % 3) - 1) * 2.5;
      const sz = sp.z + (Math.floor(botIndex / 3) - 1) * 2.5;
      const resolved = resolvePlayerMovement(sx, sz, groundHeightAt(sx, sz, this.mapId), 0.48, this.mapId);
      const y = groundHeightAt(resolved.x, resolved.z, this.mapId);
      const name = BOT_NAMES[botIndex % BOT_NAMES.length];

      const bot = this.createPlayerRecord(id, name, true, resolved.x, y, resolved.z, sp.yaw);
      bot.archetype = arch;
      bot.activeWeapon = botWeapons[arch];
      bot.helmetLevel = arch === 'warden' ? 2 : 1;
      bot.vestLevel = arch === 'assault' ? 2 : 1;
      bot.aiWaypointX = resolved.x;
      bot.aiWaypointZ = resolved.z;
      this.players.set(id, bot);
      botIndex++;
    }
  }

  private createPlayerRecord(
    id: string,
    name: string,
    isBot: boolean,
    x: number,
    y: number,
    z: number,
    yaw: number,
    sink?: ClientSink,
    teamId: string | null = null,
  ): ServerPlayer {
    return {
      id,
      name,
      isBot,
      x,
      y,
      z,
      yaw,
      pitch: 0,
      vx: 0,
      vz: 0,
      hp: 100,
      maxHp: 100,
      alive: true,
      crouching: false,
      sprinting: false,
      ads: false,
      activeWeapon: 'm416',
      helmetLevel: 1,
      vestLevel: 1,
      kills: 0,
      damageDealt: 0,
      koTimer: 0,
      teamId,
      sink,
      joinedAt: this.elapsedSec,
      lastFireTime: -10,
      longestKill: 0,
      eliminatedBy: '',
      aiWaypointX: x,
      aiWaypointZ: z,
      aiNextDecisionAt: 0,
      aiBurstRemaining: 0,
      aiStrafeDir: 1,
      aiAimLockTimer: 0,
      zoneDamageAccum: 0,
    };
  }

  private sanitizeTeamId(rawTeamId?: string | null): string | null {
    if (!rawTeamId) return null;
    const clean = rawTeamId.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 16);
    return clean.length > 0 ? clean : null;
  }

  private isTeammate(a: ServerPlayer, b: ServerPlayer): boolean {
    return Boolean(a.teamId && b.teamId && a.teamId === b.teamId);
  }

  public addHumanPlayer(
    playerId: string,
    rawName: string,
    sink: ClientSink,
    rawTeamId?: string | null,
  ): ServerPlayer {
    const cleanTeamId = this.sanitizeTeamId(rawTeamId);
    const existing = this.players.get(playerId);
    if (existing) {
      existing.sink = sink;
      existing.teamId = cleanTeamId;
      this.sendWelcome(existing);
      return existing;
    }

    if (this.matchEnded || this.getHumanCount() === 0) {
      if (this.getAliveCount() < 4 || this.elapsedSec > 90) {
        this.resetMatch();
      }
    }

    if (this.players.size >= TARGET_COMBATANTS) {
      for (const [id, p] of this.players) {
        if (p.isBot) {
          this.players.delete(id);
          break;
        }
      }
    }

    const cleanName = (rawName || 'OPERATIVE').trim().slice(0, 16).toUpperCase() || 'OPERATIVE';
    const spawnPoints = getMapData(this.mapId).spawnPoints;

    // If joining an active squadmate, spawn cleanly beside them in formation
    const livingTeammates = cleanTeamId
      ? Array.from(this.players.values()).filter((p) => p.alive && p.teamId === cleanTeamId)
      : [];

    let px: number;
    let pz: number;
    let spawnYaw: number;

    if (livingTeammates.length > 0) {
      const anchor = livingTeammates[0];
      const angle = (livingTeammates.length * Math.PI * 0.65) + 0.4;
      px = anchor.x + Math.cos(angle) * 3.0;
      pz = anchor.z + Math.sin(angle) * 3.0;
      spawnYaw = anchor.yaw;
    } else {
      const humanIdx = this.getHumanCount();
      const sp = spawnPoints[humanIdx % 3];
      const jitterX = humanIdx === 0 ? 0 : humanIdx % 2 === 0 ? 2.5 : -2.5;
      px = sp.x + jitterX;
      pz = sp.z;
      spawnYaw = sp.yaw;
    }

    const resolved = resolvePlayerMovement(px, pz, groundHeightAt(px, pz, this.mapId), 0.48, this.mapId);
    const py = groundHeightAt(resolved.x, resolved.z, this.mapId);

    const player = this.createPlayerRecord(
      playerId,
      cleanName,
      false,
      resolved.x,
      py,
      resolved.z,
      spawnYaw,
      sink,
      cleanTeamId,
    );
    this.players.set(playerId, player);
    this.sendWelcome(player);
    return player;
  }

  public removeHumanPlayer(playerId: string): void {
    this.players.delete(playerId);
    if (this.getHumanCount() > 0 && !this.matchEnded) {
      this.fillBots();
    }
  }

  private sendWelcome(player: ServerPlayer): void {
    player.sink?.send({
      type: 'welcome',
      playerId: player.id,
      roomCode: this.roomCode,
      mapId: this.mapId,
      teamId: player.teamId,
      players: this.serializePlayers(),
      loot: Array.from(this.loot.values()),
      zone: this.zone,
      airdrop: this.airdrop,
      humanCount: this.getHumanCount(),
      totalPlayers: this.players.size,
      spawn: { x: player.x, y: player.y, z: player.z, yaw: player.yaw },
    });
  }

  public handleClientMessage(playerId: string, msg: ClientMessage): void {
    const player = this.players.get(playerId);
    if (!player) return;

    if (msg.type === 'redeploy') {
      this.resetMatch();
      return;
    }

    if (!player.alive) return;

    switch (msg.type) {
      case 'input': {
        // Server-side sanity clamp on movement speed & terrain grounding
        const maxStep = 6.5;
        const dx = msg.x - player.x;
        const dz = msg.z - player.z;
        const dist = Math.hypot(dx, dz);
        const clampedX = dist > maxStep ? player.x + (dx / dist) * maxStep : msg.x;
        const clampedZ = dist > maxStep ? player.z + (dz / dist) * maxStep : msg.z;
        const groundY = groundHeightAt(clampedX, clampedZ, this.mapId);
        const resolved = resolvePlayerMovement(clampedX, clampedZ, groundY, 0.48, this.mapId);

        player.x = resolved.x;
        player.z = resolved.z;
        player.y = Math.max(groundHeightAt(resolved.x, resolved.z, this.mapId), msg.y);
        player.yaw = msg.yaw;
        player.pitch = Math.max(-1.45, Math.min(1.45, msg.pitch));
        player.vx = msg.vx;
        player.vz = msg.vz;
        player.crouching = Boolean(msg.crouching);
        player.sprinting = Boolean(msg.sprinting);
        player.ads = Boolean(msg.ads);
        if (WEAPONS[msg.activeWeapon]) {
          player.activeWeapon = msg.activeWeapon;
        }
        break;
      }

      case 'fire': {
        const spec = WEAPONS[msg.weaponId];
        if (!spec) return;
        const minIntervalSec = (spec.fireRateMs / 1000) * 0.78;
        if (this.elapsedSec - player.lastFireTime < minIntervalSec) return;
        player.lastFireTime = this.elapsedSec;
        player.activeWeapon = msg.weaponId;

        // Validate origin is close to shooter's eye/muzzle position
        const eyeY = player.y + (player.crouching ? 1.05 : 1.52);
        const originDist = Math.hypot(
          msg.origin.x - player.x,
          msg.origin.y - eyeY,
          msg.origin.z - player.z,
        );
        const safeOrigin: Vec3 =
          originDist <= 2.4
            ? msg.origin
            : { x: player.x, y: eyeY, z: player.z };

        this.spawnProjectile(
          msg.shotId || `s_${this.nextId++}`,
          player.id,
          msg.weaponId,
          safeOrigin,
          msg.direction,
          msg.zeroingDistance,
        );
        break;
      }

      case 'loot': {
        const item = this.loot.get(msg.lootId);
        if (!item) return;
        const dist = Math.hypot(item.x - player.x, item.z - player.z);
        if (dist > 4.8) return;

        this.loot.delete(msg.lootId);
        if (item.kind === 'helmet' && item.armorLevel && item.armorLevel > player.helmetLevel) {
          player.helmetLevel = item.armorLevel;
        } else if (item.kind === 'vest' && item.armorLevel && item.armorLevel > player.vestLevel) {
          player.vestLevel = item.armorLevel;
        } else if (item.kind === 'weapon' && item.weaponId) {
          player.activeWeapon = item.weaponId;
        }

        if (item.isAirdrop && this.airdrop) {
          this.airdrop.looted = true;
        }

        this.broadcast({
          type: 'loot:taken',
          lootId: item.id,
          playerId: player.id,
          item,
        });
        break;
      }

      case 'heal': {
        const amount = Math.max(0, Math.min(75, msg.amount));
        player.hp = Math.min(player.maxHp, player.hp + amount);
        break;
      }
    }
  }

  private spawnProjectile(
    shotId: string,
    shooterId: string,
    weaponId: WeaponId,
    origin: Vec3,
    direction: Vec3,
    zeroingDistance?: number,
  ): void {
    const proj = createProjectile({
      id: shotId,
      shooterId,
      weaponId,
      origin,
      direction,
      zeroingDistance,
    });
    this.projectiles.push(proj);

    const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z) || 1;
    this.broadcast({
      type: 'shot',
      shotId: proj.id,
      shooterId,
      weaponId,
      origin: proj.origin,
      direction: {
        x: proj.vel.x / speed,
        y: proj.vel.y / speed,
        z: proj.vel.z / speed,
      },
      muzzleVelocity: speed,
      gravityScale: proj.gravityScale,
      drag: proj.drag,
    });
  }

  /**
   * Authoritative simulation step (20Hz on server).
   */
  public tick(dt: number): void {
    if (this.matchEnded) return;
    this.elapsedSec += dt;

    // 1. Update Blue Zone & apply zone damage
    this.zone = computeZoneState(this.elapsedSec, this.targetZoneX, this.targetZoneZ);

    for (const p of this.players.values()) {
      if (!p.alive) {
        if (p.koTimer > 0) p.koTimer = Math.max(0, p.koTimer - dt);
        continue;
      }
      if (isOutsideBlueZone(p.x, p.z, this.zone)) {
        p.zoneDamageAccum += this.zone.damagePerSecond * dt;
        if (p.zoneDamageAccum >= 1) {
          const dmg = Math.floor(p.zoneDamageAccum);
          p.zoneDamageAccum -= dmg;
          this.applyDamage(p, null, dmg, 'zone', false, 0);
        }
      } else {
        p.zoneDamageAccum = 0;
      }
    }

    // 2. Manage Airdrop Care Packages
    this.updateAirdrop(dt);

    // 3. Step tactical AI bots (4 archetypes + attack token pool)
    this.updateBots(dt);

    // 4. Step realistic ballistic projectiles & validate hits
    this.updateProjectiles(dt);

    // 5. Broadcast delta state snapshot to all human clients
    this.broadcast({
      type: 'snapshot',
      players: this.serializePlayers(),
      zone: this.zone,
      airdrop: this.airdrop,
      humanCount: this.getHumanCount(),
      aliveCount: this.getAliveCount(),
    });
  }

  private updateAirdrop(dt: number): void {
    if (
      (this.airdropCount === 0 && this.elapsedSec >= 34) ||
      (this.airdropCount === 1 && this.elapsedSec >= 105)
    ) {
      this.airdropCount++;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * Math.max(8, this.zone.nextRadius * 0.55);
      const ax = this.zone.nextCenterX + Math.cos(a) * r;
      const az = this.zone.nextCenterZ + Math.sin(a) * r;
      const groundY = groundHeightAt(ax, az, this.mapId);
      this.airdrop = {
        id: `airdrop_${this.airdropCount}`,
        x: Math.round(ax * 10) / 10,
        y: groundY + 54,
        z: Math.round(az * 10) / 10,
        groundY,
        landed: false,
        looted: false,
      };
    }

    if (this.airdrop && !this.airdrop.landed) {
      this.airdrop.y = Math.max(this.airdrop.groundY, this.airdrop.y - 6.5 * dt);
      if (this.airdrop.y <= this.airdrop.groundY + 0.05) {
        this.airdrop.y = this.airdrop.groundY;
        this.airdrop.landed = true;
        // Spawn high-tier crate loot around airdrop
        const crateItems: LootItem[] = [
          {
            id: `drop_sniper_${this.airdropCount}`,
            kind: 'weapon',
            weaponId: 'kar98k',
            x: this.airdrop.x + 1.4,
            y: this.airdrop.groundY,
            z: this.airdrop.z,
            isAirdrop: true,
            label: 'Kar98k (Supply Drop)',
          },
          {
            id: `drop_helm_${this.airdropCount}`,
            kind: 'helmet',
            armorLevel: 3,
            x: this.airdrop.x - 1.4,
            y: this.airdrop.groundY,
            z: this.airdrop.z + 0.4,
            isAirdrop: true,
            label: 'Spetsnaz Helmet Lv.3',
          },
          {
            id: `drop_vest_${this.airdropCount}`,
            kind: 'vest',
            armorLevel: 3,
            x: this.airdrop.x,
            y: this.airdrop.groundY,
            z: this.airdrop.z - 1.4,
            isAirdrop: true,
            label: 'Military Vest Lv.3',
          },
        ];
        for (const it of crateItems) {
          this.loot.set(it.id, it);
        }
        this.broadcast({ type: 'loot:spawned', items: crateItems });
      }
    }
  }

  private updateBots(dt: number): void {
    const alivePlayers = Array.from(this.players.values()).filter((p) => p.alive);
    const humanAttackTokens = new Map<string, number>();

    for (const bot of alivePlayers) {
      if (!bot.isBot) continue;

      const arch = bot.archetype ?? 'assault';
      const outside = isOutsideBlueZone(bot.x, bot.z, this.zone);

      // Find nearest visible target
      let target: ServerPlayer | null = null;
      let targetDist = Infinity;

      for (const other of alivePlayers) {
        if (other.id === bot.id) continue;
        if (this.isTeammate(bot, other)) continue;
        // Opening 12s grace period so freshly spawned humans can orient and loot safely
        if (!other.isBot && this.elapsedSec - other.joinedAt < 12.0) continue;

        const d = Math.hypot(other.x - bot.x, other.z - bot.z);
        const maxDetectRange = arch === 'marksman' ? 76 : arch === 'skirmisher' ? 42 : 56;
        if (d < maxDetectRange && d < targetDist) {
          // Verify line of sight
          const p0 = { x: bot.x, y: bot.y + 1.5, z: bot.z };
          const p1 = { x: other.x, y: other.y + 1.4, z: other.z };
          if (!traceWorldObstruction(p0, p1, this.mapId)) {
            target = other;
            targetDist = d;
          }
        }
      }

      // Archetype movement policy
      let moveX = 0;
      let moveZ = 0;
      let speed = arch === 'skirmisher' ? 5.6 : arch === 'marksman' ? 4.3 : 5.0;
      bot.crouching = false;
      bot.ads = false;
      bot.sprinting = false;

      if (outside) {
        // Priority 1: Rotate inside the safe zone
        const dx = this.zone.nextCenterX - bot.x;
        const dz = this.zone.nextCenterZ - bot.z;
        const d = Math.hypot(dx, dz) || 1;
        moveX = dx / d;
        moveZ = dz / d;
        speed = 6.2;
        bot.sprinting = true;
      } else if (target) {
        const dx = target.x - bot.x;
        const dz = target.z - bot.z;
        const d = Math.hypot(dx, dz) || 1;
        const dirX = dx / d;
        const dirZ = dz / d;

        if (this.elapsedSec >= bot.aiNextDecisionAt) {
          bot.aiStrafeDir = Math.random() > 0.5 ? 1 : -1;
          bot.aiNextDecisionAt = this.elapsedSec + 1.4 + Math.random() * 1.8;
        }

        if (arch === 'marksman') {
          // Marksman kites backward if too close, crouches and holds steady at 40-80m
          if (d < 34) {
            moveX = -dirX * 0.8 + -dirZ * bot.aiStrafeDir * 0.4;
            moveZ = -dirZ * 0.8 + dirX * bot.aiStrafeDir * 0.4;
          } else {
            bot.crouching = true;
            bot.ads = true;
            speed = 0;
          }
        } else if (arch === 'skirmisher') {
          // Skirmisher closes distance aggressively while weaving
          if (d > 16) {
            moveX = dirX * 0.85 - dirZ * bot.aiStrafeDir * 0.5;
            moveZ = dirZ * 0.85 + dirX * bot.aiStrafeDir * 0.5;
          } else {
            moveX = -dirZ * bot.aiStrafeDir;
            moveZ = dirX * bot.aiStrafeDir;
          }
        } else if (arch === 'warden') {
          // Warden strafes cautiously while staying close to safe circle
          moveX = -dirZ * bot.aiStrafeDir * 0.6;
          moveZ = dirX * bot.aiStrafeDir * 0.6;
          bot.ads = true;
          speed = 3.2;
        } else {
          // Assault flanker: angled lateral push to optimal 28m range
          const forwardWeight = d > 32 ? 0.55 : d < 18 ? -0.35 : 0.05;
          moveX = dirX * forwardWeight - dirZ * bot.aiStrafeDir * 0.85;
          moveZ = dirZ * forwardWeight + dirX * bot.aiStrafeDir * 0.85;
        }

        // Aim smoothly toward target
        const desiredYaw = Math.atan2(-dx, -dz);
        bot.yaw = desiredYaw;
        bot.pitch = Math.atan2(target.y - bot.y, d);

        // Enforce crowd attack token limit against humans (max 2 simultaneous attackers)
        const tokensUsed = !target.isBot ? humanAttackTokens.get(target.id) ?? 0 : 0;
        const canEngage = target.isBot || tokensUsed < 2;

        if (canEngage) {
          if (!target.isBot) {
            humanAttackTokens.set(target.id, tokensUsed + 1);
          }
          bot.aiAimLockTimer += dt;
          const telegraphSec = arch === 'marksman' ? 1.1 : 0.7;
          const spec = WEAPONS[bot.activeWeapon];
          const fireCooldown =
            arch === 'marksman'
              ? 2.2
              : Math.max(0.68, (spec.fireRateMs / 1000) * 6.5);

          if (
            bot.aiAimLockTimer >= telegraphSec &&
            this.elapsedSec - bot.lastFireTime >= fireCooldown
          ) {
            bot.lastFireTime = this.elapsedSec;
            const origin: Vec3 = {
              x: bot.x,
              y: bot.y + (bot.crouching ? 1.05 : 1.5),
              z: bot.z,
            };
            // Lead target slightly + realistic tactical spread so firefights feel tense & fair
            const leadT = Math.min(0.4, d / spec.muzzleVelocity);
            const spread = arch === 'marksman' ? 0.065 : 0.115;
            const aimX = target.x + target.vx * leadT - origin.x;
            const aimY = target.y + (target.crouching ? 0.85 : 1.2) - origin.y;
            const aimZ = target.z + target.vz * leadT - origin.z;
            const aimLen = Math.hypot(aimX, aimY, aimZ) || 1;
            const dir: Vec3 = {
              x: aimX / aimLen + (Math.random() - 0.5) * spread,
              y: aimY / aimLen + (Math.random() - 0.5) * spread * 0.65,
              z: aimZ / aimLen + (Math.random() - 0.5) * spread,
            };
            this.spawnProjectile(
              `bshot_${this.nextId++}`,
              bot.id,
              bot.activeWeapon,
              origin,
              dir,
              100,
            );
          }
        }
      } else {
        bot.aiAimLockTimer = 0;
        // Patrol toward next safe waypoint
        const wx = bot.aiWaypointX - bot.x;
        const wz = bot.aiWaypointZ - bot.z;
        const wd = Math.hypot(wx, wz);
        if (wd < 4 || this.elapsedSec >= bot.aiNextDecisionAt) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * Math.min(this.zone.nextRadius * 0.8, PLAYABLE_RADIUS - 18);
          bot.aiWaypointX = this.zone.nextCenterX + Math.cos(a) * r;
          bot.aiWaypointZ = this.zone.nextCenterZ + Math.sin(a) * r;
          bot.aiNextDecisionAt = this.elapsedSec + 5 + Math.random() * 5;
        } else {
          moveX = wx / wd;
          moveZ = wz / wd;
          bot.yaw = Math.atan2(-moveX, -moveZ);
          bot.pitch = 0;
        }
      }

      const mLen = Math.hypot(moveX, moveZ);
      if (mLen > 0.01 && speed > 0) {
        const nx = (moveX / mLen) * speed;
        const nz = (moveZ / mLen) * speed;
        const nextX = bot.x + nx * dt;
        const nextZ = bot.z + nz * dt;
        const resolved = resolvePlayerMovement(nextX, nextZ, groundHeightAt(nextX, nextZ, this.mapId), 0.48, this.mapId);
        bot.vx = (resolved.x - bot.x) / Math.max(dt, 0.001);
        bot.vz = (resolved.z - bot.z) / Math.max(dt, 0.001);
        bot.x = resolved.x;
        bot.z = resolved.z;
        bot.y = groundHeightAt(resolved.x, resolved.z, this.mapId);
      } else {
        bot.vx = 0;
        bot.vz = 0;
      }
    }
  }

  private updateProjectiles(dt: number): void {
    const remaining: BallisticProjectile[] = [];

    for (const proj of this.projectiles) {
      const { prevPos, nextPos, expired } = stepProjectile(proj, dt);

      // 1. Check world obstruction first
      const worldHit = traceWorldObstruction(prevPos, nextPos, this.mapId);
      const maxT = worldHit ? worldHit.t : 1.0;

      // 2. Check swept hit against living opposing players (friendly fire disabled)
      const shooter = this.players.get(proj.shooterId) ?? null;
      let bestTarget: ServerPlayer | null = null;
      let bestHit: { t: number; zone: 'head' | 'torso' | 'limb'; hitPos: Vec3 } | null = null;

      for (const p of this.players.values()) {
        if (!p.alive || p.id === proj.shooterId) continue;
        if (shooter && this.isTeammate(shooter, p)) continue;
        const hit = checkProjectileHitPlayer(prevPos, nextPos, { x: p.x, y: p.y, z: p.z }, p.crouching);
        if (hit && hit.t <= maxT && (!bestHit || hit.t < bestHit.t)) {
          bestHit = hit;
          bestTarget = p;
        }
      }

      if (bestTarget && bestHit) {
        const distance = Math.hypot(
          bestHit.hitPos.x - proj.origin.x,
          bestHit.hitPos.y - proj.origin.y,
          bestHit.hitPos.z - proj.origin.z,
        );
        const damage = calculateMitigatedDamage({
          weaponId: proj.weaponId,
          zone: bestHit.zone,
          helmetLevel: bestTarget.helmetLevel,
          vestLevel: bestTarget.vestLevel,
          distance,
        });

        const shooter = this.players.get(proj.shooterId) ?? null;
        const killed = this.applyDamage(
          bestTarget,
          shooter,
          damage,
          proj.weaponId,
          bestHit.zone === 'head',
          distance,
        );

        this.broadcast({
          type: 'hit',
          shooterId: proj.shooterId,
          targetId: bestTarget.id,
          damage,
          zone: bestHit.zone,
          hitPos: bestHit.hitPos,
          killed,
          distance: Math.round(distance),
          remainingHp: bestTarget.hp,
        });
        continue; // Projectile consumed
      }

      if (worldHit || expired) {
        continue;
      }

      remaining.push(proj);
    }

    this.projectiles = remaining;
  }

  private applyDamage(
    victim: ServerPlayer,
    attacker: ServerPlayer | null,
    damage: number,
    weaponId: WeaponId | 'zone',
    headshot: boolean,
    distance: number,
  ): boolean {
    if (!victim.alive) return false;
    victim.hp = Math.max(0, victim.hp - damage);
    if (attacker && attacker.id !== victim.id) {
      attacker.damageDealt += damage;
    }

    if (victim.hp > 0) return false;

    // Victim eliminated!
    const aliveBefore = this.getAliveCount();
    victim.alive = false;
    victim.koTimer = 0.65;
    victim.eliminatedBy = attacker ? attacker.name : 'BLUE ZONE';

    if (attacker && attacker.id !== victim.id) {
      attacker.kills += 1;
      attacker.longestKill = Math.max(attacker.longestKill, Math.round(distance));
    }

    const killEvent: KillFeedEvent = {
      id: `kf_${this.nextId++}`,
      killerName: attacker ? attacker.name : 'BLUE ZONE',
      victimName: victim.name,
      weaponId,
      headshot,
      distance: Math.round(distance),
      timestamp: Date.now(),
    };
    this.broadcast({ type: 'kill', event: killEvent });

    // Notify eliminated human player immediately
    if (!victim.isBot && victim.sink) {
      const summary: MatchSummary = {
        victory: false,
        rank: aliveBefore,
        totalPlayers: this.players.size,
        kills: victim.kills,
        damageDealt: Math.round(victim.damageDealt),
        longestKill: victim.longestKill,
        survivalSec: Math.round(this.elapsedSec - victim.joinedAt),
        eliminatedBy: victim.eliminatedBy,
      };
      victim.sink.send({ type: 'match:end', summary });
    }

    // Check if only 1 surviving faction (solo operative or single squad) remains -> Victory!
    const aliveList = Array.from(this.players.values()).filter((p) => p.alive);
    const survivingFactions = new Set<string>(
      aliveList.map((p) => (p.teamId ? `team:${p.teamId}` : `solo:${p.id}`)),
    );

    if (survivingFactions.size <= 1) {
      this.matchEnded = true;
      for (const winner of aliveList) {
        if (!winner.isBot && winner.sink) {
          winner.sink.send({
            type: 'match:end',
            summary: {
              victory: true,
              rank: 1,
              totalPlayers: this.players.size,
              kills: winner.kills,
              damageDealt: Math.round(winner.damageDealt),
              longestKill: winner.longestKill,
              survivalSec: Math.round(this.elapsedSec - winner.joinedAt),
              eliminatedBy: '',
            },
          });
        }
      }
    }

    return true;
  }

  private serializePlayers(): PlayerNetState[] {
    return Array.from(this.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      x: Math.round(p.x * 100) / 100,
      y: Math.round(p.y * 100) / 100,
      z: Math.round(p.z * 100) / 100,
      yaw: Math.round(p.yaw * 1000) / 1000,
      pitch: Math.round(p.pitch * 1000) / 1000,
      vx: Math.round(p.vx * 100) / 100,
      vz: Math.round(p.vz * 100) / 100,
      hp: Math.round(p.hp),
      maxHp: p.maxHp,
      alive: p.alive,
      crouching: p.crouching,
      sprinting: p.sprinting,
      ads: p.ads,
      activeWeapon: p.activeWeapon,
      helmetLevel: p.helmetLevel,
      vestLevel: p.vestLevel,
      kills: p.kills,
      damageDealt: Math.round(p.damageDealt),
      koTimer: Math.round(p.koTimer * 100) / 100,
      teamId: p.teamId,
    }));
  }

  private broadcast(msg: ServerMessage): void {
    for (const p of this.players.values()) {
      if (!p.isBot && p.sink) {
        p.sink.send(msg);
      }
    }
  }
}
