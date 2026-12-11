import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import express, { type Express, type Request, type Response } from 'express';
import {
  buildAdminAlertEmail,
  buildCertificateIssuedEmail,
  buildFirstLoginProfileConfirmedEmail,
  buildOnboardingCompletedEmail,
  buildOverdueTrainingReminderEmail,
  buildSalesContractSigningInstructionsEmail,
  buildSalesContractSubmittedLearnerEmail,
  buildSignupRequestReceivedEmail,
  buildUpcomingDueModulesEmail,
  DEFAULT_COURSE_CERTIFICATE_TITLE,
  type AdminAlertEventType,
  type UpcomingDueModuleItem,
  type UpcomingDueReminderReason,
} from '../utils/brandedEmailTemplate.ts';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
}

interface MailNotifyRequestBody {
  to_email?: unknown;
  to_name?: unknown;
  subject?: unknown;
  html_body?: unknown;
}

type LearnerMailEventType =
  | 'signup_request_received'
  | 'first_login_profile_completed'
  | 'sales_contract_auto_invited'
  | 'sales_contract_submitted'
  | 'onboarding_completed'
  | 'preliminary_certificate'
  | 'course_completion_certificate'
  | 'training_overdue_reminder'
  | 'upcoming_due_modules_reminder';

interface LearnerEventRequestBody {
  eventType?: unknown;
  learnerName?: unknown;
  teamRole?: unknown;
  trackLabel?: unknown;
  certificateId?: unknown;
  issueDate?: unknown;
  roleTitle?: unknown;
  courseTitle?: unknown;
  videoTitle?: unknown;
  gbpGuideVideoUrl?: unknown;
  phone?: unknown;
  country?: unknown;
  nationalIdNumber?: unknown;
  address?: unknown;
  referenceEmail?: unknown;
  preferredPaymentMethod?: unknown;
  contractRefNo?: unknown;
  countryName?: unknown;
  dueSince?: unknown;
  reason?: unknown;
  modules?: unknown;
}

interface AdminAlertRequestBody {
  eventType?: unknown;
  learnerName?: unknown;
  teamRole?: unknown;
  note?: unknown;
  phone?: unknown;
  country?: unknown;
  nationalIdNumber?: unknown;
  address?: unknown;
  referenceEmail?: unknown;
  bankAccountNumber?: unknown;
  bankIfscCode?: unknown;
  paypalPaymentLink?: unknown;
  gbpBusinessName?: unknown;
  gbpProfileUrl?: unknown;
  gbpRegisteredPhone?: unknown;
  preferredPaymentMethod?: unknown;
  contractRefNo?: unknown;
  countryName?: unknown;
  trackLabel?: unknown;
  certificateType?: unknown;
  certificateId?: unknown;
  issueDate?: unknown;
  roleTitle?: unknown;
  videoTitle?: unknown;
  dueSince?: unknown;
  alertLabel?: unknown;
  alertDetails?: unknown;
}

type CrmSyncEventType =
  | 'first_login_profile_completed'
  | 'team_access_updated'
  | 'certificate_issued'
  | 'sales_contract_updated'
  | 'onboarding_completed'
  | 'audience_payment_completed'
  | 'full_sync';

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const BOOTSTRAP_ADMIN_EMAILS = new Set(['sankhyayan@gmail.com', 'racforge@gmail.com']);
const ADMIN_ALERT_RECIPIENTS = ['admin@racforge.com'];
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const CONTROL_CHARS_REGEX = /[\r\n\0]/;
const DRIVE_FILE_ID_REGEX = /^[a-zA-Z0-9_-]{10,128}$/;
const VIDEO_STREAM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const DEFAULT_FIREBASE_CONFIG: FirebaseAppletConfig = {
  projectId: 'email-crm-501312',
  firestoreDatabaseId: 'ai-studio-trainstream-11238d4c-c398-416f-8ee0-c2442569e0da',
};

function loadFirebaseConfig(): FirebaseAppletConfig {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', 'firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    try {
      if (!fs.existsSync(configPath)) continue;
      const raw = fs.readFileSync(configPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
      if (parsed.projectId && parsed.firestoreDatabaseId) {
        return {
          projectId: parsed.projectId,
          firestoreDatabaseId: parsed.firestoreDatabaseId,
        };
      }
    } catch {
      // fall through to next candidate or default public project config
    }
  }
  return DEFAULT_FIREBASE_CONFIG;
}

const firebaseConfig = loadFirebaseConfig();

// Deterministic per-deployment 32-byte key for stateless video stream tickets across Vercel instances,
// with an ephemeral random fallback when running locally without secrets configured.
const EPHEMERAL_FALLBACK_TICKET_KEY = crypto.randomBytes(32);

function getVideoTicketCipherKey(): Buffer {
  const seed = (
    process.env.RACFORGE_SYNC_SECRET ||
    process.env.RACFORGE_MAIL_RELAY_SECRET ||
    ''
  ).trim();
  if (!seed) {
    return EPHEMERAL_FALLBACK_TICKET_KEY;
  }
  return crypto.createHash('sha256').update(`racforge-video-ticket-v1:${seed}`).digest();
}

let cachedCerts: Record<string, string> | null = null;
let cachedCertsExpiresAt = 0;

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCertsExpiresAt) {
    return cachedCerts;
  }

  const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Google authentication certificates (HTTP ${res.status}).`);
  }

  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') ?? '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSeconds = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;

  cachedCerts = certs;
  cachedCertsExpiresAt = now + Math.max(60, maxAgeSeconds) * 1000;
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const jsonText = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(jsonText) as T;
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed bearer token.');
  }

  const [headerSeg, payloadSeg, signatureSeg] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerSeg);
  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  }>(payloadSeg);

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported token signature algorithm.');
  }

  let certs = await fetchGooglePublicCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await fetchGooglePublicCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Unable to match token signing certificate.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerSeg}.${payloadSeg}`);
  verifier.end();

  const signatureValid = verifier.verify(certPem, Buffer.from(signatureSeg, 'base64url'));
  if (!signatureValid) {
    throw new Error('Invalid token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${firebaseConfig.projectId}`;

  if (payload.aud !== firebaseConfig.projectId) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Token issuer mismatch.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new Error('Token subject missing.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Token has expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Token issue time is invalid.');
  }
  if (payload.email_verified !== true || typeof payload.email !== 'string' || !payload.email) {
    throw new Error('Verified email address is required.');
  }

  return {
    uid: payload.sub,
    email: payload.email.trim().toLowerCase(),
  };
}

async function authenticateBearerRequest(
  req: Request,
  res: Response,
  missingMessage: string,
): Promise<{ user: VerifiedFirebaseUser; idToken: string } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      ok: false,
      code: 'UNAUTHORIZED',
      error: missingMessage,
    });
    return null;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({
      ok: false,
      code: 'UNAUTHORIZED',
      error: missingMessage,
    });
    return null;
  }

  try {
    const user = await verifyFirebaseIdToken(idToken);
    return { user, idToken };
  } catch (err) {
    res.status(401).json({
      ok: false,
      code: 'INVALID_TOKEN',
      error: err instanceof Error ? err.message : 'Authentication token could not be verified.',
    });
    return null;
  }
}

