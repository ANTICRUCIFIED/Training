import { auth, getCachedDriveAccessToken } from '../firebase';
import type { TrackSegment } from '../types';
import {
  buildPortalInvitationEmail,
  buildTraineeWelcomeEmail,
  escapeHtml,
  TRAINING_MAIL_SENDER,
  TRAINING_PORTAL_URL,
  wrapBrandedEmail,
} from '../utils/brandedEmailTemplate';

export { escapeHtml, TRAINING_MAIL_SENDER, TRAINING_PORTAL_URL, wrapBrandedEmail };

export interface TrainingNotificationPayload {
  to_email: string;
  to_name: string;
  subject: string;
  html_body: string;
}

export interface TrainingNotificationResult {
  ok: boolean;
  sender?: string;
  code?: string;
  error?: string;
}

/**
 * Reusable client helper for authenticated RAC Forge administrators to dispatch
 * automated emails from admin@racforge.com via the server-side /api/mail/notify relay.
 * Secrets never touch the browser — authentication uses the admin's Firebase ID token.
 */
export async function sendTrainingNotification({
  to_email,
  to_name,
  subject,
  html_body,
}: TrainingNotificationPayload): Promise<TrainingNotificationResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      ok: false,
      code: 'UNAUTHENTICATED',
      error: 'Administrator sign-in is required to dispatch training notifications.',
    };
  }

  try {
    const idToken = await currentUser.getIdToken();
    const response = await fetch('/api/mail/notify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        to_email: to_email.trim().toLowerCase(),
        to_name: to_name.trim(),
        subject: subject.trim(),
        html_body,
      }),
    });

    let data: { ok?: boolean; sender?: string; code?: string; error?: string } = {};
    try {
      data = (await response.json()) as typeof data;
    } catch {
      // Non-JSON response fallback
    }

    if (!response.ok || !data.ok) {
      return {
        ok: false,
        code: data.code ?? `HTTP_${response.status}`,
        error: data.error ?? `Notification dispatch failed (HTTP ${response.status}).`,
      };
    }

    return {
      ok: true,
      sender: data.sender ?? TRAINING_MAIL_SENDER,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error:
        err instanceof Error
          ? err.message
          : 'Network error while calling /api/mail/notify.',
    };
  }
}

export interface TraineeWelcomeEmailParams {
  toEmail: string;
  toName?: string;
  team: TrackSegment;
}

export function getTeamDisplayLabel(team: TrackSegment): string {
  if (team === 'sales') return 'Sales Team (BDM)';
  if (team === 'operations') return 'Operations Team';
  return 'Custom Audience Track';
}

export function buildTraineeWelcomeEmailHtml({
  toEmail,
  toName,
  team,
}: TraineeWelcomeEmailParams): string {
  return buildTraineeWelcomeEmail({
    toEmail,
    toName,
    teamLabel: getTeamDisplayLabel(team),
    isSalesTeam: team === 'sales',
  }).html;
}

export async function sendTraineeApprovalWelcomeEmail(
  params: TraineeWelcomeEmailParams,
): Promise<TrainingNotificationResult> {
  const teamLabel = getTeamDisplayLabel(params.team);
  const toName = (params.toName ?? '').trim() || params.toEmail.split('@')[0] || '';
  const built = buildTraineeWelcomeEmail({
    toEmail: params.toEmail,
    toName,
    teamLabel,
    isSalesTeam: params.team === 'sales',
  });
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: toName,
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendPortalInvitationEmail(params: {
  toEmail: string;
  customNote?: string;
}): Promise<TrainingNotificationResult> {
  const built = buildPortalInvitationEmail({
    recipientEmail: params.toEmail,
    customNote: params.customNote,
  });
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: params.toEmail.split('@')[0] || 'Trainee',
    subject: built.subject,
    html_body: built.html,
  });
}

export type LearnerLifecycleEmailPayload =
  | {
      eventType: 'signup_request_received';
      learnerName?: string;
      dedupeKey?: string;
    }
  | {
      eventType: 'onboarding_completed';
      learnerName: string;
      trackLabel: string;
      dedupeKey?: string;
    }
  | {
      eventType: 'preliminary_certificate';
      learnerName: string;
      certificateId: string;
      issueDate: string;
      videoTitle?: string;
      dedupeKey?: string;
    }
  | {
      eventType: 'course_completion_certificate';
      learnerName: string;
      certificateId: string;
      issueDate: string;
      courseTitle?: string;
      videoTitle?: string;
      dedupeKey?: string;
    };

