import { onAuthStateChanged, type User } from 'firebase/auth';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CombatHud } from './components/CombatHud';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MatchResultModal, PauseModal } from './components/GameModals';
import { ResultsDashboardModal, type ResultsTab } from './components/ResultsDashboardModal';
import { TitleOverlay } from './components/TitleOverlay';
import { auth, signInWithGoogle, signOutAccount } from './firebase';
import { IronZoneEngine } from './game/engine';
import {
  ensureUserProfile,
  recordMatchResult,
  type UserProfileRecord,
} from './services/resultsService';
import { getMapData, isValidMapId } from './shared/mapData';
import { sanitizeSquadCode, squadRoomCodeFor } from './shared/squadUtils';
import type {
  GameShellState,
  HudSnapshot,
  MapId,
  MatchSummary,
  PerspectiveMode,
} from './shared/types';

function readInitialUrlContext(): {
  mapId: MapId;
  roomCode: string;
  squadCode: string;
  callsign: string;
} {
  if (typeof window === 'undefined') {
    return { mapId: 'erangel', roomCode: 'ERANGEL-1', squadCode: '', callsign: 'OPERATIVE' };
  }
  const params = new URLSearchParams(window.location.search);
  const m = params.get('map');
  const mapId: MapId = isValidMapId(m) ? m : 'erangel';
  const squadCode = sanitizeSquadCode(params.get('squad'));
  const rawRoom = params.get('room')?.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12);
  const roomCode = rawRoom || (squadCode ? squadRoomCodeFor(squadCode) : getMapData(mapId).defaultRoom);
  const rawName = params.get('name')?.trim().toUpperCase().slice(0, 16);
  const callsign = rawName || 'OPERATIVE';
  return { mapId, roomCode, squadCode, callsign };
}

