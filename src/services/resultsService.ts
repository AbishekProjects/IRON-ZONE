import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import type { MapId, MatchSummary, PerspectiveMode } from '../shared/types';

export interface UserProfileRecord {
  uid: string;
  callsign: string;
  displayName: string;
  email: string;
  photoURL: string;
  role: 'player' | 'admin';
  matchesPlayed: number;
  wins: number;
  totalKills: number;
  totalDamage: number;
  bestPlacement: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface MatchResultRecord {
  id: string;
  userId: string;
  playerCallsign: string;
  playerName: string;
  playerEmail: string;
  mapId: MapId;
  roomCode: string;
  perspective: PerspectiveMode;
  placement: number;
  totalPlayers: number;
  victory: boolean;
  kills: number;
  damageDealt: number;
  survivalSeconds: number;
  status: 'completed';
  createdAtMs: number;
}

function clampInt(val: number, min: number, max: number): number {
  const n = Math.round(Number.isFinite(val) ? val : min);
  return Math.max(min, Math.min(max, n));
}

function sanitizeCallsign(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw || fallback || 'OPERATIVE')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 24);
  return cleaned.length >= 1 ? cleaned : 'OPERATIVE';
}

function sanitizeDisplayName(user: User): string {
  const raw = user.displayName || user.email?.split('@')[0] || 'Operative';
  const cleaned = raw.trim().slice(0, 80);
  return cleaned.length >= 1 ? cleaned : 'Operative';
}

function sanitizeRoomCode(raw: string): string {
  const cleaned = (raw || 'ERANGEL-1')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 16);
  return cleaned.length >= 1 ? cleaned : 'ERANGEL-1';
}

function toMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: unknown }).toMillis === 'function') {
    return (val as { toMillis(): number }).toMillis();
  }
  return Date.now();
}

