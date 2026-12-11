import { normalizeEmail } from './firestoreService';
import type { TeamAccessRecord, TrackSegment, TrainingVideo } from '../types';

export interface DrivePermissionEntry {
  id: string;
  type?: string;
  role?: string;
  emailAddress?: string;
}

export interface DriveFileAccessCheck {
  accessible: boolean;
  canShare: boolean;
  name?: string;
  mimeType?: string;
  alreadyAnyoneWithLink: boolean;
  sharedEmails: string[];
  needsPicker: boolean;
  errorMessage?: string;
}

export interface ShareDriveAudienceResult {
  fileId: string;
  emailsAdded: number;
  emailsAlreadyShared: number;
  linkShared: boolean;
  needsPicker: boolean;
  errors: string[];
}

export function collectAuthorizedEmailsForVideo(
  video: Pick<TrainingVideo, 'audiences' | 'customEmails'> & { customAudienceIds?: string[] },
  teamAccessList: TeamAccessRecord[],
): string[] {
  const emailSet = new Set<string>();
  const videoCustomIds = Array.isArray(video.customAudienceIds) ? video.customAudienceIds : [];
  for (const member of teamAccessList) {
    const email = normalizeEmail(member.email);
    if (!email) continue;
    const memberCustomIds = Array.isArray(member.customAudienceIds) ? member.customAudienceIds : [];
    const matchesNamedAudience =
      videoCustomIds.length > 0 && videoCustomIds.some((id) => memberCustomIds.includes(id));
    if (
      (video.audiences.includes('operations') && member.operationsAccess) ||
      (video.audiences.includes('sales') && member.salesAccess) ||
      (video.audiences.includes('custom') && member.customAccess) ||
      matchesNamedAudience
    ) {
      emailSet.add(email);
    }
  }
  for (const raw of video.customEmails) {
    const email = normalizeEmail(raw);
    if (email) emailSet.add(email);
  }
  return Array.from(emailSet);
}

export function collectVideosForTrack(
  videos: TrainingVideo[],
  track: TrackSegment,
): TrainingVideo[] {
  return videos.filter((v) => v.audiences.includes(track));
}

export async function checkDriveFileAccess(
  fileId: string,
  accessToken: string,
): Promise<DriveFileAccessCheck> {
  if (!fileId || !accessToken) {
    return {
      accessible: false,
      canShare: false,
      alreadyAnyoneWithLink: false,
      sharedEmails: [],
      needsPicker: false,
      errorMessage: 'Missing Google Drive file ID or authorization token.',
    };
  }

  try {
    const url =
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}` +
      `?fields=id,name,mimeType,capabilities(canShare),permissions(id,type,role,emailAddress)` +
      `&supportsAllDrives=true`;

    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (res.status === 404) {
      return {
        accessible: false,
        canShare: false,
        alreadyAnyoneWithLink: false,
        sharedEmails: [],
        needsPicker: true,
        errorMessage:
          'This file is not yet authorized for per-file access. Select it once using "Pick from Google Drive" to grant access.',
      };
    }

    if (res.status === 401) {
      return {
        accessible: false,
        canShare: false,
        alreadyAnyoneWithLink: false,
        sharedEmails: [],
        needsPicker: false,
        errorMessage: 'Google Drive session expired. Please reconnect your Google account.',
      };
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return {
        accessible: false,
        canShare: false,
        alreadyAnyoneWithLink: false,
        sharedEmails: [],
        needsPicker: res.status === 403,
        errorMessage: `Google Drive returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`,
      };
    }

    const data = (await res.json()) as {
      id?: string;
      name?: string;
      mimeType?: string;
      capabilities?: { canShare?: boolean };
      permissions?: DrivePermissionEntry[];
    };

    const perms = Array.isArray(data.permissions) ? data.permissions : [];
    const alreadyAnyoneWithLink = perms.some((p) => p.type === 'anyone');
    const sharedEmails = perms
      .filter((p) => p.type === 'user' && typeof p.emailAddress === 'string')
      .map((p) => normalizeEmail(p.emailAddress as string))
      .filter(Boolean);

    return {
      accessible: true,
      canShare: data.capabilities?.canShare !== false,
      name: data.name,
      mimeType: data.mimeType,
      alreadyAnyoneWithLink,
      sharedEmails,
      needsPicker: false,
    };
  } catch (err) {
    return {
      accessible: false,
      canShare: false,
      alreadyAnyoneWithLink: false,
      sharedEmails: [],
      needsPicker: false,
      errorMessage: err instanceof Error ? err.message : 'Unable to verify Google Drive file.',
    };
  }
}

async function createDrivePermission(params: {
  fileId: string;
  accessToken: string;
  body: Record<string, unknown>;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const { fileId, accessToken, body } = params;
  const url =
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions` +
    `?supportsAllDrives=true&sendNotificationEmail=false`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (res.ok) {
    return { ok: true, status: res.status };
  }

  let errMsg = `HTTP ${res.status}`;
  try {
    const errJson = (await res.json()) as { error?: { message?: string } };
    if (errJson.error?.message) {
      errMsg = errJson.error.message;
    }
  } catch {
    // ignore parse failure
  }
  return { ok: false, status: res.status, error: errMsg };
}

