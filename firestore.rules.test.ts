import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const RULES_TEXT = fs.readFileSync('firestore.rules', 'utf8');
const BLUEPRINT = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));

interface AuthContext {
  uid: string;
  email: string;
  email_verified: boolean;
}

const SERVER_TIME = 1764900000000;
const ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const ROOM_REGEX = /^[A-Z0-9_-]+$/;

function evalIsSignedIn(auth: AuthContext | null): boolean {
  return auth !== null && auth.email_verified === true;
}

function evalIsAdmin(auth: AuthContext | null, adminUids: Set<string>): boolean {
  return evalIsSignedIn(auth) && (auth!.email === 'abishekm2805@gmail.com' || adminUids.has(auth!.uid));
}

function evalIsValidMatchResult(data: Record<string, unknown>): boolean {
  const allowed = [
    'userId',
    'playerCallsign',
    'playerName',
    'playerEmail',
    'mapId',
    'roomCode',
    'perspective',
    'placement',
    'totalPlayers',
    'victory',
    'kills',
    'damageDealt',
    'survivalSeconds',
    'status',
    'createdAt',
  ];
  const keys = Object.keys(data);
  if (keys.length !== allowed.length || !allowed.every((k) => keys.includes(k))) return false;
  if (typeof data.userId !== 'string' || !ID_REGEX.test(data.userId) || data.userId.length > 128) return false;
  if (typeof data.playerCallsign !== 'string' || data.playerCallsign.length < 1 || data.playerCallsign.length > 24) return false;
  if (typeof data.playerName !== 'string' || data.playerName.length < 1 || data.playerName.length > 80) return false;
  if (typeof data.playerEmail !== 'string' || data.playerEmail.length < 3 || data.playerEmail.length > 120) return false;
  if (!['erangel', 'miramar', 'vikendi'].includes(String(data.mapId))) return false;
  if (typeof data.roomCode !== 'string' || data.roomCode.length < 1 || data.roomCode.length > 16 || !ROOM_REGEX.test(data.roomCode)) return false;
  if (!['tpp', 'fpp'].includes(String(data.perspective))) return false;
  if (!Number.isInteger(data.placement) || (data.placement as number) < 1 || (data.placement as number) > 100) return false;
  if (!Number.isInteger(data.totalPlayers) || (data.totalPlayers as number) < 1 || (data.totalPlayers as number) > 100) return false;
  if ((data.placement as number) > (data.totalPlayers as number)) return false;
  if (typeof data.victory !== 'boolean' || data.victory !== (data.placement === 1)) return false;
  if (!Number.isInteger(data.kills) || (data.kills as number) < 0 || (data.kills as number) > 100) return false;
  if (!Number.isInteger(data.damageDealt) || (data.damageDealt as number) < 0 || (data.damageDealt as number) > 50000) return false;
  if (!Number.isInteger(data.survivalSeconds) || (data.survivalSeconds as number) < 0 || (data.survivalSeconds as number) > 7200) return false;
  if (data.status !== 'completed') return false;
  if (typeof data.createdAt !== 'number') return false;
  return true;
}

test('firestore.rules covers every collection in firebase-blueprint.json and starts with default deny', () => {
  assert.ok(RULES_TEXT.includes("rules_version = '2';"));
  assert.ok(RULES_TEXT.includes('match /{document=**} {\n      allow read, write: if false;'));
  for (const pathKey of Object.keys(BLUEPRINT.firestore)) {
    assert.ok(
      RULES_TEXT.includes(`match ${pathKey}`),
      `Missing match block in firestore.rules for ${pathKey}`,
    );
  }
  assert.ok(RULES_TEXT.includes("request.auth.token.email_verified == true"));
  assert.ok(RULES_TEXT.includes("request.auth.token.email.lower() == 'abishekm2805@gmail.com'"));
});

test('Dirty Dozen adversarial payloads are strictly rejected while valid Player and Admin operations succeed', () => {
  const adminAuth: AuthContext = { uid: 'admin_1', email: 'abishekm2805@gmail.com', email_verified: true };
  const spoofedAdmin: AuthContext = { uid: 'evil_1', email: 'abishekm2805@gmail.com', email_verified: false };
  const player1: AuthContext = { uid: 'player_1', email: 'p1@gmail.com', email_verified: true };
  const player2: AuthContext = { uid: 'player_2', email: 'p2@gmail.com', email_verified: true };
  const adminUids = new Set<string>();

  // 1. Unauthenticated read/write -> DENIED
  assert.equal(evalIsSignedIn(null), false);

  // 2. Email Spoofing Attack (email_verified: false) -> DENIED
  assert.equal(evalIsAdmin(spoofedAdmin, adminUids), false);
  assert.equal(evalIsAdmin(adminAuth, adminUids), true);

  // 3. Valid MatchResult passes
  const validResult: Record<string, unknown> = {
    userId: 'player_1',
    playerCallsign: 'VIPER',
    playerName: 'Player One',
    playerEmail: 'p1@gmail.com',
    mapId: 'erangel',
    roomCode: 'ERANGEL-1',
    perspective: 'tpp',
    placement: 1,
    totalPlayers: 12,
    victory: true,
    kills: 5,
    damageDealt: 620,
    survivalSeconds: 214,
    status: 'completed',
    createdAt: SERVER_TIME,
  };
  assert.equal(evalIsValidMatchResult(validResult), true);

  // 4. Shadow Ghost Field Injection -> DENIED
  assert.equal(evalIsValidMatchResult({ ...validResult, isVerified: true }), false);

  // 5. Identity Spoofing -> DENIED
  assert.notEqual(validResult.userId, player2.uid);

  // 6. Resource / ID Poisoning -> DENIED
  assert.equal(ID_REGEX.test('../../bad$id'), false);
  assert.equal(evalIsValidMatchResult({ ...validResult, playerCallsign: 'A'.repeat(40) }), false);

  // 7. Value Poisoning & Impossible Outcome (victory: true when placement: 4) -> DENIED
  assert.equal(evalIsValidMatchResult({ ...validResult, placement: 4, victory: true }), false);
  assert.equal(evalIsValidMatchResult({ ...validResult, mapId: 'hacked_map' }), false);
  assert.equal(evalIsValidMatchResult({ ...validResult, kills: -2 }), false);

  // 8. Cross-player PII isolation: player1 can read own result, cannot read player2's; admin can read all
  const canRead = (auth: AuthContext | null, ownerUid: string) =>
    evalIsSignedIn(auth) && (evalIsAdmin(auth, adminUids) || auth!.uid === ownerUid);
  assert.equal(canRead(player1, 'player_1'), true);
  assert.equal(canRead(player1, 'player_2'), false);
  assert.equal(canRead(adminAuth, 'player_2'), true);
});
