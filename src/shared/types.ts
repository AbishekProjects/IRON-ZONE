export type WeaponId = 'm416' | 'kar98k' | 'ump45' | 'sks' | 'p1911';

export type MapId = 'erangel' | 'miramar' | 'vikendi';

export type AmmoType = '556' | '762' | '45acp';

export type PerspectiveMode = 'tpp' | 'fpp';

export type GameShellState = 'title' | 'playing' | 'paused' | 'gameover';

export type HitZone = 'head' | 'torso' | 'limb';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  category: 'AR' | 'SR' | 'SMG' | 'DMR' | 'PISTOL';
  roleLabel: string;
  ammoType: AmmoType;
  magSize: number;
  damage: number;
  headshotMult: number;
  fireRateMs: number;
  reloadTimeMs: number;
  muzzleVelocity: number; // In-world m/s for visible realistic lead & drop
  displayMuzzleVelocity: number; // Real-world m/s spec shown in HUD
  gravityScale: number;
  drag: number; // Aerodynamic drag per second
  dropoffStart: number; // Distance in meters before ballistic dropoff
  dropoffEnd: number;
  minDamageRatio: number;
  recoilPitch: number; // Radians kick upward per shot
  recoilYaw: number; // Max horizontal recoil per shot
  hipSpread: number;
  adsSpread: number;
  adsFov: number;
  scopeType: 'iron' | 'reddot' | 'acog4x' | 'scope8x';
  auto: boolean;
  moveSpeedMult: number;
  colorHex: number;
}

export interface WeaponSlotState {
  weaponId: WeaponId;
  mag: number;
}

export type LootKind =
  | 'weapon'
  | 'ammo'
  | 'medkit'
  | 'bandage'
  | 'helmet'
  | 'vest';

export interface LootItem {
  id: string;
  kind: LootKind;
  x: number;
  y: number;
  z: number;
  weaponId?: WeaponId;
  ammoType?: AmmoType;
  amount?: number;
  armorLevel?: 1 | 2 | 3;
  isAirdrop?: boolean;
  label: string;
}

export interface PlayerNetState {
  id: string;
  name: string;
  isBot: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vz: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  crouching: boolean;
  sprinting: boolean;
  ads: boolean;
  activeWeapon: WeaponId;
  helmetLevel: 0 | 1 | 2 | 3;
  vestLevel: 0 | 1 | 2 | 3;
  kills: number;
  damageDealt: number;
  koTimer: number; // > 0 when freshly knocked/eliminated for topple animation
  teamId: string | null;
}

export interface SquadMemberState {
  id: string;
  name: string;
  ready: boolean;
  isLeader: boolean;
  colorIndex: number;
}

export interface SquadLobbyState {
  squadCode: string;
  roomCode: string;
  mapId: MapId;
  members: SquadMemberState[];
  maxMembers: number;
}

export interface HudTeammate {
  id: string;
  name: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  kills: number;
  x: number;
  z: number;
  distance: number;
  colorIndex: number;
}

export interface LocalInventory {
  slots: [WeaponSlotState | null, WeaponSlotState | null, WeaponSlotState | null];
  activeSlot: 0 | 1 | 2;
  ammo: Record<AmmoType, number>;
  medkits: number;
  bandages: number;
  helmetLevel: 0 | 1 | 2 | 3;
  vestLevel: 0 | 1 | 2 | 3;
  zeroingDistance: 100 | 200;
}

export interface ZoneState {
  phase: number;
  status: 'waiting' | 'shrinking' | 'final';
  timeRemaining: number;
  currentCenterX: number;
  currentCenterZ: number;
  currentRadius: number;
  nextCenterX: number;
  nextCenterZ: number;
  nextRadius: number;
  damagePerSecond: number;
}

export interface AirdropState {
  id: string;
  x: number;
  y: number;
  z: number;
  groundY: number;
  landed: boolean;
  looted: boolean;
}

export interface KillFeedEvent {
  id: string;
  killerName: string;
  victimName: string;
  weaponId: WeaponId | 'zone';
  headshot: boolean;
  distance: number;
  timestamp: number;
}

