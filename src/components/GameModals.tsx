import type { User } from 'firebase/auth';
import { useState } from 'react';
import { buildShareInviteUrl } from '../shared/squadUtils';
import type { MapId, MatchSummary } from '../shared/types';
import type { ResultsTab } from './ResultsDashboardModal';

interface PauseModalProps {
  mapId: MapId;
  roomCode: string;
  squadCode: string | null;
  onResume: () => void;
  onRedeploy: () => void;
  onTitle: () => void;
}

export function PauseModal({
  mapId,
  roomCode,
  squadCode,
  onResume,
  onRedeploy,
  onTitle,
}: PauseModalProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyInvite = () => {
    const { url } = buildShareInviteUrl(window.location.href, {
      mapId,
      roomCode,
      squadCode,
    });
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#0b0f0c]/78"
      role="dialog"
      aria-modal="true"
      aria-label="Game Paused"
    >
      <div className="tactical-panel w-full max-w-sm p-7 rounded-sm">
        <h2 className="font-display font-bold text-4xl tracking-wider text-[#f5f6f0] mb-1">
          PAUSED
        </h2>
        <p className="text-xs font-mono-tech text-[#a9b2a1] mb-6">
          {squadCode
            ? `Squad ${squadCode} · Room ${roomCode} (Live)`
            : `Room ${roomCode} · Match continues live.`}
        </p>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="w-full py-3 bg-[#e5a928] hover:bg-[#f0b73a] text-[#111512] font-display font-bold text-xl tracking-wider uppercase rounded-sm cursor-pointer"
          >
            Resume Combat
          </button>
          <button
            type="button"
            onClick={handleCopyInvite}
            className="w-full py-2.5 bg-[#172830] hover:bg-[#1f3742] border border-[#38bdf8]/55 text-[#e6f6fe] font-medium text-sm rounded-sm cursor-pointer"
          >
            {copied
              ? 'Invite Link Copied!'
              : squadCode
                ? `Copy Squad ${squadCode} Invite Link`
                : 'Copy Match Invite Link'}
          </button>
          <button
            type="button"
            onClick={onRedeploy}
            className="w-full py-2.5 bg-[#1e251f] hover:bg-[#283129] border border-[#d4dcc6]/20 text-[#eceee8] font-medium text-sm rounded-sm cursor-pointer"
          >
            Redeploy Fresh Match
          </button>
          <button
            type="button"
            onClick={onTitle}
            className="w-full py-2.5 bg-transparent hover:bg-[#1a201b] border border-[#d4dcc6]/15 text-[#b8c1ae] font-medium text-sm rounded-sm cursor-pointer"
          >
            Return to Title
          </button>
        </div>
      </div>
    </div>
  );
}

interface MatchResultModalProps {
  summary: MatchSummary;
  user: User | null;
  isAdmin: boolean;
  saveStatus: 'idle' | 'saving' | 'saved' | 'error';
  onSignInToSave: () => void;
  onOpenResults: (tab: ResultsTab) => void;
  onRedeploy: () => void;
  onTitle: () => void;
}

