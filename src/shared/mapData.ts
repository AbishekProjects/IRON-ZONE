import type { LootItem, MapId, Vec3, WeaponId } from './types';

export const PLAYABLE_RADIUS = 112;
export const TERRAIN_EXTENT = 215;
export const WATER_LEVEL = -1.8;

export interface AabbCollider {
  id: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  kind: 'wall' | 'crate' | 'rock' | 'tower';
}

export interface StructureSpec {
  id: string;
  name: string;
  kind:
    | 'house'
    | 'warehouse'
    | 'container'
    | 'watchtower'
    | 'radio_tower'
    | 'oil_derrick'
    | 'cosmodrome_tower'
    | 'sandbag'
    | 'crate_cluster';
  x: number;
  z: number;
  yaw: number;
  width: number;
  depth: number;
  height: number;
  color: number;
  roofColor: number;
  doorSide?: 'north' | 'south' | 'east' | 'west';
}

export interface TreeSpec {
  x: number;
  z: number;
  scale: number;
  tint: number;
  kind: 'pine' | 'cactus' | 'snow_spruce';
}

export interface RockSpec {
  x: number;
  z: number;
  radius: number;
  height: number;
  rotY: number;
}

export interface GrassTuftSpec {
  x: number;
  z: number;
  scale: number;
  rotY: number;
  tint: number;
}

export interface RoadSegmentSpec {
  isNorthSouth: boolean;
  start: number;
  end: number;
  fixedCoord: number;
  width: number;
}

export interface LandmarkLabel {
  name: string;
  x: number;
  z: number;
}

export interface MapAtmosphere {
  skyZenithHex: number;
  skyHorizonHex: number;
  sunColorHex: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  hemiSkyHex: number;
  hemiGroundHex: number;
  hemiIntensity: number;
  fogColorHex: number;
  fogDensity: number;
  waterColorHex: number;
  waterRoughness: number;
  waterMetalness: number;
  isFrozenWater: boolean;
  ambientParticleMode: 'dust' | 'sand' | 'snow';
  minimapWaterHex: string;
  minimapLandHex: string;
  minimapCoastHex: string;
  minimapHillHex: string;
}