function mapUserDoc(uid: string, d: Record<string, unknown>): UserProfileRecord {
  return {
    uid: typeof d.uid === 'string' ? d.uid : uid,
    callsign: typeof d.callsign === 'string' ? d.callsign : 'OPERATIVE',
    displayName: typeof d.displayName === 'string' ? d.displayName : 'Operative',
    email: typeof d.email === 'string' ? d.email : '',
    photoURL: typeof d.photoURL === 'string' ? d.photoURL : '',
    role: d.role === 'admin' ? 'admin' : 'player',
    matchesPlayed: typeof d.matchesPlayed === 'number' ? d.matchesPlayed : 0,
    wins: typeof d.wins === 'number' ? d.wins : 0,
    totalKills: typeof d.totalKills === 'number' ? d.totalKills : 0,
    totalDamage: typeof d.totalDamage === 'number' ? d.totalDamage : 0,
    bestPlacement: typeof d.bestPlacement === 'number' ? d.bestPlacement : 100,
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

function mapResultDoc(id: string, d: Record<string, unknown>): MatchResultRecord {
  const mapId: MapId =
    d.mapId === 'miramar' || d.mapId === 'vikendi' ? d.mapId : 'erangel';
  const perspective: PerspectiveMode = d.perspective === 'fpp' ? 'fpp' : 'tpp';
  return {
    id,
    userId: typeof d.userId === 'string' ? d.userId : '',
    playerCallsign: typeof d.playerCallsign === 'string' ? d.playerCallsign : 'OPERATIVE',
    playerName: typeof d.playerName === 'string' ? d.playerName : 'Operative',
    playerEmail: typeof d.playerEmail === 'string' ? d.playerEmail : '',
    mapId,
    roomCode: typeof d.roomCode === 'string' ? d.roomCode : 'ERANGEL-1',
    perspective,
    placement: typeof d.placement === 'number' ? d.placement : 12,
    totalPlayers: typeof d.totalPlayers === 'number' ? d.totalPlayers : 12,
    victory: Boolean(d.victory),
    kills: typeof d.kills === 'number' ? d.kills : 0,
    damageDealt: typeof d.damageDealt === 'number' ? d.damageDealt : 0,
    survivalSeconds: typeof d.survivalSeconds === 'number' ? d.survivalSeconds : 0,
    status: 'completed',
    createdAtMs: toMs(d.createdAt),
  };
}

export async function checkUserIsAdmin(user: User): Promise<boolean> {
  if (!user.emailVerified || !user.email) return false;
  if (user.email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL) {
    return true;
  }
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function ensureUserProfile(
  user: User,
  preferredCallsign?: string,
): Promise<{ profile: UserProfileRecord; isAdmin: boolean }> {
  const isAdmin = await checkUserIsAdmin(user);
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }

  const displayName = sanitizeDisplayName(user);
  const email = (user.email || '').trim().slice(0, 120);
  const photoURL = (user.photoURL || '').trim().slice(0, 500);

  if (!existingSnap.exists()) {
    const defaultCallsign = sanitizeCallsign(
      preferredCallsign || user.displayName?.split(' ')[0]?.toUpperCase(),
      'OPERATIVE',
    );
    const payload = {
      uid: user.uid,
      callsign: defaultCallsign,
      displayName,
      email,
      photoURL,
      role: isAdmin ? 'admin' : 'player',
      matchesPlayed: 0,
      wins: 0,
      totalKills: 0,
      totalDamage: 0,
      bestPlacement: 100,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(ref, payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
    return {
      isAdmin,
      profile: {
        uid: user.uid,
        callsign: defaultCallsign,
        displayName,
        email,
        photoURL,
        role: isAdmin ? 'admin' : 'player',
        matchesPlayed: 0,
        wins: 0,
        totalKills: 0,
        totalDamage: 0,
        bestPlacement: 100,
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      },
    };
  }

  const profile = mapUserDoc(user.uid, existingSnap.data() as Record<string, unknown>);
  // Sync displayName / photoURL / admin role if stale (skip no-op writes)
  const needsNameSync = profile.displayName !== displayName || profile.photoURL !== photoURL;
  const needsRoleSync = isAdmin && profile.role !== 'admin';
  if (needsNameSync || needsRoleSync) {
    const patch: Record<string, unknown> = {
      displayName,
      photoURL,
      updatedAt: serverTimestamp(),
    };
    if (needsRoleSync) {
      patch.role = 'admin';
    }
    try {
      await updateDoc(ref, patch);
      profile.displayName = displayName;
      profile.photoURL = photoURL;
      if (needsRoleSync) profile.role = 'admin';
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  return { profile, isAdmin };
}

export async function recordMatchResult(
  user: User,
  summary: MatchSummary,
  meta: {
    callsign: string;
    mapId: MapId;
    roomCode: string;
    perspective: PerspectiveMode;
  },
): Promise<{ result: MatchResultRecord; updatedProfile: UserProfileRecord }> {
  const { profile } = await ensureUserProfile(user, meta.callsign);

  const totalPlayers = clampInt(summary.totalPlayers || 12, 1, 100);
  const placement = clampInt(summary.rank || totalPlayers, 1, totalPlayers);
  const victory = placement === 1;
  const kills = clampInt(summary.kills, 0, 100);
  const damageDealt = clampInt(summary.damageDealt, 0, 50000);
  const survivalSeconds = clampInt(summary.survivalSec, 0, 7200);
  const playerCallsign = sanitizeCallsign(meta.callsign, profile.callsign);
  const playerName = sanitizeDisplayName(user);
  const playerEmail = (user.email || profile.email).trim().slice(0, 120);
  const roomCode = sanitizeRoomCode(meta.roomCode);

  // Strict ID conforming to ^[a-zA-Z0-9_-]+$
  const randSuffix = Math.random().toString(36).slice(2, 8);
  const resultId = `res_${Date.now()}_${randSuffix}`;
  const resultPath = `matchResults/${resultId}`;

  const resultPayload = {
    userId: user.uid,
    playerCallsign,
    playerName,
    playerEmail,
    mapId: meta.mapId,
    roomCode,
    perspective: meta.perspective,
    placement,
    totalPlayers,
    victory,
    kills,
    damageDealt,
    survivalSeconds,
    status: 'completed' as const,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'matchResults', resultId), resultPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, resultPath);
  }

  // Update career totals on user's profile doc
  const nextMatches = clampInt(profile.matchesPlayed + 1, 0, 100000);
  const nextWins = clampInt(profile.wins + (victory ? 1 : 0), 0, nextMatches);
  const nextKills = clampInt(profile.totalKills + kills, 0, 1000000);
  const nextDamage = clampInt(profile.totalDamage + damageDealt, 0, 100000000);
  const nextBest = clampInt(Math.min(profile.bestPlacement, placement), 1, 100);

  const userPath = `users/${user.uid}`;
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      callsign: playerCallsign,
      matchesPlayed: nextMatches,
      wins: nextWins,
      totalKills: nextKills,
      totalDamage: nextDamage,
      bestPlacement: nextBest,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }

  const updatedProfile: UserProfileRecord = {
    ...profile,
    callsign: playerCallsign,
    matchesPlayed: nextMatches,
    wins: nextWins,
    totalKills: nextKills,
    totalDamage: nextDamage,
    bestPlacement: nextBest,
    updatedAtMs: Date.now(),
  };

  const result: MatchResultRecord = {
    id: resultId,
    userId: user.uid,
    playerCallsign,
    playerName,
    playerEmail,
    mapId: meta.mapId,
    roomCode,
    perspective: meta.perspective,
    placement,
    totalPlayers,
    victory,
    kills,
    damageDealt,
    survivalSeconds,
    status: 'completed',
    createdAtMs: Date.now(),
  };

  return { result, updatedProfile };
}

export async function fetchMyMatchResults(uid: string): Promise<MatchResultRecord[]> {
  const path = 'matchResults';
  try {
    // Scoped strictly to userId == uid (matches Firestore Pillar 8 list rule without needing a composite index)
    const q = query(
      collection(db, path),
      where('userId', '==', uid),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapResultDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllMatchResultsForAdmin(): Promise<MatchResultRecord[]> {
  const path = 'matchResults';
  try {
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapResultDoc(d.id, d.data() as Record<string, unknown>));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllPlayersForAdmin(): Promise<UserProfileRecord[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapUserDoc(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.wins - a.wins || b.totalKills - a.totalKills || b.matchesPlayed - a.matchesPlayed);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteMatchResultAsAdmin(resultId: string): Promise<void> {
  const path = `matchResults/${resultId}`;
  try {
    await deleteDoc(doc(db, 'matchResults', resultId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function setPlayerAdminStatus(
  target: UserProfileRecord,
  makeAdmin: boolean,
  actorUid: string,
): Promise<void> {
  if (target.email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL) return;

  const adminPath = `admins/${target.uid}`;
  const userPath = `users/${target.uid}`;

  if (makeAdmin) {
    try {
      await setDoc(doc(db, 'admins', target.uid), {
        uid: target.uid,
        email: target.email,
        grantedBy: actorUid,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, adminPath);
    }
  } else {
    try {
      await deleteDoc(doc(db, 'admins', target.uid));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, adminPath);
    }
  }

  try {
    await updateDoc(doc(db, 'users', target.uid), {
      role: makeAdmin ? 'admin' : 'player',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}
