import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  BallisticProjectile,
  computeZoneState,
  createProjectile,
  isOutsideBlueZone,
  stepProjectile,
} from '../shared/ballistics';
import {
  getMapData,
  groundHeightAt,
  resolvePlayerMovement,
  SPAWN_POINTS,
  traceWorldObstruction,
} from '../shared/mapData';
import { SQUAD_COLORS, sanitizeSquadCode, squadTeamIdFor } from '../shared/squadUtils';
import type {
  AirdropState,
  ClientMessage,
  GameShellState,
  HudSnapshot,
  HudTeammate,
  KillFeedEvent,
  LocalInventory,
  LootItem,
  MapId,
  MatchSummary,
  PerspectiveMode,
  PlayerNetState,
  ServerMessage,
  Vec3,
  WeaponId,
  ZoneState,
} from '../shared/types';
import { WEAPONS } from '../shared/weapons';
import { TacticalAudio } from './audio';
import { createSoldierRig, type SoldierRig } from './characterMesh';
import { createWorldTextures, type WorldTextures } from './textures';
import { buildIslandWorld, type WorldHandles } from './worldBuilder';

interface RemoteActor {
  state: PlayerNetState;
  renderPos: THREE.Vector3;
  renderYaw: number;
  renderPitch: number;
  rig: SoldierRig;
  isTeammate: boolean;
  squadColorIndex: number;
}

interface VisualTracer {
  proj: BallisticProjectile;
  active: boolean;
}

interface PoolParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
  color: THREE.Color;
}

export interface EngineCallbacks {
  onHudUpdate(snapshot: HudSnapshot): void;
  onShellStateChange(state: GameShellState): void;
  onMatchEnd(summary: MatchSummary): void;
}

// Pre-allocated scratch math objects (Zero-GC render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _quat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

