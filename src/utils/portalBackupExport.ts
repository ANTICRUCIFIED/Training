import type {
  AccessRequestRecord,
  AdminUserRecord,
  BackupSnapshotRecord,
  EngagementEvent,
  LoginLogRecord,
  SalesContractRecord,
  TeamAccessRecord,
  TrainingVideo,
  UserProfileRecord,
  UserVideoProgress,
} from '../types';

export interface LocalWritableStream {
  write: (data: string) => Promise<void>;
  close: () => Promise<void>;
}

export interface LocalFileHandle {
  name: string;
  createWritable: () => Promise<LocalWritableStream>;
}

interface WindowWithFilePicker extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<LocalFileHandle>;
}

export interface FullPortalBackupInput {
  videos: TrainingVideo[];
  users: UserProfileRecord[];
  teamAccess: TeamAccessRecord[];
  admins: AdminUserRecord[];
  progress: UserVideoProgress[];
  salesContracts: SalesContractRecord[];
  accessRequests: AccessRequestRecord[];
  loginLogs: LoginLogRecord[];
  engagementEvents: EngagementEvent[];
  backupSnapshots: BackupSnapshotRecord[];
}

export function supportsLocalFileAutoSync(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as WindowWithFilePicker).showSaveFilePicker === 'function';
}

export async function pickLocalAutoBackupFile(): Promise<LocalFileHandle> {
  const picker = (window as WindowWithFilePicker).showSaveFilePicker;
  if (!picker) {
    throw new Error(
      'Automatic local file linking requires Chrome or Edge desktop. You can still use Download Full Snapshot.',
    );
  }
  return picker({
    suggestedName: 'RAC_Forge_Training_Portal_Live_Backup.json',
    types: [
      {
        description: 'JSON Backup File',
        accept: { 'application/json': ['.json'] },
      },
    ],
  });
}

function normalizeForJson(value: unknown, depth = 0): unknown {
  if (depth > 10) return '[max_depth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map((item) => normalizeForJson(item, depth + 1));
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.toDate === 'function') {
      try {
        return (obj.toDate as () => Date)().toISOString();
      } catch {
        return null;
      }
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      out[k] = normalizeForJson(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export function buildFullPortalBackupJson(input: FullPortalBackupInput): string {
  const payload = {
    schemaVersion: '1.0',
    portal: 'RAC Forge Pvt. Ltd. Training Portal',
    exportedAt: new Date().toISOString(),
    counts: {
      videos: input.videos.length,
      users: input.users.length,
      teamAccess: input.teamAccess.length,
      admins: input.admins.length,
      progress: input.progress.length,
      salesContracts: input.salesContracts.length,
      accessRequests: input.accessRequests.length,
      loginLogs: input.loginLogs.length,
      engagementEvents: input.engagementEvents.length,
      backupSnapshots: input.backupSnapshots.length,
    },
    collections: {
      videos: input.videos,
      users: input.users,
      teamAccess: input.teamAccess,
      admins: input.admins,
      progress: input.progress,
      salesContracts: input.salesContracts,
      accessRequests: input.accessRequests,
      loginLogs: input.loginLogs,
      engagementEvents: input.engagementEvents,
      backupSnapshots: input.backupSnapshots,
    },
  };
  return JSON.stringify(normalizeForJson(payload), null, 2);
}

export async function writeBackupToLocalFile(
  handle: LocalFileHandle,
  jsonContent: string,
): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(jsonContent);
  await writable.close();
}

export function downloadFullPortalBackup(input: FullPortalBackupInput): void {
  const jsonContent = buildFullPortalBackupJson(input);
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '_',
    String(now.getHours()).padStart(2, '0'),
    '-',
    String(now.getMinutes()).padStart(2, '0'),
  ].join('');
  const a = document.createElement('a');
  a.href = url;
  a.download = `RAC_Forge_Training_Portal_Backup_${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const LS_AUTO_BACKUP_META = 'racforge_latest_auto_backup_meta_v1';

export function cacheAutoBackupMetadata(input: FullPortalBackupInput): void {
  try {
    const meta = {
      updatedAt: new Date().toISOString(),
      counts: {
        videos: input.videos.length,
        users: input.users.length,
        teamAccess: input.teamAccess.length,
        admins: input.admins.length,
        progress: input.progress.length,
        salesContracts: input.salesContracts.length,
        accessRequests: input.accessRequests.length,
        backupSnapshots: input.backupSnapshots.length,
      },
    };
    window.localStorage.setItem(LS_AUTO_BACKUP_META, JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors
  }
}
