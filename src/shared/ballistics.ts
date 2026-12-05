import { PLAYABLE_RADIUS } from './mapData.ts';
import type { HitZone, Vec3, WeaponId, ZoneState } from './types.ts';
import { WEAPONS } from './weapons.ts';

export const BALLISTIC_GRAVITY = 9.81;

export interface BallisticProjectile {
  id: string;
  shooterId: string;
  weaponId: WeaponId;
  pos: Vec3;
  vel: Vec3;
  origin: Vec3;
  gravityScale: number;
  drag: number;
  age: number;
  maxAge: number;
}

/**
 * Computes the upward pitch elevation (in radians) needed to zero a rifle
 * so the ballistic arc intersects line-of-sight at `zeroDistance` meters.
 */
export function computeZeroingPitchOffset(
  muzzleVelocity: number,
  gravityScale: number,
  zeroDistance: number,
): number {
  if (muzzleVelocity <= 0 || zeroDistance <= 0) return 0;
  const g = BALLISTIC_GRAVITY * gravityScale;
  const flightTime = zeroDistance / muzzleVelocity;
  const dropAtZero = 0.5 * g * flightTime * flightTime;
  return Math.atan2(dropAtZero, zeroDistance);
}

/**
 * Applies zeroing elevation compensation to a normalized aim direction vector.
 */
export function applyZeroingToDirection(
  dir: Vec3,
  muzzleVelocity: number,
  gravityScale: number,
  zeroDistance: number,
): Vec3 {
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const nx = dir.x / len;
  const ny = dir.y / len;
  const nz = dir.z / len;

  const pitchOffset = computeZeroingPitchOffset(muzzleVelocity, gravityScale, zeroDistance);
  const horiz = Math.hypot(nx, nz);
  if (horiz < 1e-5) return { x: nx, y: ny, z: nz };

  const currentPitch = Math.atan2(ny, horiz);
  const nextPitch = Math.min(Math.PI * 0.49, currentPitch + pitchOffset);
  const cosP = Math.cos(nextPitch);
  const sinP = Math.sin(nextPitch);

  return {
    x: (nx / horiz) * cosP,
    y: sinP,
    z: (nz / horiz) * cosP,
  };
}

export function createProjectile(params: {
  id: string;
  shooterId: string;
  weaponId: WeaponId;
  origin: Vec3;
  direction: Vec3;
  zeroingDistance?: number;
}): BallisticProjectile {
  const spec = WEAPONS[params.weaponId];
  const zeroedDir = params.zeroingDistance
    ? applyZeroingToDirection(
        params.direction,
        spec.muzzleVelocity,
        spec.gravityScale,
        params.zeroingDistance,
      )
    : (() => {
        const l = Math.hypot(params.direction.x, params.direction.y, params.direction.z) || 1;
        return {
          x: params.direction.x / l,
          y: params.direction.y / l,
          z: params.direction.z / l,
        };
      })();

  return {
    id: params.id,
    shooterId: params.shooterId,
    weaponId: params.weaponId,
    pos: { ...params.origin },
    origin: { ...params.origin },
    vel: {
      x: zeroedDir.x * spec.muzzleVelocity,
      y: zeroedDir.y * spec.muzzleVelocity,
      z: zeroedDir.z * spec.muzzleVelocity,
    },
    gravityScale: spec.gravityScale,
    drag: spec.drag,
    age: 0,
    maxAge: 3.2,
  };
}

/**
 * Integrates one ballistic timestep with aerodynamic drag and gravitational drop.
 * Uses midpoint velocity integration for smooth parabolic accuracy.
 */
export function stepProjectile(
  proj: BallisticProjectile,
  dt: number,
): { prevPos: Vec3; nextPos: Vec3; expired: boolean } {
  const prevPos: Vec3 = { ...proj.pos };
  const dragFactor = Math.exp(-proj.drag * dt);
  const g = BALLISTIC_GRAVITY * proj.gravityScale;

  const vxEnd = proj.vel.x * dragFactor;
  const vzEnd = proj.vel.z * dragFactor;
  const vyEnd = proj.vel.y * dragFactor - g * dt;

  const vxAvg = 0.5 * (proj.vel.x + vxEnd);
  const vyAvg = 0.5 * (proj.vel.y + vyEnd);
  const vzAvg = 0.5 * (proj.vel.z + vzEnd);

  proj.pos.x += vxAvg * dt;
  proj.pos.y += vyAvg * dt;
  proj.pos.z += vzAvg * dt;

  proj.vel.x = vxEnd;
  proj.vel.y = vyEnd;
  proj.vel.z = vzEnd;
  proj.age += dt;

  const nextPos: Vec3 = { ...proj.pos };
  return {
    prevPos,
    nextPos,
    expired: proj.age >= proj.maxAge,
  };
}

