import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FolderSync,
  HardDrive,
  RotateCcw,
  Search,
  ShieldCheck,
  Unlink,
  X,
} from 'lucide-react';
import {
  restoreTeamAccessFromBackup,
  restoreVideoFromBackup,
} from '../services/firestoreService';
import type {
  AccessRequestRecord,
  AdminUserRecord,
  BackupCollectionName,
  BackupScope,
  BackupSnapshotRecord,
  EngagementEvent,
  LoginLogRecord,
  SalesContractRecord,
  TeamAccessRecord,
  TrainingVideo,
  UserProfileRecord,
  UserVideoProgress,
} from '../types';
import {
  downloadFullPortalBackup,
  supportsLocalFileAutoSync,
} from '../utils/portalBackupExport';

interface BackupRecoveryManagerProps {
  backupSnapshots: BackupSnapshotRecord[];
  videos: TrainingVideo[];
  users: UserProfileRecord[];
  teamAccessList: TeamAccessRecord[];
  adminsList: AdminUserRecord[];
  allProgress: UserVideoProgress[];
  salesContracts: SalesContractRecord[];
  accessRequests: AccessRequestRecord[];
  loginLogs: LoginLogRecord[];
  engagementEvents: EngagementEvent[];
  adminUid: string;
  localFileName: string | null;
  lastLocalSyncAt: Date | null;
  localSyncCount: number;
  localSyncError: string | null;
  onLinkLocalFile: () => Promise<void>;
  onDisconnectLocalFile: () => void;
}

const COLLECTION_LABELS: Record<BackupCollectionName, string> = {
  videos: 'Training Videos',
  users: 'User / T&C & Profile',
  progress: 'Learner Quiz Progress',
  salesContracts: 'Sales Contracts',
  teamAccess: 'Team Access',
  admins: 'Administrators',
  accessRequests: 'BDM Access Requests',
  customAudiences: 'Custom Audiences',
  audiencePayments: 'Audience Payments',
  portalSettings: 'Portal Settings',
};

function formatTimestamp(ts: BackupSnapshotRecord['createdAt']): string {
  if (!ts) return 'Just now';
  try {
    const d = ts.toDate();
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return 'Just now';
  }
}

function canRestoreVideo(snap: BackupSnapshotRecord): boolean {
  if (snap.collectionName !== 'videos') return false;
  try {
    const parsed = JSON.parse(snap.payloadJson) as Record<string, unknown>;
    return Boolean(parsed.title && parsed.driveUrl && parsed.driveFileId);
  } catch {
    return false;
  }
}

