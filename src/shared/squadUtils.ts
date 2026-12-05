import type { MapId } from './types.ts';

export const SQUAD_MAX_MEMBERS = 4;

export const SQUAD_COLORS = ['#38bdf8', '#4ade80', '#fbbf24', '#c084fc'] as const;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function sanitizeSquadCode(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 8);
}

export function generateSquadCode(): string {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

export function squadRoomCodeFor(squadCode: string): string {
  const clean = sanitizeSquadCode(squadCode);
  return clean ? `SQ-${clean}`.slice(0, 12) : 'ERANGEL-1';
}

export function squadTeamIdFor(squadCode: string | null | undefined): string | null {
  const clean = sanitizeSquadCode(squadCode);
  return clean ? `TEAM-${clean}` : null;
}

/**
 * Builds a friend-ready invite link.
 * Automatically rewrites private AI Studio dev preview URLs (`ais-dev-...`)
 * to the shared preview URL (`ais-pre-...`) so friends don't hit 403 Forbidden.
 */
export function buildShareInviteUrl(
  currentHref: string,
  opts: {
    mapId: MapId;
    roomCode: string;
    squadCode?: string | null;
  },
): { url: string; convertedFromDevUrl: boolean } {
  const parsed = new URL(currentHref);
  let convertedFromDevUrl = false;

  if (parsed.hostname.startsWith('ais-dev-')) {
    parsed.hostname = parsed.hostname.replace(/^ais-dev-/, 'ais-pre-');
    convertedFromDevUrl = true;
  }

  parsed.search = '';
  parsed.hash = '';
  parsed.searchParams.set('map', opts.mapId);
  if (opts.roomCode.trim()) {
    parsed.searchParams.set('room', opts.roomCode.trim().toUpperCase());
  }
  const cleanSquad = sanitizeSquadCode(opts.squadCode);
  if (cleanSquad) {
    parsed.searchParams.set('squad', cleanSquad);
  }

  return {
    url: parsed.toString(),
    convertedFromDevUrl,
  };
}