export interface MatchSummary {
  victory: boolean;
  rank: number;
  totalPlayers: number;
  kills: number;
  damageDealt: number;
  longestKill: number;
  survivalSec: number;
  eliminatedBy: string;
}

export interface HudSnapshot {
  connected: boolean;
  roomCode: string;
  mapId: MapId;
  teamId: string | null;
  squadCode: string | null;
  humanCount: number;
  aliveCount: number;
  totalPlayers: number;
  hp: number;
  maxHp: number;
  inBlueZone: boolean;
  crouching: boolean;
  sprinting: boolean;
  ads: boolean;
  reloading: boolean;
  reloadProgress: number;
  healing: boolean;
  healProgress: number;
  perspective: PerspectiveMode;
  inventory: LocalInventory;
  zone: ZoneState;
  nearbyLoot: LootItem | null;
  killFeed: KillFeedEvent[];
  kills: number;
  damageDealt: number;
  yawDeg: number;
  playerX: number;
  playerZ: number;
  airdrop: AirdropState | null;
  pointerLocked: boolean;
  hitMarker: { type: 'body' | 'head' | 'kill'; seq: number } | null;
  damageIndicatorAngle: number | null;
  damageIndicatorSeq: number;
  mapOpen: boolean;
  muted: boolean;
  teammates: HudTeammate[];
  otherPlayers: Array<{ x: number; z: number; alive: boolean; isBot: boolean; teamId: string | null }>;
}

// WebSocket Protocol Messages
export type ClientMessage =
  | { type: 'join'; roomCode: string; name: string; mapId?: MapId; teamId?: string | null }
  | { type: 'squad:join'; squadCode: string; name: string; mapId: MapId; roomCode: string }
  | { type: 'squad:update'; mapId: MapId; roomCode: string; name?: string }
  | { type: 'squad:ready'; ready: boolean }
  | { type: 'squad:deploy'; mapId: MapId; roomCode: string }
  | { type: 'squad:leave' }
  | {
      type: 'input';
      x: number;
      y: number;
      z: number;
      yaw: number;
      pitch: number;
      vx: number;
      vz: number;
      crouching: boolean;
      sprinting: boolean;
      ads: boolean;
      activeWeapon: WeaponId;
    }
  | {
      type: 'fire';
      shotId: string;
      weaponId: WeaponId;
      origin: Vec3;
      direction: Vec3;
      zeroingDistance: number;
    }
  | { type: 'loot'; lootId: string }
  | { type: 'heal'; amount: number }
  | { type: 'redeploy' };

export type ServerMessage =
  | {
      type: 'welcome';
      playerId: string;
      roomCode: string;
      mapId: MapId;
      teamId: string | null;
      players: PlayerNetState[];
      loot: LootItem[];
      zone: ZoneState;
      airdrop: AirdropState | null;
      humanCount: number;
      totalPlayers: number;
      spawn: Vec3 & { yaw: number };
    }
  | {
      type: 'squad:state';
      squad: SquadLobbyState;
    }
  | {
      type: 'squad:launch';
      squadCode: string;
      roomCode: string;
      mapId: MapId;
    }
  | {
      type: 'squad:error';
      message: string;
    }
  | {
      type: 'snapshot';
      players: PlayerNetState[];
      zone: ZoneState;
      airdrop: AirdropState | null;
      humanCount: number;
      aliveCount: number;
    }
  | {
      type: 'shot';
      shotId: string;
      shooterId: string;
      weaponId: WeaponId;
      origin: Vec3;
      direction: Vec3;
      muzzleVelocity: number;
      gravityScale: number;
      drag: number;
    }
  | {
      type: 'hit';
      shooterId: string;
      targetId: string;
      damage: number;
      zone: HitZone;
      hitPos: Vec3;
      killed: boolean;
      distance: number;
      remainingHp: number;
    }
  | {
      type: 'loot:taken';
      lootId: string;
      playerId: string;
      item: LootItem;
    }
  | {
      type: 'loot:spawned';
      items: LootItem[];
    }
  | {
      type: 'kill';
      event: KillFeedEvent;
    }
  | {
      type: 'match:end';
      summary: MatchSummary;
    };
