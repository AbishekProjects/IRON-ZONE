import { useEffect, useRef, useState } from 'react';
import { getMapData } from '../shared/mapData';
import { buildShareInviteUrl, SQUAD_COLORS } from '../shared/squadUtils';
import type { HudSnapshot } from '../shared/types';
import { WEAPONS } from '../shared/weapons';
import { MinimapCanvas } from './MinimapCanvas';

interface CombatHudProps {
  hud: HudSnapshot;
  callsign: string;
  onSelectSlot: (slot: 0 | 1 | 2) => void;
  onHeal: () => void;
  onCycleZeroing: () => void;
  onToggleMute: () => void;
  onToggleMap: () => void;
  onTogglePause: () => void;
}

const COMPASS_LABELS: Array<{ deg: number; label: string }> = [
  { deg: 0, label: 'N' },
  { deg: 45, label: 'NE' },
  { deg: 90, label: 'E' },
  { deg: 135, label: 'SE' },
  { deg: 180, label: 'S' },
  { deg: 225, label: 'SW' },
  { deg: 270, label: 'W' },
  { deg: 315, label: 'NW' },
];

export function CombatHud({
  hud,
  callsign,
  onSelectSlot,
  onHeal,
  onCycleZeroing,
  onToggleMute,
  onToggleMap,
  onTogglePause,
}: CombatHudProps) {
  const [ghostHp, setGhostHp] = useState(hud.hp);
  const [activeHitMarker, setActiveHitMarker] = useState<'body' | 'head' | 'kill' | null>(null);
  const [damageFlash, setDamageFlash] = useState(false);
  const [copiedSquadLink, setCopiedSquadLink] = useState(false);
  const lastHitSeqRef = useRef(0);
  const lastDmgSeqRef = useRef(0);

  const handleCopyInMatchSquadInvite = () => {
    const { url } = buildShareInviteUrl(window.location.href, {
      mapId: hud.mapId,
      roomCode: hud.roomCode,
      squadCode: hud.squadCode,
    });
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedSquadLink(true);
    window.setTimeout(() => setCopiedSquadLink(false), 2000);
  };

  // Delayed trailing damage ghost bar
  useEffect(() => {
    if (hud.hp < ghostHp) {
      const id = window.setTimeout(() => setGhostHp(hud.hp), 380);
      return () => clearTimeout(id);
    }
    setGhostHp(hud.hp);
  }, [hud.hp, ghostHp]);

  // Brief hitmarker flash
  useEffect(() => {
    if (hud.hitMarker && hud.hitMarker.seq !== lastHitSeqRef.current) {
      lastHitSeqRef.current = hud.hitMarker.seq;
      setActiveHitMarker(hud.hitMarker.type);
      const id = window.setTimeout(() => setActiveHitMarker(null), 170);
      return () => clearTimeout(id);
    }
  }, [hud.hitMarker]);

  // Directional damage flash
  useEffect(() => {
    if (hud.damageIndicatorSeq !== lastDmgSeqRef.current) {
      lastDmgSeqRef.current = hud.damageIndicatorSeq;
      setDamageFlash(true);
      const id = window.setTimeout(() => setDamageFlash(false), 320);
      return () => clearTimeout(id);
    }
  }, [hud.damageIndicatorSeq]);

  const activeSlotObj = hud.inventory.slots[hud.inventory.activeSlot];
  const activeWeapon = activeSlotObj ? WEAPONS[activeSlotObj.weaponId] : WEAPONS.m416;
  const reserveAmmo = hud.inventory.ammo[activeWeapon.ammoType];

  // Calculate safe-zone bearing for compass chevron
  const dxZone = hud.zone.nextCenterX - hud.playerX;
  const dzZone = hud.zone.nextCenterZ - hud.playerZ;
  const safeBearingDeg = (((Math.atan2(dxZone, -dzZone) * 180) / Math.PI) + 360) % 360;

  // Dynamic crosshair expansion based on movement / stance
  const crosshairGap = hud.ads
    ? 4
    : hud.sprinting
      ? 18
      : hud.crouching
        ? 7
        : 11;

  const isScoped4x = hud.ads && activeWeapon.scopeType === 'acog4x';
  const isScoped8x = hud.ads && activeWeapon.scopeType === 'scope8x';
  const isRedDot = hud.ads && (activeWeapon.scopeType === 'reddot' || activeWeapon.scopeType === 'iron');

  const formatTimer = (sec: number) => {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem.toString().padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-10 pointer-events-none select-none overflow-hidden">
      {/* Blue-Zone / Low-HP Peripheral Vignette */}
      {(hud.inBlueZone || hud.hp <= 30 || damageFlash) && (
        <div
          className="fixed inset-0 pointer-events-none transition-opacity duration-150"
          style={{
            boxShadow: damageFlash
              ? 'inset 0 0 110px 36px rgba(220, 42, 42, 0.55)'
              : hud.inBlueZone
                ? 'inset 0 0 100px 28px rgba(42, 138, 255, 0.42)'
                : 'inset 0 0 90px 26px rgba(196, 38, 38, 0.36)',
          }}
        />
      )}

      {/* Authentic 8x Ballistic Sniper Scope Overlay */}
      {isScoped8x && (
        <div className="fixed inset-0 pointer-events-none flex items-center justify-center">
          <svg viewBox="0 0 1000 1000" className="w-full h-full" preserveAspectRatio="xMidYMid slice">
            <defs>
              <mask id="scope8xMask">
                <rect width="1000" height="1000" fill="white" />
                <circle cx="500" cy="500" r="320" fill="black" />
              </mask>
            </defs>
            <rect width="1000" height="1000" fill="rgba(7, 9, 8, 0.94)" mask="url(#scope8xMask)" />
            <circle cx="500" cy="500" r="320" fill="none" stroke="#1a1f1c" strokeWidth="14" />
            {/* Fine Mil-Dot Crosshair with Bullet-Drop Stadia */}
            <line x1="180" y1="500" x2="820" y2="500" stroke="#0c0f0d" strokeWidth="1.8" />
            <line x1="500" y1="180" x2="500" y2="820" stroke="#0c0f0d" strokeWidth="1.8" />
            <line x1="180" y1="500" x2="360" y2="500" stroke="#0c0f0d" strokeWidth="5" />
            <line x1="640" y1="500" x2="820" y2="500" stroke="#0c0f0d" strokeWidth="5" />
            <line x1="500" y1="640" x2="500" y2="820" stroke="#0c0f0d" strokeWidth="5" />
            {/* Ballistic Drop Hash Marks (100m, 200m, 300m) */}
            {[535, 575, 620].map((yPos, idx) => (
              <g key={yPos}>
                <line x1={488 + idx * 2} y1={yPos} x2={512 - idx * 2} y2={yPos} stroke="#0c0f0d" strokeWidth="2" />
                <text x="520" y={yPos + 4} fill="#111" fontSize="13" fontFamily="IBM Plex Mono">
                  {(idx + 2) * 100}m
                </text>
              </g>
            ))}
            {[420, 460, 540, 580].map((xPos) => (
              <circle key={xPos} cx={xPos} cy="500" r="2.8" fill="#0c0f0d" />
            ))}
            <circle cx="500" cy="500" r="2.6" fill="#ff3b2f" />
          </svg>
        </div>
      )}

      {/* Authentic 4x ACOG Chevron Reticle */}
      {isScoped4x && (
        <div className="fixed inset-0 pointer-events-none flex items-center justify-center">
          <svg viewBox="0 0 1000 1000" className="w-full h-full" preserveAspectRatio="xMidYMid slice">
            <defs>
              <mask id="scope4xMask">
                <rect width="1000" height="1000" fill="white" />
                <circle cx="500" cy="500" r="285" fill="black" />
              </mask>
            </defs>
            <rect width="1000" height="1000" fill="rgba(8, 10, 9, 0.86)" mask="url(#scope4xMask)" />
            <circle cx="500" cy="500" r="285" fill="none" stroke="#1b201d" strokeWidth="18" />
            {/* Glowing Red Chevron */}
            <polyline points="484,514 500,498 516,514" fill="none" stroke="#ff4238" strokeWidth="3.2" />
            <line x1="500" y1="518" x2="500" y2="640" stroke="#121614" strokeWidth="2" />
            <line x1="484" y1="548" x2="516" y2="548" stroke="#121614" strokeWidth="2" />
            <line x1="490" y1="582" x2="510" y2="582" stroke="#121614" strokeWidth="2" />
            <line x1="340" y1="500" x2="455" y2="500" stroke="#121614" strokeWidth="2" />
            <line x1="545" y1="500" x2="660" y2="500" stroke="#121614" strokeWidth="2" />
          </svg>
        </div>
      )}

      {/* Exact (0, 0) Center Crosshair / Red-Dot & Hitmarker */}
      <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
        {isRedDot ? (
          <div className="relative w-10 h-10 flex items-center justify-center">
            <div className="w-1.5 h-1.5 rounded-full bg-[#ff3b2f]" />
            <div className="absolute inset-0 rounded-full border border-[#ff3b2f]/40" />
          </div>
        ) : !isScoped4x && !isScoped8x ? (
          <div className="relative w-16 h-16">
            <div
              className="absolute left-1/2 -translate-x-1/2 w-[2px] h-2.5 bg-[#f4f6f0]"
              style={{ bottom: `calc(50% + ${crosshairGap}px)`, boxShadow: '0 0 2px #000' }}
            />
            <div
              className="absolute left-1/2 -translate-x-1/2 w-[2px] h-2.5 bg-[#f4f6f0]"
              style={{ top: `calc(50% + ${crosshairGap}px)`, boxShadow: '0 0 2px #000' }}
            />
            <div
              className="absolute top-1/2 -translate-y-1/2 h-[2px] w-2.5 bg-[#f4f6f0]"
              style={{ right: `calc(50% + ${crosshairGap}px)`, boxShadow: '0 0 2px #000' }}
            />
            <div
              className="absolute top-1/2 -translate-y-1/2 h-[2px] w-2.5 bg-[#f4f6f0]"
              style={{ left: `calc(50% + ${crosshairGap}px)`, boxShadow: '0 0 2px #000' }}
            />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[2px] h-[2px] bg-[#e5a928]" />
          </div>
        ) : null}

        {/* Hitmarker X Overlay */}
        {activeHitMarker && (
          <svg
            viewBox="0 0 40 40"
            className="w-9 h-9 absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          >
            <g
              stroke={
                activeHitMarker === 'kill'
                  ? '#ff2e2e'
                  : activeHitMarker === 'head'
                    ? '#f59e0b'
                    : '#ffffff'
              }
              strokeWidth={activeHitMarker === 'kill' ? '3' : '2.4'}
              strokeLinecap="round"
            >
              <line x1="8" y1="8" x2="15" y2="15" />
              <line x1="32" y1="8" x2="25" y2="15" />
              <line x1="8" y1="32" x2="15" y2="25" />
              <line x1="32" y1="32" x2="25" y2="25" />
            </g>
          </svg>
        )}
      </div>

      {/* Reload / Healing Gaze-Routed Progress Bar directly below Crosshair */}
      {(hud.reloading || hud.healing) && (
        <div className="fixed left-1/2 top-[59%] -translate-x-1/2 w-40">
          <div className="text-center text-[11px] font-mono-tech tracking-wider text-[#f2f3ee] hud-stroke mb-1">
            {hud.reloading ? 'RELOADING' : 'APPLYING FIRST AID'}
          </div>
          <div className="h-1.5 w-full bg-[#101411]/85 border border-white/15 overflow-hidden">
            <div
              className={`h-full ${hud.reloading ? 'bg-[#e5a928]' : 'bg-[#38c172]'}`}
              style={{
                width: `${Math.round((hud.reloading ? hud.reloadProgress : hud.healProgress) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Nearby Ground Loot Pickup Prompt */}
      {hud.nearbyLoot && !hud.reloading && !hud.healing && (
        <div className="fixed left-1/2 top-[62%] -translate-x-1/2 tactical-panel px-3.5 py-1.5 rounded-sm flex items-center gap-2.5">
          <span className="font-mono-tech text-xs font-bold px-1.5 py-0.5 bg-[#e5a928] text-[#111512]">
            F
          </span>
          <span className="text-xs font-medium text-[#f2f3ee] tracking-wide whitespace-nowrap">
            Pick up {hud.nearbyLoot.label}
          </span>
        </div>
      )}

      {/* TOP-CENTER: Tactical Bearing Compass Tape */}
      <div className="fixed top-3.5 left-1/2 -translate-x-1/2 w-[320px] max-w-[60vw]">
        <div className="relative h-7 overflow-hidden border-b border-[#eceee8]/25">
          <div className="relative w-full h-full">
            {COMPASS_LABELS.map((mark) => {
              let delta = mark.deg - hud.yawDeg;
              while (delta > 180) delta -= 360;
              while (delta < -180) delta += 360;
              if (Math.abs(delta) > 75) return null;
              const pct = 50 + (delta / 75) * 48;
              const isCardinal = mark.label.length === 1;
              return (
                <div
                  key={mark.label}
                  className="absolute top-0 -translate-x-1/2 flex flex-col items-center"
                  style={{ left: `${pct}%` }}
                >
                  <span
                    className={`font-display tracking-wider hud-stroke ${
                      mark.label === 'N'
                        ? 'text-[#e5a928] font-bold text-base leading-none'
                        : isCardinal
                          ? 'text-[#f2f3ee] font-bold text-sm leading-none'
                          : 'text-[#c2c9ba] font-medium text-xs leading-none'
                    }`}
                  >
                    {mark.label}
                  </span>
                  <div className="w-[1px] h-1.5 bg-[#eceee8]/55 mt-0.5" />
                </div>
              );
            })}

            {/* Safe-zone direction indicator chevron */}
            {(() => {
              let zDelta = safeBearingDeg - hud.yawDeg;
              while (zDelta > 180) zDelta -= 360;
              while (zDelta < -180) zDelta += 360;
              const clamped = Math.max(-72, Math.min(72, zDelta));
              const pct = 50 + (clamped / 75) * 48;
              return (
                <div
                  className="absolute bottom-0.5 -translate-x-1/2 w-2 h-2 bg-[#3898ff] rotate-45"
                  style={{ left: `${pct}%` }}
                  title="Safe Zone Direction"
                />
              );
            })()}
          </div>
        </div>
        <div className="text-center font-mono-tech text-[11px] font-semibold text-[#eceee8] hud-stroke mt-0.5">
          {hud.yawDeg.toString().padStart(3, '0')}°
        </div>
      </div>

      {/* TOP-LEFT: Match Room Metadata, Squad Code & Live Kill Feed */}
      <div className="fixed top-4 left-5 flex flex-col gap-2 max-w-[400px]">
        <div className="px-2.5 py-1 bg-[#101411]/82 border border-[#d4dcc6]/16 rounded-sm text-xs font-mono-tech text-[#e6ebe0] flex items-center gap-2 self-start whitespace-nowrap">
          <span className="text-[#e5a928] font-semibold">
            {getMapData(hud.mapId).name.split(' ')[0].toUpperCase()}
          </span>
          <span aria-hidden="true">·</span>
          <span>{hud.roomCode}</span>
          {hud.squadCode && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#38bdf8] font-semibold">SQUAD {hud.squadCode}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>{hud.humanCount} ONLINE</span>
          <span aria-hidden="true">·</span>
          <span>{hud.perspective.toUpperCase()}</span>
        </div>

        {hud.killFeed.length > 0 && (
          <div className="flex flex-col gap-1 mt-1">
            {hud.killFeed.slice(0, 4).map((ev) => (
              <div
                key={ev.id}
                className="px-2.5 py-1 bg-[#101411]/75 border-l-2 border-[#e5a928] text-[11px] font-mono-tech text-[#eceee8] flex items-center gap-1.5 whitespace-nowrap"
              >
                <span className="text-[#f0c254] font-semibold">{ev.killerName}</span>
                <span className="text-[#9ea799]">
                  [{ev.weaponId === 'zone' ? 'ZONE' : WEAPONS[ev.weaponId].name}]
                </span>
                {ev.headshot && <span className="text-[#ef4444] font-bold">HS</span>}
                <span className="text-[#e8ebe4]">{ev.victimName}</span>
                {ev.distance > 0 && <span className="text-[#9ea799]">{ev.distance}m</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* TOP-RIGHT: Alive / Kills Counters + Utility Icon Buttons */}
      <div className="fixed top-4 right-5 flex items-start gap-3">
        <div className="flex items-center gap-1.5">
          <div className="tactical-panel px-3 py-1.5 flex items-baseline gap-2">
            <span className="font-display font-bold text-3xl leading-none text-[#f5f6f0] font-mono-tech">
              {hud.aliveCount}
            </span>
            <span className="text-[10px] font-mono-tech uppercase tracking-widest text-[#b2baa8]">
              ALIVE
            </span>
          </div>
          <div className="tactical-panel px-3 py-1.5 flex items-baseline gap-2">
            <span className="font-display font-bold text-3xl leading-none text-[#e5a928] font-mono-tech">
              {hud.kills}
            </span>
            <span className="text-[10px] font-mono-tech uppercase tracking-widest text-[#b2baa8]">
              KILLS
            </span>
          </div>
        </div>

        {/* Clickable Utility Buttons (Mute [M], Map [Tab], Pause [P]) */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            tabIndex={-1}
            aria-label={hud.muted ? 'Unmute Audio' : 'Mute Audio'}
            title="Mute / Unmute [M]"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="w-9 h-9 tactical-panel flex items-center justify-center text-[#dce1d5] hover:text-[#e5a928] hover:border-[#e5a928]/60 cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              {hud.muted ? (
                <>
                  <line x1="22" y1="9" x2="16" y2="15" />
                  <line x1="16" y1="9" x2="22" y2="15" />
                </>
              ) : (
                <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14" />
              )}
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Toggle Tactical Map"
            title="Tactical Map [Tab]"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMap();
            }}
            className="w-9 h-9 tactical-panel flex items-center justify-center text-[#dce1d5] hover:text-[#e5a928] hover:border-[#e5a928]/60 cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
              <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21 3 6" />
              <line x1="9" y1="3" x2="9" y2="18" />
              <line x1="15" y1="6" x2="15" y2="21" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Pause Game"
            title="Pause [P]"
            onClick={(e) => {
              e.currentTarget.blur();
              onTogglePause();
            }}
            className="w-9 h-9 tactical-panel flex items-center justify-center text-[#dce1d5] hover:text-[#e5a928] hover:border-[#e5a928]/60 cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2">
              <line x1="9" y1="5" x2="9" y2="19" />
              <line x1="15" y1="5" x2="15" y2="19" />
            </svg>
          </button>
        </div>
      </div>

      {/* BOTTOM-LEFT: Live Squad Roster (PUBG Style) when playing in a Team */}
      {hud.squadCode && (
        <div
          data-testid="hud-squad-roster"
          className="fixed bottom-4 left-5 w-[238px] flex flex-col gap-1.5"
        >
          <div className="tactical-panel px-2.5 py-1.5 rounded-sm flex items-center justify-between gap-2">
            <span className="text-[11px] font-mono-tech font-semibold text-[#38bdf8] uppercase tracking-wider">
              Squad {hud.squadCode} ({1 + hud.teammates.length}/4)
            </span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                handleCopyInMatchSquadInvite();
              }}
              className="pointer-events-auto text-[10px] font-mono-tech px-1.5 py-0.5 bg-[#1b2421] hover:bg-[#24322d] border border-[#38bdf8]/45 text-[#dceef8] rounded-sm cursor-pointer"
            >
              {copiedSquadLink ? 'Copied' : 'Invite'}
            </button>
          </div>

          {/* Local Player Row */}
          <div className="tactical-panel px-2.5 py-1.5 rounded-sm">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tech mb-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: SQUAD_COLORS[0] }}
                />
                <span className="text-[#f5f6f0] font-semibold truncate">{callsign} (YOU)</span>
              </div>
              <span className="text-[#e5a928] shrink-0">{hud.kills}K</span>
            </div>
            <div className="h-1.5 w-full bg-[#242b26] rounded-[1px] overflow-hidden">
              <div
                className="h-full bg-[#e5e8df]"
                style={{ width: `${Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100))}%` }}
              />
            </div>
          </div>

          {/* Live Teammate Rows */}
          {hud.teammates.map((mate) => {
            const color = SQUAD_COLORS[mate.colorIndex % SQUAD_COLORS.length];
            return (
              <div
                key={mate.id}
                className={`tactical-panel px-2.5 py-1.5 rounded-sm ${mate.alive ? '' : 'opacity-55'}`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tech mb-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: mate.alive ? color : '#7a827b' }}
                    />
                    <span className="text-[#f2f3ee] font-semibold truncate">{mate.name}</span>
                  </div>
                  <span className="text-[#a9b2a1] shrink-0">
                    {mate.alive ? `${mate.distance}m` : 'KO'}
                  </span>
                </div>
                <div className="h-1.5 w-full bg-[#242b26] rounded-[1px] overflow-hidden">
                  <div
                    className="h-full transition-all duration-150"
                    style={{
                      width: `${mate.alive ? Math.max(0, Math.min(100, (mate.hp / mate.maxHp) * 100)) : 0}%`,
                      backgroundColor: color,
                    }}
                  />
                </div>
              </div>
            );
          })}

          {hud.teammates.length === 0 && (
            <div className="px-2.5 py-1 bg-[#101411]/75 border border-[#d4dcc6]/12 rounded-sm text-[10px] font-mono-tech text-[#a9b2a1]">
              Friends using your Invite link spawn beside you with friendly fire off.
            </div>
          )}
        </div>
      )}

      {/* BOTTOM-CENTER: Vitality, Armor, Active Weapon Ballistics & Slots */}
      <div className="fixed bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 w-[460px] max-w-[92vw]">
        {/* Weapon Loadout Slots + Medkit Quick-Use */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          {([0, 1, 2] as const).map((idx) => {
            const slot = hud.inventory.slots[idx];
            const isSelected = hud.inventory.activeSlot === idx;
            const w = slot ? WEAPONS[slot.weaponId] : null;
            return (
              <button
                key={idx}
                type="button"
                tabIndex={-1}
                disabled={!slot}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onSelectSlot(idx);
                }}
                className={`px-2.5 py-1 text-left rounded-sm border transition-colors ${
                  isSelected
                    ? 'bg-[#1c231e]/95 border-[#e5a928] text-[#f5f6f0]'
                    : slot
                      ? 'bg-[#111512]/80 border-[#d4dcc6]/15 text-[#aeb7a5] hover:text-[#f2f3ee]'
                      : 'bg-[#111512]/45 border-[#d4dcc6]/10 text-[#687062] cursor-default'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span className="font-mono-tech text-[10px] text-[#e5a928]">[{idx + 1}]</span>
                  <span className="font-display font-bold text-sm tracking-wide">
                    {w ? w.name : 'EMPTY'}
                  </span>
                </div>
              </button>
            );
          })}

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onHeal();
            }}
            className="px-2.5 py-1 bg-[#111512]/85 border border-[#38c172]/45 hover:border-[#38c172] text-[#dce1d5] rounded-sm flex items-center gap-1.5 cursor-pointer"
            title="Use First Aid Kit / Bandage [5]"
          >
            <span className="font-mono-tech text-[10px] text-[#38c172]">[5]</span>
            <span className="font-display font-bold text-sm">MED</span>
            <span className="font-mono-tech text-xs text-[#f2f3ee]">
              {hud.inventory.medkits + hud.inventory.bandages}
            </span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleZeroing();
            }}
            className="px-2.5 py-1 bg-[#111512]/85 border border-[#d4dcc6]/20 hover:border-[#e5a928] text-[#dce1d5] rounded-sm font-mono-tech text-[11px] cursor-pointer"
            title="Cycle Rifle Zeroing Distance [Z]"
          >
            ZERO {hud.inventory.zeroingDistance}m
          </button>
        </div>

        {/* Main Vitality + Ammo Strip */}
        <div className="w-full tactical-panel px-4 py-2.5 rounded-sm flex items-center justify-between gap-4">
          {/* Left: Armor & Stance */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex flex-col items-center" title={`Helmet Level ${hud.inventory.helmetLevel}`}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke={hud.inventory.helmetLevel >= 3 ? '#e5a928' : '#cbd3c1'} strokeWidth="1.8">
                <path d="M4 14a8 8 0 0 1 16 0v2H4v-2z" fill="rgba(255,255,255,0.08)" />
                <line x1="7" y1="16" x2="17" y2="16" />
              </svg>
              <span className="font-mono-tech text-[10px] text-[#b8c1ae]">L{hud.inventory.helmetLevel}</span>
            </div>

            <div className="flex flex-col items-center" title={`Ballistic Vest Level ${hud.inventory.vestLevel}`}>
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke={hud.inventory.vestLevel >= 3 ? '#e5a928' : '#cbd3c1'} strokeWidth="1.8">
                <path d="M6 4h4l2 2 2-2h4l1 5-2 1v10H7V10L5 9l1-5z" fill="rgba(255,255,255,0.08)" />
              </svg>
              <span className="font-mono-tech text-[10px] text-[#b8c1ae]">L{hud.inventory.vestLevel}</span>
            </div>
          </div>

          {/* Center: HP Bar with Delayed Trailing Damage Ghost */}
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline justify-between mb-1">
              <span className="text-[11px] font-mono-tech text-[#b8c1ae] truncate">
                {activeWeapon.name} · {activeWeapon.displayMuzzleVelocity} m/s · {hud.crouching ? 'CROUCH' : hud.sprinting ? 'SPRINT' : 'STAND'}
              </span>
              <span className="font-mono-tech text-xs font-bold text-[#f2f3ee]">
                {hud.hp}/{hud.maxHp}
              </span>
            </div>
            <div className="relative h-2.5 w-full bg-[#242b26] overflow-hidden rounded-[1px]">
              {/* Delayed Damage Ghost Trail */}
              <div
                className="absolute inset-y-0 left-0 bg-[#c93b3b] transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, (ghostHp / hud.maxHp) * 100))}%` }}
              />
              {/* Active HP Fill */}
              <div
                className={`absolute inset-y-0 left-0 transition-all duration-75 ${
                  hud.hp <= 30 ? 'bg-[#e54848]' : 'bg-[#e5e8df]'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100))}%` }}
              />
            </div>
          </div>

          {/* Right: Magazine / Reserve Ammo Hero Readout */}
          <div className="text-right shrink-0 pl-2 border-l border-[#d4dcc6]/15">
            <div className="flex items-baseline justify-end gap-1">
              <span className="font-display font-bold text-3xl leading-none text-[#f5f6f0] font-mono-tech">
                {activeSlotObj?.mag ?? 0}
              </span>
              <span className="font-mono-tech text-xs text-[#9ea799]">/{reserveAmmo}</span>
            </div>
            <div className="font-mono-tech text-[10px] text-[#b8c1ae] uppercase">
              {activeWeapon.auto ? 'AUTO' : 'SINGLE'}
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM-RIGHT: Live Tactical Minimap + Blue Zone Phase Timer */}
      <div className="fixed bottom-4 right-5 flex flex-col items-end gap-1.5">
        <div className="tactical-panel px-2.5 py-1 rounded-sm flex items-center gap-2 text-xs font-mono-tech">
          <span className={hud.inBlueZone ? 'text-[#5cb0ff] font-bold' : 'text-[#c2c9ba]'}>
            {hud.inBlueZone
              ? 'OUTSIDE SAFE ZONE'
              : hud.zone.status === 'shrinking'
                ? `ZONE P${hud.zone.phase} SHRINKING`
                : `ZONE P${hud.zone.phase}`}
          </span>
          <span className="text-[#f5f6f0] font-semibold">{formatTimer(hud.zone.timeRemaining)}</span>
        </div>

        <div className="p-1 tactical-panel rounded-sm">
          <MinimapCanvas
            size={168}
            mapId={hud.mapId}
            playerX={hud.playerX}
            playerZ={hud.playerZ}
            yawDeg={hud.yawDeg}
            zone={hud.zone}
            airdrop={hud.airdrop}
            teammates={hud.teammates}
          />
        </div>
      </div>

      {/* EXPANDED FULL TACTICAL MAP OVERLAY [Tab] */}
      {hud.mapOpen && (
        <div className="fixed inset-0 z-30 bg-[#0b0f0c]/82 flex items-center justify-center pointer-events-auto">
          <div className="tactical-panel p-5 rounded-sm flex flex-col items-center gap-3">
            <div className="w-full flex items-center justify-between gap-4">
              <h2 className="font-display font-bold text-2xl tracking-wider text-[#f5f6f0] uppercase">
                {getMapData(hud.mapId).name} — Tactical Map
              </h2>
              <button
                type="button"
                onClick={onToggleMap}
                className="px-3 py-1 text-xs font-mono-tech bg-[#222923] border border-[#d4dcc6]/25 text-[#eceee8] hover:border-[#e5a928] cursor-pointer"
              >
                Close [Tab]
              </button>
            </div>
            <MinimapCanvas
              size={520}
              mapId={hud.mapId}
              playerX={hud.playerX}
              playerZ={hud.playerZ}
              yawDeg={hud.yawDeg}
              zone={hud.zone}
              airdrop={hud.airdrop}
              teammates={hud.teammates}
              fullMap
            />
            <div className="w-full flex items-center justify-between gap-6 text-xs font-mono-tech text-[#b8c1ae]">
              <span>White Ring: Next Safe Zone · Blue Ring: Active Playzone</span>
              <span>
                {hud.squadCode ? 'Colored Dots: Squadmates · Red Crate: Supply Drop' : 'Red Crate: Supply Drop'}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