async function isVerifiedPortalAdmin(email: string, idToken: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  if (BOOTSTRAP_ADMIN_EMAILS.has(normalized)) {
    return true;
  }

  // Verify co-admin document in Firestore using the caller's own verified ID token
  const docUrl =
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}` +
    `/databases/${encodeURIComponent(firebaseConfig.firestoreDatabaseId)}` +
    `/documents/admins/${encodeURIComponent(normalized)}`;

  const res = await fetch(docUrl, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    signal: AbortSignal.timeout(8000),
  });

  return res.ok;
}

function isPrivateOrRestrictedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host === 'metadata.google.internal' ||
    host === '169.254.169.254'
  ) {
    return true;
  }
  const parts = host.split('.').map((p) => Number(p));
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function buildRelayDispatchUrl(rawBaseUrl: string): string {
  const parsed = new URL(rawBaseUrl.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('RACFORGE_MAIL_RELAY_URL must use http:// or https://.');
  }
  if (isPrivateOrRestrictedHost(parsed.hostname)) {
    throw new Error('RACFORGE_MAIL_RELAY_URL points to a restricted host.');
  }
  const trimmedPath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = trimmedPath.endsWith('/admin-dispatch')
    ? trimmedPath
    : `${trimmedPath}/admin-dispatch`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function validateMailBody(body: MailNotifyRequestBody):
  | {
      to_email: string;
      to_name: string;
      subject: string;
      html_body: string;
    }
  | { error: string } {
  if (typeof body.to_email !== 'string') {
    return { error: 'to_email must be a valid email address.' };
  }
  const to_email = body.to_email.trim().toLowerCase();
  if (
    to_email.length < 5 ||
    to_email.length > 254 ||
    CONTROL_CHARS_REGEX.test(to_email) ||
    !EMAIL_REGEX.test(to_email)
  ) {
    return { error: 'to_email must be a valid email address.' };
  }

  const rawName = typeof body.to_name === 'string' ? body.to_name : '';
  const to_name = rawName.replace(/[\r\n\0]/g, ' ').trim().slice(0, 150);

  if (typeof body.subject !== 'string') {
    return { error: 'subject is required.' };
  }
  const subject = body.subject.trim();
  if (subject.length === 0 || subject.length > 250 || CONTROL_CHARS_REGEX.test(subject)) {
    return { error: 'subject must be a single-line string up to 250 characters.' };
  }

  if (typeof body.html_body !== 'string') {
    return { error: 'html_body is required.' };
  }
  const html_body = body.html_body.trim();
  if (html_body.length === 0 || html_body.length > 100_000) {
    return { error: 'html_body must be between 1 and 100,000 characters.' };
  }

  return { to_email, to_name, subject, html_body };
}

async function postMailToRelay(payload: {
  to_email: string;
  to_name: string;
  subject: string;
  html_body: string;
}): Promise<
  | { ok: true }
  | { ok: false; status: number; code: string; error: string }
> {
  const relayBaseUrl = (process.env.RACFORGE_MAIL_RELAY_URL ?? '').trim();
  const relaySecret = (process.env.RACFORGE_MAIL_RELAY_SECRET ?? '').trim();

  if (!relayBaseUrl || !relaySecret) {
    return {
      ok: false,
      status: 503,
      code: 'RELAY_NOT_CONFIGURED',
      error:
        'Mail relay is not configured. Set RACFORGE_MAIL_RELAY_URL and RACFORGE_MAIL_RELAY_SECRET in server environment secrets.',
    };
  }

  let dispatchUrl: string;
  try {
    dispatchUrl = buildRelayDispatchUrl(relayBaseUrl);
  } catch (err) {
    return {
      ok: false,
      status: 500,
      code: 'INVALID_RELAY_URL',
      error: err instanceof Error ? err.message : 'Invalid RACFORGE_MAIL_RELAY_URL configuration.',
    };
  }

  try {
    const relayResponse = await fetch(dispatchUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Relay-Secret': relaySecret,
      },
      body: JSON.stringify({
        to_email: payload.to_email,
        to_name: payload.to_name,
        subject: payload.subject,
        html_body: payload.html_body,
        portal: 'TRAINING',
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!relayResponse.ok) {
      let detail = `Mail relay returned HTTP ${relayResponse.status}.`;
      try {
        const relayErrText = (await relayResponse.text()).trim();
        if (relayErrText && relayErrText.length <= 300) {
          detail = `Mail relay error (HTTP ${relayResponse.status}): ${relayErrText}`;
        }
      } catch {
        // ignore body read errors
      }
      return {
        ok: false,
        status: 502,
        code: 'RELAY_ERROR',
        error: detail,
      };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'RELAY_UNREACHABLE',
      error:
        err instanceof Error
          ? `Could not reach mail relay: ${err.message}`
          : 'Could not reach mail relay.',
    };
  }
}

async function dispatchMailViaRelay(
  payload: {
    to_email: string;
    to_name: string;
    subject: string;
    html_body: string;
  },
  res: Response,
  dispatchedBy: string,
): Promise<void> {
  const result = await postMailToRelay(payload);
  if (!result.ok) {
    res.status(result.status).json({
      ok: false,
      code: result.code,
      error: result.error,
    });
    return;
  }

  res.status(200).json({
    ok: true,
    sender: 'admin@racforge.com',
    portal: 'TRAINING',
    to_email: payload.to_email,
    dispatchedBy,
  });
}

async function handleMailNotify(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateBearerRequest(
    req,
    res,
    'Administrator authentication token is required.',
  );
  if (!authResult) return;

  try {
    const isAdmin = await isVerifiedPortalAdmin(authResult.user.email, authResult.idToken);
    if (!isAdmin) {
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN',
        error: 'Only authenticated RAC Forge administrators can dispatch emails.',
      });
      return;
    }
  } catch {
    res.status(503).json({
      ok: false,
      code: 'ADMIN_CHECK_FAILED',
      error: 'Unable to verify administrator privileges right now.',
    });
    return;
  }

  const validated = validateMailBody((req.body ?? {}) as MailNotifyRequestBody);
  if ('error' in validated) {
    res.status(400).json({
      ok: false,
      code: 'VALIDATION_ERROR',
      error: validated.error,
    });
    return;
  }

  await dispatchMailViaRelay(validated, res, authResult.user.email);
}

function cleanSingleLine(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  return value.replace(/[\r\n\0]/g, ' ').trim().slice(0, maxLen) || fallback;
}

/**
 * Authenticated learner lifecycle email dispatcher.
 * Security: ALWAYS sends strictly to the verified caller's own email address
 * using server-rendered branded templates — never allows arbitrary recipients or HTML.
 */
async function handleLearnerMailEvent(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateBearerRequest(
    req,
    res,
    'Learner authentication token is required.',
  );
  if (!authResult) return;

  const body = (req.body ?? {}) as LearnerEventRequestBody;
  const eventType = typeof body.eventType === 'string' ? body.eventType : '';
  const allowedEvents = new Set<LearnerMailEventType>([
    'signup_request_received',
    'first_login_profile_completed',
    'sales_contract_auto_invited',
    'sales_contract_submitted',
    'onboarding_completed',
    'preliminary_certificate',
    'course_completion_certificate',
    'training_overdue_reminder',
    'upcoming_due_modules_reminder',
  ]);

  if (!allowedEvents.has(eventType as LearnerMailEventType)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_EVENT_TYPE',
      error: 'Unsupported learner notification event type.',
    });
    return;
  }

  const recipientEmail = authResult.user.email;
  const learnerName = cleanSingleLine(
    body.learnerName,
    120,
    recipientEmail.split('@')[0] || 'Learner',
  );

  let built: { subject: string; html: string };

  switch (eventType as LearnerMailEventType) {
    case 'signup_request_received': {
      built = buildSignupRequestReceivedEmail({
        recipientEmail,
        displayName: learnerName,
      });
      break;
    }
    case 'first_login_profile_completed': {
      built = buildFirstLoginProfileConfirmedEmail({
        recipientEmail,
        legalName: learnerName,
        teamRole: cleanSingleLine(body.teamRole, 80, 'Authorized Team Member'),
        phone: cleanSingleLine(body.phone, 40, '—'),
        country: cleanSingleLine(body.country, 80, '—'),
        nationalIdNumber: cleanSingleLine(body.nationalIdNumber, 80, '—'),
        address: cleanSingleLine(body.address, 500, '—'),
        referenceEmail: cleanSingleLine(body.referenceEmail, 254, ''),
        preferredPaymentMethod: cleanSingleLine(
          body.preferredPaymentMethod,
          200,
          'Skipped (to be provided at contract signing)',
        ),
      });
      break;
    }
    case 'sales_contract_auto_invited': {
      built = buildSalesContractSigningInstructionsEmail({
        toEmail: recipientEmail,
        toName: learnerName,
        contractRefNo: cleanSingleLine(body.contractRefNo, 64, 'Assigned'),
        qualifyingVideoTitle: cleanSingleLine(body.videoTitle, 200, ''),
      });
      break;
    }
    case 'sales_contract_submitted': {
      built = buildSalesContractSubmittedLearnerEmail({
        learnerName,
        recipientEmail,
        contractRefNo: cleanSingleLine(body.contractRefNo, 64, 'Assigned'),
        countryName: cleanSingleLine(body.countryName, 80, 'India'),
      });
      break;
    }
    case 'onboarding_completed': {
      const trackLabel = cleanSingleLine(body.trackLabel, 80, 'Training Program');
      built = buildOnboardingCompletedEmail({
        learnerName,
        trackLabel,
      });
      break;
    }
    case 'preliminary_certificate': {
      const certificateId = cleanSingleLine(body.certificateId, 64, 'RACF-PRE');
      const issueDate = cleanSingleLine(
        body.issueDate,
        64,
        new Date().toLocaleDateString('en-US', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }),
      );
      const roleTitle = cleanSingleLine(body.roleTitle, 160, '');
      const videoTitle = cleanSingleLine(body.videoTitle, 200, '');
      const rawGbpUrl = cleanSingleLine(body.gbpGuideVideoUrl, 500, '');
      const safeGbpUrl = /^https:\/\/.+/i.test(rawGbpUrl) ? rawGbpUrl : '';
      built = buildCertificateIssuedEmail({
        certificateType: 'preliminary',
        learnerName,
        certificateId,
        issueDate,
        roleTitle,
        videoTitle,
        gbpGuideVideoUrl: safeGbpUrl,
      });
      break;
    }
    case 'course_completion_certificate': {
      const certificateId = cleanSingleLine(body.certificateId, 64, 'RACF-COMP');
      const issueDate = cleanSingleLine(
        body.issueDate,
        64,
        new Date().toLocaleDateString('en-US', {
          month: 'long',
          day: 'numeric',
          year: 'numeric',
        }),
      );
      const roleTitle = cleanSingleLine(body.roleTitle, 120, '');
      const courseTitle = cleanSingleLine(
        body.courseTitle,
        160,
        DEFAULT_COURSE_CERTIFICATE_TITLE,
      );
      const videoTitle = cleanSingleLine(body.videoTitle, 200, '');
      built = buildCertificateIssuedEmail({
        certificateType: 'course_completion',
        learnerName,
        certificateId,
        issueDate,
        roleTitle,
        courseTitle,
        videoTitle,
      });
      break;
    }
    case 'training_overdue_reminder': {
      built = buildOverdueTrainingReminderEmail({
        learnerName,
        toEmail: recipientEmail,
        videoTitle: cleanSingleLine(body.videoTitle, 200, 'Assigned Training Module'),
        trackLabel: cleanSingleLine(body.trackLabel, 80, 'Training Program'),
        dueSince: cleanSingleLine(body.dueSince, 80, 'Over 24 hours ago'),
      });
      break;
    }
    case 'upcoming_due_modules_reminder': {
      const rawModules = Array.isArray(body.modules) ? body.modules : [];
      const sanitizedModules: UpcomingDueModuleItem[] = rawModules
        .slice(0, 15)
        .map((raw) => {
          const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
          return {
            title: cleanSingleLine(item.title, 200, ''),
            stageLabel: cleanSingleLine(item.stageLabel, 40, 'Training'),
            dueText: cleanSingleLine(item.dueText, 80, 'Within 24 hours'),
            statusText: cleanSingleLine(item.statusText, 60, 'Upcoming'),
          };
        })
        .filter((m) => m.title.length > 0);

      if (sanitizedModules.length === 0) {
        res.status(400).json({
          ok: false,
          code: 'VALIDATION_ERROR',
          error: 'At least one upcoming due module is required.',
        });
        return;
      }

      const rawReason = cleanSingleLine(body.reason, 40, 'due_soon');
      const allowedReasons = new Set<UpcomingDueReminderReason>([
        'due_soon',
        'next_module_unlocked',
        'after_onboarding_unlocked',
        'admin_reminder',
      ]);
      const reason: UpcomingDueReminderReason = allowedReasons.has(
        rawReason as UpcomingDueReminderReason,
      )
        ? (rawReason as UpcomingDueReminderReason)
        : 'due_soon';

      built = buildUpcomingDueModulesEmail({
        learnerName,
        toEmail: recipientEmail,
        trackLabel: cleanSingleLine(body.trackLabel, 80, 'Training Program'),
        reason,
        modules: sanitizedModules,
      });
      break;
    }
  }

  await dispatchMailViaRelay(
    {
      to_email: recipientEmail,
      to_name: learnerName,
      subject: built.subject,
      html_body: built.html,
    },
    res,
    recipientEmail,
  );
}

/**
 * Authenticated alert dispatcher for learner-triggered events notifying strictly
 * admin@racforge.com. Never accepts arbitrary recipient addresses or raw HTML from clients.
 */
async function handleAdminAlertEmail(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateBearerRequest(
    req,
    res,
    'User sign-in is required to send administrator alerts.',
  );
  if (!authResult) return;

  const body = (req.body ?? {}) as AdminAlertRequestBody;
  const eventType = typeof body.eventType === 'string' ? body.eventType : '';
  const allowedAdminAlerts = new Set<AdminAlertEventType>([
    'signup_request_submitted',
    'first_login_profile_completed',
    'sales_contract_auto_invited',
    'sales_contract_submitted',
    'onboarding_completed',
    'certificate_issued',
    'training_overdue',
    'proctoring_alert',
  ]);

  if (!allowedAdminAlerts.has(eventType as AdminAlertEventType)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_EVENT_TYPE',
      error: 'Unsupported admin alert event type.',
    });
    return;
  }

  const learnerEmail = authResult.user.email;
  const learnerName = cleanSingleLine(
    body.learnerName,
    120,
    learnerEmail.split('@')[0] || 'Learner',
  );

  let built: { subject: string; html: string };

  switch (eventType as AdminAlertEventType) {
    case 'signup_request_submitted': {
      const note = cleanSingleLine(body.note, 300, 'None provided');
      built = buildAdminAlertEmail({
        eventType: 'signup_request_submitted',
        learnerEmail,
        learnerName,
        subject: `[RAC Forge Admin] New Sales BDM Access Request — ${learnerEmail}`,
        headline: 'New Sales BDM Signup Request Awaiting Review',
        summary: `${learnerName} signed in and was automatically queued for Sales Team (BDM) access approval.`,
        detailLines: [{ label: 'Applicant Note', value: note }],
      });
      break;
    }
    case 'first_login_profile_completed': {
      const teamRole = cleanSingleLine(body.teamRole, 80, 'Authorized Learner');
      built = buildAdminAlertEmail({
        eventType: 'first_login_profile_completed',
        learnerEmail,
        learnerName,
        subject: `[RAC Forge Admin] Identity & Agreement Profile Completed (${teamRole}) — ${learnerName}`,
        headline: 'First-Login Identity & Agreement Details Submitted',
        summary: `${learnerName} (${teamRole}) completed their mandatory first-login identity verification and agreement preparation particulars.`,
        detailLines: [
          { label: 'Assigned Team / Role', value: teamRole },
          { label: 'Phone', value: cleanSingleLine(body.phone, 40, '—') },
          { label: 'Country', value: cleanSingleLine(body.country, 80, '—') },
          { label: 'National ID No.', value: cleanSingleLine(body.nationalIdNumber, 80, '—') },
          { label: 'Address', value: cleanSingleLine(body.address, 500, '—') },
          { label: 'Reference Email ID', value: cleanSingleLine(body.referenceEmail, 254, '') },
          {
            label: 'Payout Method',
            value: cleanSingleLine(
              body.preferredPaymentMethod,
              200,
              'Skipped (pending contract signing)',
            ),
          },
        ],
      });
      break;
    }
    case 'sales_contract_auto_invited': {
      const refNo = cleanSingleLine(body.contractRefNo, 64, 'Assigned');
      built = buildAdminAlertEmail({
        eventType: 'sales_contract_auto_invited',
        learnerEmail,
        learnerName,
        subject: `[RAC Forge Admin] Sales Contract Auto-Issued — ${learnerName} (${refNo})`,
        headline: 'Sales Contractor Agreement Automatically Issued After Certificate Pass',
        summary: `${learnerName} passed their qualifying certificate video and was automatically sent their separate Sales Contractor Agreement signing instructions.`,
        detailLines: [
          { label: 'Contract Ref No.', value: refNo },
          { label: 'Qualifying Certificate Module', value: cleanSingleLine(body.videoTitle, 200, '—') },
          { label: 'Status', value: 'Invited — Awaiting BDM Digital Signature' },
        ],
      });
      break;
    }
    case 'sales_contract_submitted': {
      const refNo = cleanSingleLine(body.contractRefNo, 64, 'Pending');
      built = buildAdminAlertEmail({
        eventType: 'sales_contract_submitted',
        learnerEmail,
        learnerName,
        subject: `[RAC Forge Admin] Signed Sales Contract Awaiting Approval — ${learnerName} (${refNo})`,
        headline: 'Signed Sales Contractor Agreement Awaiting Approval',
        summary: `${learnerName} digitally signed and submitted their Sales Contractor Agreement. Open Sales Contracts in the Admin Portal to inspect and approve for CRM login.`,
        detailLines: [
          { label: 'Contract Ref No.', value: refNo },
          { label: 'Country / Jurisdiction', value: cleanSingleLine(body.countryName, 80, 'India') },
          { label: 'Phone', value: cleanSingleLine(body.phone, 40, '—') },
          { label: 'National ID No.', value: cleanSingleLine(body.nationalIdNumber, 80, '—') },
          { label: 'Reference Email ID', value: cleanSingleLine(body.referenceEmail, 254, '') },
          {
            label: 'Payment Method',
            value: cleanSingleLine(body.preferredPaymentMethod, 200, '—'),
          },
          { label: 'GBP Business Name', value: cleanSingleLine(body.gbpBusinessName, 160, '') },
          { label: 'GBP Profile Link', value: cleanSingleLine(body.gbpProfileUrl, 500, '') },
          {
            label: 'GBP Registered Mobile',
            value: cleanSingleLine(body.gbpRegisteredPhone, 40, ''),
          },
        ],
      });
      break;
    }
    case 'onboarding_completed': {
      const trackLabel = cleanSingleLine(body.trackLabel, 80, 'Training Program');
      built = buildAdminAlertEmail({
        eventType: 'onboarding_completed',
        learnerEmail,
        learnerName,
        subject: `[RAC Forge Admin] Onboarding Modules Completed — ${learnerName} (${trackLabel})`,
        headline: 'Onboarding Training Modules Completed',
        summary: `${learnerName} passed all Before-Onboarding videos and assessments for ${trackLabel}.`,
        detailLines: [
          { label: 'Training Track', value: trackLabel },
          { label: 'Final Module', value: cleanSingleLine(body.videoTitle, 200, '—') },
        ],
      });
      break;
    }
    case 'certificate_issued': {
      const certLabel =
        body.certificateType === 'preliminary'
          ? 'Preliminary Training Certificate'
          : 'Course Completion Certificate';
      const certId = cleanSingleLine(body.certificateId, 64, 'RACF-CERT');
      const roleTitle = cleanSingleLine(body.roleTitle, 120, '');
      built = buildAdminAlertEmail({
        eventType: 'certificate_issued',
        learnerEmail,
        learnerName,
        subject: `[RAC Forge Admin] ${certLabel} Awarded — ${learnerName}`,
        headline: `${certLabel} Automatically Issued`,
        summary: `${learnerName} passed the qualifying module and automatically earned an official A4 certificate.`,
        detailLines: [
          { label: 'Certificate Type', value: certLabel },
          { label: 'Role Designation', value: roleTitle },
          { label: 'Certificate ID', value: certId },
          { label: 'Issue Date', value: cleanSingleLine(body.issueDate, 64, '') },
          { label: 'Module Completed', value: cleanSingleLine(body.videoTitle, 200, '') },
        ],
      });
      break;
    }
    case 'training_overdue': {
      const videoTitle = cleanSingleLine(body.videoTitle, 200, 'Assigned Module');
      const trackLabel = cleanSingleLine(body.trackLabel, 80, 'Training Program');
      built = buildAdminAlertEmail({
        eventType: 'training_overdue',
        learnerEmail,
        learnerName,
        subject: `[RAC Forge Admin] 24-Hour Overdue Training Alert — ${learnerName}`,
        headline: 'Learner Exceeded 24-Hour Module Completion Window',
        summary: `${learnerName} has not completed an unlocked module within the required 24-hour window. An automated reminder email was also sent to the learner.`,
        detailLines: [
          { label: 'Training Track', value: trackLabel },
          { label: 'Overdue Module', value: videoTitle },
          { label: '24-Hour Deadline Passed', value: cleanSingleLine(body.dueSince, 80, 'Over 24 hours ago') },
        ],
      });
      break;
    }
    case 'proctoring_alert': {
      const alertLabel = cleanSingleLine(body.alertLabel, 120, 'Assessment Integrity Event');
      built = buildAdminAlertEmail({
        eventType: 'proctoring_alert',
        learnerEmail,
        learnerName,
        subject: `[RAC Forge Proctoring Alert] ${alertLabel} — ${learnerName}`,
        headline: `Quiz Proctoring / Integrity Event: ${alertLabel}`,
        summary: `An assessment integrity or webcam proctoring event was detected and logged for ${learnerName}.`,
        detailLines: [
          { label: 'Module', value: cleanSingleLine(body.videoTitle, 200, '—') },
          { label: 'Event Detected', value: alertLabel },
          { label: 'Details', value: cleanSingleLine(body.alertDetails, 300, '—') },
        ],
      });
      break;
    }
  }

  const results = await Promise.all(
    ADMIN_ALERT_RECIPIENTS.map((adminEmail) =>
      postMailToRelay({
        to_email: adminEmail,
        to_name: 'RAC Forge Administrator',
        subject: built.subject,
        html_body: built.html,
      }),
    ),
  );

  const succeeded = results.filter((r) => r.ok).length;
  if (succeeded === 0) {
    const firstErr = results.find((r) => !r.ok);
    res.status(firstErr && !firstErr.ok ? firstErr.status : 503).json({
      ok: false,
      code: firstErr && !firstErr.ok ? firstErr.code : 'RELAY_ERROR',
      error: firstErr && !firstErr.ok ? firstErr.error : 'Unable to deliver admin alerts.',
    });
    return;
  }

  res.status(200).json({
    ok: true,
    sender: 'admin@racforge.com',
    recipients: ADMIN_ALERT_RECIPIENTS,
    sentCount: succeeded,
  });
}

function validateSafeWebhookUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('RACFORGE_CRM_WEBHOOK_URL must start with https:// or http://.');
  }
  if (isPrivateOrRestrictedHost(parsed.hostname)) {
    throw new Error('RACFORGE_CRM_WEBHOOK_URL points to a restricted private or loopback host.');
  }
  return parsed.toString();
}

/**
 * Forwards verified learner KYC profiles, certificates, team windows, and contract statuses
 * to the separate CRM portal webhook (RACFORGE_CRM_WEBHOOK_URL) with X-Racforge-Sync-Secret.
 */
async function handleCrmSyncEvent(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateBearerRequest(
    req,
    res,
    'Authentication is required to sync training records with CRM.',
  );
  if (!authResult) return;

  const body = (req.body ?? {}) as Record<string, unknown>;
  const eventType = typeof body.eventType === 'string' ? body.eventType : '';
  const allowedSyncEvents = new Set<CrmSyncEventType>([
    'first_login_profile_completed',
    'team_access_updated',
    'certificate_issued',
    'sales_contract_updated',
    'onboarding_completed',
    'audience_payment_completed',
    'full_sync',
  ]);

  if (!allowedSyncEvents.has(eventType as CrmSyncEventType)) {
    res
      .status(400)
      .json({ ok: false, code: 'INVALID_EVENT_TYPE', error: 'Unsupported CRM sync event.' });
    return;
  }

  const targetEmail = cleanSingleLine(body.email, 254, '').toLowerCase();
  const isSelfLearnerEvent =
    eventType === 'first_login_profile_completed' ||
    eventType === 'certificate_issued' ||
    eventType === 'onboarding_completed' ||
    eventType === 'audience_payment_completed' ||
    (eventType === 'sales_contract_updated' &&
      (body.contractStatus === 'submitted' || body.contractStatus === 'invited'));

  if (isSelfLearnerEvent && targetEmail === authResult.user.email) {
    // Caller is syncing their own verified learner record
  } else {
    try {
      const isAdmin = await isVerifiedPortalAdmin(authResult.user.email, authResult.idToken);
      if (!isAdmin) {
        res.status(403).json({
          ok: false,
          code: 'FORBIDDEN',
          error: 'Only administrators can sync another user record with CRM.',
        });
        return;
      }
    } catch {
      res
        .status(503)
        .json({ ok: false, code: 'ADMIN_CHECK_FAILED', error: 'Admin verification failed.' });
      return;
    }
  }

  const webhookRaw = (process.env.RACFORGE_CRM_WEBHOOK_URL ?? '').trim();
  if (!webhookRaw) {
    res.status(200).json({
      ok: true,
      skipped: true,
      code: 'CRM_WEBHOOK_NOT_CONFIGURED',
    });
    return;
  }

  let webhookUrl: string;
  try {
    webhookUrl = validateSafeWebhookUrl(webhookRaw);
  } catch (err) {
    res.status(500).json({
      ok: false,
      code: 'INVALID_CRM_WEBHOOK_URL',
      error: err instanceof Error ? err.message : 'Invalid CRM webhook URL.',
    });
    return;
  }

  const syncSecret = (process.env.RACFORGE_SYNC_SECRET ?? '').trim();
  const sanitizedPayload: Record<string, unknown> = {
    sourcePortal: 'TRAINING',
    eventType,
    email: targetEmail || authResult.user.email,
    syncedAt: new Date().toISOString(),
  };

  const stringFields = [
    'fullName',
    'phone',
    'country',
    'address',
    'nationalIdNumber',
    'referenceEmail',
    'payoutType',
    'bankAccountNumber',
    'bankIfscCode',
    'paypalPaymentLink',
    'preferredPaymentMethod',
    'gbpBusinessName',
    'gbpProfileUrl',
    'gbpRegisteredPhone',
    'contractStatus',
    'contractRefNo',
    'certificateType',
    'certificateId',
    'roleTitle',
    'audienceName',
    'issueDate',
    'trackLabel',
    'paymentStatus',
    'paymentCurrency',
    'razorpayPaymentId',
  ] as const;
  for (const field of stringFields) {
    if (typeof body[field] === 'string' && body[field].trim()) {
      sanitizedPayload[field] = cleanSingleLine(body[field], 500, '');
    }
  }
  for (const boolField of [
    'operationsAccess',
    'salesAccess',
    'customAccess',
    'nationalIdDocumentUploaded',
  ] as const) {
    if (typeof body[boolField] === 'boolean') {
      sanitizedPayload[boolField] = body[boolField];
    }
  }
  if (typeof body.paymentAmount === 'number' && Number.isFinite(body.paymentAmount)) {
    sanitizedPayload.paymentAmount = Math.max(0, Math.min(1000000, body.paymentAmount));
  }
  for (const listField of ['customAudienceIds', 'customAudienceNames'] as const) {
    if (Array.isArray(body[listField])) {
      sanitizedPayload[listField] = body[listField]
        .slice(0, 30)
        .map((v) => cleanSingleLine(v, 120, ''))
        .filter(Boolean);
    }
  }

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (syncSecret) {
      headers['X-Racforge-Sync-Secret'] = syncSecret;
    }
    const webhookRes = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(sanitizedPayload),
      signal: AbortSignal.timeout(10000),
    });
    if (!webhookRes.ok) {
      res.status(502).json({
        ok: false,
        code: 'CRM_WEBHOOK_ERROR',
        error: `CRM webhook returned HTTP ${webhookRes.status}.`,
      });
      return;
    }
    res.status(200).json({ ok: true, synced: true });
  } catch (err) {
    res.status(502).json({
      ok: false,
      code: 'CRM_WEBHOOK_UNREACHABLE',
      error: err instanceof Error ? err.message : 'Could not reach CRM webhook.',
    });
  }
}

async function handleCrmWebhookPing(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateBearerRequest(
    req,
    res,
    'Administrator authentication is required to test the CRM webhook.',
  );
  if (!authResult) return;

  try {
    const isAdmin = await isVerifiedPortalAdmin(authResult.user.email, authResult.idToken);
    if (!isAdmin) {
      res.status(403).json({
        ok: false,
        code: 'FORBIDDEN',
        error: 'Only administrators can test the CRM portal webhook.',
      });
      return;
    }
  } catch {
    res
      .status(503)
      .json({ ok: false, code: 'ADMIN_CHECK_FAILED', error: 'Admin verification failed.' });
    return;
  }

  const webhookRaw = (process.env.RACFORGE_CRM_WEBHOOK_URL ?? '').trim();
  if (!webhookRaw) {
    res.status(200).json({
      ok: false,
      configured: false,
      code: 'CRM_WEBHOOK_NOT_CONFIGURED',
      error: 'RACFORGE_CRM_WEBHOOK_URL is not configured in server secrets.',
    });
    return;
  }

  let webhookUrl: string;
  let webhookOrigin = '';
  try {
    webhookUrl = validateSafeWebhookUrl(webhookRaw);
    const parsed = new URL(webhookUrl);
    webhookOrigin = `${parsed.origin}${parsed.pathname}`;
  } catch (err) {
    res.status(200).json({
      ok: false,
      configured: true,
      code: 'INVALID_CRM_WEBHOOK_URL',
      error: err instanceof Error ? err.message : 'Invalid CRM webhook URL.',
    });
    return;
  }

  const syncSecret = (process.env.RACFORGE_SYNC_SECRET ?? '').trim();
  const startedAt = Date.now();
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (syncSecret) {
      headers['X-Racforge-Sync-Secret'] = syncSecret;
    }
    const webhookRes = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sourcePortal: 'TRAINING',
        eventType: 'full_sync',
        ping: true,
        email: authResult.user.email,
        fullName: 'RAC Forge Admin Webhook Health Check',
        syncedAt: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(10000),
    });
    const latencyMs = Date.now() - startedAt;
    const rawText = (await webhookRes.text().catch(() => '')).trim().slice(0, 300);
    res.status(200).json({
      ok: webhookRes.ok,
      configured: true,
      secretConfigured: Boolean(syncSecret),
      endpoint: webhookOrigin,
      httpStatus: webhookRes.status,
      latencyMs,
      responsePreview: rawText || webhookRes.statusText || 'Empty response',
      error: webhookRes.ok
        ? undefined
        : `CRM webhook responded with HTTP ${webhookRes.status}.`,
    });
  } catch (err) {
    res.status(200).json({
      ok: false,
      configured: true,
      secretConfigured: Boolean(syncSecret),
      endpoint: webhookOrigin,
      latencyMs: Date.now() - startedAt,
      code: 'CRM_WEBHOOK_UNREACHABLE',
      error: err instanceof Error ? err.message : 'Could not reach CRM webhook.',
    });
  }
}

interface VideoStreamTicketPayload {
  f: string; // fileId
  u: string; // uid
  e: number; // expiresAtMs
  t?: string; // optional driveAccessToken
}

interface DriveConfirmCacheEntry {
  actionUrl?: string;
  confirmParam?: string;
  uuidParam?: string;
  atParam?: string;
  cookieHeader?: string;
  expiresAtMs: number;
}

const SAFE_DRIVE_PARAM_REGEX = /^[a-zA-Z0-9_.:-]{1,256}$/;
const ALLOWED_DRIVE_DOWNLOAD_HOSTS = new Set([
  'drive.usercontent.google.com',
  'drive.google.com',
  'docs.google.com',
]);
const MAX_DRIVE_CONFIRM_CACHE = 500;
const driveConfirmCache = new Map<string, DriveConfirmCacheEntry>();

function sealVideoStreamTicket(payload: VideoStreamTicketPayload): string {
  const key = getVideoTicketCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

function unsealVideoStreamTicket(token: string): VideoStreamTicketPayload | null {
  if (!token || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64url');
    const authTag = Buffer.from(tagB64, 'base64url');
    const ciphertext = Buffer.from(dataB64, 'base64url');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      return null;
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', getVideoTicketCipherKey(), iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      'utf8',
    );
    const parsed = JSON.parse(decrypted) as Partial<VideoStreamTicketPayload>;
    if (
      typeof parsed.f !== 'string' ||
      typeof parsed.u !== 'string' ||
      typeof parsed.e !== 'number'
    ) {
      return null;
    }
    return {
      f: parsed.f,
      u: parsed.u,
      e: parsed.e,
      t: typeof parsed.t === 'string' ? parsed.t : undefined,
    };
  } catch {
    return null;
  }
}

function getDriveConfirmCache(fileId: string): DriveConfirmCacheEntry {
  const now = Date.now();
  const existing = driveConfirmCache.get(fileId);
  if (existing && existing.expiresAtMs > now) {
    return existing;
  }
  if (driveConfirmCache.size >= MAX_DRIVE_CONFIRM_CACHE) {
    const oldestKey = driveConfirmCache.keys().next().value;
    if (oldestKey) driveConfirmCache.delete(oldestKey);
  }
  const fresh: DriveConfirmCacheEntry = { expiresAtMs: now + VIDEO_STREAM_TTL_MS };
  driveConfirmCache.set(fileId, fresh);
  return fresh;
}

async function handleVideoStreamToken(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateBearerRequest(
    req,
    res,
    'Sign-in is required to stream training videos.',
  );
  if (!authResult) return;

  const rawFileId =
    req.body && typeof (req.body as { fileId?: unknown }).fileId === 'string'
      ? (req.body as { fileId: string }).fileId.trim()
      : '';

  if (!DRIVE_FILE_ID_REGEX.test(rawFileId)) {
    res.status(400).json({
      ok: false,
      code: 'INVALID_FILE_ID',
      error: 'Invalid Google Drive file identifier.',
    });
    return;
  }

  const rawDriveHeader = req.headers['x-google-access-token'];
  const rawDriveToken = typeof rawDriveHeader === 'string' ? rawDriveHeader.trim() : '';
  const driveAccessToken =
    rawDriveToken.length >= 16 &&
    rawDriveToken.length <= 4096 &&
    !CONTROL_CHARS_REGEX.test(rawDriveToken)
      ? rawDriveToken
      : undefined;

  const expiresAtMs = Date.now() + VIDEO_STREAM_TTL_MS;
  const ticket = sealVideoStreamTicket({
    f: rawFileId,
    u: authResult.user.uid,
    e: expiresAtMs,
    t: driveAccessToken,
  });

  const streamUrl =
    `/api/video/stream/${encodeURIComponent(rawFileId)}` + `?ticket=${encodeURIComponent(ticket)}`;

  res.status(200).json({
    ok: true,
    streamUrl,
    expiresAtMs,
  });
}

function sanitizeDriveActionUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  const decoded = rawUrl.replace(/&amp;/g, '&').trim();
  try {
    const parsed = new URL(decoded);
    if (parsed.protocol !== 'https:') return undefined;
    if (!ALLOWED_DRIVE_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) return undefined;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

function extractDriveConfirmParamsFromHtml(html: string): {
  actionUrl?: string;
  confirm?: string;
  uuid?: string;
  at?: string;
  isQuotaExceeded?: boolean;
} {
  const isQuotaExceeded =
    /too many users have viewed or downloaded|download quota exceeded/i.test(html);

  const formActionMatch =
    html.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["']/i) ??
    html.match(/<form[^>]*action=["']([^"']+)["'][^>]*id=["']download-form["']/i) ??
    html.match(/<form[^>]*action=["'](https:\/\/drive\.usercontent\.google\.com\/[^"']+)["']/i);
  const actionUrl = sanitizeDriveActionUrl(formActionMatch?.[1]);

  const extractInput = (fieldName: string): string | undefined => {
    const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re1 = new RegExp(
      `<input[^>]*name=["']${escaped}["'][^>]*value=["']([^"']{1,256})["']`,
      'i',
    );
    const re2 = new RegExp(
      `<input[^>]*value=["']([^"']{1,256})["'][^>]*name=["']${escaped}["']`,
      'i',
    );
    const re3 = new RegExp(`[?&]${escaped}=([a-zA-Z0-9_.:-]{1,256})`, 'i');
    const raw = (html.match(re1)?.[1] ?? html.match(re2)?.[1] ?? html.match(re3)?.[1] ?? '').trim();
    return raw && SAFE_DRIVE_PARAM_REGEX.test(raw) ? raw : undefined;
  };

  const uuid = extractInput('uuid');
  const confirm = extractInput('confirm') ?? 't';
  const at = extractInput('at');

  return { actionUrl, confirm, uuid, at, isQuotaExceeded };
}