/**
 * Swept segment vs. articulated soldier hitbox (Head sphere + Torso/Limb cylinder).
 * Supports standing (height 1.78m) and crouching (height 1.24m) stances.
 */
export function checkProjectileHitPlayer(
  p0: Vec3,
  p1: Vec3,
  playerPos: Vec3,
  crouching: boolean,
): { t: number; zone: HitZone; hitPos: Vec3 } | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;
  const segLenSq = dx * dx + dy * dy + dz * dz;
  if (segLenSq < 1e-10) return null;

  // 1) Head sphere test first (high precision)
  const headY = playerPos.y + (crouching ? 1.08 : 1.58);
  const headR = 0.25;
  const hOx = p0.x - playerPos.x;
  const hOy = p0.y - headY;
  const hOz = p0.z - playerPos.z;
  const bHead = 2 * (hOx * dx + hOy * dy + hOz * dz);
  const cHead = hOx * hOx + hOy * hOy + hOz * hOz - headR * headR;
  const discHead = bHead * bHead - 4 * segLenSq * cHead;
  let headT: number | null = null;
  if (discHead >= 0) {
    const t = (-bHead - Math.sqrt(discHead)) / (2 * segLenSq);
    if (t >= 0 && t <= 1) headT = t;
  }

  // 2) Body cylinder test in XZ plane
  const bodyRadius = 0.42;
  const bodyBottom = playerPos.y + 0.02;
  const bodyTop = playerPos.y + (crouching ? 1.02 : 1.44);
  const torsoSplit = playerPos.y + (crouching ? 0.42 : 0.72);

  const aXZ = dx * dx + dz * dz;
  const ox = p0.x - playerPos.x;
  const oz = p0.z - playerPos.z;
  let bodyT: number | null = null;
  let bodyZone: HitZone = 'torso';

  if (aXZ > 1e-9) {
    const bXZ = 2 * (ox * dx + oz * dz);
    const cXZ = ox * ox + oz * oz - bodyRadius * bodyRadius;
    const disc = bXZ * bXZ - 4 * aXZ * cXZ;
    if (disc >= 0) {
      const sqrtD = Math.sqrt(disc);
      const tEntry = Math.max(0, (-bXZ - sqrtD) / (2 * aXZ));
      const tExit = Math.min(1, (-bXZ + sqrtD) / (2 * aXZ));
      if (tEntry <= tExit) {
        const yAtEntry = p0.y + dy * tEntry;
        const yAtMid = p0.y + dy * ((tEntry + tExit) * 0.5);
        const yHit = yAtEntry >= bodyBottom && yAtEntry <= bodyTop ? yAtEntry : yAtMid;
        if (yHit >= bodyBottom && yHit <= bodyTop) {
          bodyT = tEntry;
          bodyZone = yHit >= torsoSplit ? 'torso' : 'limb';
        }
      }
    }
  } else if (ox * ox + oz * oz <= bodyRadius * bodyRadius) {
    // Nearly vertical shot inside cylinder footprint
    const tMid = 0.5;
    const yMid = p0.y + dy * tMid;
    if (yMid >= bodyBottom && yMid <= bodyTop) {
      bodyT = tMid;
      bodyZone = yMid >= torsoSplit ? 'torso' : 'limb';
    }
  }

  // Pick closest hit (head prioritized if simultaneous or closer)
  if (headT !== null && (bodyT === null || headT <= bodyT + 0.02)) {
    return {
      t: headT,
      zone: 'head',
      hitPos: { x: p0.x + dx * headT, y: p0.y + dy * headT, z: p0.z + dz * headT },
    };
  }
  if (bodyT !== null) {
    return {
      t: bodyT,
      zone: bodyZone,
      hitPos: { x: p0.x + dx * bodyT, y: p0.y + dy * bodyT, z: p0.z + dz * bodyT },
    };
  }

  return null;
}

const ARMOR_REDUCTION: Record<0 | 1 | 2 | 3, number> = {
  0: 0,
  1: 0.3,
  2: 0.4,
  3: 0.55,
};