export interface MapDefinition {
  id: MapId;
  name: string;
  subtitle: string;
  biomeLabel: string;
  defaultRoom: string;
  atmosphere: MapAtmosphere;
  groundHeightAt: (x: number, z: number) => number;
  structures: StructureSpec[];
  roads: RoadSegmentSpec[];
  landmarks: LandmarkLabel[];
  rocks: RockSpec[];
  trees: TreeSpec[];
  grassTufts: GrassTuftSpec[];
  staticColliders: AabbCollider[];
  spawnPoints: Array<{ x: number; z: number; yaw: number }>;
  generateInitialLoot: () => LootItem[];
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- 1. ERANGEL HIGHLANDS HEIGHTFIELD ---
function erangelHeight(x: number, z: number): number {
  const dist = Math.hypot(x, z);
  let h =
    Math.sin(x * 0.032) * Math.cos(z * 0.028) * 3.8 +
    Math.sin((x + z) * 0.019) * 2.4 +
    Math.cos(x * 0.065 - z * 0.05) * 1.1 +
    3.6;

  const dRadio = Math.hypot(x - 0, z + 48);
  h += 10.5 * Math.exp(-(dRadio * dRadio) / (2 * 26 * 26));

  const dPine = Math.hypot(x + 46, z - 44);
  h += 6.2 * Math.exp(-(dPine * dPine) / (2 * 24 * 24));

  const flattenZones = [
    { cx: -50, cz: -8, r: 24, target: 3.6 },
    { cx: 52, cz: -6, r: 24, target: 2.8 },
    { cx: 0, cz: 6, r: 16, target: 3.2 },
    { cx: 8, cz: 58, r: 20, target: 2.4 },
  ];
  for (const fz of flattenZones) {
    const df = Math.hypot(x - fz.cx, z - fz.cz);
    if (df < fz.r) {
      const t = 1 - df / fz.r;
      const blend = t * t * (3 - 2 * t);
      h = h * (1 - blend * 0.85) + fz.target * (blend * 0.85);
    }
  }

  if (dist > PLAYABLE_RADIUS - 12) {
    const edgeT = Math.min(1, (dist - (PLAYABLE_RADIUS - 12)) / 36);
    const smooth = edgeT * edgeT * (3 - 2 * edgeT);
    h = h * (1 - smooth) + (WATER_LEVEL - 3.2) * smooth;
  }
  return h;
}

// --- 2. MIRAMAR CANYON HEIGHTFIELD ---
function miramarHeight(x: number, z: number): number {
  const dist = Math.hypot(x, z);
  let h =
    Math.sin(x * 0.024) * Math.cos(z * 0.025) * 4.2 +
    Math.cos((x - z) * 0.022) * 2.8 +
    Math.sin(x * 0.07 + z * 0.055) * 0.9 +
    4.0;

  // Flat-topped central canyon mesa at (0, -44) for Oil Refinery Derrick
  const dMesa = Math.hypot(x, z + 44);
  const mesaProfile = 1 / (1 + Math.exp((dMesa - 24) * 0.25));
  h += 9.8 * mesaProfile;

  // Western sandstone ridge
  const dWest = Math.hypot(x + 56, z + 18);
  h += 7.5 * (1 / (1 + Math.exp((dWest - 18) * 0.22)));

  // Dry canyon riverbed cut running SE to SW
  const riverZ = 18 + Math.sin(x * 0.04) * 10;
  const dRiver = Math.abs(z - riverZ);
  if (dRiver < 12) {
    const rt = 1 - dRiver / 12;
    h -= 2.4 * rt * rt;
  }

  // Flatten tactical compounds (El Pozo, Hacienda, Refinery base, Canyon Outpost)
  const flats = [
    { cx: -48, cz: -4, r: 22, target: 4.1 },
    { cx: 48, cz: -10, r: 24, target: 3.5 },
    { cx: 0, cz: 4, r: 16, target: 3.1 },
    { cx: 12, cz: 56, r: 20, target: 3.2 },
  ];
  for (const fz of flats) {
    const df = Math.hypot(x - fz.cx, z - fz.cz);
    if (df < fz.r) {
      const t = 1 - df / fz.r;
      const blend = t * t * (3 - 2 * t);
      h = h * (1 - blend * 0.85) + fz.target * (blend * 0.85);
    }
  }

  // Outer canyon rim drops into desert bay
  if (dist > PLAYABLE_RADIUS - 10) {
    const edgeT = Math.min(1, (dist - (PLAYABLE_RADIUS - 10)) / 36);
    const smooth = edgeT * edgeT * (3 - 2 * edgeT);
    h = h * (1 - smooth) + (WATER_LEVEL - 3.0) * smooth;
  }
  return h;
}

// --- 3. VIKENDI TUNDRA HEIGHTFIELD ---
function vikendiHeight(x: number, z: number): number {
  const dist = Math.hypot(x, z);
  let h =
    Math.sin(x * 0.028) * Math.cos(z * 0.03) * 4.4 +
    Math.sin((x + z) * 0.021) * 2.6 +
    Math.cos(x * 0.055) * 1.2 +
    4.2;

  // Northern Cosmodrome Mountain Ridge at (0, -50)
  const dCosmo = Math.hypot(x, z + 50);
  h += 11.2 * Math.exp(-(dCosmo * dCosmo) / (2 * 28 * 28));

  // Eastern Alpine Peak
  const dPeak = Math.hypot(x - 56, z - 36);
  h += 8.6 * Math.exp(-(dPeak * dPeak) / (2 * 25 * 25));

  // Central-West Frozen Glacial Basin (flat walkable ice shelf at y = 0.8m)
  const dLake = Math.hypot(x + 12, z - 4);
  if (dLake < 22) {
    const lt = 1 - dLake / 22;
    const blend = lt * lt * (3 - 2 * lt);
    h = h * (1 - blend * 0.94) + 0.85 * (blend * 0.94);
  }

  const flats = [
    { cx: -52, cz: -10, r: 22, target: 4.0 },
    { cx: 50, cz: -8, r: 22, target: 3.6 },
    { cx: 10, cz: 58, r: 20, target: 3.2 },
  ];
  for (const fz of flats) {
    const df = Math.hypot(x - fz.cx, z - fz.cz);
    if (df < fz.r) {
      const t = 1 - df / fz.r;
      const blend = t * t * (3 - 2 * t);
      h = h * (1 - blend * 0.84) + fz.target * (blend * 0.84);
    }
  }

  if (dist > PLAYABLE_RADIUS - 12) {
    const edgeT = Math.min(1, (dist - (PLAYABLE_RADIUS - 12)) / 36);
    const smooth = edgeT * edgeT * (3 - 2 * edgeT);
    h = h * (1 - smooth) + (WATER_LEVEL - 3.4) * smooth;
  }
  return h;
}

const DEFAULT_SPAWN_POINTS: Array<{ x: number; z: number; yaw: number }> = [
  { x: 2, z: 28, yaw: 0 },
  { x: -24, z: 24, yaw: -0.45 },
  { x: 28, z: 22, yaw: 0.5 },
  { x: -30, z: -26, yaw: -2.4 },
  { x: 30, z: -28, yaw: 2.3 },
  { x: -68, z: -2, yaw: -1.5 },
  { x: 68, z: 10, yaw: 1.7 },
  { x: -16, z: 64, yaw: -0.25 },
  { x: 36, z: 62, yaw: 0.6 },
  { x: -64, z: 36, yaw: -0.9 },
  { x: 64, z: -34, yaw: 2.1 },
  { x: -14, z: -72, yaw: 3.0 },
  { x: 22, z: -70, yaw: 2.8 },
  { x: -66, z: -38, yaw: -2.2 },
  { x: 74, z: 34, yaw: 1.2 },
  { x: -34, z: 72, yaw: -0.5 },
];

function buildCollidersForMap(
  structures: StructureSpec[],
  rocks: RockSpec[],
  heightFn: (x: number, z: number) => number,
): AabbCollider[] {
  const cols: AabbCollider[] = [];

  for (const s of structures) {
    const baseY = heightFn(s.x, s.z) - 0.6;
    const hw = s.width / 2;
    const hd = s.depth / 2;

    if (s.kind === 'house' || s.kind === 'warehouse') {
      const wallT = 0.45;
      const doorW = s.kind === 'warehouse' ? 3.8 : 2.2;
      const wallTop = baseY + s.height + 0.6;

      const addWallX = (zCenter: number, hasDoor: boolean, tag: string) => {
        if (!hasDoor) {
          cols.push({
            id: `${s.id}_${tag}`,
            minX: s.x - hw,
            maxX: s.x + hw,
            minY: baseY,
            maxY: wallTop,
            minZ: zCenter - wallT / 2,
            maxZ: zCenter + wallT / 2,
            kind: 'wall',
          });
        } else {
          cols.push({
            id: `${s.id}_${tag}_l`,
            minX: s.x - hw,
            maxX: s.x - doorW / 2,
            minY: baseY,
            maxY: wallTop,
            minZ: zCenter - wallT / 2,
            maxZ: zCenter + wallT / 2,
            kind: 'wall',
          });
          cols.push({
            id: `${s.id}_${tag}_r`,
            minX: s.x + doorW / 2,
            maxX: s.x + hw,
            minY: baseY,
            maxY: wallTop,
            minZ: zCenter - wallT / 2,
            maxZ: zCenter + wallT / 2,
            kind: 'wall',
          });
        }
      };

      const addWallZ = (xCenter: number, hasDoor: boolean, tag: string) => {
        if (!hasDoor) {
          cols.push({
            id: `${s.id}_${tag}`,
            minX: xCenter - wallT / 2,
            maxX: xCenter + wallT / 2,
            minY: baseY,
            maxY: wallTop,
            minZ: s.z - hd,
            maxZ: s.z + hd,
            kind: 'wall',
          });
        } else {
          cols.push({
            id: `${s.id}_${tag}_n`,
            minX: xCenter - wallT / 2,
            maxX: xCenter + wallT / 2,
            minY: baseY,
            maxY: wallTop,
            minZ: s.z - hd,
            maxZ: s.z - doorW / 2,
            kind: 'wall',
          });
          cols.push({
            id: `${s.id}_${tag}_s`,
            minX: xCenter - wallT / 2,
            maxX: xCenter + wallT / 2,
            minY: baseY,
            maxY: wallTop,
            minZ: s.z + doorW / 2,
            maxZ: s.z + hd,
            kind: 'wall',
          });
        }
      };

      addWallX(s.z - hd, s.doorSide === 'north', 'n');
      addWallX(s.z + hd, s.doorSide === 'south', 's');
      addWallZ(s.x - hw, s.doorSide === 'west', 'w');
      addWallZ(s.x + hw, s.doorSide === 'east', 'e');
    } else if (
      s.kind === 'radio_tower' ||
      s.kind === 'oil_derrick' ||
      s.kind === 'cosmodrome_tower'
    ) {
      const legOff = 2.6;
      const legR = 0.55;
      const offsets = [
        [-legOff, -legOff],
        [legOff, -legOff],
        [-legOff, legOff],
        [legOff, legOff],
      ];
      offsets.forEach(([ox, oz], idx) => {
        cols.push({
          id: `${s.id}_leg_${idx}`,
          minX: s.x + ox - legR,
          maxX: s.x + ox + legR,
          minY: baseY,
          maxY: baseY + 6,
          minZ: s.z + oz - legR,
          maxZ: s.z + oz + legR,
          kind: 'tower',
        });
      });
    } else if (s.kind === 'watchtower') {
      const legOff = 1.45;
      const legR = 0.25;
      const offsets = [
        [-legOff, -legOff],
        [legOff, -legOff],
        [-legOff, legOff],
        [legOff, legOff],
      ];
      offsets.forEach(([ox, oz], idx) => {
        cols.push({
          id: `${s.id}_post_${idx}`,
          minX: s.x + ox - legR,
          maxX: s.x + ox + legR,
          minY: baseY,
          maxY: baseY + s.height,
          minZ: s.z + oz - legR,
          maxZ: s.z + oz + legR,
          kind: 'tower',
        });
      });
    } else {
      cols.push({
        id: s.id,
        minX: s.x - hw,
        maxX: s.x + hw,
        minY: baseY,
        maxY: baseY + s.height + 0.6,
        minZ: s.z - hd,
        maxZ: s.z + hd,
        kind: s.kind === 'container' ? 'wall' : 'crate',
      });
    }
  }

  rocks.forEach((rk, i) => {
    const baseY = heightFn(rk.x, rk.z) - 0.5;
    const r = rk.radius * 0.78;
    cols.push({
      id: `rock_${i}`,
      minX: rk.x - r,
      maxX: rk.x + r,
      minY: baseY,
      maxY: baseY + rk.height + 0.4,
      minZ: rk.z - r,
      maxZ: rk.z + r,
      kind: 'rock',
    });
  });

  return cols;
}

function generateMapProps(
  seedBase: number,
  structures: StructureSpec[],
  roads: RoadSegmentSpec[],
  treeKind: TreeSpec['kind'],
  treeTarget: number,
  rockTarget: number,
  tuftTarget: number,
  skipZone?: (x: number, z: number) => boolean,
): { rocks: RockSpec[]; trees: TreeSpec[]; grassTufts: GrassTuftSpec[] } {
  const isBlocked = (x: number, z: number, pad: number) => {
    if (Math.hypot(x - 2, z - 24) < 13.5) return true;
    if (skipZone && skipZone(x, z)) return true;
    for (const r of roads) {
      if (r.isNorthSouth) {
        if (Math.abs(x - r.fixedCoord) < r.width * 0.5 + 3.8 && z > r.start - 3 && z < r.end + 3) {
          return true;
        }
      } else {
        if (Math.abs(z - r.fixedCoord) < r.width * 0.5 + 3.8 && x > r.start - 3 && x < r.end + 3) {
          return true;
        }
      }
    }
    for (const s of structures) {
      const hw = s.width * 0.5 + pad;
      const hd = s.depth * 0.5 + pad;
      if (Math.abs(x - s.x) < hw && Math.abs(z - s.z) < hd) return true;
    }
    for (const sp of DEFAULT_SPAWN_POINTS) {
      if (Math.hypot(x - sp.x, z - sp.z) < 4.5) return true;
    }
    return false;
  };

  const randR = mulberry32(seedBase + 101);
  const rocks: RockSpec[] = [];
  for (let i = 0; i < rockTarget; i++) {
    const angle = randR() * Math.PI * 2;
    const r = 14 + Math.sqrt(randR()) * (PLAYABLE_RADIUS - 18);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (isBlocked(x, z, 5.5)) continue;
    const radius = 1.4 + randR() * 2.2;
    rocks.push({
      x: Math.round(x * 10) / 10,
      z: Math.round(z * 10) / 10,
      radius: Math.round(radius * 10) / 10,
      height: Math.round(radius * (0.75 + randR() * 0.65) * 10) / 10,
      rotY: randR() * Math.PI * 2,
    });
  }
  for (let i = 0; i < 38; i++) {
    const angle = (i / 38) * Math.PI * 2 + randR() * 0.12;
    const r = PLAYABLE_RADIUS - 2 + randR() * 14;
    rocks.push({
      x: Math.cos(angle) * r,
      z: Math.sin(angle) * r,
      radius: 2.6 + randR() * 2.8,
      height: 2.2 + randR() * 2.6,
      rotY: randR() * Math.PI * 2,
    });
  }

  const randT = mulberry32(seedBase + 202);
  const trees: TreeSpec[] = [];
  for (let i = 0; i < treeTarget; i++) {
    const angle = randT() * Math.PI * 2;
    const r = 14 + Math.sqrt(randT()) * (PLAYABLE_RADIUS - 21);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (isBlocked(x, z, 6.2)) continue;
    let tooClose = false;
    for (const rk of rocks) {
      if (Math.hypot(x - rk.x, z - rk.z) < rk.radius + 2.5) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    trees.push({
      x: Math.round(x * 10) / 10,
      z: Math.round(z * 10) / 10,
      scale: 0.85 + randT() * 0.36,
      tint: randT(),
      kind: treeKind,
    });
  }

  const randG = mulberry32(seedBase + 303);
  const grassTufts: GrassTuftSpec[] = [];
  for (let i = 0; i < tuftTarget; i++) {
    const angle = randG() * Math.PI * 2;
    const r = 6 + Math.sqrt(randG()) * (PLAYABLE_RADIUS - 16);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    if (isBlocked(x, z, 1.5)) continue;
    grassTufts.push({
      x: Math.round(x * 10) / 10,
      z: Math.round(z * 10) / 10,
      scale: 0.65 + randG() * 0.75,
      rotY: randG() * Math.PI * 2,
      tint: randG(),
    });
  }

  return { rocks, trees, grassTufts };
}

function makeLootGenerator(
  seed: number,
  heightFn: (x: number, z: number) => number,
): () => LootItem[] {
  return () => {
    const rand = mulberry32(seed);
    const items: LootItem[] = [];
    let idx = 0;

    const lootSpots: Array<{ x: number; z: number; guaranteed?: WeaponId | 'armor' | 'medkit' }> = [
      { x: 5.5, z: 22, guaranteed: 'kar98k' },
      { x: -2.5, z: 18, guaranteed: 'armor' },
      { x: 1.5, z: 12, guaranteed: 'medkit' },
      { x: -13, z: 14, guaranteed: 'm416' },
      { x: 5, z: 8, guaranteed: 'ump45' },
      { x: -5, z: 1, guaranteed: 'sks' },
      { x: -54, z: -18, guaranteed: 'm416' },
      { x: -38, z: -8, guaranteed: 'kar98k' },
      { x: -56, z: 4, guaranteed: 'sks' },
      { x: -48, z: -10, guaranteed: 'armor' },
      { x: -44, z: -2, guaranteed: 'medkit' },
      { x: 56, z: -12, guaranteed: 'm416' },
      { x: 53, z: -10, guaranteed: 'armor' },
      { x: 46, z: -2, guaranteed: 'kar98k' },
      { x: 49, z: 6, guaranteed: 'sks' },
      { x: 40, z: -16, guaranteed: 'medkit' },
      { x: 11, z: -42, guaranteed: 'kar98k' },
      { x: -4, z: -44, guaranteed: 'armor' },
      { x: 4, z: -42, guaranteed: 'medkit' },
      { x: 10, z: 60, guaranteed: 'm416' },
      { x: 6, z: 58, guaranteed: 'armor' },
      { x: -1, z: 48, guaranteed: 'ump45' },
      { x: 20, z: 50, guaranteed: 'sks' },
      { x: -44, z: 46, guaranteed: 'kar98k' },
      { x: -38, z: 44, guaranteed: 'medkit' },
      { x: 32, z: -44, guaranteed: 'm416' },
      { x: 28, z: -44, guaranteed: 'armor' },
    ];

    const weaponPool: WeaponId[] = ['m416', 'kar98k', 'sks', 'ump45'];
    for (const spot of lootSpots) {
      const y = heightFn(spot.x, spot.z);
      if (spot.guaranteed === 'armor') {
        const isHelmet = idx % 2 === 0;
        const lvl: 1 | 2 | 3 = rand() > 0.65 ? 3 : rand() > 0.3 ? 2 : 1;
        items.push({
          id: `loot_${idx++}`,
          kind: isHelmet ? 'helmet' : 'vest',
          x: spot.x,
          y,
          z: spot.z,
          armorLevel: lvl,
          label: isHelmet ? `Tactical Helmet Lv.${lvl}` : `Ballistic Vest Lv.${lvl}`,
        });
      } else if (spot.guaranteed === 'medkit') {
        items.push({
          id: `loot_${idx++}`,
          kind: 'medkit',
          x: spot.x,
          y,
          z: spot.z,
          amount: 1,
          label: 'First Aid Kit',
        });
      } else {
        const wid = spot.guaranteed ?? weaponPool[Math.floor(rand() * weaponPool.length)];
        items.push({
          id: `loot_${idx++}`,
          kind: 'weapon',
          x: spot.x,
          y,
          z: spot.z,
          weaponId: wid,
          label: wid.toUpperCase(),
        });
        const ammoType = wid === 'm416' ? '556' : wid === 'ump45' || wid === 'p1911' ? '45acp' : '762';
        const ax = spot.x + 1.1;
        const az = spot.z + 0.6;
        items.push({
          id: `loot_${idx++}`,
          kind: 'ammo',
          x: ax,
          y: heightFn(ax, az),
          z: az,
          ammoType,
          amount: ammoType === '762' ? 20 : 45,
          label: `${ammoType === '556' ? '5.56mm' : ammoType === '762' ? '7.62mm' : '.45 ACP'} Ammo`,
        });
      }
    }
    return items;
  };
}

// =========================================================================
// MAP 1: ERANGEL HIGHLANDS (Temperate Coastal Island)
// =========================================================================
const ERANGEL_ROADS: RoadSegmentSpec[] = [
  { isNorthSouth: true, start: -38, end: 54, fixedCoord: 0, width: 5.4 },
  { isNorthSouth: false, start: -54, end: 52, fixedCoord: 6, width: 5.4 },
];

const ERANGEL_STRUCTURES: StructureSpec[] = [
  { id: 'radio_tower_main', name: 'Radio Tower', kind: 'radio_tower', x: 0, z: -48, yaw: 0, width: 6.5, depth: 6.5, height: 32, color: 0xa63a2b, roofColor: 0xd9d9d2 },
  { id: 'radio_shed', name: 'Comms Bunker', kind: 'house', x: 11, z: -42, yaw: 0, width: 7, depth: 6, height: 3.8, color: 0xc8c3b6, roofColor: 0x4b534f, doorSide: 'south' },
  { id: 'rv_house_1', name: 'Ridgeview North House', kind: 'house', x: -54, z: -18, yaw: 0, width: 9, depth: 7, height: 4.4, color: 0xd6ccb6, roofColor: 0x7c4532, doorSide: 'south' },
  { id: 'rv_house_2', name: 'Ridgeview East House', kind: 'house', x: -38, z: -8, yaw: 0, width: 8, depth: 8, height: 4.5, color: 0xc9c2b2, roofColor: 0x5c4738, doorSide: 'west' },
  { id: 'rv_house_3', name: 'Ridgeview South House', kind: 'house', x: -56, z: 4, yaw: 0, width: 10, depth: 7, height: 4.2, color: 0xbcb39f, roofColor: 0x6e3f2f, doorSide: 'north' },
  { id: 'rv_sandbag_1', name: 'Ridgeview Barricade', kind: 'sandbag', x: -46, z: -6, yaw: 0, width: 4.6, depth: 1.1, height: 1.35, color: 0x8f8265, roofColor: 0x8f8265 },
  { id: 'depot_warehouse', name: 'Depot Hangar', kind: 'warehouse', x: 56, z: -12, yaw: 0, width: 15, depth: 11, height: 6.2, color: 0x67726a, roofColor: 0x3b423e, doorSide: 'west' },
  { id: 'depot_cont_1', name: 'Red Cargo Container', kind: 'container', x: 42, z: 2, yaw: 0, width: 6.5, depth: 2.6, height: 2.7, color: 0x8e3b2e, roofColor: 0x753025 },
  { id: 'depot_cont_2', name: 'Blue Cargo Container', kind: 'container', x: 54, z: 6, yaw: 0, width: 2.6, depth: 6.5, height: 2.7, color: 0x32526b, roofColor: 0x284357 },
  { id: 'depot_watchtower', name: 'Military Watchtower', kind: 'watchtower', x: 40, z: -20, yaw: 0, width: 3.6, depth: 3.6, height: 8.5, color: 0x595d54, roofColor: 0x454a42 },
  { id: 'cross_sandbag_n', name: 'Crossroads North Cover', kind: 'sandbag', x: -6, z: -2, yaw: 0, width: 4.8, depth: 1.2, height: 1.35, color: 0x918367, roofColor: 0x918367 },
  { id: 'cross_crates_e', name: 'Crossroads Supply Crates', kind: 'crate_cluster', x: 9, z: 10, yaw: 0, width: 3.2, depth: 3.2, height: 1.8, color: 0x6f5b3e, roofColor: 0x5c4a31 },
  { id: 'cross_house', name: 'Checkpoint Guardhouse', kind: 'house', x: -14, z: 14, yaw: 0, width: 7, depth: 6, height: 3.9, color: 0xc8c3b4, roofColor: 0x4b514c, doorSide: 'east' },
  { id: 'quarry_warehouse', name: 'Quarry Depot', kind: 'warehouse', x: 10, z: 60, yaw: 0, width: 12, depth: 9, height: 5.5, color: 0x7a766b, roofColor: 0x484945, doorSide: 'north' },
  { id: 'quarry_cont_1', name: 'Olive Cargo Container', kind: 'container', x: -5, z: 52, yaw: 0, width: 6.2, depth: 2.6, height: 2.7, color: 0x4d5b42, roofColor: 0x3e4a35 },
  { id: 'quarry_watchtower', name: 'South Watchtower', kind: 'watchtower', x: 24, z: 50, yaw: 0, width: 3.6, depth: 3.6, height: 8.0, color: 0x5f6259, roofColor: 0x444740 },
  { id: 'pine_cabin', name: 'Ranger Cabin', kind: 'house', x: -44, z: 46, yaw: 0, width: 8, depth: 6.5, height: 4.1, color: 0x9c795c, roofColor: 0x3c4a3e, doorSide: 'east' },
  { id: 'ne_outpost_cont', name: 'North Ridge Container', kind: 'container', x: 32, z: -48, yaw: 0, width: 6.2, depth: 2.6, height: 2.7, color: 0x7a5c3a, roofColor: 0x61492d },
];

const erangelProps = generateMapProps(4219, ERANGEL_STRUCTURES, ERANGEL_ROADS, 'pine', 175, 58, 420);

// =========================================================================
// MAP 2: MIRAMAR CANYON (Arid Desert Badlands & Refinery)
// =========================================================================
const MIRAMAR_ROADS: RoadSegmentSpec[] = [
  { isNorthSouth: true, start: -36, end: 56, fixedCoord: 0, width: 5.6 },
  { isNorthSouth: false, start: -52, end: 52, fixedCoord: 4, width: 5.2 },
];

const MIRAMAR_STRUCTURES: StructureSpec[] = [
  { id: 'miramar_derrick', name: 'Refinery Oil Derrick', kind: 'oil_derrick', x: 0, z: -44, yaw: 0, width: 6.8, depth: 6.8, height: 30, color: 0x524b44, roofColor: 0xc97b32 },
  { id: 'miramar_refinery_shed', name: 'Pump Station', kind: 'warehouse', x: 13, z: -42, yaw: 0, width: 9, depth: 7, height: 4.4, color: 0xb88f64, roofColor: 0x6e472d, doorSide: 'south' },
  { id: 'el_pozo_1', name: 'El Pozo Hacienda', kind: 'house', x: -50, z: -14, yaw: 0, width: 10, depth: 8, height: 4.4, color: 0xd9a87e, roofColor: 0x8f4328, doorSide: 'south' },
  { id: 'el_pozo_2', name: 'Adobe Courtyard', kind: 'house', x: -38, z: 2, yaw: 0, width: 8, depth: 7, height: 4.1, color: 0xcfa074, roofColor: 0x7e3b24, doorSide: 'west' },
  { id: 'el_pozo_3', name: 'Pueblo Cantina', kind: 'house', x: -54, z: 8, yaw: 0, width: 9, depth: 7, height: 4.2, color: 0xe0b98e, roofColor: 0x8b4a2b, doorSide: 'east' },
  { id: 'hacienda_hangar', name: 'Canyon Depot', kind: 'warehouse', x: 52, z: -10, yaw: 0, width: 14, depth: 10, height: 5.8, color: 0xa68967, roofColor: 0x634832, doorSide: 'west' },
  { id: 'depot_cont_1', name: 'Rust Cargo Container', kind: 'container', x: 42, z: 2, yaw: 0, width: 6.5, depth: 2.6, height: 2.7, color: 0x994a29, roofColor: 0x7a381d },
  { id: 'miramar_cont_2', name: 'Sand Cargo Container', kind: 'container', x: 54, z: 8, yaw: 0, width: 2.6, depth: 6.5, height: 2.7, color: 0x8a7554, roofColor: 0x6e5c40 },
  { id: 'miramar_tower_e', name: 'Canyon Watchtower', kind: 'watchtower', x: 38, z: -20, yaw: 0, width: 3.6, depth: 3.6, height: 8.5, color: 0x7c6044, roofColor: 0x543f2b },
  { id: 'miramar_guard', name: 'Highway Tollhouse', kind: 'house', x: -14, z: 12, yaw: 0, width: 7, depth: 6, height: 3.8, color: 0xd4ad85, roofColor: 0x7d452c, doorSide: 'east' },
  { id: 'miramar_sandbag', name: 'Highway Barricade', kind: 'sandbag', x: -6, z: -4, yaw: 0, width: 5.0, depth: 1.2, height: 1.35, color: 0xb09468, roofColor: 0xb09468 },
  { id: 'miramar_crates', name: 'Fuel Crate Stack', kind: 'crate_cluster', x: 9, z: 10, yaw: 0, width: 3.2, depth: 3.2, height: 1.8, color: 0x85643e, roofColor: 0x694d2f },
  { id: 'south_depot', name: 'Mesa Quarry Barn', kind: 'warehouse', x: 12, z: 58, yaw: 0, width: 12, depth: 9, height: 5.2, color: 0xbd9b73, roofColor: 0x6c422a, doorSide: 'north' },
  { id: 'south_tower', name: 'Mesa Watchtower', kind: 'watchtower', x: 26, z: 48, yaw: 0, width: 3.6, depth: 3.6, height: 8.2, color: 0x7d6145, roofColor: 0x57412d },
  { id: 'sw_adobe', name: 'Badlands Outpost', kind: 'house', x: -42, z: 46, yaw: 0, width: 8, depth: 6.5, height: 4.0, color: 0xc99c70, roofColor: 0x7a3d25, doorSide: 'east' },
];

const miramarProps = generateMapProps(6151, MIRAMAR_STRUCTURES, MIRAMAR_ROADS, 'cactus', 95, 84, 290);

// =========================================================================
// MAP 3: VIKENDI TUNDRA (Sub-Arctic Snow Valley & Cosmodrome)
// =========================================================================
const VIKENDI_ROADS: RoadSegmentSpec[] = [
  { isNorthSouth: true, start: -40, end: 54, fixedCoord: 4, width: 5.2 },
  { isNorthSouth: false, start: -52, end: 52, fixedCoord: -12, width: 5.0 },
];

const VIKENDI_STRUCTURES: StructureSpec[] = [
  { id: 'cosmodrome_main', name: 'Cosmodrome Launch Gantry', kind: 'cosmodrome_tower', x: 0, z: -50, yaw: 0, width: 7.0, depth: 7.0, height: 34, color: 0x455a6e, roofColor: 0xd9e1e6 },
  { id: 'cosmo_control', name: 'Launch Control Bunker', kind: 'house', x: 12, z: -44, yaw: 0, width: 8, depth: 6.5, height: 4.0, color: 0xbac4c9, roofColor: 0xe6edf2, doorSide: 'south' },
  { id: 'lodge_1', name: 'Alpine Lodge North', kind: 'house', x: -54, z: -18, yaw: 0, width: 9.5, depth: 7, height: 4.4, color: 0x735b49, roofColor: 0xeaf0f5, doorSide: 'south' },
  { id: 'lodge_2', name: 'Timber Chalet', kind: 'house', x: -40, z: -6, yaw: 0, width: 8, depth: 7.5, height: 4.3, color: 0x6b5442, roofColor: 0xe4ecf2, doorSide: 'east' },
  { id: 'lodge_3', name: 'Village Hall', kind: 'house', x: -56, z: 6, yaw: 0, width: 10, depth: 7, height: 4.3, color: 0x877667, roofColor: 0xedf2f7, doorSide: 'north' },
  { id: 'ice_station', name: 'Arctic Research Hangar', kind: 'warehouse', x: 52, z: -10, yaw: 0, width: 15, depth: 11, height: 6.2, color: 0x8fa0ad, roofColor: 0xe5edf2, doorSide: 'west' },
  { id: 'depot_cont_1', name: 'Arctic Supply Container', kind: 'container', x: 42, z: 2, yaw: 0, width: 6.5, depth: 2.6, height: 2.7, color: 0xc25432, roofColor: 0xe4ebf0 },
  { id: 'vikendi_cont_2', name: 'Naval Steel Container', kind: 'container', x: 54, z: 8, yaw: 0, width: 2.6, depth: 6.5, height: 2.7, color: 0x35536b, roofColor: 0xe0e9f0 },
  { id: 'vikendi_tower_e', name: 'Snow Watchtower', kind: 'watchtower', x: 38, z: -22, yaw: 0, width: 3.6, depth: 3.6, height: 8.5, color: 0x5c5349, roofColor: 0xe6eef4 },
  { id: 'lake_guard', name: 'Frozen Lake Boathouse', kind: 'house', x: -16, z: 18, yaw: 0, width: 7, depth: 6, height: 3.9, color: 0x755f4d, roofColor: 0xeaf0f5, doorSide: 'east' },
  { id: 'vikendi_sandbag', name: 'Bridge Checkpoint', kind: 'sandbag', x: -3, z: -4, yaw: 0, width: 4.8, depth: 1.2, height: 1.35, color: 0x9aa3a8, roofColor: 0xdce4ea },
  { id: 'vikendi_crates', name: 'Expedition Crates', kind: 'crate_cluster', x: 10, z: 12, yaw: 0, width: 3.2, depth: 3.2, height: 1.8, color: 0x6f5e48, roofColor: 0xdce4eb },
  { id: 'south_station', name: 'South Ice Depot', kind: 'warehouse', x: 10, z: 58, yaw: 0, width: 12, depth: 9, height: 5.4, color: 0x97a3ab, roofColor: 0xe8eff5, doorSide: 'north' },
  { id: 'vikendi_cabin', name: 'Pine Pass Cabin', kind: 'house', x: -46, z: 46, yaw: 0, width: 8, depth: 6.5, height: 4.1, color: 0x6b513e, roofColor: 0xe8eff5, doorSide: 'east' },
];

const vikendiProps = generateMapProps(
  7741,
  VIKENDI_STRUCTURES,
  VIKENDI_ROADS,
  'snow_spruce',
  185,
  62,
  240,
  (x, z) => Math.hypot(x + 12, z - 4) < 20, // Keep frozen lake clear of trees
);

export const MAPS: Record<MapId, MapDefinition> = {
  erangel: {
    id: 'erangel',
    name: 'Erangel Highlands',
    subtitle: 'Temperate Island · Pine Forests & Radio Hill',
    biomeLabel: 'Temperate Coastal',
    defaultRoom: 'ERANGEL-1',
    atmosphere: {
      skyZenithHex: 0x2d5e94,
      skyHorizonHex: 0xc9d7df,
      sunColorHex: 0xfff0d4,
      sunElevationDeg: 28,
      sunAzimuthDeg: 138,
      sunIntensity: 2.35,
      hemiSkyHex: 0x9dc4e4,
      hemiGroundHex: 0x4f5a39,
      hemiIntensity: 0.95,
      fogColorHex: 0xc2d1d9,
      fogDensity: 0.0038,
      waterColorHex: 0x1d4d66,
      waterRoughness: 0.16,
      waterMetalness: 0.36,
      isFrozenWater: false,
      ambientParticleMode: 'dust',
      minimapWaterHex: '#19303f',
      minimapLandHex: '#3d4c34',
      minimapCoastHex: '#9c8f6b',
      minimapHillHex: 'rgba(130, 142, 98, 0.35)',
    },
    groundHeightAt: erangelHeight,
    structures: ERANGEL_STRUCTURES,
    roads: ERANGEL_ROADS,
    landmarks: [
      { name: 'RADIO TOWER', x: 0, z: -48 },
      { name: 'RIDGEVIEW', x: -50, z: -8 },
      { name: 'DEPOT ALPHA', x: 52, z: -6 },
      { name: 'CROSSROADS', x: 0, z: 6 },
      { name: 'QUARRY OUTPOST', x: 8, z: 58 },
      { name: 'PINE RIDGE', x: -46, z: 44 },
    ],
    rocks: erangelProps.rocks,
    trees: erangelProps.trees,
    grassTufts: erangelProps.grassTufts,
    staticColliders: buildCollidersForMap(ERANGEL_STRUCTURES, erangelProps.rocks, erangelHeight),
    spawnPoints: DEFAULT_SPAWN_POINTS,
    generateInitialLoot: makeLootGenerator(9001, erangelHeight),
  },

  miramar: {
    id: 'miramar',
    name: 'Miramar Canyon',
    subtitle: 'Arid Desert Mesas · Oil Refinery & El Pozo',
    biomeLabel: 'Desert Badlands',
    defaultRoom: 'MIRAMAR-1',
    atmosphere: {
      skyZenithHex: 0x2f68a6,
      skyHorizonHex: 0xe6cfa8,
      sunColorHex: 0xffebd1,
      sunElevationDeg: 44,
      sunAzimuthDeg: 112,
      sunIntensity: 2.65,
      hemiSkyHex: 0xcfdce8,
      hemiGroundHex: 0x997349,
      hemiIntensity: 0.9,
      fogColorHex: 0xdfc8a3,
      fogDensity: 0.0036,
      waterColorHex: 0x26596e,
      waterRoughness: 0.18,
      waterMetalness: 0.32,
      isFrozenWater: false,
      ambientParticleMode: 'sand',
      minimapWaterHex: '#1f3b47',
      minimapLandHex: '#806444',
      minimapCoastHex: '#c7a472',
      minimapHillHex: 'rgba(180, 128, 76, 0.42)',
    },
    groundHeightAt: miramarHeight,
    structures: MIRAMAR_STRUCTURES,
    roads: MIRAMAR_ROADS,
    landmarks: [
      { name: 'OIL REFINERY', x: 0, z: -44 },
      { name: 'EL POZO', x: -48, z: -4 },
      { name: 'CANYON DEPOT', x: 52, z: -10 },
      { name: 'DRY RIVER', x: 0, z: 16 },
      { name: 'MESA QUARRY', x: 12, z: 58 },
      { name: 'BADLANDS', x: -42, z: 46 },
    ],
    rocks: miramarProps.rocks,
    trees: miramarProps.trees,
    grassTufts: miramarProps.grassTufts,
    staticColliders: buildCollidersForMap(MIRAMAR_STRUCTURES, miramarProps.rocks, miramarHeight),
    spawnPoints: DEFAULT_SPAWN_POINTS,
    generateInitialLoot: makeLootGenerator(9002, miramarHeight),
  },

  vikendi: {
    id: 'vikendi',
    name: 'Vikendi Tundra',
    subtitle: 'Alpine Snow Valley · Cosmodrome & Frozen Lake',
    biomeLabel: 'Sub-Arctic Snow',
    defaultRoom: 'VIKENDI-1',
    atmosphere: {
      skyZenithHex: 0x3b5878,
      skyHorizonHex: 0xd5e2eb,
      sunColorHex: 0xeef5ff,
      sunElevationDeg: 22,
      sunAzimuthDeg: 156,
      sunIntensity: 2.15,
      hemiSkyHex: 0xc2d8eb,
      hemiGroundHex: 0x7b8c99,
      hemiIntensity: 1.05,
      fogColorHex: 0xd0dde6,
      fogDensity: 0.0044,
      waterColorHex: 0x456b82,
      waterRoughness: 0.1,
      waterMetalness: 0.45,
      isFrozenWater: true,
      ambientParticleMode: 'snow',
      minimapWaterHex: '#20384a',
      minimapLandHex: '#8d9ca6',
      minimapCoastHex: '#c8d6e0',
      minimapHillHex: 'rgba(220, 232, 240, 0.45)',
    },
    groundHeightAt: vikendiHeight,
    structures: VIKENDI_STRUCTURES,
    roads: VIKENDI_ROADS,
    landmarks: [
      { name: 'COSMODROME', x: 0, z: -50 },
      { name: 'TIMBER LODGE', x: -50, z: -8 },
      { name: 'ARCTIC HANGAR', x: 52, z: -10 },
      { name: 'FROZEN LAKE', x: -12, z: 4 },
      { name: 'ICE DEPOT', x: 10, z: 58 },
      { name: 'PINE PASS', x: -46, z: 46 },
    ],
    rocks: vikendiProps.rocks,
    trees: vikendiProps.trees,
    grassTufts: vikendiProps.grassTufts,
    staticColliders: buildCollidersForMap(VIKENDI_STRUCTURES, vikendiProps.rocks, vikendiHeight),
    spawnPoints: DEFAULT_SPAWN_POINTS,
    generateInitialLoot: makeLootGenerator(9003, vikendiHeight),
  },
};

export const MAP_LIST: MapDefinition[] = [MAPS.erangel, MAPS.miramar, MAPS.vikendi];

export function isValidMapId(value: unknown): value is MapId {
  return value === 'erangel' || value === 'miramar' || value === 'vikendi';
}

export function getMapData(mapId: MapId = 'erangel'): MapDefinition {
  return MAPS[mapId] ?? MAPS.erangel;
}

// Backward-compatible default exports pointing to Erangel Highlands
export const LANDMARKS = MAPS.erangel.landmarks;
export const STRUCTURES = MAPS.erangel.structures;
export const ROCKS = MAPS.erangel.rocks;
export const TREES = MAPS.erangel.trees;
export const STATIC_COLLIDERS = MAPS.erangel.staticColliders;
export const SPAWN_POINTS = MAPS.erangel.spawnPoints;

export function groundHeightAt(x: number, z: number, mapId: MapId = 'erangel'): number {
  return getMapData(mapId).groundHeightAt(x, z);
}

export function generateInitialLoot(mapId: MapId = 'erangel'): LootItem[] {
  return getMapData(mapId).generateInitialLoot();
}

export function resolvePlayerMovement(
  x: number,
  z: number,
  playerY: number,
  radius = 0.48,
  mapId: MapId = 'erangel',
): { x: number; z: number } {
  const colliders = getMapData(mapId).staticColliders;
  let rx = x;
  let rz = z;
  const actorTop = playerY + 1.75;

  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) {
      if (actorTop < c.minY || playerY > c.maxY - 0.1) continue;
      const closestX = Math.max(c.minX, Math.min(rx, c.maxX));
      const closestZ = Math.max(c.minZ, Math.min(rz, c.maxZ));
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          rx += (dx / dist) * overlap;
          rz += (dz / dist) * overlap;
        } else {
          const dl = Math.abs(rx - c.minX);
          const dr = Math.abs(c.maxX - rx);
          const dn = Math.abs(rz - c.minZ);
          const ds = Math.abs(c.maxZ - rz);
          const m = Math.min(dl, dr, dn, ds);
          if (m === dl) rx = c.minX - radius;
          else if (m === dr) rx = c.maxX + radius;
          else if (m === dn) rz = c.minZ - radius;
          else rz = c.maxZ + radius;
        }
      }
    }
  }

  const distFromCenter = Math.hypot(rx, rz);
  const maxR = PLAYABLE_RADIUS - 3;
  if (distFromCenter > maxR) {
    const scale = maxR / distFromCenter;
    rx *= scale;
    rz *= scale;
  }

  return { x: rx, z: rz };
}