function readEmailSentFlag(dedupeKey?: string): boolean {
  if (!dedupeKey || typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`racforge_mail_sent_${dedupeKey}`) === '1';
  } catch {
    return false;
  }
}

function writeEmailSentFlag(dedupeKey?: string): void {
  if (!dedupeKey || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`racforge_mail_sent_${dedupeKey}`, '1');
  } catch {
    // ignore storage errors
  }
}

/**
 * Triggers a server-rendered branded email sent strictly to the signed-in learner's own email
 * from admin@racforge.com via /api/mail/learner-event.
 */
export async function sendLearnerLifecycleEmail(
  payload: LearnerLifecycleEmailPayload,
): Promise<TrainingNotificationResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { ok: false, code: 'UNAUTHENTICATED', error: 'User must be signed in.' };
  }

  if (readEmailSentFlag(payload.dedupeKey)) {
    return { ok: true, sender: TRAINING_MAIL_SENDER };
  }

  try {
    const idToken = await currentUser.getIdToken();
    const { dedupeKey, ...bodyPayload } = payload;
    const response = await fetch('/api/mail/learner-event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(bodyPayload),
    });

    let data: { ok?: boolean; sender?: string; code?: string; error?: string } = {};
    try {
      data = (await response.json()) as typeof data;
    } catch {
      // ignore non-JSON
    }

    if (!response.ok || !data.ok) {
      return {
        ok: false,
        code: data.code ?? `HTTP_${response.status}`,
        error: data.error ?? `Notification dispatch failed (HTTP ${response.status}).`,
      };
    }

    writeEmailSentFlag(dedupeKey);
    return {
      ok: true,
      sender: data.sender ?? TRAINING_MAIL_SENDER,
    };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error:
        err instanceof Error
          ? err.message
          : 'Network error while calling /api/mail/learner-event.',
    };
  }
}

export interface VideoStreamResolution {
  playable: boolean;
  streamUrl?: string;
  reason?: 'not_shared' | 'error';
  message?: string;
}

/**
 * Requests an ephemeral server stream URL for a Google Drive video and verifies
 * that direct HTML5 video streaming is available with zero Drive OAuth scopes or API keys.
 */
export async function resolveDirectVideoStream(
  fileId: string,
  signal?: AbortSignal,
): Promise<VideoStreamResolution> {
  const currentUser = auth.currentUser;
  if (!currentUser || !fileId) {
    return { playable: false, reason: 'error' };
  }

  try {
    const idToken = await currentUser.getIdToken();
    const driveAccessToken = getCachedDriveAccessToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    };
    if (driveAccessToken) {
      headers['X-Google-Access-Token'] = driveAccessToken;
    }

    const tokenRes = await fetch('/api/video/stream-token', {
      method: 'POST',
      headers,
      body: JSON.stringify({ fileId }),
      signal,
    });

    if (!tokenRes.ok) {
      return { playable: false, reason: 'error' };
    }

    const tokenData = (await tokenRes.json()) as { ok?: boolean; streamUrl?: string };
    if (!tokenData.ok || !tokenData.streamUrl) {
      return { playable: false, reason: 'error' };
    }

    const probeUrl = `${tokenData.streamUrl}&probe=1`;
    const probeRes = await fetch(probeUrl, { method: 'GET', signal });

    let probeData: { ok?: boolean; playable?: boolean; code?: string; error?: string } = {};
    try {
      probeData = (await probeRes.json()) as typeof probeData;
    } catch {
      // ignore parse errors
    }

    if (probeRes.ok && probeData.ok && probeData.playable) {
      return { playable: true, streamUrl: tokenData.streamUrl };
    }

    if (probeData.code === 'DRIVE_FILE_NOT_SHARED' || probeRes.status === 422) {
      return {
        playable: false,
        reason: 'not_shared',
        message: probeData.error,
      };
    }

    return {
      playable: false,
      reason: 'error',
      message: probeData.error,
    };
  } catch {
    return { playable: false, reason: 'error' };
  }
}