/**
 * Calculates final damage accounting for hit zone multiplier, armor level mitigation,
 * and long-range ballistic energy dropoff.
 */
export function calculateMitigatedDamage(params: {
  weaponId: WeaponId;
  zone: HitZone;
  helmetLevel: 0 | 1 | 2 | 3;
  vestLevel: 0 | 1 | 2 | 3;
  distance: number;
}): number {
  const spec = WEAPONS[params.weaponId];
  let dmg = spec.damage;

  // Distance ballistic dropoff
  if (params.distance > spec.dropoffStart) {
    const t = Math.min(
      1,
      (params.distance - spec.dropoffStart) / Math.max(1, spec.dropoffEnd - spec.dropoffStart),
    );
    const mult = 1 - t * (1 - spec.minDamageRatio);
    dmg *= mult;
  }

  // Hit-zone multiplier & armor mitigation
  if (params.zone === 'head') {
    dmg *= spec.headshotMult;
    dmg *= 1 - ARMOR_REDUCTION[params.helmetLevel];
  } else if (params.zone === 'torso') {
    dmg *= 1 - ARMOR_REDUCTION[params.vestLevel];
  } else {
    dmg *= 0.72;
  }

  return Math.max(1, Math.round(dmg));
}

interface ZonePhaseConfig {
  waitSec: number;
  shrinkSec: number;
  targetRadius: number;
  dps: number;
}

const ZONE_PHASES: ZonePhaseConfig[] = [
  { waitSec: 32, shrinkSec: 34, targetRadius: 74, dps: 1.8 },
  { waitSec: 26, shrinkSec: 28, targetRadius: 42, dps: 3.5 },
  { waitSec: 22, shrinkSec: 24, targetRadius: 18, dps: 6.5 },
  { waitSec: 16, shrinkSec: 20, targetRadius: 5, dps: 11.0 },
];

/**
 * Computes PUBG-style Blue Zone state from elapsed match seconds and target safe center.
 */
export function computeZoneState(
  elapsedSec: number,
  targetCenterX: number,
  targetCenterZ: number,
): ZoneState {
  let cursor = 0;
  let prevRadius = PLAYABLE_RADIUS + 8;
  let prevCX = 0;
  let prevCZ = 0;

  for (let i = 0; i < ZONE_PHASES.length; i++) {
    const p = ZONE_PHASES[i];
    const progressRatio = (i + 1) / ZONE_PHASES.length;
    const nextCX = targetCenterX * progressRatio;
    const nextCZ = targetCenterZ * progressRatio;

    if (elapsedSec < cursor + p.waitSec) {
      return {
        phase: i + 1,
        status: 'waiting',
        timeRemaining: Math.max(0, cursor + p.waitSec - elapsedSec),
        currentCenterX: prevCX,
        currentCenterZ: prevCZ,
        currentRadius: prevRadius,
        nextCenterX: nextCX,
        nextCenterZ: nextCZ,
        nextRadius: p.targetRadius,
        damagePerSecond: p.dps,
      };
    }
    cursor += p.waitSec;

    if (elapsedSec < cursor + p.shrinkSec) {
      const t = (elapsedSec - cursor) / p.shrinkSec;
      return {
        phase: i + 1,
        status: 'shrinking',
        timeRemaining: Math.max(0, cursor + p.shrinkSec - elapsedSec),
        currentCenterX: prevCX + (nextCX - prevCX) * t,
        currentCenterZ: prevCZ + (nextCZ - prevCZ) * t,
        currentRadius: prevRadius + (p.targetRadius - prevRadius) * t,
        nextCenterX: nextCX,
        nextCenterZ: nextCZ,
        nextRadius: p.targetRadius,
        damagePerSecond: p.dps,
      };
    }
    cursor += p.shrinkSec;
    prevRadius = p.targetRadius;
    prevCX = nextCX;
    prevCZ = nextCZ;
  }

  return {
    phase: ZONE_PHASES.length,
    status: 'final',
    timeRemaining: 0,
    currentCenterX: prevCX,
    currentCenterZ: prevCZ,
    currentRadius: prevRadius,
    nextCenterX: prevCX,
    nextCenterZ: prevCZ,
    nextRadius: prevRadius,
    damagePerSecond: 14.0,
  };
}

export function isOutsideBlueZone(x: number, z: number, zone: ZoneState): boolean {
  const dist = Math.hypot(x - zone.currentCenterX, z - zone.currentCenterZ);
  return dist > zone.currentRadius;
}
