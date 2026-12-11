import { auth, getCachedDriveAccessToken } from '../firebase';
import type { TrackSegment } from '../types';
import {
  buildAccessRequestDeclinedEmail,
  buildAccessRevokedEmail,
  buildAdminRoleUpdatedEmail,
  buildNewModuleAssignedEmail,
  buildOverdueTrainingReminderEmail,
  buildPortalInvitationEmail,
  buildSalesContractApprovedEmail,
  buildSalesContractChangesRequestedEmail,
  buildSalesContractInvitedEmail,
  buildTraineeWelcomeEmail,
  buildUpcomingDueModulesEmail,
  escapeHtml,
  TRAINING_MAIL_SENDER,
  TRAINING_PORTAL_URL,
  wrapBrandedEmail,
  type AdminAlertEventType,
  type UpcomingDueModuleItem,
  type UpcomingDueReminderReason,
} from '../utils/brandedEmailTemplate';

export type { UpcomingDueModuleItem, UpcomingDueReminderReason };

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
}): Promise<TrainingNotificationResult> {
  const built = buildPortalInvitationEmail({
    recipientEmail: params.toEmail,
  });
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: params.toEmail.split('@')[0] || 'Candidate',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendAccessRequestDeclinedEmail(params: {
  toEmail: string;
  toName?: string;
  remark?: string;
}): Promise<TrainingNotificationResult> {
  const built = buildAccessRequestDeclinedEmail(params);
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Applicant',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendAccessRevokedEmail(params: {
  toEmail: string;
  toName?: string;
  team: TrackSegment;
}): Promise<TrainingNotificationResult> {
  const teamLabel = getTeamDisplayLabel(params.team);
  const built = buildAccessRevokedEmail({
    toEmail: params.toEmail,
    toName: params.toName,
    teamLabel,
  });
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Team Member',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendNewModuleAssignedEmail(params: {
  toEmail: string;
  videoTitle: string;
  stageLabel: string;
  passingScore: number;
}): Promise<TrainingNotificationResult> {
  const built = buildNewModuleAssignedEmail({
    videoTitle: params.videoTitle,
    stageLabel: params.stageLabel,
    passingScore: params.passingScore,
  });
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: params.toEmail.split('@')[0] || 'Team Member',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendSalesContractInvitedEmail(params: {
  toEmail: string;
  toName?: string;
  contractRefNo: string;
  trainingDeadline?: string;
  invitedNote?: string;
}): Promise<TrainingNotificationResult> {
  const built = buildSalesContractInvitedEmail(params);
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Candidate',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendSalesContractApprovedEmail(params: {
  toEmail: string;
  toName?: string;
  contractRefNo: string;
  remark?: string;
}): Promise<TrainingNotificationResult> {
  const built = buildSalesContractApprovedEmail(params);
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Partner',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendSalesContractChangesRequestedEmail(params: {
  toEmail: string;
  toName?: string;
  contractRefNo: string;
  remark: string;
}): Promise<TrainingNotificationResult> {
  const built = buildSalesContractChangesRequestedEmail(params);
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Contractor',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendAdminRoleUpdatedEmail(params: {
  toEmail: string;
  action: 'granted' | 'revoked';
}): Promise<TrainingNotificationResult> {
  const built = buildAdminRoleUpdatedEmail(params);
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: params.toEmail.split('@')[0] || 'Administrator',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendOverdueTrainingReminderEmail(params: {
  toEmail: string;
  learnerName?: string;
  videoTitle: string;
  trackLabel: string;
  dueSince: string;
}): Promise<TrainingNotificationResult> {
  const built = buildOverdueTrainingReminderEmail(params);
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: (params.learnerName ?? '').trim() || params.toEmail.split('@')[0] || 'Trainee',
    subject: built.subject,
    html_body: built.html,
  });
}