const PARTICLE_POOL_SIZE = 160;
const TRACER_POOL_SIZE = 48;

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class IronZoneEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures: WorldTextures;
  private world: WorldHandles;
  private audio = new TacticalAudio();

  // Lifecycle & loop pacing
  private disposed = false;
  private frameId = 0;
  private lastPerfTime = performance.now();
  private elapsedSec = 0;
  private hudEmitAccum = 0;
  private netSendAccum = 0;

  // Game Shell State
  private shellState: GameShellState = 'title';
  private mapId: MapId = 'erangel';
  private perspective: PerspectiveMode = 'tpp';
  private mapOpen = false;
  private pointerLocked = false;
  private callsign = 'OPERATIVE';
  private roomCode = 'ERANGEL-1';
  private squadCode: string | null = null;
  private teamId: string | null = null;

  // Local player physics & combat state
  private localId = 'local';
  private localRig: SoldierRig;
  private playerPos = new THREE.Vector3(SPAWN_POINTS[0].x, groundHeightAt(SPAWN_POINTS[0].x, SPAWN_POINTS[0].z), SPAWN_POINTS[0].z);
  private playerVel = new THREE.Vector3();
  private playerYaw = SPAWN_POINTS[0].yaw;
  private playerPitch = -0.05;
  private grounded = true;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private crouching = false;
  private sprinting = false;
  private ads = false;
  private hp = 100;
  private maxHp = 100;
  private alive = true;
  private kills = 0;
  private damageDealt = 0;
  private footstepAccum = 0;

  // Weapon, Recoil, Reload & Healing
  private inventory: LocalInventory;
  private lastShotTime = -10;
  private recoilPitchOffset = 0;
  private recoilYawOffset = 0;
  private reloading = false;
  private reloadTimer = 0;
  private reloadDuration = 2.0;
  private healing = false;
  private healTimer = 0;
  private healDuration = 3.0;
  private semiAutoLocked = false;

  // Hitstop & Camera Shake
  private hitstopTimer = 0;
  private trauma = 0;
  private currentFov = 70;
  private camPosCurrent = new THREE.Vector3();
  private camLookCurrent = new THREE.Vector3();
  private camInitialized = false;

  // Feedback markers
  private hitMarker: { type: 'body' | 'head' | 'kill'; seq: number } | null = null;
  private hitMarkerSeq = 0;
  private damageIndicatorAngle: number | null = null;
  private damageIndicatorSeq = 0;

  // World & Multiplayer State
  private ws: WebSocket | null = null;
  private connected = false;
  private reconnectTimer = 0;
  private remoteActors = new Map<string, RemoteActor>();
  private lootItems = new Map<string, LootItem>();
  private zone: ZoneState = computeZoneState(0, 0, 0);
  private airdrop: AirdropState | null = null;
  private killFeed: KillFeedEvent[] = [];
  private humanCount = 1;
  private aliveCount = 12;
  private totalPlayers = 12;
  private shotSeq = 1;

  // Pooled tracers & particles
  private tracerPool: VisualTracer[] = [];
  private tracerInst: THREE.InstancedMesh;
  private particlePool: PoolParticle[] = [];
  private particleInst: THREE.InstancedMesh;

  // Input state
  private keys = new Set<string>();
  private mouseDownLeft = false;
  private mouseDownRight = false;
  private draggingLook = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Bound event listeners
  private onResizeBound: () => void;
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onMouseDownBound: (e: MouseEvent) => void;
  private onMouseUpBound: (e: MouseEvent) => void;
  private onMouseMoveBound: (e: MouseEvent) => void;
  private onContextMenuBound: (e: MouseEvent) => void;
  private onPointerLockChangeBound: () => void;
  private onBlurBound: () => void;

  constructor(container: HTMLElement, callbacks: EngineCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();

    this.inventory = this.createDefaultInventory();

    // 1. Initialize Renderer (Three.js r160+ modern color + software WebGL guard)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Camera & Procedural Studio IBL Environment
    this.scene = new THREE.Scene();
    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(70, aspect, 0.15, 2600);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // 3. Textures & 3D Island World
    this.textures = createWorldTextures(this.renderer);
    this.world = buildIslandWorld(this.scene, this.textures, this.isSoftwareGl, this.mapId);

    // 4. Local Player 3D Soldier Rig (realistic articulated operator with camo uniform)
    this.localRig = createSoldierRig(true, false, this.textures.contactShadow, this.textures.camoFabric);
    this.localRig.root.position.copy(this.playerPos);
    this.localRig.root.rotation.y = this.playerYaw;
    this.scene.add(this.localRig.root);

    // 5. Pooled Ballistic Tracer Bolts (InstancedMesh)
    const tracerGeo = new THREE.BoxGeometry(0.055, 0.055, 1.85);
    const tracerMat = new THREE.MeshBasicMaterial({ color: 0xffe082 });
    this.tracerInst = new THREE.InstancedMesh(tracerGeo, tracerMat, TRACER_POOL_SIZE);
    this.tracerInst.frustumCulled = false;
    for (let i = 0; i < TRACER_POOL_SIZE; i++) {
      this.tracerPool.push({
        active: false,
        proj: createProjectile({
          id: `pool_${i}`,
          shooterId: '',
          weaponId: 'm416',
          origin: { x: 0, y: -100, z: 0 },
          direction: { x: 0, y: 0, z: -1 },
        }),
      });
      _dummy.scale.set(0, 0, 0);
      _dummy.updateMatrix();
      this.tracerInst.setMatrixAt(i, _dummy.matrix);
    }
    this.tracerInst.instanceMatrix.needsUpdate = true;
    this.scene.add(this.tracerInst);

    // 6. Pooled Impact/Spark Particles (InstancedMesh)
    const partGeo = new THREE.OctahedronGeometry(0.11, 0);
    const partMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleInst = new THREE.InstancedMesh(partGeo, partMat, PARTICLE_POOL_SIZE);
    this.particleInst.frustumCulled = false;
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particlePool.push({
        active: false,
        pos: new THREE.Vector3(0, -100, 0),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.4,
        scale: 1,
        color: new THREE.Color(0xffcc66),
      });
      _dummy.scale.set(0, 0, 0);
      _dummy.updateMatrix();
      this.particleInst.setMatrixAt(i, _dummy.matrix);
      this.particleInst.setColorAt(i, this.particlePool[i].color);
    }
    this.particleInst.instanceMatrix.needsUpdate = true;
    if (this.particleInst.instanceColor) this.particleInst.instanceColor.needsUpdate = true;
    this.scene.add(this.particleInst);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // 7. Wire Input & Resize Listeners
    this.onResizeBound = this.handleResize.bind(this);
    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseDownBound = this.handleMouseDown.bind(this);
    this.onMouseUpBound = this.handleMouseUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onContextMenuBound = (e: MouseEvent) => e.preventDefault();
    this.onPointerLockChangeBound = () => {
      this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
      this.emitHud();
    };
    this.onBlurBound = () => {
      this.keys.clear();
      this.mouseDownLeft = false;
      this.mouseDownRight = false;
      this.draggingLook = false;
    };

    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('mousemove', this.onMouseMoveBound);
    this.renderer.domElement.addEventListener('contextmenu', this.onContextMenuBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.addEventListener('blur', this.onBlurBound);
    document.addEventListener('visibilitychange', this.onBlurBound);

    this.setShellState('title');
    this.lastPerfTime = performance.now();
    this.tick();
  }

  private createDefaultInventory(): LocalInventory {
    return {
      slots: [
        { weaponId: 'm416', mag: WEAPONS.m416.magSize },
        { weaponId: 'p1911', mag: WEAPONS.p1911.magSize },
        null,
      ],
      activeSlot: 0,
      ammo: {
        '556': 90,
        '762': 25,
        '45acp': 45,
      },
      medkits: 1,
      bandages: 3,
      helmetLevel: 1,
      vestLevel: 1,
      zeroingDistance: 100,
    };
  }

  public getActiveWeaponId(): WeaponId {
    return this.inventory.slots[this.inventory.activeSlot]?.weaponId ?? 'm416';
  }

  public previewMap(nextMapId: MapId): void {
    if (this.mapId === nextMapId) return;
    this.switchWorldMap(nextMapId);
    this.emitHud();
  }

  private switchWorldMap(nextMapId: MapId): void {
    this.mapId = nextMapId;
    this.world.dispose();
    this.world = buildIslandWorld(this.scene, this.textures, this.isSoftwareGl, this.mapId);
    const sp = getMapData(this.mapId).spawnPoints[0];
    this.playerPos.set(sp.x, groundHeightAt(sp.x, sp.z, this.mapId), sp.z);
    this.playerYaw = sp.yaw;
    this.localRig.root.position.copy(this.playerPos);
    this.localRig.root.rotation.y = this.playerYaw;
    this.camInitialized = false;
  }

  public deploy(
    callsign: string,
    roomCode: string,
    perspective: PerspectiveMode,
    mapId: MapId = this.mapId,
    squadCode?: string | null,
  ): void {
    this.callsign = (callsign || 'OPERATIVE').trim().slice(0, 16).toUpperCase() || 'OPERATIVE';
    const defRoom = getMapData(mapId).defaultRoom;
    this.roomCode = (roomCode || defRoom).trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12) || defRoom;
    const cleanSquad = sanitizeSquadCode(squadCode);
    this.squadCode = cleanSquad || null;
    this.teamId = squadTeamIdFor(cleanSquad);
    this.perspective = perspective;
    if (this.mapId !== mapId) {
      this.switchWorldMap(mapId);
    }
    this.resetLocalPlayState();
    this.setShellState('playing');
    this.connectWebSocket();
    this.emitHud();
  }

  public redeploy(): void {
    this.resetLocalPlayState();
    this.setShellState('playing');
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendNet({ type: 'redeploy' });
    } else {
      this.connectWebSocket();
    }
    this.emitHud();
  }

  public setPerspective(mode: PerspectiveMode): void {
    this.perspective = mode;
    this.emitHud();
  }

  public toggleMute(): void {
    this.audio.setMuted(!this.audio.muted);
    this.emitHud();
  }

  public toggleMap(): void {
    if (this.shellState !== 'playing') return;
    this.mapOpen = !this.mapOpen;
    this.emitHud();
  }

  public togglePause(): void {
    if (this.shellState === 'playing') {
      this.setShellState('paused');
      document.exitPointerLock?.();
      this.keys.clear();
      this.mouseDownLeft = false;
      this.mouseDownRight = false;
      this.ads = false;
    } else if (this.shellState === 'paused') {
      this.setShellState('playing');
    }
  }

  public returnToTitle(): void {
    document.exitPointerLock?.();
    this.closeWebSocket();
    this.clearRemoteActors();
    this.setShellState('title');
  }

  public requestPointerLock(): void {
    if (this.shellState === 'playing' && document.pointerLockElement !== this.renderer.domElement) {
      this.renderer.domElement.requestPointerLock?.();
    }
  }

  public selectSlot(slotIdx: 0 | 1 | 2): void {
    if (!this.inventory.slots[slotIdx]) return;
    if (this.inventory.activeSlot === slotIdx) return;
    this.inventory.activeSlot = slotIdx;
    this.reloading = false;
    this.ads = false;
    this.emitHud();
  }

  public triggerHeal(): void {
    if (!this.alive || this.healing || this.hp >= this.maxHp) return;
    if (this.inventory.medkits > 0) {
      this.healing = true;
      this.healTimer = 0;
      this.healDuration = 3.2;
      this.emitHud();
    } else if (this.inventory.bandages > 0) {
      this.healing = true;
      this.healTimer = 0;
      this.healDuration = 1.8;
      this.emitHud();
    }
  }

  public cycleZeroing(): void {
    this.inventory.zeroingDistance = this.inventory.zeroingDistance === 100 ? 200 : 100;
    this.emitHud();
  }

  private resetLocalPlayState(): void {
    this.keys.clear();
    this.mouseDownLeft = false;
    this.mouseDownRight = false;
    this.mapOpen = false;
    this.inventory = this.createDefaultInventory();
    this.hp = 100;
    this.maxHp = 100;
    this.alive = true;
    this.kills = 0;
    this.damageDealt = 0;
    this.crouching = false;
    this.sprinting = false;
    this.ads = false;
    this.reloading = false;
    this.healing = false;
    this.recoilPitchOffset = 0;
    this.recoilYawOffset = 0;
    this.trauma = 0;
    this.killFeed = [];
    this.camInitialized = false;

    const sp = getMapData(this.mapId).spawnPoints[0];
    this.playerPos.set(sp.x, groundHeightAt(sp.x, sp.z, this.mapId), sp.z);
    this.playerVel.set(0, 0, 0);
    this.playerYaw = sp.yaw;
    this.playerPitch = -0.04;
    this.localRig.root.position.copy(this.playerPos);
    this.localRig.root.rotation.y = this.playerYaw;
  }

  private setShellState(next: GameShellState): void {
    this.shellState = next;
    if (typeof document !== 'undefined') {
      document.body.dataset.state = next;
    }
    this.callbacks.onShellStateChange(next);
  }

  // --- WebSocket Real-Time Multiplayer ---

  private connectWebSocket(): void {
    this.closeWebSocket();
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this.sendNet({
          type: 'join',
          roomCode: this.roomCode,
          name: this.callsign,
          mapId: this.mapId,
          teamId: this.teamId,
        });
        this.emitHud();
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerMessage;
          this.handleServerMessage(msg);
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        this.connected = false;
        this.emitHud();
        if (!this.disposed && this.shellState === 'playing') {
          this.reconnectTimer = window.setTimeout(() => {
            if (!this.disposed && this.shellState === 'playing') {
              this.connectWebSocket();
            }
          }, 2000);
        }
      };
    } catch {
      this.connected = false;
    }
  }

  private closeWebSocket(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = 0;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
  }

  private sendNet(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'welcome': {
        this.localId = msg.playerId;
        this.roomCode = msg.roomCode;
        this.teamId = msg.teamId ?? this.teamId;
        if (msg.mapId && msg.mapId !== this.mapId) {
          this.switchWorldMap(msg.mapId);
        }
        this.humanCount = msg.humanCount;
        this.totalPlayers = msg.totalPlayers;
        this.zone = msg.zone;
        this.airdrop = msg.airdrop;

        this.playerPos.set(msg.spawn.x, msg.spawn.y, msg.spawn.z);
        this.playerYaw = msg.spawn.yaw;
        this.playerPitch = -0.04;
        this.camInitialized = false;

        this.lootItems.clear();
        for (const item of msg.loot) {
          this.lootItems.set(item.id, item);
        }
        this.world.syncLootItems(msg.loot);

        this.syncPlayersFromServer(msg.players);
        this.emitHud();
        break;
      }

      case 'snapshot': {
        this.zone = msg.zone;
        this.airdrop = msg.airdrop;
        this.humanCount = msg.humanCount;
        this.aliveCount = msg.aliveCount;
        this.syncPlayersFromServer(msg.players);
        break;
      }

      case 'shot': {
        // Avoid double-spawning our own optimistic tracer
        if (msg.shooterId === this.localId) return;
        const dist = Math.hypot(
          msg.origin.x - this.playerPos.x,
          msg.origin.z - this.playerPos.z,
        );
        this.audio.playGunshot(msg.weaponId, dist);
        const actor = this.remoteActors.get(msg.shooterId);
        actor?.rig.triggerMuzzleFlash();
        this.spawnVisualTracer(
          msg.shotId,
          msg.shooterId,
          msg.weaponId,
          msg.origin,
          msg.direction,
        );
        break;
      }

      case 'hit': {
        // Spawn impact sparks at hit point
        this.spawnParticleBurst(
          msg.hitPos,
          msg.zone === 'head' ? 16 : 9,
          msg.zone === 'head' ? 0xff4d4f : 0xffb74d,
        );

        if (msg.targetId === this.localId) {
          this.hp = msg.remainingHp;
          this.localRig.triggerHitFlash();
          this.audio.playHurt();
          this.trauma = Math.min(1, this.trauma + 0.45);
          // Compute directional hit indicator relative to player facing
          const attacker = this.remoteActors.get(msg.shooterId);
          if (attacker) {
            const dx = attacker.state.x - this.playerPos.x;
            const dz = attacker.state.z - this.playerPos.z;
            const worldAngle = Math.atan2(-dx, -dz);
            this.damageIndicatorAngle = worldAngle - this.playerYaw;
            this.damageIndicatorSeq++;
          }
          this.emitHud();
        } else {
          const target = this.remoteActors.get(msg.targetId);
          target?.rig.triggerHitFlash();
          if (msg.shooterId === this.localId) {
            this.hitMarkerSeq++;
            this.hitMarker = {
              type: msg.killed ? 'kill' : msg.zone === 'head' ? 'head' : 'body',
              seq: this.hitMarkerSeq,
            };
            this.audio.playHitMarker(msg.zone === 'head', msg.killed);
            if (msg.killed || msg.zone === 'head') {
              this.hitstopTimer = 0.035;
              this.trauma = Math.min(1, this.trauma + 0.16);
            }
            this.emitHud();
          }
        }
        break;
      }

      case 'loot:taken': {
        this.lootItems.delete(msg.lootId);
        this.world.removeLootItem(msg.lootId);
        if (msg.playerId === this.localId) {
          this.applyLootToLocalInventory(msg.item);
          this.audio.playLoot();
          this.emitHud();
        }
        break;
      }

      case 'loot:spawned': {
        for (const item of msg.items) {
          this.lootItems.set(item.id, item);
        }
        this.world.syncLootItems(Array.from(this.lootItems.values()));
        break;
      }

      case 'kill': {
        this.killFeed = [msg.event, ...this.killFeed].slice(0, 5);
        this.emitHud();
        break;
      }

      case 'match:end': {
        this.alive = msg.summary.victory;
        this.audio.playMatchEnd(msg.summary.victory);
        document.exitPointerLock?.();
        this.setShellState('gameover');
        this.callbacks.onMatchEnd(msg.summary);
        this.emitHud();
        break;
      }
    }
  }

  private syncPlayersFromServer(players: PlayerNetState[]): void {
    const seen = new Set<string>();
    let teammateColorCursor = 1;
    for (const p of players) {
      if (p.id === this.localId) {
        this.hp = p.hp;
        this.kills = p.kills;
        this.damageDealt = p.damageDealt;
        this.alive = p.alive;
        this.teamId = p.teamId ?? this.teamId;
        this.inventory.helmetLevel = Math.max(this.inventory.helmetLevel, p.helmetLevel) as 0 | 1 | 2 | 3;
        this.inventory.vestLevel = Math.max(this.inventory.vestLevel, p.vestLevel) as 0 | 1 | 2 | 3;
        continue;
      }
      seen.add(p.id);
      const isTeammate = Boolean(this.teamId && p.teamId && this.teamId === p.teamId);
      let actor = this.remoteActors.get(p.id);
      if (!actor || actor.isTeammate !== isTeammate) {
        if (actor) {
          this.scene.remove(actor.rig.root);
        }
        const colorIndex = isTeammate ? teammateColorCursor++ % SQUAD_COLORS.length : 0;
        const badge = isTeammate
          ? { name: p.name, colorHex: SQUAD_COLORS[colorIndex] }
          : null;
        const rig = createSoldierRig(
          false,
          p.isBot,
          this.textures.contactShadow,
          this.textures.camoFabric,
          badge,
        );
        rig.root.position.set(p.x, p.y, p.z);
        rig.root.rotation.y = p.yaw;
        this.scene.add(rig.root);
        actor = {
          state: p,
          renderPos: new THREE.Vector3(p.x, p.y, p.z),
          renderYaw: p.yaw,
          renderPitch: p.pitch,
          rig,
          isTeammate,
          squadColorIndex: colorIndex,
        };
        this.remoteActors.set(p.id, actor);
      } else {
        actor.state = p;
        if (isTeammate) teammateColorCursor++;
      }
    }

    for (const [id, actor] of this.remoteActors) {
      if (!seen.has(id)) {
        this.scene.remove(actor.rig.root);
        this.remoteActors.delete(id);
      }
    }
  }

  private clearRemoteActors(): void {
    for (const actor of this.remoteActors.values()) {
      this.scene.remove(actor.rig.root);
    }
    this.remoteActors.clear();
  }

  private applyLootToLocalInventory(item: LootItem): void {
    if (item.kind === 'weapon' && item.weaponId) {
      const spec = WEAPONS[item.weaponId];
      // Put in an empty slot if available, otherwise replace current active slot
      let targetSlot: 0 | 1 | 2 = this.inventory.activeSlot;
      if (!this.inventory.slots[0]) targetSlot = 0;
      else if (!this.inventory.slots[1]) targetSlot = 1;
      else if (!this.inventory.slots[2]) targetSlot = 2;
      this.inventory.slots[targetSlot] = { weaponId: item.weaponId, mag: spec.magSize };
      this.inventory.activeSlot = targetSlot;
      this.inventory.ammo[spec.ammoType] += spec.magSize;
      this.reloading = false;
    } else if (item.kind === 'ammo' && item.ammoType && item.amount) {
      this.inventory.ammo[item.ammoType] += item.amount;
    } else if (item.kind === 'medkit') {
      this.inventory.medkits += item.amount ?? 1;
    } else if (item.kind === 'bandage') {
      this.inventory.bandages += item.amount ?? 2;
    } else if (item.kind === 'helmet' && item.armorLevel) {
      this.inventory.helmetLevel = Math.max(this.inventory.helmetLevel, item.armorLevel) as 0 | 1 | 2 | 3;
    } else if (item.kind === 'vest' && item.armorLevel) {
      this.inventory.vestLevel = Math.max(this.inventory.vestLevel, item.armorLevel) as 0 | 1 | 2 | 3;
    }
  }

  // --- Input Handlers ---

  private handleResize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

    const code = e.code;

    if (code === 'Escape' || code === 'KeyP') {
      if (this.shellState === 'playing' || this.shellState === 'paused') {
        e.preventDefault();
        this.togglePause();
        return;
      }
    }

    if (this.shellState !== 'playing') return;

    if (code === 'Tab') {
      e.preventDefault();
      this.toggleMap();
      return;
    }

    if (!this.keys.has(code)) {
      // Edge-triggered one-shot controls
      if (code === 'Space') {
        this.jumpBufferTimer = 0.14;
      } else if (code === 'KeyC' || code === 'ControlLeft') {
        this.crouching = !this.crouching;
        this.emitHud();
      } else if (code === 'KeyR') {
        this.startReload();
      } else if (code === 'KeyV') {
        this.perspective = this.perspective === 'tpp' ? 'fpp' : 'tpp';
        this.emitHud();
      } else if (code === 'KeyF') {
        this.tryPickupNearbyLoot();
      } else if (code === 'Digit1') {
        this.selectSlot(0);
      } else if (code === 'Digit2') {
        this.selectSlot(1);
      } else if (code === 'Digit3') {
        this.selectSlot(2);
      } else if (code === 'Digit5' || code === 'KeyH') {
        this.triggerHeal();
      } else if (code === 'KeyZ') {
        this.cycleZeroing();
      } else if (code === 'KeyM') {
        this.toggleMute();
      } else if (code === 'KeyX') {
        this.ads = !this.ads;
        this.emitHud();
      }
    }

    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleMouseDown(e: MouseEvent): void {
    if (this.shellState !== 'playing') return;
    if (e.button === 0) {
      this.mouseDownLeft = true;
      this.semiAutoLocked = false;
      this.draggingLook = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      // Fire immediately on click AND attempt pointer lock for smooth FPS/TPS aiming
      this.tryFireWeapon();
      if (!this.pointerLocked) {
        this.renderer.domElement.requestPointerLock?.();
      }
    } else if (e.button === 2) {
      this.mouseDownRight = true;
      this.ads = true;
      this.emitHud();
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 0) {
      this.mouseDownLeft = false;
      this.semiAutoLocked = false;
      this.draggingLook = false;
    } else if (e.button === 2) {
      this.mouseDownRight = false;
      this.ads = false;
      this.emitHud();
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (this.shellState !== 'playing' || !this.alive) return;
    const sens = this.ads ? 0.0011 : 0.0022;
    if (this.pointerLocked) {
      this.playerYaw -= e.movementX * sens;
      this.playerPitch = THREE.MathUtils.clamp(this.playerPitch - e.movementY * sens, -1.25, 1.25);
    } else if (this.draggingLook) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.playerYaw -= dx * sens * 1.25;
      this.playerPitch = THREE.MathUtils.clamp(this.playerPitch - dy * sens * 1.25, -1.25, 1.25);
    }
  }

  // --- Combat, Reload, Loot & Tracers ---

  private startReload(): void {
    const slot = this.inventory.slots[this.inventory.activeSlot];
    if (!slot || this.reloading || !this.alive) return;
    const spec = WEAPONS[slot.weaponId];
    if (slot.mag >= spec.magSize) return;
    if (this.inventory.ammo[spec.ammoType] <= 0) return;

    this.reloading = true;
    this.reloadTimer = 0;
    this.reloadDuration = spec.reloadTimeMs / 1000;
    this.ads = false;
    this.audio.playReload();
    this.emitHud();
  }

  private findNearbyLoot(): LootItem | null {
    let best: LootItem | null = null;
    let bestDist = 3.6;
    for (const item of this.lootItems.values()) {
      const d = Math.hypot(item.x - this.playerPos.x, item.z - this.playerPos.z);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  }

  private tryPickupNearbyLoot(): void {
    if (!this.alive) return;
    const near = this.findNearbyLoot();
    if (!near) return;
    this.sendNet({ type: 'loot', lootId: near.id });
  }

  private tryFireWeapon(): void {
    if (!this.alive || this.reloading || this.shellState !== 'playing') return;
    const slot = this.inventory.slots[this.inventory.activeSlot];
    if (!slot) return;
    const spec = WEAPONS[slot.weaponId];
    if (!spec.auto && this.semiAutoLocked) return;

    const nowSec = this.elapsedSec;
    if (nowSec - this.lastShotTime < spec.fireRateMs / 1000) return;

    if (slot.mag <= 0) {
      this.startReload();
      return;
    }

    this.lastShotTime = nowSec;
    slot.mag -= 1;
    this.healing = false;
    if (!spec.auto) this.semiAutoLocked = true;

    // Compute exact aim direction from camera center + spread (crouch/ADS tightens bloom)
    const speed = Math.hypot(this.playerVel.x, this.playerVel.z);
    let spread = this.ads ? spec.adsSpread : spec.hipSpread;
    if (this.crouching) spread *= 0.65;
    if (speed > 1.5) spread *= this.ads ? 1.35 : 1.55;

    this.camera.getWorldDirection(_v1);
    _v1.x += (Math.random() - 0.5) * spread;
    _v1.y += (Math.random() - 0.5) * spread;
    _v1.z += (Math.random() - 0.5) * spread;
    _v1.normalize();

    const eyeY = this.playerPos.y + (this.crouching ? 1.05 : 1.52);
    const origin: Vec3 = {
      x: this.playerPos.x + _v1.x * 0.45,
      y: eyeY + _v1.y * 0.45,
      z: this.playerPos.z + _v1.z * 0.45,
    };
    const dir: Vec3 = { x: _v1.x, y: _v1.y, z: _v1.z };
    const shotId = `${this.localId}_${this.shotSeq++}`;

    // Local audio, muzzle flash, recoil kick & optimistic ballistic tracer
    this.audio.playGunshot(spec.id, 0);
    this.localRig.triggerMuzzleFlash();
    this.spawnVisualTracer(shotId, this.localId, spec.id, origin, dir, this.inventory.zeroingDistance);
    this.spawnParticleBurst(origin, 4, 0xffd27a);

    const crouchMult = this.crouching ? 0.72 : 1.0;
    this.recoilPitchOffset += spec.recoilPitch * crouchMult;
    this.recoilYawOffset += (Math.random() - 0.5) * 2 * spec.recoilYaw * crouchMult;
    this.playerPitch = THREE.MathUtils.clamp(this.playerPitch + spec.recoilPitch * 0.55 * crouchMult, -1.25, 1.25);
    this.trauma = Math.min(1, this.trauma + (spec.category === 'SR' ? 0.34 : 0.12));

    // Send authoritative shot to server
    this.sendNet({
      type: 'fire',
      shotId,
      weaponId: spec.id,
      origin,
      direction: dir,
      zeroingDistance: this.inventory.zeroingDistance,
    });

    if (slot.mag === 0 && this.inventory.ammo[spec.ammoType] > 0) {
      this.startReload();
    }
    this.emitHud();
  }

  private spawnVisualTracer(
    shotId: string,
    shooterId: string,
    weaponId: WeaponId,
    origin: Vec3,
    direction: Vec3,
    zeroingDistance?: number,
  ): void {
    const slot = this.tracerPool.find((t) => !t.active) ?? this.tracerPool[0];
    slot.proj = createProjectile({
      id: shotId,
      shooterId,
      weaponId,
      origin,
      direction,
      zeroingDistance,
    });
    slot.active = true;
  }

  private spawnParticleBurst(origin: Vec3, count: number, colorHex: number): void {
    let spawned = 0;
    for (let i = 0; i < PARTICLE_POOL_SIZE && spawned < count; i++) {
      const p = this.particlePool[i];
      if (!p.active) {
        p.active = true;
        p.pos.set(origin.x, origin.y, origin.z);
        p.vel.set(
          (Math.random() - 0.5) * 7,
          1.5 + Math.random() * 4.5,
          (Math.random() - 0.5) * 7,
        );
        p.age = 0;
        p.maxAge = 0.28 + Math.random() * 0.25;
        p.scale = 0.65 + Math.random() * 0.7;
        p.color.setHex(colorHex);
        this.particleInst.setColorAt(i, p.color);
        spawned++;
      }
    }
    if (this.particleInst.instanceColor) {
      this.particleInst.instanceColor.needsUpdate = true;
    }
  }

  // --- Main Simulation & Software-WebGL Paced Loop ---

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = Math.max(0.001, (now - this.lastPerfTime) / 1000);
    this.lastPerfTime = now;
    const dt = Math.min(rawDt, 0.05);

    this.elapsedSec += dt;

    if (this.shellState === 'title') {
      this.updateTitleCamera(dt);
      this.world.animateAmbient(this.elapsedSec, this.camera.position.x, this.camera.position.z);
    } else if (this.shellState === 'playing') {
      // Hitstop pauses gameplay simulation briefly while camera shake & flashes remain alive
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      } else {
        this.updateLocalPlayer(dt);
        this.updateRemoteActors(dt);
        this.updateTracers(dt);
        this.updateParticles(dt);
      }
      this.updateGameplayCamera(dt);
      this.world.updateBlueZone(this.zone, this.elapsedSec);
      this.world.updateAirdrop(this.airdrop, this.elapsedSec);
      this.world.animateAmbient(this.elapsedSec, this.playerPos.x, this.playerPos.z);

      // Throttled HUD updates (<= 10Hz)
      this.hudEmitAccum += dt;
      if (this.hudEmitAccum >= 0.1) {
        this.hudEmitAccum = 0;
        this.emitHud();
      }
    } else {
      // Paused or Game Over: gently orbit ambiently without running gameplay physics
      this.world.animateAmbient(this.elapsedSec, this.playerPos.x, this.playerPos.z);
    }

    this.renderer.render(this.scene, this.camera);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private updateTitleCamera(_dt: number): void {
    // Cinematic slow orbit overlooking the active map's hero landmark and compounds
    const t = this.elapsedSec * 0.11;
    const radius = 58;
    const cx = Math.sin(t) * radius;
    const cz = -10 + Math.cos(t) * radius;
    const groundY = groundHeightAt(cx, cz, this.mapId);
    this.camera.position.set(cx, Math.max(groundY + 14, 24), cz);
    this.camera.lookAt(0, 10, -36);
    this.localRig.root.visible = false;
  }

  private updateLocalPlayer(dt: number): void {
    if (!this.alive) {
      this.localRig.updateVisuals({
        dt,
        speed: 0,
        crouching: false,
        pitch: 0,
        weaponId: this.getActiveWeaponId(),
        helmetLevel: this.inventory.helmetLevel,
        vestLevel: this.inventory.vestLevel,
        alive: false,
        koTimer: 0.5,
      });
      return;
    }

    // Keyboard look fallback (Q / E or ArrowLeft / ArrowRight when not using mouse)
    const turnSpeed = 1.9;
    if (this.keys.has('KeyQ') || this.keys.has('ArrowLeft')) this.playerYaw += turnSpeed * dt;
    if (this.keys.has('KeyE') || this.keys.has('ArrowRight')) this.playerYaw -= turnSpeed * dt;

    // Movement input relative to yaw
    let inputForward = 0;
    let inputRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputForward -= 1;
    if (this.keys.has('KeyD')) inputRight += 1;
    if (this.keys.has('KeyA')) inputRight -= 1;

    const spec = WEAPONS[this.getActiveWeaponId()];
    this.sprinting =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
      inputForward > 0 &&
      !this.crouching &&
      !this.ads &&
      !this.healing;

    let moveSpeed = 5.4 * spec.moveSpeedMult;
    if (this.sprinting) moveSpeed = 7.9 * spec.moveSpeedMult;
    else if (this.crouching) moveSpeed = 3.1;
    else if (this.ads) moveSpeed = 3.2;
    else if (this.healing) moveSpeed = 1.6;

    const sinY = Math.sin(this.playerYaw);
    const cosY = Math.cos(this.playerYaw);
    // Forward vector in Three.js (-Z when yaw=0): (-sinY, -cosY)
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let wishX = fwdX * inputForward + rightX * inputRight;
    let wishZ = fwdZ * inputForward + rightZ * inputRight;
    const wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 0.01) {
      wishX = (wishX / wishLen) * moveSpeed;
      wishZ = (wishZ / wishLen) * moveSpeed;
    }

    const accel = 1 - Math.exp(-14 * dt);
    this.playerVel.x += (wishX - this.playerVel.x) * accel;
    this.playerVel.z += (wishZ - this.playerVel.z) * accel;

    // Coyote time & buffered Jump
    if (this.grounded) {
      this.coyoteTimer = 0.1;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
      if (this.coyoteTimer > 0) {
        this.playerVel.y = 6.3;
        this.grounded = false;
        this.coyoteTimer = 0;
        this.jumpBufferTimer = 0;
        this.crouching = false;
      }
    }

    // Gravity & Grounding
    this.playerVel.y -= 18.5 * dt;
    const nextX = this.playerPos.x + this.playerVel.x * dt;
    const nextZ = this.playerPos.z + this.playerVel.z * dt;
    const resolved = resolvePlayerMovement(nextX, nextZ, this.playerPos.y, 0.48, this.mapId);
    const groundY = groundHeightAt(resolved.x, resolved.z, this.mapId);

    this.playerPos.x = resolved.x;
    this.playerPos.z = resolved.z;
    this.playerPos.y += this.playerVel.y * dt;

    if (this.playerPos.y <= groundY) {
      this.playerPos.y = groundY;
      this.playerVel.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }

    // Footstep cadence synced to travel distance
    const horizSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    if (this.grounded && horizSpeed > 1.0) {
      this.footstepAccum += horizSpeed * dt;
      const stepStride = this.sprinting ? 2.5 : this.crouching ? 1.8 : 2.1;
      if (this.footstepAccum >= stepStride) {
        this.footstepAccum = 0;
        this.audio.playFootstep();
      }
    }

    // Continuous auto fire when holding Left Mouse
    if (this.mouseDownLeft) {
      this.tryFireWeapon();
    }

    // Recoil recovery damping
    const recDamp = 1 - Math.exp(-10 * dt);
    this.recoilPitchOffset *= 1 - recDamp;
    this.recoilYawOffset *= 1 - recDamp;
    this.trauma = Math.max(0, this.trauma - dt * 1.9);

    // Reload progression
    if (this.reloading) {
      this.reloadTimer += dt;
      if (this.reloadTimer >= this.reloadDuration) {
        const slot = this.inventory.slots[this.inventory.activeSlot];
        if (slot) {
          const wSpec = WEAPONS[slot.weaponId];
          const needed = wSpec.magSize - slot.mag;
          const avail = this.inventory.ammo[wSpec.ammoType];
          const load = Math.min(needed, avail);
          slot.mag += load;
          this.inventory.ammo[wSpec.ammoType] -= load;
        }
        this.reloading = false;
        this.emitHud();
      }
    }

    // Healing progression
    if (this.healing) {
      this.healTimer += dt;
      if (this.healTimer >= this.healDuration) {
        this.healing = false;
        if (this.inventory.medkits > 0 && this.healDuration > 2.5) {
          this.inventory.medkits -= 1;
          this.hp = Math.min(this.maxHp, this.hp + 75);
          this.sendNet({ type: 'heal', amount: 75 });
        } else if (this.inventory.bandages > 0) {
          this.inventory.bandages -= 1;
          this.hp = Math.min(this.maxHp, this.hp + 25);
          this.sendNet({ type: 'heal', amount: 25 });
        }
        this.audio.playLoot();
        this.emitHud();
      }
    }

    // Update Local 3D Soldier Rig
    this.localRig.root.position.copy(this.playerPos);
    this.localRig.root.rotation.y = this.playerYaw;
    this.localRig.updateVisuals({
      dt,
      speed: horizSpeed,
      crouching: this.crouching,
      sprinting: this.sprinting,
      ads: this.ads,
      pitch: this.playerPitch,
      weaponId: this.getActiveWeaponId(),
      helmetLevel: this.inventory.helmetLevel,
      vestLevel: this.inventory.vestLevel,
      alive: this.alive,
      koTimer: 0,
    });
    // Hide local soldier body in FPP or full scoped ADS so it never blocks camera
    const showBody = this.perspective === 'tpp' && !this.ads;
    this.localRig.root.visible = showBody;

    // Send input state to multiplayer server at 20Hz
    this.netSendAccum += dt;
    if (this.netSendAccum >= 0.05) {
      this.netSendAccum = 0;
      this.sendNet({
        type: 'input',
        x: this.playerPos.x,
        y: this.playerPos.y,
        z: this.playerPos.z,
        yaw: this.playerYaw,
        pitch: this.playerPitch,
        vx: this.playerVel.x,
        vz: this.playerVel.z,
        crouching: this.crouching,
        sprinting: this.sprinting,
        ads: this.ads,
        activeWeapon: this.getActiveWeaponId(),
      });
    }
  }

  private updateGameplayCamera(dt: number): void {
    const spec = WEAPONS[this.getActiveWeaponId()];
    const targetFov = this.ads ? spec.adsFov : this.sprinting ? 76 : 70;
    this.currentFov += (targetFov - this.currentFov) * (1 - Math.exp(-14 * dt));
    if (Math.abs(this.camera.fov - this.currentFov) > 0.05) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    const eyeH = this.crouching ? 1.12 : 1.58;
    const effYaw = this.playerYaw + this.recoilYawOffset;
    const effPitch = THREE.MathUtils.clamp(this.playerPitch + this.recoilPitchOffset, -1.3, 1.3);

    // Trauma camera shake
    const shakeAmt = this.trauma * this.trauma * 0.032;
    const shakeX = (Math.random() - 0.5) * shakeAmt;
    const shakeY = (Math.random() - 0.5) * shakeAmt;

    // Aim direction vector
    const cosP = Math.cos(effPitch + shakeY);
    const sinP = Math.sin(effPitch + shakeY);
    const sinY = Math.sin(effYaw + shakeX);
    const cosY = Math.cos(effYaw + shakeX);

    const lookDirX = -sinY * cosP;
    const lookDirY = sinP;
    const lookDirZ = -cosY * cosP;

    const anchorX = this.playerPos.x;
    const anchorY = this.playerPos.y + eyeH;
    const anchorZ = this.playerPos.z;

    if (this.perspective === 'fpp' || this.ads) {
      // First-Person / Scoped ADS camera directly at eye level
      _v1.set(anchorX, anchorY, anchorZ);
      _v2.set(anchorX + lookDirX * 40, anchorY + lookDirY * 40, anchorZ + lookDirZ * 40);
      this.camPosCurrent.copy(_v1);
      this.camLookCurrent.copy(_v2);
    } else {
      // PUBG Third-Person Over-Right-Shoulder Camera with wall collision pull-in
      const rightX = cosY;
      const rightZ = -sinY;
      const shoulderOffset = 0.62;
      const backDist = 3.35;

      const desiredX = anchorX + rightX * shoulderOffset - lookDirX * backDist;
      const desiredY = Math.max(
        groundHeightAt(anchorX - lookDirX * backDist, anchorZ - lookDirZ * backDist, this.mapId) + 0.55,
        anchorY + 0.25 - lookDirY * backDist,
      );
      const desiredZ = anchorZ + rightZ * shoulderOffset - lookDirZ * backDist;

      // Wall pull-in ray check
      const wallHit = traceWorldObstruction(
        { x: anchorX, y: anchorY, z: anchorZ },
        { x: desiredX, y: desiredY, z: desiredZ },
        this.mapId,
      );

      let finalX = desiredX;
      let finalY = desiredY;
      let finalZ = desiredZ;
      if (wallHit && wallHit.t < 0.96) {
        const pullT = Math.max(0.25, wallHit.t - 0.12);
        finalX = anchorX + (desiredX - anchorX) * pullT;
        finalY = anchorY + (desiredY - anchorY) * pullT;
        finalZ = anchorZ + (desiredZ - anchorZ) * pullT;
      }

      _v1.set(finalX, finalY, finalZ);
      _v2.set(
        anchorX + rightX * 0.25 + lookDirX * 45,
        anchorY + lookDirY * 45,
        anchorZ + rightZ * 0.25 + lookDirZ * 45,
      );

      if (!this.camInitialized) {
        this.camPosCurrent.copy(_v1);
        this.camLookCurrent.copy(_v2);
        this.camInitialized = true;
      } else {
        const damp = 1 - Math.exp(-18 * dt);
        this.camPosCurrent.lerp(_v1, damp);
        this.camLookCurrent.lerp(_v2, damp);
      }
    }

    this.camera.position.copy(this.camPosCurrent);
    this.camera.lookAt(this.camLookCurrent);
  }

  private updateRemoteActors(dt: number): void {
    const posDamp = 1 - Math.exp(-12 * dt);
    for (const actor of this.remoteActors.values()) {
      const s = actor.state;
      _v1.set(s.x, s.y, s.z);
      actor.renderPos.lerp(_v1, posDamp);

      // Shortest angular interpolation for yaw
      let yawDiff = s.yaw - actor.renderYaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      actor.renderYaw += yawDiff * posDamp;
      actor.renderPitch += (s.pitch - actor.renderPitch) * posDamp;

      actor.rig.root.position.copy(actor.renderPos);
      actor.rig.root.rotation.y = actor.renderYaw;

      const speed = Math.hypot(s.vx, s.vz);
      actor.rig.updateVisuals({
        dt,
        speed,
        crouching: s.crouching,
        sprinting: s.sprinting,
        ads: s.ads,
        pitch: actor.renderPitch,
        weaponId: s.activeWeapon,
        helmetLevel: s.helmetLevel,
        vestLevel: s.vestLevel,
        alive: s.alive,
        koTimer: s.koTimer,
      });
    }
  }

  private updateTracers(dt: number): void {
    let anyChange = false;
    for (let i = 0; i < TRACER_POOL_SIZE; i++) {
      const slot = this.tracerPool[i];
      if (!slot.active) continue;
      anyChange = true;
      const { prevPos, nextPos, expired } = stepProjectile(slot.proj, dt);
      const wallHit = traceWorldObstruction(prevPos, nextPos, this.mapId);
      if (wallHit) {
        this.spawnParticleBurst(wallHit.point, 5, wallHit.kind === 'terrain' ? 0x9c8e72 : 0xffd27a);
        slot.active = false;
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.tracerInst.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      if (expired) {
        slot.active = false;
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.tracerInst.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      _v1.set(nextPos.x, nextPos.y, nextPos.z);
      _v2.set(slot.proj.vel.x, slot.proj.vel.y, slot.proj.vel.z).normalize();
      _quat.setFromUnitVectors(_v3.set(0, 0, 1), _v2);
      _dummy.position.copy(_v1);
      _dummy.quaternion.copy(_quat);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      this.tracerInst.setMatrixAt(i, _dummy.matrix);
    }
    if (anyChange) {
      this.tracerInst.instanceMatrix.needsUpdate = true;
    }
  }

  private updateParticles(dt: number): void {
    let dirty = false;
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particlePool[i];
      if (!p.active) continue;
      dirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.particleInst.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      p.vel.y -= 12 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const s = p.scale * (1 - p.age / p.maxAge);
      _dummy.position.copy(p.pos);
      _dummy.quaternion.setFromAxisAngle(_up, p.age * 8);
      _dummy.scale.setScalar(Math.max(0.01, s));
      _dummy.updateMatrix();
      this.particleInst.setMatrixAt(i, _dummy.matrix);
    }
    if (dirty) {
      this.particleInst.instanceMatrix.needsUpdate = true;
    }
  }

  private emitHud(): void {
    const yawDeg = (((-this.playerYaw * 180) / Math.PI) % 360 + 360) % 360;
    const otherPlayers: HudSnapshot['otherPlayers'] = [];
    const teammates: HudTeammate[] = [];
    for (const actor of this.remoteActors.values()) {
      otherPlayers.push({
        x: actor.state.x,
        z: actor.state.z,
        alive: actor.state.alive,
        isBot: actor.state.isBot,
        teamId: actor.state.teamId,
      });
      if (actor.isTeammate) {
        teammates.push({
          id: actor.state.id,
          name: actor.state.name,
          hp: Math.round(actor.state.hp),
          maxHp: actor.state.maxHp,
          alive: actor.state.alive,
          kills: actor.state.kills,
          x: actor.state.x,
          z: actor.state.z,
          distance: Math.round(
            Math.hypot(actor.state.x - this.playerPos.x, actor.state.z - this.playerPos.z),
          ),
          colorIndex: actor.squadColorIndex,
        });
      }
    }

    this.callbacks.onHudUpdate({
      connected: this.connected,
      roomCode: this.roomCode,
      mapId: this.mapId,
      teamId: this.teamId,
      squadCode: this.squadCode,
      humanCount: this.humanCount,
      aliveCount: this.aliveCount,
      totalPlayers: this.totalPlayers,
      hp: Math.round(this.hp),
      maxHp: this.maxHp,
      inBlueZone: isOutsideBlueZone(this.playerPos.x, this.playerPos.z, this.zone),
      crouching: this.crouching,
      sprinting: this.sprinting,
      ads: this.ads,
      reloading: this.reloading,
      reloadProgress: this.reloading ? Math.min(1, this.reloadTimer / this.reloadDuration) : 0,
      healing: this.healing,
      healProgress: this.healing ? Math.min(1, this.healTimer / this.healDuration) : 0,
      perspective: this.perspective,
      inventory: {
        ...this.inventory,
        slots: [...this.inventory.slots] as LocalInventory['slots'],
        ammo: { ...this.inventory.ammo },
      },
      zone: this.zone,
      nearbyLoot: this.findNearbyLoot(),
      killFeed: this.killFeed,
      kills: this.kills,
      damageDealt: Math.round(this.damageDealt),
      yawDeg: Math.round(yawDeg),
      playerX: this.playerPos.x,
      playerZ: this.playerPos.z,
      airdrop: this.airdrop,
      pointerLocked: this.pointerLocked,
      hitMarker: this.hitMarker,
      damageIndicatorAngle: this.damageIndicatorAngle,
      damageIndicatorSeq: this.damageIndicatorSeq,
      mapOpen: this.mapOpen,
      muted: this.audio.muted,
      teammates,
      otherPlayers,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.closeWebSocket();
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    this.renderer.domElement.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('mousemove', this.onMouseMoveBound);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenuBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.removeEventListener('blur', this.onBlurBound);
    document.removeEventListener('visibilitychange', this.onBlurBound);
    this.world.dispose();
    this.textures.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
