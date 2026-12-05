import type { User } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ADMIN_BOOTSTRAP_EMAIL } from '../firebase';
import {
  deleteMatchResultAsAdmin,
  fetchAllMatchResultsForAdmin,
  fetchAllPlayersForAdmin,
  fetchMyMatchResults,
  setPlayerAdminStatus,
  type MatchResultRecord,
  type UserProfileRecord,
} from '../services/resultsService';
import { getMapData } from '../shared/mapData';
import type { MapId } from '../shared/types';

export type ResultsTab = 'my-results' | 'admin-results' | 'admin-players';

interface ResultsDashboardModalProps {
  user: User;
  profile: UserProfileRecord | null;
  isAdmin: boolean;
  initialTab?: ResultsTab;
  onClose: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatDate(ms: number): string {
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Just now';
  }
}

export function ResultsDashboardModal({
  user,
  profile,
  isAdmin,
  initialTab = 'my-results',
  onClose,
}: ResultsDashboardModalProps) {
  const [tab, setTab] = useState<ResultsTab>(
    !isAdmin && initialTab !== 'my-results' ? 'my-results' : initialTab,
  );
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [myResults, setMyResults] = useState<MatchResultRecord[]>([]);
  const [allResults, setAllResults] = useState<MatchResultRecord[]>([]);
  const [allPlayers, setAllPlayers] = useState<UserProfileRecord[]>([]);

  // Admin filters
  const [mapFilter, setMapFilter] = useState<'all' | MapId>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      if (tab === 'my-results') {
        const rows = await fetchMyMatchResults(user.uid);
        setMyResults(rows);
      } else if (tab === 'admin-results' && isAdmin) {
        const rows = await fetchAllMatchResultsForAdmin();
        setAllResults(rows);
      } else if (tab === 'admin-players' && isAdmin) {
        const players = await fetchAllPlayersForAdmin();
        setAllPlayers(players);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message.includes('Quota exceeded')
          ? 'Daily database quota reached. It resets tomorrow at midnight Pacific.'
          : 'Unable to load records right now. Please verify your Gmail sign-in and try again.',
      );
    } finally {
      setLoading(false);
    }
  }, [tab, user.uid, isAdmin]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Close on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const myStats = useMemo(() => {
    const matches = myResults.length;
    const wins = myResults.filter((r) => r.victory).length;
    const kills = myResults.reduce((acc, r) => acc + r.kills, 0);
    const damage = myResults.reduce((acc, r) => acc + r.damageDealt, 0);
    const best = matches > 0 ? Math.min(...myResults.map((r) => r.placement)) : null;
    const winRate = matches > 0 ? Math.round((wins / matches) * 100) : 0;
    return { matches, wins, kills, damage, best, winRate };
  }, [myResults]);

  const filteredAdminResults = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allResults.filter((r) => {
      if (mapFilter !== 'all' && r.mapId !== mapFilter) return false;
      if (!q) return true;
      return (
        r.playerCallsign.toLowerCase().includes(q) ||
        r.playerName.toLowerCase().includes(q) ||
        r.playerEmail.toLowerCase().includes(q) ||
        r.roomCode.toLowerCase().includes(q)
      );
    });
  }, [allResults, mapFilter, searchTerm]);

  const adminOverview = useMemo(() => {
    const totalMatches = allResults.length;
    const uniquePlayers = new Set(allResults.map((r) => r.userId)).size;
    const totalWins = allResults.filter((r) => r.victory).length;
    const totalKills = allResults.reduce((acc, r) => acc + r.kills, 0);
    return { totalMatches, uniquePlayers, totalWins, totalKills };
  }, [allResults]);

  const handleDeleteResult = async (resultId: string) => {
    if (!isAdmin) return;
    setBusyId(resultId);
    try {
      await deleteMatchResultAsAdmin(resultId);
      setAllResults((prev) => prev.filter((r) => r.id !== resultId));
      setMyResults((prev) => prev.filter((r) => r.id !== resultId));
    } catch {
      setErrorMsg('Failed to remove match record.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAdmin = async (target: UserProfileRecord) => {
    if (!isAdmin || target.email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL) return;
    const nextAdmin = target.role !== 'admin';
    setBusyId(target.uid);
    try {
      await setPlayerAdminStatus(target, nextAdmin, user.uid);
      setAllPlayers((prev) =>
        prev.map((p) => (p.uid === target.uid ? { ...p, role: nextAdmin ? 'admin' : 'player' } : p)),
      );
    } catch {
      setErrorMsg('Failed to update player role.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 bg-[#090d0a]/88 flex items-center justify-center p-4 md:p-8"
      role="dialog"
      aria-modal="true"
      aria-label="Combat Records & Admin Results"
    >
      <div className="tactical-panel w-full max-w-5xl max-h-[88vh] flex flex-col rounded-sm overflow-hidden">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-[#d4dcc6]/16 bg-[#111612]">
          <div className="flex items-center gap-3.5 min-w-0">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Player'}
                className="w-10 h-10 rounded-sm border border-[#d4dcc6]/25 object-cover shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-10 h-10 rounded-sm bg-[#222b24] border border-[#e5a928]/50 flex items-center justify-center font-display font-bold text-xl text-[#e5a928] shrink-0">
                {(profile?.callsign || user.displayName || 'O').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2 className="font-display font-bold text-2xl tracking-wider text-[#f5f6f0] uppercase truncate">
                  {tab === 'my-results'
                    ? 'My Combat Results'
                    : tab === 'admin-results'
                      ? 'Admin — All Player Results'
                      : 'Admin — Registered Players'}
                </h2>
                <span
                  className={`px-2 py-0.5 text-[10px] font-mono-tech font-semibold uppercase tracking-widest rounded-sm border ${
                    isAdmin
                      ? 'bg-[#e5a928]/15 border-[#e5a928] text-[#e5a928]'
                      : 'bg-[#202822] border-[#d4dcc6]/25 text-[#c2c9ba]'
                  }`}
                >
                  {isAdmin ? 'ADMIN' : 'PLAYER'}
                </span>
              </div>
              <div className="text-xs font-mono-tech text-[#a8b1a1] truncate">
                {profile?.callsign || user.displayName || 'Operative'} · {user.email}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadData()}
              className="px-3 py-1.5 text-xs font-mono-tech bg-[#1b221d] hover:bg-[#252e27] border border-[#d4dcc6]/20 text-[#dce1d5] rounded-sm cursor-pointer"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-mono-tech bg-[#252d26] hover:bg-[#313b32] border border-[#e5a928]/60 text-[#f5f6f0] rounded-sm cursor-pointer"
            >
              Close [Esc]
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-6 pt-3 border-b border-[#d4dcc6]/14 bg-[#121713]">
          <button
            type="button"
            data-results-tab="my-results"
            onClick={() => setTab('my-results')}
            className={`px-4 py-2 text-xs font-mono-tech uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
              tab === 'my-results'
                ? 'border-[#e5a928] text-[#f5f6f0] font-semibold'
                : 'border-transparent text-[#9ea799] hover:text-[#dce1d5]'
            }`}
          >
            My Results
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                data-results-tab="admin-results"
                onClick={() => setTab('admin-results')}
                className={`px-4 py-2 text-xs font-mono-tech uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                  tab === 'admin-results'
                    ? 'border-[#e5a928] text-[#f5f6f0] font-semibold'
                    : 'border-transparent text-[#9ea799] hover:text-[#dce1d5]'
                }`}
              >
                All Player Results
              </button>
              <button
                type="button"
                data-results-tab="admin-players"
                onClick={() => setTab('admin-players')}
                className={`px-4 py-2 text-xs font-mono-tech uppercase tracking-wider border-b-2 transition-colors cursor-pointer ${
                  tab === 'admin-players'
                    ? 'border-[#e5a928] text-[#f5f6f0] font-semibold'
                    : 'border-transparent text-[#9ea799] hover:text-[#dce1d5]'
                }`}
              >
                Registered Players
              </button>
            </>
          )}
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-[#0e120f]">
          {errorMsg && (
            <div className="px-4 py-3 bg-[#331717] border border-[#c93b3b]/60 text-xs font-mono-tech text-[#f5d0d0] rounded-sm">
              {errorMsg}
            </div>
          )}

          {/* TAB 1: PLAYER'S OWN RESULTS */}
          {tab === 'my-results' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
                {[
                  { label: 'Matches', value: String(myStats.matches) },
                  { label: 'Wins', value: String(myStats.wins), accent: true },
                  { label: 'Win Rate', value: `${myStats.winRate}%` },
                  { label: 'Total Kills', value: String(myStats.kills) },
                  { label: 'Total Damage', value: String(myStats.damage) },
                  { label: 'Best Rank', value: myStats.best ? `#${myStats.best}` : '—' },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-[#141a15] border border-[#d4dcc6]/14 px-3.5 py-3 rounded-sm"
                  >
                    <div
                      className={`font-display font-bold text-3xl leading-none font-mono-tech ${
                        kpi.accent ? 'text-[#e5a928]' : 'text-[#f5f6f0]'
                      }`}
                    >
                      {kpi.value}
                    </div>
                    <div className="text-[10px] font-mono-tech text-[#9ea799] uppercase tracking-wider mt-1">
                      {kpi.label}
                    </div>
                  </div>
                ))}
              </div>

              {loading ? (
                <div className="py-12 text-center text-xs font-mono-tech text-[#a8b1a1]">
                  Loading your match history...
                </div>
              ) : myResults.length === 0 ? (
                <div className="py-12 text-center bg-[#131814] border border-[#d4dcc6]/12 rounded-sm">
                  <div className="font-display font-bold text-2xl text-[#f2f3ee] tracking-wide mb-1">
                    No Completed Matches Yet
                  </div>
                  <p className="text-xs font-mono-tech text-[#9ea799]">
                    Deploy into Erangel, Miramar, or Vikendi — your kills, damage, and placement are recorded automatically when a match ends.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#d4dcc6]/14 rounded-sm">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#151b16] border-b border-[#d4dcc6]/14 text-[11px] font-mono-tech uppercase text-[#9ea799]">
                        <th className="px-3.5 py-2.5">Date</th>
                        <th className="px-3.5 py-2.5">Map</th>
                        <th className="px-3.5 py-2.5">Outcome</th>
                        <th className="px-3.5 py-2.5">Rank</th>
                        <th className="px-3.5 py-2.5">Kills</th>
                        <th className="px-3.5 py-2.5">Damage</th>
                        <th className="px-3.5 py-2.5">Survived</th>
                        <th className="px-3.5 py-2.5">Room</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#d4dcc6]/10 text-xs font-mono-tech">
                      {myResults.map((row) => (
                        <tr key={row.id} className="hover:bg-[#171e18]">
                          <td className="px-3.5 py-2.5 text-[#b6bfb0] whitespace-nowrap">
                            {formatDate(row.createdAtMs)}
                          </td>
                          <td className="px-3.5 py-2.5 text-[#f2f3ee] whitespace-nowrap">
                            {getMapData(row.mapId).name.split(' ')[0]}
                          </td>
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            <span
                              className={
                                row.victory
                                  ? 'text-[#e5a928] font-bold'
                                  : 'text-[#c2c9ba]'
                              }
                            >
                              {row.victory ? 'VICTORY' : 'ELIMINATED'}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-[#f2f3ee]">
                            #{row.placement}/{row.totalPlayers}
                          </td>
                          <td className="px-3.5 py-2.5 text-[#f2f3ee] font-semibold">
                            {row.kills}
                          </td>
                          <td className="px-3.5 py-2.5 text-[#d4dcc6]">{row.damageDealt}</td>
                          <td className="px-3.5 py-2.5 text-[#b6bfb0]">
                            {formatDuration(row.survivalSeconds)}
                          </td>
                          <td className="px-3.5 py-2.5 text-[#9ea799]">
                            {row.roomCode} ({row.perspective.toUpperCase()})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* TAB 2: ADMIN — ALL PLAYER RESULTS */}
          {tab === 'admin-results' && isAdmin && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { label: 'Recorded Matches', value: String(adminOverview.totalMatches) },
                  { label: 'Active Gmail Players', value: String(adminOverview.uniquePlayers) },
                  { label: 'Total Victories', value: String(adminOverview.totalWins), accent: true },
                  { label: 'Total Eliminations', value: String(adminOverview.totalKills) },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="bg-[#141a15] border border-[#d4dcc6]/14 px-3.5 py-3 rounded-sm"
                  >
                    <div
                      className={`font-display font-bold text-3xl leading-none font-mono-tech ${
                        kpi.accent ? 'text-[#e5a928]' : 'text-[#f5f6f0]'
                      }`}
                    >
                      {kpi.value}
                    </div>
                    <div className="text-[10px] font-mono-tech text-[#9ea799] uppercase tracking-wider mt-1">
                      {kpi.label}
                    </div>
                  </div>
                ))}
              </div>

              {/* Filter Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search callsign, player name, Gmail, or room..."
                  className="flex-1 min-w-[220px] px-3.5 py-2 text-xs font-mono-tech text-[#f2f3ee] bg-[#141915] border border-[#d4dcc6]/20 rounded-sm focus:outline-none focus:border-[#e5a928]"
                />
                <div className="flex items-center gap-1.5">
                  {(['all', 'erangel', 'miramar', 'vikendi'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMapFilter(m)}
                      className={`px-3 py-2 text-xs font-mono-tech uppercase rounded-sm border cursor-pointer ${
                        mapFilter === m
                          ? 'bg-[#252d26] border-[#e5a928] text-[#f5f6f0]'
                          : 'bg-[#141915] border-[#d4dcc6]/18 text-[#9ea799] hover:text-[#eceee8]'
                      }`}
                    >
                      {m === 'all' ? 'All Maps' : m}
                    </button>
                  ))}
                </div>
              </div>

              {loading ? (
                <div className="py-12 text-center text-xs font-mono-tech text-[#a8b1a1]">
                  Loading all player match results...
                </div>
              ) : filteredAdminResults.length === 0 ? (
                <div className="py-12 text-center bg-[#131814] border border-[#d4dcc6]/12 rounded-sm text-xs font-mono-tech text-[#9ea799]">
                  No match results match the current filter.
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#d4dcc6]/14 rounded-sm">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#151b16] border-b border-[#d4dcc6]/14 text-[11px] font-mono-tech uppercase text-[#9ea799]">
                        <th className="px-3 py-2.5">Player</th>
                        <th className="px-3 py-2.5">Gmail Account</th>
                        <th className="px-3 py-2.5">Map</th>
                        <th className="px-3 py-2.5">Rank</th>
                        <th className="px-3 py-2.5">Kills</th>
                        <th className="px-3 py-2.5">Dmg</th>
                        <th className="px-3 py-2.5">Time</th>
                        <th className="px-3 py-2.5">Date</th>
                        <th className="px-3 py-2.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#d4dcc6]/10 text-xs font-mono-tech">
                      {filteredAdminResults.map((row) => (
                        <tr key={row.id} className="hover:bg-[#171e18]">
                          <td className="px-3 py-2.5 text-[#f2f3ee] font-semibold whitespace-nowrap">
                            {row.playerCallsign}
                          </td>
                          <td className="px-3 py-2.5 text-[#a8b1a1] max-w-[200px] truncate">
                            {row.playerEmail}
                          </td>
                          <td className="px-3 py-2.5 text-[#dce1d5] whitespace-nowrap">
                            {getMapData(row.mapId).name.split(' ')[0]}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span className={row.victory ? 'text-[#e5a928] font-bold' : 'text-[#f2f3ee]'}>
                              #{row.placement}/{row.totalPlayers}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-[#f2f3ee]">{row.kills}</td>
                          <td className="px-3 py-2.5 text-[#d4dcc6]">{row.damageDealt}</td>
                          <td className="px-3 py-2.5 text-[#b6bfb0]">
                            {formatDuration(row.survivalSeconds)}
                          </td>
                          <td className="px-3 py-2.5 text-[#9ea799] whitespace-nowrap">
                            {formatDate(row.createdAtMs)}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              disabled={busyId === row.id}
                              onClick={() => void handleDeleteResult(row.id)}
                              className="px-2 py-1 text-[10px] uppercase bg-[#2b1818] hover:bg-[#3d2020] border border-[#c93b3b]/45 text-[#f2b8b8] rounded-sm cursor-pointer disabled:opacity-50"
                            >
                              {busyId === row.id ? '...' : 'Delete'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {/* TAB 3: ADMIN — REGISTERED PLAYERS DIRECTORY */}
          {tab === 'admin-players' && isAdmin && (
            <>
              {loading ? (
                <div className="py-12 text-center text-xs font-mono-tech text-[#a8b1a1]">
                  Loading registered players...
                </div>
              ) : allPlayers.length === 0 ? (
                <div className="py-12 text-center bg-[#131814] border border-[#d4dcc6]/12 rounded-sm text-xs font-mono-tech text-[#9ea799]">
                  No registered players yet.
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#d4dcc6]/14 rounded-sm">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#151b16] border-b border-[#d4dcc6]/14 text-[11px] font-mono-tech uppercase text-[#9ea799]">
                        <th className="px-3.5 py-2.5">Callsign</th>
                        <th className="px-3.5 py-2.5">Gmail</th>
                        <th className="px-3.5 py-2.5">Role</th>
                        <th className="px-3.5 py-2.5">Matches</th>
                        <th className="px-3.5 py-2.5">Wins</th>
                        <th className="px-3.5 py-2.5">Kills</th>
                        <th className="px-3.5 py-2.5">Damage</th>
                        <th className="px-3.5 py-2.5 text-right">Access</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#d4dcc6]/10 text-xs font-mono-tech">
                      {allPlayers.map((p) => {
                        const isBootstrap = p.email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL;
                        return (
                          <tr key={p.uid} className="hover:bg-[#171e18]">
                            <td className="px-3.5 py-2.5 text-[#f2f3ee] font-semibold">
                              {p.callsign}
                            </td>
                            <td className="px-3.5 py-2.5 text-[#a8b1a1]">{p.email}</td>
                            <td className="px-3.5 py-2.5">
                              <span
                                className={
                                  p.role === 'admin'
                                    ? 'text-[#e5a928] font-bold uppercase'
                                    : 'text-[#c2c9ba] uppercase'
                                }
                              >
                                {p.role}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5 text-[#f2f3ee]">{p.matchesPlayed}</td>
                            <td className="px-3.5 py-2.5 text-[#e5a928]">{p.wins}</td>
                            <td className="px-3.5 py-2.5 text-[#f2f3ee]">{p.totalKills}</td>
                            <td className="px-3.5 py-2.5 text-[#d4dcc6]">{p.totalDamage}</td>
                            <td className="px-3.5 py-2.5 text-right">
                              {isBootstrap ? (
                                <span className="text-[10px] text-[#9ea799] uppercase">Owner</span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={busyId === p.uid}
                                  onClick={() => void handleToggleAdmin(p)}
                                  className="px-2.5 py-1 text-[10px] uppercase bg-[#1f2720] hover:bg-[#2a352c] border border-[#d4dcc6]/25 text-[#eceee8] rounded-sm cursor-pointer disabled:opacity-50"
                                >
                                  {busyId === p.uid
                                    ? '...'
                                    : p.role === 'admin'
                                      ? 'Revoke Admin'
                                      : 'Make Admin'}
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