export function MatchResultModal({
  summary,
  user,
  isAdmin,
  saveStatus,
  onSignInToSave,
  onOpenResults,
  onRedeploy,
  onTitle,
}: MatchResultModalProps) {
  const mins = Math.floor(summary.survivalSec / 60);
  const secs = summary.survivalSec % 60;

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#0b0f0c]/84 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={summary.victory ? 'Match Victory' : 'Eliminated'}
    >
      <div className="tactical-panel w-full max-w-lg p-8 rounded-sm">
        <div className="flex items-baseline justify-between border-b border-[#d4dcc6]/15 pb-4 mb-6">
          <div>
            <h2
              className={`font-display font-extrabold text-5xl tracking-wider ${
                summary.victory ? 'text-[#e5a928]' : 'text-[#f2f3ee]'
              }`}
            >
              {summary.victory ? 'WINNER WINNER' : 'ELIMINATED'}
            </h2>
            <p className="text-xs font-mono-tech text-[#aeb7a5] mt-1">
              {summary.victory
                ? 'Last operative standing on the battleground.'
                : `Eliminated by ${summary.eliminatedBy || 'Hostile Fire'}`}
            </p>
          </div>
          <div className="text-right">
            <div className="font-display font-bold text-4xl text-[#e5a928] font-mono-tech leading-none">
              #{summary.rank}
            </div>
            <div className="font-mono-tech text-[11px] text-[#9ea799]">
              OF {summary.totalPlayers}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 mb-5">
          <div className="bg-[#121713] border border-[#d4dcc6]/12 p-3.5 rounded-sm">
            <div className="font-display font-bold text-3xl text-[#f5f6f0] font-mono-tech leading-none">
              {summary.kills}
            </div>
            <div className="text-[11px] font-mono-tech text-[#9ea799] mt-1 uppercase">
              Eliminations
            </div>
          </div>
          <div className="bg-[#121713] border border-[#d4dcc6]/12 p-3.5 rounded-sm">
            <div className="font-display font-bold text-3xl text-[#f5f6f0] font-mono-tech leading-none">
              {summary.damageDealt}
            </div>
            <div className="text-[11px] font-mono-tech text-[#9ea799] mt-1 uppercase">
              Damage Dealt
            </div>
          </div>
          <div className="bg-[#121713] border border-[#d4dcc6]/12 p-3.5 rounded-sm">
            <div className="font-display font-bold text-3xl text-[#f5f6f0] font-mono-tech leading-none">
              {summary.longestKill > 0 ? `${summary.longestKill}m` : `${mins}:${secs.toString().padStart(2, '0')}`}
            </div>
            <div className="text-[11px] font-mono-tech text-[#9ea799] mt-1 uppercase">
              {summary.longestKill > 0 ? 'Longest Kill' : 'Survival Time'}
            </div>
          </div>
        </div>

        {/* Cloud Match Record Status & Results Shortcut */}
        <div className="mb-6 px-3.5 py-2.5 bg-[#121713] border border-[#d4dcc6]/14 rounded-sm flex flex-wrap items-center justify-between gap-2">
          {user ? (
            <>
              <span className="text-xs font-mono-tech text-[#c2c9ba]">
                {saveStatus === 'saving'
                  ? 'Saving match result to Gmail account...'
                  : saveStatus === 'saved'
                    ? `Result recorded for ${user.email}`
                    : saveStatus === 'error'
                      ? 'Could not sync result to cloud.'
                      : `Signed in as ${user.email}`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenResults('my-results')}
                  className="px-2.5 py-1 text-[11px] font-mono-tech bg-[#1f2720] hover:bg-[#2a342c] border border-[#d4dcc6]/25 text-[#f2f3ee] rounded-sm cursor-pointer"
                >
                  My Results
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onOpenResults('admin-results')}
                    className="px-2.5 py-1 text-[11px] font-mono-tech bg-[#e5a928]/20 hover:bg-[#e5a928]/30 border border-[#e5a928] text-[#e5a928] rounded-sm cursor-pointer"
                  >
                    Admin Panel
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <span className="text-xs font-mono-tech text-[#b8c1ae]">
                Playing as Guest — sign in with Gmail to save this result.
              </span>
              <button
                type="button"
                onClick={onSignInToSave}
                className="px-3 py-1 text-[11px] font-mono-tech font-semibold bg-[#252d26] hover:bg-[#313b32] border border-[#e5a928] text-[#f5f6f0] rounded-sm cursor-pointer"
              >
                Sign in with Gmail
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            data-start="true"
            onClick={onRedeploy}
            className="flex-1 py-3 bg-[#e5a928] hover:bg-[#f0b73a] text-[#111512] font-display font-bold text-xl tracking-wider uppercase rounded-sm cursor-pointer"
          >
            Deploy Again
          </button>
          <button
            type="button"
            onClick={onTitle}
            className="px-5 py-3 bg-[#1d241e] hover:bg-[#273028] border border-[#d4dcc6]/20 text-[#eceee8] font-medium text-sm rounded-sm cursor-pointer whitespace-nowrap"
          >
            Title Screen
          </button>
        </div>
      </div>
    </div>
  );
}
