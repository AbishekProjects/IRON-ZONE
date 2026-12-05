import type { User } from 'firebase/auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { UserProfileRecord } from '../services/resultsService';
import { getMapData, MAP_LIST } from '../shared/mapData';
import { buildShareInviteUrl, sanitizeSquadCode } from '../shared/squadUtils';
import type { MapId, PerspectiveMode } from '../shared/types';
import type { ResultsTab } from './ResultsDashboardModal';
import { SquadLobbyPanel } from './SquadLobbyPanel';

interface RoomSummary {
  roomCode: string;
  mapId: MapId;
  humans: number;
  alive: number;
  total: number;
  phase: number;
}

interface TitleOverlayProps {
  initialCallsign: string;
  initialRoomCode: string;
  initialSquadCode: string;
  initialPerspective: PerspectiveMode;
  selectedMap: MapId;
  user: User | null;
  profile: UserProfileRecord | null;
  isAdmin: boolean;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  resultsOpen: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenResults: (tab: ResultsTab) => void;
  onSelectMap: (mapId: MapId) => void;
  onDeploy: (
    callsign: string,
    roomCode: string,
    perspective: PerspectiveMode,
    mapId: MapId,
    squadCode?: string | null,
  ) => void;
}

export function TitleOverlay({
  initialCallsign,
  initialRoomCode,
  initialSquadCode,
  initialPerspective,
  selectedMap,
  user,
  profile,
  isAdmin,
  authReady,
  authBusy,
  authError,
  resultsOpen,
  onSignIn,
  onSignOut,
  onOpenResults,
  onSelectMap,
  onDeploy,
}: TitleOverlayProps) {
  const [callsign, setCallsign] = useState(initialCallsign);
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [playMode, setPlayMode] = useState<'solo' | 'squad'>(() =>
    sanitizeSquadCode(initialSquadCode) ? 'squad' : 'solo',
  );
  const [activeSquadCode, setActiveSquadCode] = useState(() => sanitizeSquadCode(initialSquadCode));
  const [perspective, setPerspective] = useState<PerspectiveMode>(initialPerspective);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [copiedLink, setCopiedLink] = useState(false);
  const squadLaunchFnRef = useRef<(() => void) | null>(null);

  // Auto-populate callsign from signed-in Gmail profile when still at default
  useEffect(() => {
    if (profile?.callsign && callsign === 'OPERATIVE') {
      setCallsign(profile.callsign);
    } else if (user?.displayName && callsign === 'OPERATIVE') {
      const first = user.displayName.trim().split(/\s+/)[0]?.toUpperCase().slice(0, 16);
      if (first) setCallsign(first);
    }
  }, [profile, user, callsign]);

  useEffect(() => {
    let active = true;
    fetch('/api/rooms')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data && Array.isArray(data.rooms)) {
          setRooms(data.rooms);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleMapClick = (nextMap: MapId) => {
    const prevDefault = getMapData(selectedMap).defaultRoom;
    const nextDefault = getMapData(nextMap).defaultRoom;
    if (!roomCode.trim() || roomCode.trim().toUpperCase() === prevDefault || roomCode.trim().toUpperCase() === 'LIVE-1') {
      setRoomCode(nextDefault);
    }
    onSelectMap(nextMap);
  };

  const handleCopyShareLink = () => {
    const { url } = buildShareInviteUrl(window.location.href, {
      mapId: selectedMap,
      roomCode,
      squadCode: playMode === 'squad' ? activeSquadCode || null : null,
    });
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2200);
  };

  const triggerDeploy = useCallback(() => {
    if (playMode === 'squad' && squadLaunchFnRef.current) {
      squadLaunchFnRef.current();
      return;
    }
    onDeploy(
      callsign,
      roomCode,
      perspective,
      selectedMap,
      playMode === 'squad' ? activeSquadCode || null : null,
    );
  }, [playMode, callsign, roomCode, perspective, selectedMap, activeSquadCode, onDeploy]);

  const handleSyncFromSquad = useCallback(
    (next: { squadCode: string; roomCode: string; mapId: MapId }) => {
      setActiveSquadCode(next.squadCode);
      setRoomCode(next.roomCode);
      if (next.mapId !== selectedMap) {
        onSelectMap(next.mapId);
      }
    },
    [selectedMap, onSelectMap],
  );

  const handleClearSquad = useCallback(() => {
    setActiveSquadCode('');
    setRoomCode(getMapData(selectedMap).defaultRoom);
  }, [selectedMap]);

  const handleLaunchFromSquad = useCallback(
    (payload: { squadCode: string; roomCode: string; mapId: MapId }) => {
      onDeploy(callsign, payload.roomCode, perspective, payload.mapId, payload.squadCode);
    },
    [callsign, perspective, onDeploy],
  );

  const handleRegisterLaunchTrigger = useCallback((fn: (() => void) | null) => {
    squadLaunchFnRef.current = fn;
  }, []);

  // Enter or Space deploys when not typing and when Results modal is closed
  useEffect(() => {
    if (resultsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        if (e.key === 'Enter') {
          e.preventDefault();
          triggerDeploy();
        }
        return;
      }
      if (e.key === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        triggerDeploy();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [resultsOpen, triggerDeploy]);

  const activeMap = getMapData(selectedMap);
  const activeRoom = rooms.find((r) => r.roomCode === roomCode.trim().toUpperCase());

  return (
    <div className="fixed inset-0 z-20 flex flex-col justify-between pointer-events-none">
      {/* Left directional gradient scrim so typography stays crisp over sunlit, desert, or snow vistas */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'linear-gradient(90deg, rgba(10,14,12,0.92) 0%, rgba(10,14,12,0.68) 38%, rgba(10,14,12,0.10) 72%, rgba(10,14,12,0.20) 100%)',
        }}
      />

      {/* TOP-RIGHT: Gmail Account Bar, Player/Admin Results Access & Share Link */}
      <div className="relative z-20 flex flex-col items-end gap-2 px-6 md:px-10 pt-5 pointer-events-none">
        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
          {!authReady ? (
            <div className="tactical-panel px-3.5 py-2 text-xs font-mono-tech text-[#b7bfb0] rounded-sm">
              Connecting Account...
            </div>
          ) : user ? (
            <>
              <div className="tactical-panel px-3 py-1.5 rounded-sm flex items-center gap-2.5">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Player'}
                    className="w-7 h-7 rounded-sm border border-[#d4dcc6]/25 object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-sm bg-[#222a23] border border-[#e5a928]/50 flex items-center justify-center font-display font-bold text-sm text-[#e5a928]">
                    {(user.displayName || user.email || 'P').slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="leading-tight">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono-tech text-[#f2f3ee] font-semibold max-w-[160px] truncate">
                      {user.email}
                    </span>
                    <span
                      className={`text-[10px] font-mono-tech font-bold uppercase px-1.5 py-0.5 rounded-sm ${
                        isAdmin
                          ? 'bg-[#e5a928]/20 text-[#e5a928] border border-[#e5a928]/60'
                          : 'bg-[#202822] text-[#c2c9ba] border border-[#d4dcc6]/20'
                      }`}
                    >
                      {isAdmin ? 'ADMIN' : 'PLAYER'}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                data-open-my-results="true"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onOpenResults('my-results');
                }}
                className="px-3.5 py-2 tactical-panel hover:border-[#e5a928] text-xs font-mono-tech text-[#f2f3ee] rounded-sm cursor-pointer whitespace-nowrap"
              >
                My Results
              </button>

              {isAdmin && (
                <button
                  type="button"
                  data-open-admin-results="true"
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onOpenResults('admin-results');
                  }}
                  className="px-3.5 py-2 bg-[#e5a928] hover:bg-[#f0b73a] text-[#111512] text-xs font-mono-tech font-bold uppercase tracking-wider rounded-sm cursor-pointer whitespace-nowrap"
                >
                  Admin Results
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onSignOut();
                }}
                className="px-3 py-2 tactical-panel hover:border-[#d4dcc6]/50 text-xs font-mono-tech text-[#b8c1ae] hover:text-[#f2f3ee] rounded-sm cursor-pointer whitespace-nowrap"
              >
                Sign Out
              </button>
            </>
          ) : (
            <button
              type="button"
              data-google-signin="true"
              disabled={authBusy}
              onClick={(e) => {
                e.currentTarget.blur();
                onSignIn();
              }}
              className="px-4 py-2 tactical-panel border-[#e5a928]/65 hover:border-[#e5a928] bg-[#141a15]/95 text-[#f5f6f0] text-xs font-mono-tech font-semibold rounded-sm flex items-center gap-2.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
                <path
                  fill="#4285F4"
                  d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.86-3c-1.04.7-2.37 1.12-3.42 1.12-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
              </svg>
              <span>{authBusy ? 'Signing In...' : 'Sign in with Gmail'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              handleCopyShareLink();
            }}
            className="px-3 py-2 tactical-panel hover:border-[#e5a928]/60 text-xs font-mono-tech text-[#c2c9ba] hover:text-[#f5f6f0] rounded-sm cursor-pointer whitespace-nowrap"
            title="Copy multiplayer invite link"
          >
            {copiedLink ? 'Link Copied' : 'Share Game'}
          </button>
        </div>

        {authError && (
          <div className="pointer-events-auto px-3 py-1.5 bg-[#331717] border border-[#c93b3b]/60 text-[11px] font-mono-tech text-[#f5d0d0] rounded-sm max-w-sm">
            {authError}
          </div>
        )}
      </div>

      {/* Main Asymmetric Left-Third Staging + Optional Right-Side Squad Lobby */}
      <main className="relative z-10 flex-1 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 px-8 md:px-14 lg:px-20 overflow-y-auto py-2">
        <div className="w-full max-w-[456px] pointer-events-auto">
          {/* Bespoke Inline SVG Tactical Crest & Title Lockup */}
          <div className="mb-5">
            <svg
              viewBox="0 0 380 104"
              className="w-full max-w-[340px] h-auto overflow-visible"
              role="img"
              aria-label="IRON ZONE Tactical Battle Royale"
            >
              <g transform="translate(4, 8)">
                <polygon
                  points="32,2 60,16 60,54 32,74 4,54 4,16"
                  fill="rgba(20, 25, 22, 0.94)"
                  stroke="#e5a928"
                  strokeWidth="2.5"
                />
                <circle cx="32" cy="36" r="14" fill="none" stroke="#eceee8" strokeWidth="1.8" />
                <line x1="32" y1="14" x2="32" y2="26" stroke="#e5a928" strokeWidth="2.2" />
                <line x1="32" y1="46" x2="32" y2="58" stroke="#e5a928" strokeWidth="2.2" />
                <line x1="10" y1="36" x2="22" y2="36" stroke="#e5a928" strokeWidth="2.2" />
                <line x1="42" y1="36" x2="54" y2="36" stroke="#e5a928" strokeWidth="2.2" />
                <circle cx="32" cy="36" r="2.6" fill="#e5a928" />
              </g>

              <text
                x="82"
                y="60"
                fill="#f2f3ee"
                fontFamily="Barlow Condensed, sans-serif"
                fontWeight="800"
                fontSize="58"
                letterSpacing="2.5"
              >
                IRON ZONE
              </text>
              <line x1="84" y1="71" x2="342" y2="71" stroke="#e5a928" strokeWidth="2.5" />
              <text
                x="84"
                y="90"
                fill="#c2c9ba"
                fontFamily="IBM Plex Mono, monospace"
                fontWeight="500"
                fontSize="12"
                letterSpacing="3.2"
              >
                3D BALLISTIC BATTLE ROYALE
              </text>
            </svg>
          </div>

          {/* Tactical Deployment Controls */}
          <div className="space-y-3.5">
            {/* 3-Map Battleground Selector */}
            <div>
              <span className="block text-xs font-medium tracking-wider text-[#b7bfb0] mb-1.5">
                Battleground Map
              </span>
              <div className="grid grid-cols-3 gap-2">
                {MAP_LIST.map((m) => {
                  const isSelected = m.id === selectedMap;
                  const mapRoom = rooms.find((r) => r.mapId === m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      data-map-select={m.id}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        handleMapClick(m.id);
                      }}
                      className={`text-left px-3 py-2 rounded-sm border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#232b24] border-[#e5a928] text-[#f5f6f0]'
                          : 'bg-[#121713]/92 border-[#d4dcc6]/18 text-[#a6afa0] hover:text-[#eceee8] hover:border-[#d4dcc6]/40'
                      }`}
                    >
                      <div className="font-display font-bold text-base leading-tight tracking-wide">
                        {m.name.split(' ')[0]}
                      </div>
                      <div className="font-mono-tech text-[10px] text-[#9fa89a] mt-0.5 truncate">
                        {m.biomeLabel}
                      </div>
                      {mapRoom && (
                        <div className="font-mono-tech text-[10px] text-[#e5a928]/90 mt-0.5">
                          {mapRoom.humans} Online
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1.5 text-xs font-mono-tech text-[#c5cdc0]">
                {activeMap.name} — {activeMap.subtitle}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="callsign-input"
                  className="block text-xs font-medium tracking-wider text-[#b7bfb0] mb-1"
                >
                  Callsign
                </label>
                <input
                  id="callsign-input"
                  type="text"
                  maxLength={16}
                  value={callsign}
                  onChange={(e) => setCallsign(e.target.value)}
                  placeholder="OPERATIVE"
                  className="w-full px-3.5 py-2 text-sm font-mono-tech text-[#f2f3ee] bg-[#141915] border border-[#d4dcc6]/20 rounded-sm focus:outline-none focus:border-[#e5a928]"
                />
              </div>

              <div>
                <label
                  htmlFor="room-input"
                  className="block text-xs font-medium tracking-wider text-[#b7bfb0] mb-1"
                >
                  Match Room
                </label>
                <input
                  id="room-input"
                  type="text"
                  maxLength={12}
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  placeholder={activeMap.defaultRoom}
                  className="w-full px-3.5 py-2 text-sm font-mono-tech text-[#f2f3ee] bg-[#141915] border border-[#d4dcc6]/20 rounded-sm focus:outline-none focus:border-[#e5a928]"
                />
              </div>
            </div>

            {/* Mode Selector: Solo vs Squad Team */}
            <div>
              <span className="block text-xs font-medium tracking-wider text-[#b7bfb0] mb-1">
                Match Mode
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-mode-select="solo"
                  onClick={() => {
                    setPlayMode('solo');
                    setActiveSquadCode('');
                    if (roomCode.startsWith('SQ-')) {
                      setRoomCode(activeMap.defaultRoom);
                    }
                  }}
                  className={`py-2 px-3 text-sm font-medium rounded-sm border transition-colors whitespace-nowrap cursor-pointer ${
                    playMode === 'solo'
                      ? 'bg-[#252d26] border-[#e5a928] text-[#f5f6f0]'
                      : 'bg-[#141915] border-[#d4dcc6]/18 text-[#9ea799] hover:text-[#eceee8]'
                  }`}
                >
                  Solo Operative
                </button>
                <button
                  type="button"
                  data-mode-select="squad"
                  onClick={() => setPlayMode('squad')}
                  className={`py-2 px-3 text-sm font-medium rounded-sm border transition-colors whitespace-nowrap cursor-pointer ${
                    playMode === 'squad'
                      ? 'bg-[#172830] border-[#38bdf8] text-[#e8f7ff]'
                      : 'bg-[#141915] border-[#d4dcc6]/18 text-[#9ea799] hover:text-[#eceee8]'
                  }`}
                >
                  Squad Team (Friends)
                </button>
              </div>
            </div>

            {/* Camera Perspective Selector */}
            <div>
              <span className="block text-xs font-medium tracking-wider text-[#b7bfb0] mb-1">
                Camera View
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPerspective('tpp')}
                  className={`py-2 px-3 text-sm font-medium rounded-sm border transition-colors whitespace-nowrap cursor-pointer ${
                    perspective === 'tpp'
                      ? 'bg-[#252d26] border-[#e5a928] text-[#f5f6f0]'
                      : 'bg-[#141915] border-[#d4dcc6]/18 text-[#9ea799] hover:text-[#eceee8]'
                  }`}
                >
                  Third-Person (TPP)
                </button>
                <button
                  type="button"
                  onClick={() => setPerspective('fpp')}
                  className={`py-2 px-3 text-sm font-medium rounded-sm border transition-colors whitespace-nowrap cursor-pointer ${
                    perspective === 'fpp'
                      ? 'bg-[#252d26] border-[#e5a928] text-[#f5f6f0]'
                      : 'bg-[#141915] border-[#d4dcc6]/18 text-[#9ea799] hover:text-[#eceee8]'
                  }`}
                >
                  First-Person (FPP)
                </button>
              </div>
            </div>

            {/* Clean unboxed live room metadata */}
            <div className="flex items-center gap-2 text-xs text-[#b7bfb0] font-mono-tech">
              <span>Sector: {activeMap.name}</span>
              <span aria-hidden="true">·</span>
              <span>
                {playMode === 'squad' && activeSquadCode
                  ? `Squad ${activeSquadCode} · Room ${roomCode}`
                  : activeRoom
                    ? `${activeRoom.humans} Online · ${activeRoom.alive}/${activeRoom.total} Alive`
                    : '12 Combatants · Real-Time Multiplayer'}
              </span>
            </div>

            {/* Primary Start CTA */}
            <button
              type="button"
              data-start="true"
              onClick={(e) => {
                e.currentTarget.blur();
                triggerDeploy();
              }}
              className="w-full py-3.5 px-6 bg-[#e5a928] hover:bg-[#f0b73a] active:bg-[#d1961d] text-[#111512] font-display font-bold text-2xl tracking-wider uppercase rounded-sm transition-colors cursor-pointer"
            >
              {playMode === 'squad' && activeSquadCode
                ? `Deploy Squad to ${activeMap.name.split(' ')[0]}`
                : `Deploy to ${activeMap.name.split(' ')[0]}`}
            </button>

            {!user && authReady && (
              <div className="text-[11px] font-mono-tech text-[#b7bfb0]">
                Sign in with Gmail in the top-right corner to automatically save and track your match results.
              </div>
            )}
          </div>
        </div>

        {/* Right-Side Live Squad Lobby Panel when playing with friends */}
        {playMode === 'squad' && (
          <SquadLobbyPanel
            callsign={callsign}
            selectedMap={selectedMap}
            roomCode={roomCode}
            initialSquadCode={activeSquadCode}
            onSyncFromSquad={handleSyncFromSquad}
            onClearSquad={handleClearSquad}
            onLaunchSquad={handleLaunchFromSquad}
            onRegisterLaunchTrigger={handleRegisterLaunchTrigger}
          />
        )}
      </main>

      {/* Flat borderless bottom safe-margin control hints with subtle bottom contrast scrim */}
      <footer
        className="relative z-10 px-8 md:px-14 lg:px-20 pt-5 pb-4 text-xs text-[#e2e7dc] font-mono-tech tracking-wide"
        style={{
          background:
            'linear-gradient(0deg, rgba(10,14,12,0.82) 0%, rgba(10,14,12,0.35) 60%, rgba(10,14,12,0) 100%)',
        }}
      >
        WASD Move · Shift Sprint · C Crouch · Mouse Aim &amp; Fire · Right-Click Scope · R Reload · F Loot · V TPP/FPP · Z Zeroing · Tab Map · P Pause
      </footer>
    </div>
  );
}