export function segmentIntersectsAabb(
  p0: Vec3,
  p1: Vec3,
  box: AabbCollider,
): number | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;

  let tMin = 0;
  let tMax = 1;

  const axes: Array<[number, number, number, number]> = [
    [p0.x, dx, box.minX, box.maxX],
    [p0.y, dy, box.minY, box.maxY],
    [p0.z, dz, box.minZ, box.maxZ],
  ];

  for (const [origin, dir, minB, maxB] of axes) {
    if (Math.abs(dir) < 1e-8) {
      if (origin < minB || origin > maxB) return null;
    } else {
      let t1 = (minB - origin) / dir;
      let t2 = (maxB - origin) / dir;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return null;
    }
  }

  return tMin >= 0 && tMin <= 1 ? tMin : null;
}

export function traceWorldObstruction(
  p0: Vec3,
  p1: Vec3,
  mapId: MapId = 'erangel',
): { t: number; point: Vec3; kind: 'terrain' | AabbCollider['kind'] } | null {
  const map = getMapData(mapId);
  let bestT = Infinity;
  let bestKind: 'terrain' | AabbCollider['kind'] = 'wall';

  for (const c of map.staticColliders) {
    const t = segmentIntersectsAabb(p0, p1, c);
    if (t !== null && t < bestT) {
      bestT = t;
      bestKind = c.kind;
    }
  }

  const hEnd = map.groundHeightAt(p1.x, p1.z);
  if (p1.y <= hEnd) {
    const hStart = map.groundHeightAt(p0.x, p0.z);
    const d0 = p0.y - hStart;
    const d1 = p1.y - hEnd;
    const tTerr = d0 > 0 ? Math.max(0, Math.min(1, d0 / (d0 - d1 + 1e-6))) : 0;
    if (tTerr < bestT) {
      bestT = tTerr;
      bestKind = 'terrain';
    }
  }

  if (bestT <= 1) {
    return {
      t: bestT,
      point: {
        x: p0.x + (p1.x - p0.x) * bestT,
        y: p0.y + (p1.y - p0.y) * bestT,
        z: p0.z + (p1.z - p0.z) * bestT,
      },
      kind: bestKind,
    };
  }

  return null;
}