function canRestoreTeamAccess(snap: BackupSnapshotRecord): boolean {
  if (snap.collectionName !== 'teamAccess') return false;
  try {
    const parsed = JSON.parse(snap.payloadJson) as Record<string, unknown>;
    const src =
      parsed.previous && typeof parsed.previous === 'object'
        ? (parsed.previous as Record<string, unknown>)
        : parsed;
    return Boolean(
      src.operationsAccess === true || src.salesAccess === true || src.customAccess === true,
    );
  } catch {
    return false;
  }
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export const BackupRecoveryManager: React.FC<BackupRecoveryManagerProps> = ({
  backupSnapshots,
  videos,
  users,
  teamAccessList,
  adminsList,
  allProgress,
  salesContracts,
  accessRequests,
  loginLogs,
  engagementEvents,
  adminUid,
  localFileName,
  lastLocalSyncAt,
  localSyncCount,
  localSyncError,
  onLinkLocalFile,
  onDisconnectLocalFile,
}) => {
  const [scopeFilter, setScopeFilter] = useState<'all' | BackupScope>('all');
  const [collectionFilter, setCollectionFilter] = useState<'all' | BackupCollectionName>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectingSnapshot, setInspectingSnapshot] = useState<BackupSnapshotRecord | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [linkingFile, setLinkingFile] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);

  const fileAutoSyncSupported = supportsLocalFileAutoSync();

  const learnerCount = useMemo(
    () => backupSnapshots.filter((s) => s.scope === 'learner').length,
    [backupSnapshots],
  );

  const adminCount = useMemo(
    () => backupSnapshots.filter((s) => s.scope === 'admin').length,
    [backupSnapshots],
  );

  const filteredSnapshots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return backupSnapshots.filter((snap) => {
      if (scopeFilter !== 'all' && snap.scope !== scopeFilter) return false;
      if (collectionFilter !== 'all' && snap.collectionName !== collectionFilter) return false;
      if (!q) return true;
      return (
        snap.summary.toLowerCase().includes(q) ||
        snap.actorEmail.toLowerCase().includes(q) ||
        snap.documentId.toLowerCase().includes(q) ||
        snap.collectionName.toLowerCase().includes(q)
      );
    });
  }, [backupSnapshots, scopeFilter, collectionFilter, searchQuery]);

  const handleLinkFile = async () => {
    setLinkingFile(true);
    setFeedback(null);
    try {
      await onLinkLocalFile();
      setFeedback({
        type: 'success',
        text: 'Local backup file linked. Every future change in the Learner or Admin section will now update this file automatically.',
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to link local backup file.',
      });
    } finally {
      setLinkingFile(false);
    }
  };

  const handleDownloadSnapshot = () => {
    downloadFullPortalBackup({
      videos,
      users,
      teamAccess: teamAccessList,
      admins: adminsList,
      progress: allProgress,
      salesContracts,
      accessRequests,
      loginLogs,
      engagementEvents,
      backupSnapshots,
    });
    setFeedback({
      type: 'success',
      text: 'Full portal backup (.json) downloaded with all video links, T&C records, learner progress, and contracts.',
    });
  };

  const handleRestore = async (snap: BackupSnapshotRecord) => {
    setRestoringId(snap.id);
    setFeedback(null);
    try {
      if (snap.collectionName === 'videos') {
        await restoreVideoFromBackup(snap, adminUid);
        setFeedback({
          type: 'success',
          text: 'Video module restored with its Google Drive link, quizzes, PDFs, and popup settings.',
        });
      } else if (snap.collectionName === 'teamAccess') {
        const restoredLabel = await restoreTeamAccessFromBackup(snap, adminUid);
        setFeedback({
          type: 'success',
          text: `Restored team access for ${restoredLabel}.`,
        });
      }
      if (inspectingSnapshot?.id === snap.id) {
        setInspectingSnapshot(null);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not restore this backup snapshot.',
      });
    } finally {
      setRestoringId(null);
    }
  };

  const handleCopyJson = async (raw: string) => {
    try {
      await navigator.clipboard.writeText(prettyJson(raw));
      setCopiedPayload(true);
      setTimeout(() => setCopiedPayload(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const acceptedLegalUsersCount = useMemo(
    () => users.filter((u) => Boolean(u.acceptedLegalAt)).length,
    [users],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Automatic Backups &amp; Recovery
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-3xl">
            Every state change across both the Learner section (T&amp;C agreements, legal profile
            details, quiz scores &amp; passes, access requests, contract signatures) and the Admin
            section (video Drive links, quizzes, team access, contract approvals) is automatically
            backed up to an immutable cloud ledger the instant it happens.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadSnapshot}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download Full Snapshot (.json)</span>
        </button>
      </div>

      {/* 4-Column Metric Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Cloud Auto-Backups</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            {backupSnapshots.length}
          </p>
          <p className="text-xs text-emerald-700 mt-1 font-medium">
            Active on every state change
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Learner Changes Backed Up</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            {learnerCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            T&amp;C, profiles, quizzes, contracts
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Admin Changes Backed Up</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            {adminCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Videos, Drive links, access, approvals
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-500">Local File Auto-Mirror</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">
            {localFileName ? 'Auto-Syncing' : 'Cloud Only'}
          </p>
          <p className="text-xs text-slate-500 mt-1 truncate">
            {localFileName
              ? lastLocalSyncAt
                ? `Synced ${lastLocalSyncAt.toLocaleTimeString()} (${localSyncCount}×)`
                : localFileName
              : 'Optional PC file link below'}
          </p>
        </div>
      </div>

      {/* Automatic Local Disk Mirror Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-slate-100 text-[#0D2C45] flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900">
              Continuous Local Disk Auto-Backup (Zero-Click After Linking Once)
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed max-w-2xl">
              Your immutable cloud backup ledger is already updated automatically on every change
              without clicking anything. To also keep a live offline copy on your computer, link a{' '}
              <span className="font-mono text-slate-800">.json</span> file once—every update in the
              Learner or Admin section will overwrite it automatically in the background while this
              admin portal is open.
            </p>
            {localFileName && (
              <p className="text-xs text-emerald-700 font-medium pt-0.5">
                Linked file: <span className="font-mono">{localFileName}</span>
                {lastLocalSyncAt && (
                  <span className="text-slate-500 font-normal">
                    {' '}
                    · Last auto-saved {lastLocalSyncAt.toLocaleTimeString()}
                  </span>
                )}
              </p>
            )}
            {localSyncError && (
              <p className="text-xs text-rose-700 font-medium pt-0.5">{localSyncError}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {localFileName ? (
            <button
              type="button"
              onClick={onDisconnectLocalFile}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
            >
              <Unlink className="w-3.5 h-3.5" />
              <span>Disconnect Local File</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!fileAutoSyncSupported || linkingFile}
              onClick={() => void handleLinkFile()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <FolderSync className="w-3.5 h-3.5" />
              <span>
                {linkingFile
                  ? 'Linking...'
                  : fileAutoSyncSupported
                    ? 'Link Local Auto-Sync File (.json)'
                    : 'Chrome/Edge Required for Local Sync'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Live Coverage Summary Line */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="inline-flex items-center gap-2 font-medium text-slate-800">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>Protected Live State Included in Full Snapshots:</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono tabular-nums text-slate-700">
          <span>{videos.length} Videos &amp; Drive Links</span>
          <span>
            {acceptedLegalUsersCount}/{users.length} T&amp;C Accepted Users
          </span>
          <span>{allProgress.length} Progress Records</span>
          <span>{salesContracts.length} Sales Contracts</span>
          <span>{teamAccessList.length} Team Access</span>
          <span>{loginLogs.length} Login Logs</span>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 hover:opacity-75 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Immutable Auto-Backup Ledger Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Immutable Automatic Change Ledger
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Append-only history (cannot be overwritten or deleted). Showing latest{' '}
              <span className="font-mono tabular-nums">{filteredSnapshots.length}</span> of{' '}
              <span className="font-mono tabular-nums">{backupSnapshots.length}</span> snapshots.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search email, summary, ID..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white w-52"
              />
            </div>

            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as 'all' | BackupScope)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
            >
              <option value="all">All Sections</option>
              <option value="learner">Learner Section</option>
              <option value="admin">Admin Section</option>
            </select>

            <select
              value={collectionFilter}
              onChange={(e) =>
                setCollectionFilter(e.target.value as 'all' | BackupCollectionName)
              }
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
            >
              <option value="all">All Collections</option>
              {(Object.keys(COLLECTION_LABELS) as BackupCollectionName[]).map((col) => (
                <option key={col} value={col}>
                  {COLLECTION_LABELS[col]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredSnapshots.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500">
            No automatic backup snapshots match your filter yet. As soon as any learner or admin
            makes a change (accepts T&amp;C, completes a quiz, edits a video, grants access, or signs
            a contract), it will appear here immediately.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4 whitespace-nowrap">Timestamp</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Section</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Data &amp; Event</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Triggered By</th>
                  <th className="py-2.5 px-3">Change Summary</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">Recovery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {filteredSnapshots.map((snap) => {
                  const restorableVideo = canRestoreVideo(snap);
                  const restorableAccess = canRestoreTeamAccess(snap);
                  const canRestore = restorableVideo || restorableAccess;
                  return (
                    <tr key={snap.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatTimestamp(snap.createdAt)}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            snap.scope === 'learner' ? 'text-[#1F6E82]' : 'text-[#0D2C45]'
                          }`}
                        >
                          {snap.scope === 'learner' ? 'Learner' : 'Admin'}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="font-medium text-slate-900">
                          {COLLECTION_LABELS[snap.collectionName]}
                        </span>
                        <span
                          className={`ml-1.5 font-mono text-[11px] uppercase ${
                            snap.action === 'delete'
                              ? 'text-rose-700 font-semibold'
                              : snap.action === 'create'
                                ? 'text-emerald-700'
                                : 'text-slate-500'
                          }`}
                        >
                          · {snap.action}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-600 whitespace-nowrap max-w-[180px] truncate">
                        {snap.actorEmail}
                      </td>
                      <td className="py-3 px-3 text-slate-800 max-w-md">
                        <p className="line-clamp-2">{snap.summary}</p>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setInspectingSnapshot(snap)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Inspect</span>
                          </button>
                          {canRestore && (
                            <button
                              type="button"
                              disabled={restoringId === snap.id}
                              onClick={() => void handleRestore(snap)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#0D2C45] rounded-md hover:bg-[#143d5e] disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>{restoringId === snap.id ? 'Restoring...' : 'Restore'}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* JSON Payload Inspection Modal */}
      {inspectingSnapshot && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  Backup Snapshot · {COLLECTION_LABELS[inspectingSnapshot.collectionName]} (
                  {inspectingSnapshot.action})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {inspectingSnapshot.actorEmail} · {formatTimestamp(inspectingSnapshot.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingSnapshot(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              <p className="text-xs text-slate-700 font-medium">{inspectingSnapshot.summary}</p>
              <pre className="p-4 bg-slate-950 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
                {prettyJson(inspectingSnapshot.payloadJson)}
              </pre>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void handleCopyJson(inspectingSnapshot.payloadJson)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiedPayload ? 'Copied JSON' : 'Copy JSON'}</span>
              </button>

              <div className="flex items-center gap-2">
                {(canRestoreVideo(inspectingSnapshot) ||
                  canRestoreTeamAccess(inspectingSnapshot)) && (
                  <button
                    type="button"
                    disabled={restoringId === inspectingSnapshot.id}
                    onClick={() => void handleRestore(inspectingSnapshot)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>
                      {restoringId === inspectingSnapshot.id ? 'Restoring...' : 'Restore Record'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setInspectingSnapshot(null)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-200 rounded-lg hover:bg-slate-300 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