function extractSafeCookiePairs(res: globalThis.Response): string | undefined {
  const headersObj = res.headers as unknown as { getSetCookie?: () => string[] };
  const rawList =
    typeof headersObj.getSetCookie === 'function' ? headersObj.getSetCookie() : [];
  if (rawList.length === 0) return undefined;
  const pairs = rawList
    .map((line) => line.split(';', 1)[0]?.trim() ?? '')
    .filter((pair) => pair.includes('=') && !CONTROL_CHARS_REGEX.test(pair));
  return pairs.length > 0 ? pairs.join('; ') : undefined;
}

const MAX_STREAM_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MiB chunks stay well below Vercel (4.5 MB) and Cloud Run (32 MB) limits

function clampByteRangeHeader(rawRange: string | undefined): {
  clampedRange: string;
  wasClamped: boolean;
  originalRange?: string;
} {
  const defaultRange = `bytes=0-${MAX_STREAM_CHUNK_BYTES - 1}`;
  if (!rawRange) {
    return { clampedRange: defaultRange, wasClamped: true };
  }
  const trimmed = rawRange.trim();
  // Suffix range: bytes=-N
  const suffixMatch = /^bytes=-(\d+)$/i.exec(trimmed);
  if (suffixMatch) {
    const suffixLen = Number.parseInt(suffixMatch[1], 10);
    if (Number.isFinite(suffixLen) && suffixLen > 0) {
      const capped = Math.min(suffixLen, MAX_STREAM_CHUNK_BYTES);
      return {
        clampedRange: `bytes=-${capped}`,
        wasClamped: capped !== suffixLen,
        originalRange: trimmed,
      };
    }
    return { clampedRange: defaultRange, wasClamped: true, originalRange: trimmed };
  }

  // Standard range: bytes=START- or bytes=START-END
  const rangeMatch = /^bytes=(\d+)-(\d*)$/i.exec(trimmed);
  if (!rangeMatch) {
    return { clampedRange: defaultRange, wasClamped: true };
  }

  const start = Number.parseInt(rangeMatch[1], 10);
  if (!Number.isFinite(start) || start < 0) {
    return { clampedRange: defaultRange, wasClamped: true };
  }

  const maxEnd = start + MAX_STREAM_CHUNK_BYTES - 1;
  if (!rangeMatch[2]) {
    return {
      clampedRange: `bytes=${start}-${maxEnd}`,
      wasClamped: true,
      originalRange: trimmed,
    };
  }

  const requestedEnd = Number.parseInt(rangeMatch[2], 10);
  if (!Number.isFinite(requestedEnd) || requestedEnd < start) {
    return {
      clampedRange: `bytes=${start}-${maxEnd}`,
      wasClamped: true,
      originalRange: trimmed,
    };
  }

  if (requestedEnd > maxEnd) {
    return {
      clampedRange: `bytes=${start}-${maxEnd}`,
      wasClamped: true,
      originalRange: trimmed,
    };
  }

  return {
    clampedRange: `bytes=${start}-${requestedEnd}`,
    wasClamped: false,
    originalRange: trimmed,
  };
}