/**
 * Grants Viewer (`reader`) permissions on a single Google Drive file using `drive.file`.
 */
export async function shareDriveFileWithAudience(params: {
  fileId: string;
  emails: string[];
  makeLinkViewable: boolean;
  accessToken: string;
}): Promise<ShareDriveAudienceResult> {
  const { fileId, emails, makeLinkViewable, accessToken } = params;
  const check = await checkDriveFileAccess(fileId, accessToken);

  if (!check.accessible) {
    return {
      fileId,
      emailsAdded: 0,
      emailsAlreadyShared: 0,
      linkShared: false,
      needsPicker: check.needsPicker,
      errors: [check.errorMessage || 'Google Drive file could not be accessed.'],
    };
  }

  const existingEmailSet = new Set(check.sharedEmails);
  const uniqueTargets = Array.from(new Set(emails.map(normalizeEmail).filter(Boolean)));
  const errors: string[] = [];
  let emailsAdded = 0;
  let emailsAlreadyShared = 0;

  for (const email of uniqueTargets) {
    if (existingEmailSet.has(email)) {
      emailsAlreadyShared += 1;
      continue;
    }
    const permRes = await createDrivePermission({
      fileId,
      accessToken,
      body: {
        type: 'user',
        role: 'reader',
        emailAddress: email,
      },
    });
    if (permRes.ok) {
      emailsAdded += 1;
      existingEmailSet.add(email);
    } else if (permRes.status === 404) {
      return {
        fileId,
        emailsAdded,
        emailsAlreadyShared,
        linkShared: check.alreadyAnyoneWithLink,
        needsPicker: true,
        errors: [
          'Select this video once with "Pick from Google Drive" to authorize per-file Drive sharing.',
        ],
      };
    } else {
      errors.push(`${email}: ${permRes.error ?? 'Permission denied'}`);
    }
  }

  let linkShared = check.alreadyAnyoneWithLink;
  if (makeLinkViewable && !check.alreadyAnyoneWithLink) {
    const linkRes = await createDrivePermission({
      fileId,
      accessToken,
      body: {
        type: 'anyone',
        role: 'reader',
        allowFileDiscovery: false,
      },
    });
    if (linkRes.ok) {
      linkShared = true;
    } else {
      errors.push(`Portal link sharing: ${linkRes.error ?? 'Permission denied'}`);
    }
  }

  return {
    fileId,
    emailsAdded,
    emailsAlreadyShared,
    linkShared,
    needsPicker: false,
    errors,
  };
}

/**
 * Automatically shares a Google Drive file in the background when an active
 * drive.file access token exists in memory. Never triggers UI prompts or blocks flows.
 */
export async function autoShareDriveFileSilently(params: {
  fileId: string;
  emails: string[];
  accessToken: string | null | undefined;
}): Promise<ShareDriveAudienceResult | null> {
  const { fileId, emails, accessToken } = params;
  if (!fileId || !accessToken) return null;
  try {
    return await shareDriveFileWithAudience({
      fileId,
      emails,
      makeLinkViewable: true,
      accessToken,
    });
  } catch {
    return null;
  }
}

/**
 * Automatically grants Viewer access across all track videos in the background
 * when team members are granted, approved, or invited. Never opens modals or blocks UI.
 */
export async function autoShareDriveTrackSilently(params: {
  videos: Pick<TrainingVideo, 'driveFileId'>[];
  emails: string[];
  accessToken: string | null | undefined;
}): Promise<void> {
  const { videos, emails, accessToken } = params;
  if (!accessToken || videos.length === 0 || emails.length === 0) return;

  const seenFileIds = new Set<string>();
  for (const vid of videos) {
    if (!vid.driveFileId || seenFileIds.has(vid.driveFileId)) continue;
    seenFileIds.add(vid.driveFileId);
    await autoShareDriveFileSilently({
      fileId: vid.driveFileId,
      emails,
      accessToken,
    });
  }
}
