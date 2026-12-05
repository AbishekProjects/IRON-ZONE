import { useEffect, useRef, useState } from 'react';
import {
  buildShareInviteUrl,
  generateSquadCode,
  sanitizeSquadCode,
  SQUAD_COLORS,
  SQUAD_MAX_MEMBERS,
  squadRoomCodeFor,
} from '../shared/squadUtils';
import type { ClientMessage, MapId, ServerMessage, SquadLobbyState } from '../shared/types';

interface SquadLobbyPanelProps {
  callsign: string;
  selectedMap: MapId;
  roomCode: string;
  initialSquadCode: string;
  onSyncFromSquad: (next: { squadCode: string; roomCode: string; mapId: MapId }) => void;
  onClearSquad: () => void;
  onLaunchSquad: (payload: { squadCode: string; roomCode: string; mapId: MapId }) => void;
  onRegisterLaunchTrigger: (fn: (() => void) | null) => void;
}

export function SquadLobbyPanel({
  callsign,
  selectedMap,
  roomCode,
  initialSquadCode,
  onSyncFromSquad,
  onClearSquad,
  onLaunchSquad,
  onRegisterLaunchTrigger,
}: SquadLobbyPanelProps) {
  const [joinInput, setJoinInput] = useState(initialSquadCode);
  const [squad, setSquad] = useState<SquadLobbyState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [convertedDevHint, setConvertedDevHint] = useState(false);
  const [myReady, setMyReady] = useState(true);

  const wsRef = useRef<WebSocket | null>(null);
  const activeSquadCodeRef = useRef<string>('');
  const latestPropsRef = useRef({
    callsign,
    selectedMap,
    roomCode,
    onSyncFromSquad,
    onLaunchSquad,
  });
  latestPropsRef.current = {
    callsign,
    selectedMap,
    roomCode,
    onSyncFromSquad,
    onLaunchSquad,
  };

  const sendWs = (msg: ClientMessage) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  };

  const disconnectWs = () => {
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    activeSquadCodeRef.current = '';
  };

  const connectAndJoinSquad = (rawCode: string, explicitRoom?: string) => {
    const clean = sanitizeSquadCode(rawCode);
    if (!clean) {
      setError('Enter a valid Squad Code (letters & numbers).');
      return;
    }

    setError(null);
    setConnecting(true);
    disconnectWs();

    const targetRoom = (explicitRoom || squadRoomCodeFor(clean)).trim().toUpperCase();
    activeSquadCodeRef.current = clean;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnecting(false);
      setMyReady(true);
      ws.send(
        JSON.stringify({
          type: 'squad:join',
          squadCode: clean,
          name: latestPropsRef.current.callsign,
          mapId: latestPropsRef.current.selectedMap,
          roomCode: targetRoom,
        } satisfies ClientMessage),
      );
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as ServerMessage;
        if (msg.type === 'squad:state') {
          setSquad(msg.squad);
          setError(null);
          latestPropsRef.current.onSyncFromSquad({
            squadCode: msg.squad.squadCode,
            roomCode: msg.squad.roomCode,
            mapId: msg.squad.mapId,
          });
        } else if (msg.type === 'squad:launch') {
          disconnectWs();
          latestPropsRef.current.onLaunchSquad({
            squadCode: msg.squadCode,
            roomCode: msg.roomCode,
            mapId: msg.mapId,
          });
        } else if (msg.type === 'squad:error') {
          setError(msg.message);
        }
      } catch {
        // ignore malformed packets
      }
    };

    ws.onerror = () => {
      setConnecting(false);
      setError('Could not connect to squad lobby server.');
    };

    ws.onclose = () => {
      setConnecting(false);
    };
  };

  // Auto-join if opened with an invite ?squad=CODE link
  useEffect(() => {
    const clean = sanitizeSquadCode(initialSquadCode);
    if (clean) {
      setJoinInput(clean);
      connectAndJoinSquad(clean, roomCode || squadRoomCodeFor(clean));
    }
    return () => {
      disconnectWs();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep server squad settings & callsign in sync live
  useEffect(() => {
    if (!squad) return;
    sendWs({ type: 'squad:update', mapId: selectedMap, roomCode, name: callsign });
  }, [selectedMap, roomCode, callsign, squad?.squadCode]);

  // Register Deploy Squad trigger so main amber Deploy CTA launches the entire squad together
  useEffect(() => {
    if (squad) {
      onRegisterLaunchTrigger(() => {
        sendWs({
          type: 'squad:deploy',
          mapId: latestPropsRef.current.selectedMap,
          roomCode: latestPropsRef.current.roomCode,
        });
      });
    } else {
      onRegisterLaunchTrigger(null);
    }
    return () => onRegisterLaunchTrigger(null);
  }, [squad, onRegisterLaunchTrigger]);

  const handleCreateSquad = () => {
    const newCode = generateSquadCode();
    setJoinInput(newCode);
    connectAndJoinSquad(newCode, squadRoomCodeFor(newCode));
  };

  const handleLeaveSquad = () => {
    sendWs({ type: 'squad:leave' });
    disconnectWs();
    setSquad(null);
    setError(null);
    onClearSquad();
  };

  const handleToggleReady = () => {
    const next = !myReady;
    setMyReady(next);
    sendWs({ type: 'squad:ready', ready: next });
  };

  const handleCopySquadLink = () => {
    const code = squad?.squadCode || sanitizeSquadCode(joinInput);
    const { url, convertedFromDevUrl } = buildShareInviteUrl(window.location.href, {
      mapId: selectedMap,
      roomCode: squad?.roomCode || roomCode,
      squadCode: code || null,
    });
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedInvite(true);
    setConvertedDevHint(convertedFromDevUrl);
    window.setTimeout(() => setCopiedInvite(false), 2600);
  };

  const invitePreview = squad
    ? buildShareInviteUrl(window.location.href, {
        mapId: selectedMap,
        roomCode: squad.roomCode,
        squadCode: squad.squadCode,
      })
    : null;

  return (
    <aside
      data-testid="squad-lobby-panel"
      aria-label="Squad Team Lobby"
      className="w-full max-w-[360px] tactical-panel p-4 rounded-sm pointer-events-auto border border-[#38bdf8]/40"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[#d4dcc6]/15 pb-2.5 mb-3">
        <div>
          <h2 className="font-display font-bold text-xl tracking-wider uppercase text-[#f5f6f0] leading-none">
            Squad Team Lobby
          </h2>
          <p className="text-[11px] font-mono-tech text-[#9ea799] mt-0.5">
            Play together · Friendly fire off · Shared victory
          </p>
        </div>
        {squad && (
          <span className="px-2 py-0.5 bg-[#38bdf8]/15 border border-[#38bdf8]/60 text-[#38bdf8] font-mono-tech text-xs font-bold rounded-sm">
            {squad.members.length}/{squad.maxMembers}
          </span>
        )}
      </div>

      {!squad ? (
        <div className="space-y-3">
          <button
            type="button"
            data-create-squad="true"
            disabled={connecting}
            onClick={(e) => {
              e.currentTarget.blur();
              handleCreateSquad();
            }}
            className="w-full py-2.5 px-4 bg-[#38bdf8] hover:bg-[#5ccbfa] text-[#0c1418] font-display font-bold text-lg tracking-wider uppercase rounded-sm cursor-pointer disabled:opacity-60"
          >
            {connecting ? 'Creating Squad...' : 'Create New Squad'}
          </button>

          <div className="flex items-center gap-2 text-[11px] font-mono-tech text-[#939d8e]">
            <div className="h-px flex-1 bg-[#d4dcc6]/15" />
            <span>OR JOIN FRIEND</span>
            <div className="h-px flex-1 bg-[#d4dcc6]/15" />
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              aria-label="Friend Squad Code"
              maxLength={8}
              value={joinInput}
              onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
              placeholder="ENTER CODE"
              className="flex-1 min-w-0 px-3 py-2 text-sm font-mono-tech text-[#f2f3ee] bg-[#121713] border border-[#d4dcc6]/22 rounded-sm focus:outline-none focus:border-[#38bdf8]"
            />
            <button
              type="button"
              data-join-squad="true"
              disabled={connecting || !joinInput.trim()}
              onClick={(e) => {
                e.currentTarget.blur();
                connectAndJoinSquad(joinInput);
              }}
              className="px-4 py-2 bg-[#1f292b] hover:bg-[#2a383c] border border-[#38bdf8]/55 text-[#e6f6fe] text-xs font-mono-tech font-bold uppercase tracking-wider rounded-sm cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              Join
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Active Squad Code + Copy Invite */}
          <div className="flex items-center justify-between gap-2 bg-[#121713] border border-[#38bdf8]/35 px-3 py-2 rounded-sm">
            <div>
              <div className="text-[10px] font-mono-tech uppercase text-[#9ea799]">
                Squad Code
              </div>
              <div
                data-testid="active-squad-code"
                className="font-mono-tech font-bold text-base tracking-widest text-[#38bdf8]"
              >
                {squad.squadCode}
              </div>
            </div>
            <button
              type="button"
              data-copy-squad-link="true"
              onClick={(e) => {
                e.currentTarget.blur();
                handleCopySquadLink();
              }}
              className="px-3 py-1.5 bg-[#38bdf8] hover:bg-[#5ccbfa] text-[#0c1418] text-xs font-mono-tech font-bold uppercase rounded-sm cursor-pointer whitespace-nowrap"
            >
              {copiedInvite ? 'Invite Copied!' : 'Copy Invite Link'}
            </button>
          </div>

          {/* 4-Slot Live Team Roster */}
          <div className="space-y-1.5">
            {Array.from({ length: SQUAD_MAX_MEMBERS }).map((_, idx) => {
              const member = squad.members[idx];
              if (!member) {
                return (
                  <div
                    key={`empty_${idx}`}
                    className="px-3 py-1.5 bg-[#101411]/70 border border-dashed border-[#d4dcc6]/16 rounded-sm flex items-center justify-between text-[11px] font-mono-tech text-[#7d877a]"
                  >
                    <span>Slot {idx + 1} · Open</span>
                    <span>Send Invite Link</span>
                  </div>
                );
              }
              const color = SQUAD_COLORS[member.colorIndex % SQUAD_COLORS.length];
              return (
                <div
                  key={member.id}
                  className="px-3 py-1.5 bg-[#141a16] border border-[#d4dcc6]/20 rounded-sm flex items-center justify-between gap-2 text-xs font-mono-tech"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: color }}
                    />
                    <span className="text-[#f5f6f0] font-semibold truncate">{member.name}</span>
                    {member.isLeader && (
                      <span className="text-[10px] px-1.5 py-0.5 bg-[#e5a928]/20 border border-[#e5a928]/50 text-[#e5a928] rounded-sm">
                        LEADER
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-[10px] font-bold uppercase shrink-0 ${
                      member.ready ? 'text-[#4ade80]' : 'text-[#a9b2a1]'
                    }`}
                  >
                    {member.ready ? 'READY' : 'STANDBY'}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Squad Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                handleToggleReady();
              }}
              className={`flex-1 py-1.5 px-3 text-xs font-mono-tech font-semibold uppercase rounded-sm border cursor-pointer ${
                myReady
                  ? 'bg-[#1c2c21] border-[#4ade80]/60 text-[#4ade80]'
                  : 'bg-[#161c18] border-[#d4dcc6]/22 text-[#c2c9ba]'
              }`}
            >
              {myReady ? 'Ready ✓' : 'Mark Ready'}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                handleLeaveSquad();
              }}
              className="py-1.5 px-3 text-xs font-mono-tech text-[#c2c9ba] hover:text-[#f5f6f0] bg-[#161c18] border border-[#d4dcc6]/20 rounded-sm cursor-pointer"
            >
              Leave
            </button>
          </div>

          {/* Friend Access Helper (explains ais-pre vs ais-dev so friends never hit 403) */}
          <div className="text-[10px] font-mono-tech text-[#a9b2a1] leading-relaxed bg-[#101411]/85 border border-[#d4dcc6]/14 p-2 rounded-sm">
            {convertedDevHint || invitePreview?.convertedFromDevUrl
              ? 'Invite link uses the public Shared URL (ais-pre-). Make sure you clicked AI Studio Share / Deploy so friends do not see a 403 error.'
              : 'Friends who open your Invite Link auto-join this Squad & Room. Clicking Deploy launches everyone together.'}
          </div>
        </div>
      )}

      {error && (
        <div className="mt-2.5 px-2.5 py-1.5 bg-[#331717] border border-[#c93b3b]/60 text-[11px] font-mono-tech text-[#f5d0d0] rounded-sm">
          {error}
        </div>
      )}
    </aside>
  );
}