function IronZoneApp() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<IronZoneEngine | null>(null);

  const [initialCtx] = useState(readInitialUrlContext);
  const [shellState, setShellState] = useState<GameShellState>('title');
  const [hud, setHud] = useState<HudSnapshot | null>(null);
  const [matchSummary, setMatchSummary] = useState<MatchSummary | null>(null);
  const [selectedMap, setSelectedMap] = useState<MapId>(initialCtx.mapId);
  const [savedCallsign, setSavedCallsign] = useState(initialCtx.callsign);
  const [savedRoom, setSavedRoom] = useState(initialCtx.roomCode);
  const [savedSquadCode, setSavedSquadCode] = useState(initialCtx.squadCode);
  const [savedPerspective, setSavedPerspective] = useState<PerspectiveMode>('tpp');

  // Firebase Auth & RBAC State
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Results Modal & Match Save State
  const [resultsOpen, setResultsOpen] = useState(false);
  const [resultsTab, setResultsTab] = useState<ResultsTab>('my-results');
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  // Keep latest match context in refs so WebGL engine callback reads fresh values without re-mounting
  const activeMetaRef = useRef({
    callsign: savedCallsign,
    roomCode: savedRoom,
    perspective: savedPerspective,
    mapId: selectedMap,
  });
  activeMetaRef.current = {
    callsign: savedCallsign,
    roomCode: savedRoom,
    perspective: savedPerspective,
    mapId: selectedMap,
  };

  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const pendingSummaryRef = useRef<MatchSummary | null>(null);

  const persistSummaryForUser = useCallback(async (u: User, summary: MatchSummary) => {
    setSaveStatus('saving');
    try {
      const { updatedProfile } = await recordMatchResult(u, summary, activeMetaRef.current);
      setProfile(updatedProfile);
      setSaveStatus('saved');
      pendingSummaryRef.current = null;
    } catch (err) {
      console.error('Failed to record match result:', err);
      setSaveStatus('error');
    }
  }, []);

  // Firebase Auth Subscription (with safety timeout so Sign-In button never hangs)
  useEffect(() => {
    const fallbackTimer = window.setTimeout(() => {
      setAuthReady(true);
    }, 3500);

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      window.clearTimeout(fallbackTimer);
      setUser(nextUser);
      if (!nextUser) {
        setProfile(null);
        setIsAdmin(false);
        setResultsOpen(false);
        setAuthReady(true);
        return;
      }

      try {
        const { profile: loadedProfile, isAdmin: adminFlag } = await ensureUserProfile(
          nextUser,
          activeMetaRef.current.callsign !== 'OPERATIVE' ? activeMetaRef.current.callsign : undefined,
        );
        setProfile(loadedProfile);
        setIsAdmin(adminFlag);
        setAuthError(null);
        if (loadedProfile.callsign && activeMetaRef.current.callsign === 'OPERATIVE') {
          setSavedCallsign(loadedProfile.callsign);
        }

        // If the user finished a match as guest and just signed in to save it, persist immediately
        if (pendingSummaryRef.current) {
          const toSave = pendingSummaryRef.current;
          void persistSummaryForUser(nextUser, toSave);
        }
      } catch (err) {
        console.error('Profile sync failed:', err);
        setAuthError('Signed in, but cloud profile sync failed. Please refresh and try again.');
      } finally {
        setAuthReady(true);
      }
    });
    return () => {
      window.clearTimeout(fallbackTimer);
      unsub();
    };
  }, [persistSummaryForUser]);

  // WebGL 3D Engine Lifecycle (isolated from React auth/HUD re-renders)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const initial = readInitialUrlContext();
    const engine = new IronZoneEngine(container, {
      onHudUpdate: (snapshot) => setHud(snapshot),
      onShellStateChange: (state) => setShellState(state),
      onMatchEnd: (summary) => {
        setMatchSummary(summary);
        setSaveStatus('idle');
        const currentUser = userRef.current;
        if (currentUser) {
          void persistSummaryForUser(currentUser, summary);
        } else {
          pendingSummaryRef.current = summary;
        }
      },
    });
    engineRef.current = engine;

    if (initial.mapId !== 'erangel') {
      engine.previewMap(initial.mapId);
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.deploy(initial.callsign, initial.roomCode, 'tpp', initial.mapId, initial.squadCode || null);
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [persistSummaryForUser]);

  const handleSignIn = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const msg = err instanceof Error ? err.message : '';
      if (
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        msg.includes('popup-closed-by-user') ||
        msg.includes('cancelled-popup-request')
      ) {
        // User intentionally dismissed popup
      } else if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
        setAuthError('Browser blocked the Gmail sign-in popup. Please allow popups for this site and click again.');
      } else if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
        setAuthError(`This domain (${window.location.hostname}) is not authorized in Firebase Auth settings.`);
      } else if (code === 'auth/network-request-failed' || msg.includes('network-request-failed')) {
        setAuthError('Network error during Gmail sign-in. Check your connection and try again.');
      } else {
        setAuthError(`Google sign-in failed${code ? ` (${code})` : ''}. Please allow popups and try again.`);
      }
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthError(null);
    setResultsOpen(false);
    await signOutAccount();
  }, []);

  const handleOpenResults = useCallback(
    (tab: ResultsTab) => {
      setResultsTab(tab === 'my-results' || isAdmin ? tab : 'my-results');
      setResultsOpen(true);
    },
    [isAdmin],
  );

  const handleSelectMap = useCallback((mapId: MapId) => {
    setSelectedMap(mapId);
    engineRef.current?.previewMap(mapId);
  }, []);

  const handleDeploy = useCallback(
    (
      callsign: string,
      roomCode: string,
      perspective: PerspectiveMode,
      mapId: MapId,
      squadCode?: string | null,
    ) => {
      const cleanSquad = sanitizeSquadCode(squadCode);
      setSavedCallsign(callsign);
      setSavedRoom(roomCode);
      setSavedSquadCode(cleanSquad);
      setSavedPerspective(perspective);
      setSelectedMap(mapId);
      setMatchSummary(null);
      setSaveStatus('idle');
      pendingSummaryRef.current = null;
      setResultsOpen(false);
      engineRef.current?.deploy(callsign, roomCode, perspective, mapId, cleanSquad || null);
    },
    [],
  );

  const handleRedeploy = useCallback(() => {
    setMatchSummary(null);
    setSaveStatus('idle');
    pendingSummaryRef.current = null;
    engineRef.current?.redeploy();
  }, []);

  const handleReturnTitle = useCallback(() => {
    setMatchSummary(null);
    setSaveStatus('idle');
    pendingSummaryRef.current = null;
    engineRef.current?.returnToTitle();
  }, []);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#0e1210]">
      {/* Isolated WebGL Canvas Mount — never re-mounted on HUD or Auth React state updates */}
      <div
        ref={mountRef}
        data-testid="game-canvas-mount"
        className="fixed inset-0 w-full h-full"
      />

      {shellState === 'title' && (
        <TitleOverlay
          initialCallsign={savedCallsign}
          initialRoomCode={savedRoom}
          initialSquadCode={savedSquadCode}
          initialPerspective={savedPerspective}
          selectedMap={selectedMap}
          user={user}
          profile={profile}
          isAdmin={isAdmin}
          authReady={authReady}
          authBusy={authBusy}
          authError={authError}
          resultsOpen={resultsOpen}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
          onOpenResults={handleOpenResults}
          onSelectMap={handleSelectMap}
          onDeploy={handleDeploy}
        />
      )}

      {(shellState === 'playing' || shellState === 'paused') && hud && (
        <CombatHud
          hud={hud}
          callsign={savedCallsign}
          onSelectSlot={(slot) => engineRef.current?.selectSlot(slot)}
          onHeal={() => engineRef.current?.triggerHeal()}
          onCycleZeroing={() => engineRef.current?.cycleZeroing()}
          onToggleMute={() => engineRef.current?.toggleMute()}
          onToggleMap={() => engineRef.current?.toggleMap()}
          onTogglePause={() => engineRef.current?.togglePause()}
        />
      )}

      {shellState === 'paused' && (
        <PauseModal
          mapId={selectedMap}
          roomCode={savedRoom}
          squadCode={savedSquadCode || null}
          onResume={() => engineRef.current?.togglePause()}
          onRedeploy={handleRedeploy}
          onTitle={handleReturnTitle}
        />
      )}

      {shellState === 'gameover' && matchSummary && (
        <MatchResultModal
          summary={matchSummary}
          user={user}
          isAdmin={isAdmin}
          saveStatus={saveStatus}
          onSignInToSave={handleSignIn}
          onOpenResults={handleOpenResults}
          onRedeploy={handleRedeploy}
          onTitle={handleReturnTitle}
        />
      )}

      {resultsOpen && user && (
        <ResultsDashboardModal
          user={user}
          profile={profile}
          isAdmin={isAdmin}
          initialTab={resultsTab}
          onClose={() => setResultsOpen(false)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <IronZoneApp />
    </ErrorBoundary>
  );
}
