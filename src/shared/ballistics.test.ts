import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMitigatedDamage,
  checkProjectileHitPlayer,
  computeZeroingPitchOffset,
  computeZoneState,
  createProjectile,
  isOutsideBlueZone,
  stepProjectile,
} from './ballistics';
import {
  groundHeightAt,
  PLAYABLE_RADIUS,
  resolvePlayerMovement,
  SPAWN_POINTS,
  STATIC_COLLIDERS,
  traceWorldObstruction,
} from './mapData';

test('ballistic projectile drops under gravity and slows due to aerodynamic drag', () => {
  const proj = createProjectile({
    id: 'test_1',
    shooterId: 'p1',
    weaponId: 'm416',
    origin: { x: 0, y: 10, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
  });

  const initialSpeed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
  for (let i = 0; i < 20; i++) {
    stepProjectile(proj, 0.05); // 1.0s total flight
  }

  const finalSpeed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
  assert.ok(proj.pos.y < 10 - 3.5, `Expected noticeable gravity drop, got y=${proj.pos.y}`);
  assert.ok(finalSpeed < initialSpeed * 0.9, 'Expected aerodynamic drag to slow bullet');
});

test('100m zeroing compensates for bullet drop so Kar98k impacts near aim height at 100m', () => {
  const zeroPitch = computeZeroingPitchOffset(330, 0.92, 100);
  assert.ok(zeroPitch > 0 && zeroPitch < 0.05);

  const proj = createProjectile({
    id: 'test_zero',
    shooterId: 'p1',
    weaponId: 'kar98k',
    origin: { x: 0, y: 20, z: 0 },
    direction: { x: 0, y: 0, z: -1 },
    zeroingDistance: 100,
  });

  let yAt100 = 0;
  for (let i = 0; i < 200; i++) {
    const { prevPos, nextPos } = stepProjectile(proj, 0.005);
    if (prevPos.z >= -100 && nextPos.z <= -100) {
      const frac = (-100 - prevPos.z) / (nextPos.z - prevPos.z);
      yAt100 = prevPos.y + (nextPos.y - prevPos.y) * frac;
      break;
    }
  }

  assert.ok(
    Math.abs(yAt100 - 20) < 0.18,
    `Expected zeroed Kar98k bullet to cross ~20.0m at 100m range, got ${yAt100.toFixed(3)}m`,
  );
});

test('swept hitbox distinguishes headshots, torso shots, and crouching height', () => {
  const target = { x: 0, y: 5, z: -20 };

  const headHit = checkProjectileHitPlayer(
    { x: 0, y: 6.58, z: -18 },
    { x: 0, y: 6.58, z: -22 },
    target,
    false,
  );
  assert.equal(headHit?.zone, 'head');

  const torsoHit = checkProjectileHitPlayer(
    { x: 0, y: 6.1, z: -18 },
    { x: 0, y: 6.1, z: -22 },
    target,
    false,
  );
  assert.equal(torsoHit?.zone, 'torso');

  // Same standing headshot height should pass OVER a crouching player
  const missedCrouch = checkProjectileHitPlayer(
    { x: 0, y: 6.58, z: -18 },
    { x: 0, y: 6.58, z: -22 },
    target,
    true,
  );
  assert.equal(missedCrouch, null);
});

test('armor mitigation and distance dropoff scale damage realistically', () => {
  const unarmoredHead = calculateMitigatedDamage({
    weaponId: 'kar98k',
    zone: 'head',
    helmetLevel: 0,
    vestLevel: 0,
    distance: 40,
  });
  const lv3Head = calculateMitigatedDamage({
    weaponId: 'kar98k',
    zone: 'head',
    helmetLevel: 3,
    vestLevel: 0,
    distance: 40,
  });
  assert.ok(unarmoredHead >= 100, 'Kar98k unarmored headshot should be lethal (>=100)');
  assert.ok(lv3Head < 100 && lv3Head > 70, 'Level 3 helmet should barely survive Kar98k headshot');

  const closeTorso = calculateMitigatedDamage({
    weaponId: 'ump45',
    zone: 'torso',
    helmetLevel: 0,
    vestLevel: 2,
    distance: 15,
  });
  const farTorso = calculateMitigatedDamage({
    weaponId: 'ump45',
    zone: 'torso',
    helmetLevel: 0,
    vestLevel: 2,
    distance: 120,
  });
  assert.ok(farTorso < closeTorso, 'SMG damage should drop off significantly at long range');
});

test('blue zone shrinks progressively and detects outside positions', () => {
  const z0 = computeZoneState(5, 18, -14);
  const zShrink = computeZoneState(48, 18, -14);
  const zFinal = computeZoneState(250, 18, -14);

  assert.equal(z0.status, 'waiting');
  assert.equal(zShrink.status, 'shrinking');
  assert.ok(zShrink.currentRadius < z0.currentRadius);
  assert.equal(zFinal.status, 'final');
  assert.ok(zFinal.currentRadius <= 6);
  assert.equal(isOutsideBlueZone(95, 95, zFinal), true);
  assert.equal(isOutsideBlueZone(zFinal.currentCenterX, zFinal.currentCenterZ, zFinal), false);
});

test('all 3 maps have unobstructed spawns inside playable coast and building walls block bullets', () => {
  const mapIds = ['erangel', 'miramar', 'vikendi'] as const;
  for (const mapId of mapIds) {
    for (const sp of SPAWN_POINTS) {
      const dist = Math.hypot(sp.x, sp.z);
      assert.ok(dist < PLAYABLE_RADIUS - 10, `${mapId} spawn (${sp.x},${sp.z}) too close to coast`);
      const y = groundHeightAt(sp.x, sp.z, mapId);
      const resolved = resolvePlayerMovement(sp.x, sp.z, y, 0.48, mapId);
      assert.ok(
        Math.hypot(resolved.x - sp.x, resolved.z - sp.z) < 0.05,
        `${mapId} spawn (${sp.x},${sp.z}) overlaps an obstacle`,
      );
    }

    const hit = traceWorldObstruction(
      { x: 42, y: groundHeightAt(42, 2, mapId) + 1.2, z: 8 },
      { x: 42, y: groundHeightAt(42, 2, mapId) + 1.2, z: -4 },
      mapId,
    );
    assert.ok(hit !== null, `${mapId} cargo container wall should block bullet trajectory`);
  }
});