function normalizePlayableVideoContentType(rawContentType: string): string {
  const base = rawContentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  if (
    !base ||
    base.includes('octet-stream') ||
    base === 'application/force-download' ||
    base === 'application/mp4' ||
    base === 'video/x-m4v' ||
    base === 'video/quicktime'
  ) {
    return 'video/mp4';
  }
  return base;
}

function isNonVideoMetadataResponse(res: globalThis.Response): boolean {
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  return (
    ct.startsWith('text/') ||
    ct.includes('application/xhtml') ||
    ct.includes('application/json') ||
    ct.includes('application/xml') ||
    ct.startsWith('image/')
  );
}

async function fetchDriveUpstreamVideo(params: {
  fileId: string;
  driveAccessToken?: string;
  rangeHeader?: string;
  signal: AbortSignal;
}): Promise<{
  upstreamRes: globalThis.Response | null;
  failureCode?: 'DRIVE_FILE_NOT_SHARED' | 'DRIVE_QUOTA_EXCEEDED';
  failureDetail?: string;
}> {
  const { fileId, driveAccessToken, rangeHeader, signal } = params;
  const cacheEntry = getDriveConfirmCache(fileId);
  let sawQuotaExceeded = false;

  // 1. If a drive.file OAuth access token is active in the ticket, try per-file Drive v3 media stream first
  if (driveAccessToken) {
    const apiUrl =
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}` +
      `?alt=media&supportsAllDrives=true`;
    const apiHeaders: Record<string, string> = {
      Authorization: `Bearer ${driveAccessToken}`,
    };
    if (rangeHeader) {
      apiHeaders.Range = rangeHeader;
    }

    try {
      const apiRes = await fetch(apiUrl, {
        method: 'GET',
        headers: apiHeaders,
        redirect: 'follow',
        signal,
      });
      if (
        (apiRes.ok || apiRes.status === 206 || apiRes.status === 416) &&
        !isNonVideoMetadataResponse(apiRes)
      ) {
        return { upstreamRes: apiRes };
      }
      if (apiRes.body) {
        await apiRes.body.cancel().catch(() => {});
      }
    } catch {
      // Fall through cleanly to public link streaming
    }
  }

  const buildDownloadUrl = (opts: {
    baseUrl?: string;
    confirmVal?: string;
    uuidVal?: string;
    atVal?: string;
  }): string => {
    const base = opts.baseUrl || 'https://drive.usercontent.google.com/download';
    const url = new URL(base);
    url.searchParams.set('id', fileId);
    url.searchParams.set('export', 'download');
    url.searchParams.set('confirm', opts.confirmVal || 't');
    if (opts.uuidVal) {
      url.searchParams.set('uuid', opts.uuidVal);
    }
    if (opts.atVal) {
      url.searchParams.set('at', opts.atVal);
    }
    return url.toString();
  };

  const makeHeaders = (cookie?: string, includeRange = true): Record<string, string> => {
    const h: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: '*/*',
    };
    if (includeRange && rangeHeader) {
      h.Range = rangeHeader;
    }
    if (cookie) {
      h.Cookie = cookie;
    }
    return h;
  };

  const tryConfirmFromHtmlResponse = async (
    htmlRes: globalThis.Response,
  ): Promise<globalThis.Response | null> => {
    const cookieHeader = extractSafeCookiePairs(htmlRes) ?? cacheEntry.cookieHeader;
    let htmlSnippet = '';
    try {
      const buf = await htmlRes.arrayBuffer();
      htmlSnippet = Buffer.from(buf.slice(0, 196608)).toString('utf8');
    } catch {
      htmlSnippet = '';
    }

    const parsed = extractDriveConfirmParamsFromHtml(htmlSnippet);
    if (parsed.isQuotaExceeded) {
      sawQuotaExceeded = true;
    }

    if (parsed.uuid || parsed.at || parsed.actionUrl) {
      cacheEntry.actionUrl = parsed.actionUrl ?? cacheEntry.actionUrl;
      cacheEntry.confirmParam = parsed.confirm ?? 't';
      cacheEntry.uuidParam = parsed.uuid ?? cacheEntry.uuidParam;
      cacheEntry.atParam = parsed.at ?? cacheEntry.atParam;
      if (cookieHeader) {
        cacheEntry.cookieHeader = cookieHeader;
      }

      const confirmedUrl = buildDownloadUrl({
        baseUrl: cacheEntry.actionUrl,
        confirmVal: cacheEntry.confirmParam,
        uuidVal: cacheEntry.uuidParam,
        atVal: cacheEntry.atParam,
      });
      const confirmedRes = await fetch(confirmedUrl, {
        method: 'GET',
        headers: makeHeaders(cookieHeader, true),
        redirect: 'follow',
        signal,
      });

      if ((confirmedRes.ok || confirmedRes.status === 206) && !isNonVideoMetadataResponse(confirmedRes)) {
        return confirmedRes;
      }
      if (confirmedRes.body) {
        await confirmedRes.body.cancel().catch(() => {});
      }
    }
    return null;
  };

  // 2. Try direct usercontent download (handles "Anyone with the link → Viewer" + cached virus-scan confirm params)
  try {
    const hadCachedParams = Boolean(
      cacheEntry.actionUrl || cacheEntry.uuidParam || cacheEntry.atParam || cacheEntry.cookieHeader,
    );
    const initialUrl = buildDownloadUrl({
      baseUrl: cacheEntry.actionUrl,
      confirmVal: cacheEntry.confirmParam ?? 't',
      uuidVal: cacheEntry.uuidParam,
      atVal: cacheEntry.atParam,
    });
    const firstRes = await fetch(initialUrl, {
      method: 'GET',
      headers: makeHeaders(cacheEntry.cookieHeader, true),
      redirect: 'follow',
      signal,
    });

    if (
      (firstRes.ok || firstRes.status === 206 || firstRes.status === 416) &&
      !isNonVideoMetadataResponse(firstRes)
    ) {
      return { upstreamRes: firstRes };
    }

    const firstType = (firstRes.headers.get('content-type') ?? '').toLowerCase();
    if (firstType.includes('text/html') || firstType.includes('application/xhtml')) {
      const confirmed = await tryConfirmFromHtmlResponse(firstRes);
      if (confirmed) return { upstreamRes: confirmed };
    } else {
      if (firstRes.body) {
        await firstRes.body.cancel().catch(() => {});
      }
      // If cached Drive confirm tokens expired (e.g., 400/403/410), clear cache and retry fresh once
      if (hadCachedParams && firstRes.status >= 400 && firstRes.status < 500) {
        cacheEntry.actionUrl = undefined;
        cacheEntry.confirmParam = undefined;
        cacheEntry.uuidParam = undefined;
        cacheEntry.atParam = undefined;
        cacheEntry.cookieHeader = undefined;
        const freshUrl = buildDownloadUrl({ confirmVal: 't' });
        const freshRes = await fetch(freshUrl, {
          method: 'GET',
          headers: makeHeaders(undefined, true),
          redirect: 'follow',
          signal,
        });
        if ((freshRes.ok || freshRes.status === 206) && !isNonVideoMetadataResponse(freshRes)) {
          return { upstreamRes: freshRes };
        }
        const freshType = (freshRes.headers.get('content-type') ?? '').toLowerCase();
        if (freshType.includes('text/html') || freshType.includes('application/xhtml')) {
          const confirmed = await tryConfirmFromHtmlResponse(freshRes);
          if (confirmed) return { upstreamRes: confirmed };
        } else if (freshRes.body) {
          await freshRes.body.cancel().catch(() => {});
        }
      }
    }
  } catch {
    // Fall through to uc endpoint
  }

  // 3. Fallback public Drive uc endpoint (also parses virus-scan confirmation form if HTML is returned)
  try {
    const ucUrl = `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`;
    const ucRes = await fetch(ucUrl, {
      method: 'GET',
      headers: makeHeaders(cacheEntry.cookieHeader, true),
      redirect: 'follow',
      signal,
    });
    if ((ucRes.ok || ucRes.status === 206) && !isNonVideoMetadataResponse(ucRes)) {
      return { upstreamRes: ucRes };
    }
    const ucType = (ucRes.headers.get('content-type') ?? '').toLowerCase();
    if (ucType.includes('text/html') || ucType.includes('application/xhtml')) {
      const confirmed = await tryConfirmFromHtmlResponse(ucRes);
      if (confirmed) return { upstreamRes: confirmed };
    } else if (ucRes.body) {
      await ucRes.body.cancel().catch(() => {});
    }
  } catch {
    // ignore fallback failure
  }

  if (sawQuotaExceeded) {
    return {
      upstreamRes: null,
      failureCode: 'DRIVE_QUOTA_EXCEEDED',
      failureDetail:
        'Google Drive temporarily rate-limited direct downloads for this video. Please retry shortly or re-share a fresh copy.',
    };
  }

  return {
    upstreamRes: null,
    failureCode: 'DRIVE_FILE_NOT_SHARED',
    failureDetail:
      'Direct non-forwardable video streaming is unavailable. Make sure this Google Drive file is shared as "Anyone with the link → Viewer".',
  };
}

async function handleVideoStreamProxy(req: Request, res: Response): Promise<void> {
  const fileId = String(req.params.fileId ?? '').trim();
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
  const isProbe = req.query.probe === '1';

  if (!DRIVE_FILE_ID_REGEX.test(fileId)) {
    res.status(400).json({ ok: false, code: 'INVALID_FILE_ID', error: 'Invalid file ID.' });
    return;
  }

  const payload = unsealVideoStreamTicket(ticket);
  if (!payload || payload.f !== fileId || Date.now() > payload.e) {
    res.status(401).json({
      ok: false,
      code: 'INVALID_STREAM_TOKEN',
      error: 'Video stream ticket is invalid or expired.',
    });
    return;
  }

  let rangeHeader: string | undefined;
  let fallbackUnclampedRange: string | undefined;
  if (isProbe) {
    rangeHeader = 'bytes=0-31';
  } else {
    const rawHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : undefined;
    const clamped = clampByteRangeHeader(rawHeader);
    rangeHeader = clamped.clampedRange;
    if (clamped.wasClamped && clamped.originalRange) {
      fallbackUnclampedRange = clamped.originalRange;
    }
  }

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    let result = await fetchDriveUpstreamVideo({
      fileId,
      driveAccessToken: payload.t,
      rangeHeader,
      signal: controller.signal,
    });

    // If a clamped range triggered an unexpected failure, retry once with the browser's original range
    if (!result.upstreamRes && fallbackUnclampedRange && !controller.signal.aborted) {
      result = await fetchDriveUpstreamVideo({
        fileId,
        driveAccessToken: payload.t,
        rangeHeader: fallbackUnclampedRange,
        signal: controller.signal,
      });
    }

    const { upstreamRes, failureCode, failureDetail } = result;

    if (!upstreamRes) {
      res.status(422).json({
        ok: false,
        playable: false,
        code: failureCode ?? 'DRIVE_FILE_NOT_SHARED',
        error:
          failureDetail ??
          'Direct video playback is unavailable for this Google Drive link.',
      });
      return;
    }

    if (upstreamRes.status === 416) {
      if (upstreamRes.body) {
        await upstreamRes.body.cancel().catch(() => {});
      }
      const errRange = upstreamRes.headers.get('content-range');
      if (errRange) {
        res.setHeader('Content-Range', errRange);
      }
      res.status(416).end();
      return;
    }

    const contentType = (upstreamRes.headers.get('content-type') ?? '').toLowerCase();
    const responseContentType = normalizePlayableVideoContentType(contentType);

    if (isProbe) {
      let looksLikeHtml = false;
      if (upstreamRes.status === 206 && upstreamRes.body) {
        try {
          const headBuf = Buffer.from(await upstreamRes.arrayBuffer());
          const headText = headBuf.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
          if (headText.startsWith('<!doctype') || headText.startsWith('<html')) {
            looksLikeHtml = true;
          }
        } catch {
          // ignore probe head read failure
        }
      } else if (upstreamRes.body) {
        await upstreamRes.body.cancel().catch(() => {});
      }
      if (looksLikeHtml) {
        res.status(422).json({
          ok: false,
          playable: false,
          code: 'DRIVE_FILE_NOT_SHARED',
          error:
            'Google Drive returned a web page instead of the video stream. Please verify the file is shared as "Anyone with the link → Viewer".',
        });
        return;
      }
      res.status(200).json({
        ok: true,
        playable: true,
        contentType: responseContentType,
        contentRange: upstreamRes.headers.get('content-range') || undefined,
      });
      return;
    }

    const status = upstreamRes.status === 206 ? 206 : 200;

    res.status(status);
    res.setHeader('Content-Type', responseContentType);
    res.setHeader('Accept-Ranges', upstreamRes.headers.get('accept-ranges') || 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const hasUpstreamEncoding = Boolean(upstreamRes.headers.get('content-encoding'));
    const contentLength = upstreamRes.headers.get('content-length');
    if (contentLength && !hasUpstreamEncoding) {
      res.setHeader('Content-Length', contentLength);
    }
    const contentRange = upstreamRes.headers.get('content-range');
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }

    if (req.method === 'HEAD' || !upstreamRes.body) {
      if (upstreamRes.body) {
        await upstreamRes.body.cancel().catch(() => {});
      }
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstreamRes.body as unknown as NodeWebReadableStream);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else if (!res.writableEnded) {
        res.end();
      }
    });
    res.on('close', () => {
      if (!nodeStream.destroyed) {
        nodeStream.destroy();
      }
    });
    nodeStream.pipe(res);
  } catch (err) {
    if (controller.signal.aborted) {
      return;
    }
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        playable: false,
        code: 'STREAM_PROXY_ERROR',
        error: err instanceof Error ? err.message : 'Unable to stream training video.',
      });
    }
  }
}

function getRazorpayCredentials(): { keyId: string; keySecret: string } | null {
  const keyId = (process.env.RAZORPAY_KEY_ID ?? '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET ?? '').trim();
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret };
}

async function handleRazorpayStatus(_req: Request, res: Response): Promise<void> {
  const creds = getRazorpayCredentials();
  res.status(200).json({
    ok: true,
    configured: Boolean(creds),
    keyId: creds ? creds.keyId : undefined,
  });
}

async function handleRazorpayCreateOrder(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateBearerRequest(
    req,
    res,
    'Sign-in is required to initiate a Razorpay payment.',
  );
  if (!authResult) return;

  const creds = getRazorpayCredentials();
  if (!creds) {
    res.status(503).json({
      ok: false,
      code: 'RAZORPAY_NOT_CONFIGURED',
      error:
        'Razorpay payment gateway is not configured on this server yet. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in server environment secrets.',
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const audienceId = cleanSingleLine(body.audienceId, 128, '');
  const audienceName = cleanSingleLine(body.audienceName, 100, 'Custom Training');
  const currencyRaw = cleanSingleLine(body.currency, 8, 'INR').toUpperCase();
  const currency = currencyRaw === 'USD' ? 'USD' : 'INR';
  const amount = Number(body.amount ?? 0);

  if (!audienceId || !/^[a-zA-Z0-9_-]{2,128}$/.test(audienceId)) {
    res.status(400).json({
      ok: false,
      code: 'VALIDATION_ERROR',
      error: 'Valid custom audience ID is required.',
    });
    return;
  }
  if (!Number.isFinite(amount) || amount < 1 || amount > 1_000_000) {
    res.status(400).json({
      ok: false,
      code: 'VALIDATION_ERROR',
      error: 'Payment amount must be between 1 and 1,000,000.',
    });
    return;
  }

  const amountSubunits = Math.round(amount * 100);
  const receipt = `racf_${audienceId.slice(0, 14)}_${Date.now().toString(36)}`.slice(0, 40);
  const basicAuth = Buffer.from(`${creds.keyId}:${creds.keySecret}`, 'utf8').toString('base64');

  try {
    const orderRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${basicAuth}`,
      },
      body: JSON.stringify({
        amount: amountSubunits,
        currency,
        receipt,
        notes: {
          audienceId,
          audienceName,
          userEmail: authResult.user.email,
          uid: authResult.user.uid,
        },
      }),
      signal: AbortSignal.timeout(12000),
    });

    const data = (await orderRes.json().catch(() => ({}))) as {
      id?: string;
      amount?: number;
      currency?: string;
      error?: { description?: string };
    };

    if (!orderRes.ok || !data.id) {
      res.status(502).json({
        ok: false,
        code: 'RAZORPAY_ORDER_FAILED',
        error:
          data.error?.description || `Razorpay order creation failed (HTTP ${orderRes.status}).`,
      });
      return;
    }

    res.status(200).json({
      ok: true,
      orderId: data.id,
      amountSubunits: data.amount ?? amountSubunits,
      amount,
      currency,
      keyId: creds.keyId,
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      code: 'RAZORPAY_UNREACHABLE',
      error: err instanceof Error ? err.message : 'Unable to reach Razorpay API.',
    });
  }
}