export async function sendUpcomingDueModulesReminderEmail(params: {
  toEmail: string;
  learnerName?: string;
  trackLabel: string;
  reason?: UpcomingDueReminderReason;
  modules: UpcomingDueModuleItem[];
}): Promise<TrainingNotificationResult> {
  const built = buildUpcomingDueModulesEmail(params);
  return sendTrainingNotification({
    to_email: params.toEmail,
    to_name: (params.learnerName ?? '').trim() || params.toEmail.split('@')[0] || 'Trainee',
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
      eventType: 'first_login_profile_completed';
      learnerName: string;
      teamRole?: string;
      phone: string;
      country: string;
      nationalIdNumber: string;
      address: string;
      referenceEmail?: string;
      preferredPaymentMethod?: string;
      dedupeKey?: string;
    }
  | {
      eventType: 'sales_contract_auto_invited';
      learnerName: string;
      contractRefNo: string;
      videoTitle?: string;
      dedupeKey?: string;
    }
  | {
      eventType: 'sales_contract_submitted';
      learnerName: string;
      contractRefNo: string;
      countryName: string;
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
      roleTitle?: string;
      videoTitle?: string;
      gbpGuideVideoUrl?: string;
      dedupeKey?: string;
    }
  | {
      eventType: 'course_completion_certificate';
      learnerName: string;
      certificateId: string;
      issueDate: string;
      roleTitle?: string;
      courseTitle?: string;
      videoTitle?: string;
      dedupeKey?: string;
    }
  | {
      eventType: 'training_overdue_reminder';
      learnerName: string;
      videoTitle: string;
      trackLabel: string;
      dueSince: string;
      dedupeKey?: string;
    }
  | {
      eventType: 'upcoming_due_modules_reminder';
      learnerName: string;
      trackLabel: string;
      reason?: UpcomingDueReminderReason;
      modules: UpcomingDueModuleItem[];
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

export interface AdminAlertPayload {
  eventType: AdminAlertEventType;
  learnerName?: string;
  teamRole?: string;
  note?: string;
  phone?: string;
  country?: string;
  nationalIdNumber?: string;
  address?: string;
  referenceEmail?: string;
  bankAccountNumber?: string;
  bankIfscCode?: string;
  paypalPaymentLink?: string;
  gbpBusinessName?: string;
  gbpProfileUrl?: string;
  gbpRegisteredPhone?: string;
  preferredPaymentMethod?: string;
  contractRefNo?: string;
  countryName?: string;
  trackLabel?: string;
  certificateType?: 'preliminary' | 'course_completion';
  certificateId?: string;
  issueDate?: string;
  roleTitle?: string;
  videoTitle?: string;
  dueSince?: string;
  alertLabel?: string;
  alertDetails?: string;
  dedupeKey?: string;
}

/**
 * Triggers a server-rendered administrator alert email sent exclusively to
 * admin@racforge.com via /api/mail/admin-alert. Non-blocking; respects dedupeKey.
 */
export async function sendAdminAlertEmail(
  payload: AdminAlertPayload,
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
    const response = await fetch('/api/mail/admin-alert', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(bodyPayload),
    });

    let data: { ok?: boolean; code?: string; error?: string } = {};
    try {
      data = (await response.json()) as typeof data;
    } catch {
      // ignore non-JSON
    }

    if (!response.ok || !data.ok) {
      return {
        ok: false,
        code: data.code ?? `HTTP_${response.status}`,
        error: data.error ?? `Admin alert dispatch failed (HTTP ${response.status}).`,
      };
    }

    writeEmailSentFlag(dedupeKey);
    return { ok: true, sender: TRAINING_MAIL_SENDER };
  } catch (err) {
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      error:
        err instanceof Error
          ? err.message
          : 'Network error while calling /api/mail/admin-alert.',
    };
  }
}

export interface CrmSyncEventPayload {
  eventType:
    | 'first_login_profile_completed'
    | 'team_access_updated'
    | 'certificate_issued'
    | 'sales_contract_updated'
    | 'onboarding_completed'
    | 'audience_payment_completed'
    | 'full_sync';
  email: string;
  fullName?: string;
  phone?: string;
  country?: string;
  address?: string;
  nationalIdNumber?: string;
  nationalIdDocumentUploaded?: boolean;
  referenceEmail?: string;
  payoutType?: 'india_bank' | 'international_paypal' | 'paypal' | 'pending' | 'not_provided';
  bankAccountNumber?: string;
  bankIfscCode?: string;
  paypalPaymentLink?: string;
  preferredPaymentMethod?: string;
  gbpBusinessName?: string;
  gbpProfileUrl?: string;
  gbpRegisteredPhone?: string;
  operationsAccess?: boolean;
  salesAccess?: boolean;
  customAccess?: boolean;
  customAudienceIds?: string[];
  customAudienceNames?: string[];
  audienceName?: string;
  contractStatus?: string;
  contractRefNo?: string;
  certificateType?: 'preliminary' | 'course_completion';
  certificateId?: string;
  roleTitle?: string;
  issueDate?: string;
  trackLabel?: string;
  paymentStatus?: string;
  paymentAmount?: number;
  paymentCurrency?: string;
  razorpayPaymentId?: string;
}

/**
 * Pushes verified training/profile/contract/certificate updates to the separate CRM portal
 * webhook when RACFORGE_CRM_WEBHOOK_URL is configured on the server.
 */
export async function pushCrmPortalSyncEvent(
  payload: CrmSyncEventPayload,
): Promise<{ ok: boolean; synced?: boolean; skipped?: boolean; error?: string }> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { ok: false, error: 'Sign-in required.' };
  }

  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch('/api/crm/sync-event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      synced?: boolean;
      skipped?: boolean;
      error?: string;
    };
    return {
      ok: Boolean(res.ok && data.ok),
      synced: data.synced,
      skipped: data.skipped,
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'CRM sync request failed.',
    };
  }
}

export interface CrmWebhookPingResult {
  ok: boolean;
  configured?: boolean;
  secretConfigured?: boolean;
  endpoint?: string;
  httpStatus?: number;
  latencyMs?: number;
  responsePreview?: string;
  error?: string;
}

export async function pingCrmWebhook(): Promise<CrmWebhookPingResult> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return { ok: false, error: 'Administrator sign-in required.' };
  }
  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch('/api/crm/ping', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({}),
    });
    const data = (await res.json().catch(() => ({}))) as CrmWebhookPingResult;
    if (!res.ok) {
      return {
        ok: false,
        httpStatus: res.status,
        error: data.error || `Ping failed (HTTP ${res.status}).`,
      };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error pinging CRM webhook.',
    };
  }
}

export interface VideoStreamResolution {
  playable: boolean;
  streamUrl?: string;
  reason?: 'not_shared' | 'quota_exceeded' | 'error';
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

    if (probeData.code === 'DRIVE_QUOTA_EXCEEDED') {
      return {
        playable: false,
        reason: 'quota_exceeded',
        message: probeData.error,
      };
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
