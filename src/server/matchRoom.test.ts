import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchRoom } from './matchRoom';
import type { ServerMessage } from '../shared/types';
import { groundHeightAt } from '../shared/mapData';

test('two human players sync in the same room and resolve authoritative ballistic headshot', () => {
  const room = new MatchRoom('TEST-ROOM');
  const msgsA: ServerMessage[] = [];
  const msgsB: ServerMessage[] = [];

  room.addHumanPlayer('human_a', 'ALPHA', { send: (m) => msgsA.push(m) });
  room.addHumanPlayer('human_b', 'BRAVO', { send: (m) => msgsB.push(m) });

  assert.equal(room.getHumanCount(), 2);
  assert.equal(msgsA[0].type, 'welcome');
  assert.equal(msgsB[0].type, 'welcome');

  // Position Alpha and Bravo facing each other in clear view at Crossroads (20m apart)
  const yA = groundHeightAt(0, 10);
  const yB = groundHeightAt(0, -10);
  room.handleClientMessage('human_a', {
    type: 'input',
    x: 0,
    y: yA,
    z: 10,
    yaw: 0,
    pitch: 0,
    vx: 0,
    vz: 0,
    crouching: false,
    sprinting: false,
    ads: true,
    activeWeapon: 'kar98k',
  });
  room.handleClientMessage('human_b', {
    type: 'input',
    x: 0,
    y: yB,
    z: -10,
    yaw: Math.PI,
    pitch: 0,
    vx: 0,
    vz: 0,
    crouching: false,
    sprinting: false,
    ads: false,
    activeWeapon: 'm416',
  });

  // Note: move step is clamped to 6.5m per message, so step them into position cleanly
  for (let i = 0; i < 8; i++) {
    room.handleClientMessage('human_a', {
      type: 'input',
      x: 0,
      y: yA,
      z: 10,
      yaw: 0,
      pitch: 0,
      vx: 0,
      vz: 0,
      crouching: false,
      sprinting: false,
      ads: true,
      activeWeapon: 'kar98k',
    });
    room.handleClientMessage('human_b', {
      type: 'input',
      x: 0,
      y: yB,
      z: -10,
      yaw: Math.PI,
      pitch: 0,
      vx: 0,
      vz: 0,
      crouching: false,
      sprinting: false,
      ads: false,
      activeWeapon: 'm416',
    });
  }

  // Alpha fires a Kar98k shot straight at Bravo's head
  const origin = { x: 0, y: yA + 1.52, z: 10 };
  const targetHead = { x: 0, y: yB + 1.58, z: -10 };
  const dx = targetHead.x - origin.x;
  const dy = targetHead.y - origin.y;
  const dz = targetHead.z - origin.z;
  const len = Math.hypot(dx, dy, dz);

  room.handleClientMessage('human_a', {
    type: 'fire',
    shotId: 'shot_test_1',
    weaponId: 'kar98k',
    origin,
    direction: { x: dx / len, y: dy / len, z: dz / len },
    zeroingDistance: 100,
  });

  // Advance simulation 250ms (5 ticks of 50ms)
  for (let t = 0; t < 5; t++) {
    room.tick(0.05);
  }

  const hitMsg = msgsA.find((m) => m.type === 'hit' && m.targetId === 'human_b');
  assert.ok(hitMsg && hitMsg.type === 'hit', 'Expected server-authoritative hit broadcast');
  assert.equal(hitMsg.zone, 'head', 'Expected headshot zone detection');
  assert.ok(hitMsg.damage >= 95, `Expected high Kar98k headshot damage, got ${hitMsg.damage}`);
});

test('room survives opening 5 seconds without player input', () => {
  const room = new MatchRoom('SURVIVE-TEST');
  const msgs: ServerMessage[] = [];
  room.addHumanPlayer('idle_human', 'IDLE', { send: (m) => msgs.push(m) });

  for (let i = 0; i < 100; i++) {
    room.tick(0.05); // 5.0 seconds idle
  }

  const endMsg = msgs.find((m) => m.type === 'match:end');
  assert.equal(endMsg, undefined, 'Player must survive opening 5 seconds without input');
});