async function handleRazorpayVerify(req: Request, res: Response): Promise<void> {
  const authResult = await authenticateBearerRequest(
    req,
    res,
    'Sign-in is required to verify a Razorpay payment.',
  );
  if (!authResult) return;

  const creds = getRazorpayCredentials();
  if (!creds) {
    res.status(503).json({
      ok: false,
      code: 'RAZORPAY_NOT_CONFIGURED',
      error: 'Razorpay payment gateway is not configured on this server.',
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const orderId = cleanSingleLine(body.razorpay_order_id, 128, '');
  const paymentId = cleanSingleLine(body.razorpay_payment_id, 128, '');
  const signature = cleanSingleLine(body.razorpay_signature, 128, '').toLowerCase();

  if (!orderId || !paymentId || !/^[a-f0-9]{64}$/.test(signature)) {
    res.status(400).json({
      ok: false,
      code: 'VALIDATION_ERROR',
      error: 'Valid Razorpay order ID, payment ID, and signature are required.',
    });
    return;
  }

  const expectedSignature = crypto
    .createHmac('sha256', creds.keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex')
    .toLowerCase();

  const expectedBuf = Buffer.from(expectedSignature, 'hex');
  const providedBuf = Buffer.from(signature, 'hex');
  const verified =
    expectedBuf.length === providedBuf.length && crypto.timingSafeEqual(expectedBuf, providedBuf);

  if (!verified) {
    res.status(400).json({
      ok: false,
      verified: false,
      code: 'SIGNATURE_MISMATCH',
      error: 'Razorpay payment signature could not be verified.',
    });
    return;
  }

  res.status(200).json({
    ok: true,
    verified: true,
    orderId,
    paymentId,
    verificationSignature: expectedSignature,
    userEmail: authResult.user.email,
  });
}

export function createApiApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Restore original /api/* path when invoked via Vercel vercel.json rewrite (?__vercel_path=$1)
  app.use((req, _res, next) => {
    const rawVercelPath = req.query.__vercel_path;
    if (typeof rawVercelPath === 'string' && rawVercelPath.length > 0) {
      const normalizedSubPath = rawVercelPath.replace(/^\/+/, '');
      if (!normalizedSubPath.includes('..')) {
        const parsed = new URL(req.url, 'http://localhost');
        parsed.searchParams.delete('__vercel_path');
        const remainingQuery = parsed.searchParams.toString();
        req.url = `/api/${normalizedSubPath}${remainingQuery ? `?${remainingQuery}` : ''}`;
      }
    }
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      ok: true,
      service: 'racforge-training-portal-api',
      mailRelayConfigured: Boolean(
        (process.env.RACFORGE_MAIL_RELAY_URL ?? '').trim() &&
          (process.env.RACFORGE_MAIL_RELAY_SECRET ?? '').trim(),
      ),
      crmWebhookConfigured: Boolean((process.env.RACFORGE_CRM_WEBHOOK_URL ?? '').trim()),
      razorpayConfigured: Boolean(getRazorpayCredentials()),
    });
  });

  app.post('/api/mail/notify', (req, res) => {
    void handleMailNotify(req, res);
  });

  app.post('/api/mail/learner-event', (req, res) => {
    void handleLearnerMailEvent(req, res);
  });

  app.post('/api/mail/admin-alert', (req, res) => {
    void handleAdminAlertEmail(req, res);
  });

  app.post('/api/crm/sync-event', (req, res) => {
    void handleCrmSyncEvent(req, res);
  });

  app.post('/api/crm/ping', (req, res) => {
    void handleCrmWebhookPing(req, res);
  });

  app.get('/api/payments/razorpay/status', (req, res) => {
    void handleRazorpayStatus(req, res);
  });

  app.post('/api/payments/razorpay/create-order', (req, res) => {
    void handleRazorpayCreateOrder(req, res);
  });

  app.post('/api/payments/razorpay/verify', (req, res) => {
    void handleRazorpayVerify(req, res);
  });

  app.post('/api/video/stream-token', (req, res) => {
    void handleVideoStreamToken(req, res);
  });

  app.get('/api/video/stream/:fileId', (req, res) => {
    void handleVideoStreamProxy(req, res);
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  return app;
}