test('teammates spawn together and friendly fire is strictly blocked', () => {
  const room = new MatchRoom('SQUAD-FF-TEST');
  const msgsA: ServerMessage[] = [];
  const msgsB: ServerMessage[] = [];

  room.addHumanPlayer('mate_a', 'ALPHA', { send: (m) => msgsA.push(m) }, 'TEAM-X7K2');
  room.addHumanPlayer('mate_b', 'BRAVO', { send: (m) => msgsB.push(m) }, 'TEAM-X7K2');

  const welcomeA = msgsA.find((m) => m.type === 'welcome');
  const welcomeB = msgsB.find((m) => m.type === 'welcome');
  assert.ok(welcomeA && welcomeA.type === 'welcome');
  assert.ok(welcomeB && welcomeB.type === 'welcome');
  assert.equal(welcomeA.teamId, 'TEAM-X7K2');
  assert.equal(welcomeB.teamId, 'TEAM-X7K2');

  // Verify squadmates spawned close together (< 6m apart)
  const spawnDist = Math.hypot(
    welcomeA.spawn.x - welcomeB.spawn.x,
    welcomeA.spawn.z - welcomeB.spawn.z,
  );
  assert.ok(spawnDist < 6, `Expected teammates to spawn together, got ${spawnDist.toFixed(2)}m`);

  // Position Alpha and Bravo facing each other 10m apart and fire directly at teammate's head
  const yA = groundHeightAt(0, 5);
  const yB = groundHeightAt(0, -5);
  for (let i = 0; i < 8; i++) {
    room.handleClientMessage('mate_a', {
      type: 'input',
      x: 0,
      y: yA,
      z: 5,
      yaw: 0,
      pitch: 0,
      vx: 0,
      vz: 0,
      crouching: false,
      sprinting: false,
      ads: true,
      activeWeapon: 'kar98k',
    });
    room.handleClientMessage('mate_b', {
      type: 'input',
      x: 0,
      y: yB,
      z: -5,
      yaw: Math.PI,
      pitch: 0,
      vx: 0,
      vz: 0,
      crouching: false,
      sprinting: false,
      ads: false,
      activeWeapon: 'm416',
    });
  }

  const origin = { x: 0, y: yA + 1.52, z: 5 };
  const targetHead = { x: 0, y: yB + 1.58, z: -5 };
  const dx = targetHead.x - origin.x;
  const dy = targetHead.y - origin.y;
  const dz = targetHead.z - origin.z;
  const len = Math.hypot(dx, dy, dz);

  room.handleClientMessage('mate_a', {
    type: 'fire',
    shotId: 'ff_shot_1',
    weaponId: 'kar98k',
    origin,
    direction: { x: dx / len, y: dy / len, z: dz / len },
    zeroingDistance: 100,
  });

  for (let t = 0; t < 6; t++) {
    room.tick(0.05);
  }

  const friendlyHit = msgsA.find((m) => m.type === 'hit' && m.targetId === 'mate_b');
  assert.equal(friendlyHit, undefined, 'Friendly fire between squadmates must be blocked');
});

test('SquadManager coordinates 4-player team roster, launch, and friend invite URL conversion', async () => {
  const { SquadManager } = await import('./squadManager.ts');
  const { buildShareInviteUrl } = await import('../shared/squadUtils.ts');

  const manager = new SquadManager();
  const sink1: ServerMessage[] = [];
  const sink2: ServerMessage[] = [];

  manager.joinSquad('c1', 'ALPHA9', 'HOST', 'erangel', 'SQ-ALPHA9', { send: (m) => sink1.push(m) });
  manager.joinSquad('c2', 'ALPHA9', 'FRIEND', 'erangel', 'SQ-ALPHA9', { send: (m) => sink2.push(m) });

  const lastState = sink2.filter((m) => m.type === 'squad:state').at(-1);
  assert.ok(lastState && lastState.type === 'squad:state');
  assert.equal(lastState.squad.members.length, 2);
  assert.equal(lastState.squad.members[0].isLeader, true);
  assert.equal(lastState.squad.members[1].name, 'FRIEND');

  // Leader launches squad -> both receive squad:launch
  manager.launchSquad('c1', 'miramar', 'SQ-ALPHA9');
  assert.ok(sink1.some((m) => m.type === 'squad:launch' && m.mapId === 'miramar'));
  assert.ok(sink2.some((m) => m.type === 'squad:launch' && m.squadCode === 'ALPHA9'));

  // Friend invite URL rewrites private ais-dev- host to public ais-pre- host
  const built = buildShareInviteUrl(
    'https://ais-dev-noqodllcwpl4hphvb3oxym-638424885367.asia-northeast1.run.app/?foo=bar',
    { mapId: 'miramar', roomCode: 'SQ-ALPHA9', squadCode: 'ALPHA9' },
  );
  assert.equal(built.convertedFromDevUrl, true);
  assert.equal(
    built.url,
    'https://ais-pre-noqodllcwpl4hphvb3oxym-638424885367.asia-northeast1.run.app/?map=miramar&room=SQ-ALPHA9&squad=ALPHA9',
  );
});

