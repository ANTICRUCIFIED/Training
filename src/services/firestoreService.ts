import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAILS,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  BLUEPRINT_LIMITS,
  type AccessRequestRecord,
  type AccessRequestStatus,
  type AdminUserRecord,
  type AudiencePaymentRecord,
  type AudiencePaymentStatus,
  type AuthAccessState,
  type BackupAction,
  type BackupCollectionName,
  type BackupScope,
  type BackupSnapshotRecord,
  type CertificateTrigger,
  type CompletionPopupTrigger,
  type ContractCountryType,
  type CrmAccessMode,
  type CustomAudienceCurrency,
  type CustomAudiencePaymentMode,
  type CustomAudienceRecord,
  type EngagementEvent,
  type LoginAccessRole,
  type LoginLogRecord,
  type LoginStatus,
  type OnboardingProfileInput,
  type OnboardingStage,
  type PdfResource,
  type PortalSettingsRecord,
  type ProctoringCameraStatus,
  type ProctoringEventType,
  type ProctoringLogRecord,
  type QuizQuestion,
  type SalesContractRecord,
  type SalesContractStatus,
  type SalesContractSubmissionInput,
  type Segment,
  type TeamAccessRecord,
  type TrackOrdersMap,
  type TrackSegment,
  type TrainingVideo,
  type UserProfileRecord,
  type UserVideoProgress,
} from '../types';
import { hashEmailSha256 } from '../utils/contractTerms';
import {
  formatStructuredPayoutSummary,
  isCountryIndia,
  isValidBankAccountNumber,
  isValidGbpProfileUrl,
  isValidIfscCode,
  isValidPayPalPaymentLink,
  normalizeIfscCode,
} from '../utils/payoutAndGbp';

function sanitizeForBackup(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[max_depth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') && value.length > 500) {
      return `[image_data_preserved_in_source_doc:${value.length}_chars]`;
    }
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForBackup(item, depth + 1));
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
    // Skip Firestore FieldValue sentinels (e.g. serverTimestamp)
    if (typeof obj._methodName === 'string') {
      return new Date().toISOString();
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      out[k] = sanitizeForBackup(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

function serializeBackupPayload(payload: unknown): string {
  try {
    const cleaned = sanitizeForBackup(payload);
    const json = JSON.stringify(cleaned);
    if (!json || json.length < 2) return '{}';
    if (json.length <= BLUEPRINT_LIMITS.BACKUP_PAYLOAD_MAX) {
      return json;
    }
    return JSON.stringify({
      truncated: true,
      originalLength: json.length,
      preview: json.slice(0, BLUEPRINT_LIMITS.BACKUP_PAYLOAD_MAX - 200),
    });
  } catch {
    return '{"error":"unserializable_payload"}';
  }
}

async function recordAutoBackup(params: {
  scope: BackupScope;
  collectionName: BackupCollectionName;
  documentId: string;
  action: BackupAction;
  summary: string;
  payload: unknown;
  actorUid?: string;
  actorEmail?: string;
}): Promise<void> {
  const currentUser = auth.currentUser;
  const uid = (params.actorUid || currentUser?.uid || '').trim().slice(0, 128);
  const email = normalizeEmail(params.actorEmail || currentUser?.email || '');
  if (!uid || !isValidEmail(email)) return;

  const snapshotId = makeSafeId('bkp');
  const documentId = params.documentId.trim().slice(0, 254) || 'record';
  const summary =
    params.summary.trim().slice(0, BLUEPRINT_LIMITS.BACKUP_SUMMARY_MAX) ||
    `${params.action} ${params.collectionName}/${documentId}`;

  try {
    await setDoc(doc(db, 'backupSnapshots', snapshotId), {
      scope: params.scope,
      collectionName: params.collectionName,
      documentId,
      action: params.action,
      actorUid: uid,
      actorEmail: email,
      summary,
      payloadJson: serializeBackupPayload(params.payload),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Auto-backup must never block primary learner or admin actions
    console.warn('Automatic cloud backup skipped:', err);
  }
}

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase().slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
}

export function isValidEmail(email: string): boolean {
  const norm = normalizeEmail(email);
  return (
    norm.length >= 5 &&
    norm.length <= BLUEPRINT_LIMITS.EMAIL_MAX &&
    BLUEPRINT_LIMITS.EMAIL_PATTERN.test(norm)
  );
}

export const LEGAL_POLICY_VERSION = '2026-11-19-racforge';

export function deriveAudiencesFromLegacy(segment: Segment): TrackSegment[] {
  if (segment === 'both') return ['operations', 'sales'];
  if (segment === 'operations') return ['operations'];
  if (segment === 'sales') return ['sales'];
  if (segment === 'custom') return ['custom'];
  return [];
}

export function deriveLegacySegment(
  audiences: TrackSegment[],
  customEmails: string[],
  customAudienceIds: string[] = [],
): Segment {
  const hasOps = audiences.includes('operations');
  const hasSales = audiences.includes('sales');
  const hasCustom = audiences.includes('custom') || customAudienceIds.length > 0;
  if (hasOps && hasSales) return 'both';
  if (hasOps) return 'operations';
  if (hasSales) return 'sales';
  if (hasCustom) return 'custom';
  if (customEmails.length > 0) return 'custom_list';
  return 'operations';
}

export function videoUsesCustomTrack(video: TrainingVideo): boolean {
  return video.audiences.includes('custom') || video.customEmails.length > 0;
}

export function videoBelongsToCustomAudience(
  video: TrainingVideo,
  audienceId: string,
): boolean {
  return Boolean(audienceId && Array.isArray(video.customAudienceIds) && video.customAudienceIds.includes(audienceId));
}

export function getVideoOrderForCustomAudience(
  video: TrainingVideo,
  audienceId: string,
): number {
  const specific = video.customAudienceOrders?.[audienceId];
  return typeof specific === 'number' && Number.isFinite(specific) ? specific : video.orderIndex;
}

export function sortTrainingVideosForCustomAudience(
  items: TrainingVideo[],
  audienceId: string,
): TrainingVideo[] {
  return [...items].sort((a, b) => {
    const aStageRank = a.onboardingStage === 'post_onboarding' ? 1 : 0;
    const bStageRank = b.onboardingStage === 'post_onboarding' ? 1 : 0;
    if (aStageRank !== bStageRank) return aStageRank - bStageRank;
    const aOrd = getVideoOrderForCustomAudience(a, audienceId);
    const bOrd = getVideoOrderForCustomAudience(b, audienceId);
    if (aOrd !== bOrd) return aOrd - bOrd;
    const aSec = a.createdAt?.seconds ?? 0;
    const bSec = b.createdAt?.seconds ?? 0;
    return aSec - bSec;
  });
}

export function videoBelongsToTrack(
  video: TrainingVideo,
  track: TrackSegment,
  userEmail?: string,
  isAdmin = false,
): boolean {
  if (track === 'operations') return video.audiences.includes('operations');
  if (track === 'sales') return video.audiences.includes('sales');
  if (video.audiences.includes('custom')) return true;
  if (video.customEmails.length > 0) {
    if (isAdmin) return true;
    const norm = userEmail ? normalizeEmail(userEmail) : '';
    return Boolean(norm && video.customEmails.includes(norm));
  }
  return false;
}

export function getVideoOrderForTrack(video: TrainingVideo, track: TrackSegment): number {
  const specific = video.trackOrders?.[track];
  return typeof specific === 'number' && Number.isFinite(specific) ? specific : video.orderIndex;
}

export function sortTrainingVideos(items: TrainingVideo[]): TrainingVideo[] {
  return [...items].sort((a, b) => {
    const aStageRank = a.onboardingStage === 'post_onboarding' ? 1 : 0;
    const bStageRank = b.onboardingStage === 'post_onboarding' ? 1 : 0;
    if (aStageRank !== bStageRank) return aStageRank - bStageRank;
    if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex;
    const aSec = a.createdAt?.seconds ?? 0;
    const bSec = b.createdAt?.seconds ?? 0;
    return aSec - bSec;
  });
}

export function sortTrainingVideosForTrack(
  items: TrainingVideo[],
  track: TrackSegment,
): TrainingVideo[] {
  return [...items].sort((a, b) => {
    const aStageRank = a.onboardingStage === 'post_onboarding' ? 1 : 0;
    const bStageRank = b.onboardingStage === 'post_onboarding' ? 1 : 0;
    if (aStageRank !== bStageRank) return aStageRank - bStageRank;
    const aOrd = getVideoOrderForTrack(a, track);
    const bOrd = getVideoOrderForTrack(b, track);
    if (aOrd !== bOrd) return aOrd - bOrd;
    const aSec = a.createdAt?.seconds ?? 0;
    const bSec = b.createdAt?.seconds ?? 0;
    return aSec - bSec;
  });
}

export interface OrderClash {
  track: TrackSegment;
  customAudienceId?: string;
  trackLabel: string;
  orderNumber: number;
  existingVideoId: string;
  existingVideoTitle: string;
}

export function findOrderClashes(
  existingVideos: TrainingVideo[],
  candidate: {
    onboardingStage: OnboardingStage;
    audiences: TrackSegment[];
    customEmails: string[];
    trackOrders: TrackOrdersMap;
    customAudienceIds?: string[];
    customAudienceOrders?: Record<string, number>;
  },
  excludeVideoId?: string | null,
  customAudiencesList: CustomAudienceRecord[] = [],
): OrderClash[] {
  const clashes: OrderClash[] = [];
  const activeTracks: Array<{ track: TrackSegment; label: string }> = [];

  if (candidate.audiences.includes('operations')) {
    activeTracks.push({ track: 'operations', label: 'Operations Window' });
  }
  if (candidate.audiences.includes('sales')) {
    activeTracks.push({ track: 'sales', label: 'Sales Window' });
  }
  if (candidate.audiences.includes('custom') || candidate.customEmails.length > 0) {
    activeTracks.push({ track: 'custom', label: 'Custom Audience Window' });
  }

  for (const { track, label } of activeTracks) {
    const targetOrder = candidate.trackOrders[track];
    if (typeof targetOrder !== 'number' || !Number.isFinite(targetOrder)) continue;

    for (const v of existingVideos) {
      if (excludeVideoId && v.id === excludeVideoId) continue;
      if (v.onboardingStage !== candidate.onboardingStage) continue;

      const inSameTrack =
        track === 'custom' ? videoUsesCustomTrack(v) : v.audiences.includes(track);
      if (!inSameTrack) continue;

      if (getVideoOrderForTrack(v, track) === targetOrder) {
        clashes.push({
          track,
          trackLabel: label,
          orderNumber: targetOrder,
          existingVideoId: v.id,
          existingVideoTitle: v.title,
        });
      }
    }
  }

  // Also check Named Custom Audiences
  const candidateAudienceIds = candidate.customAudienceIds ?? [];
  const candidateAudienceOrders = candidate.customAudienceOrders ?? {};
  for (const audienceId of candidateAudienceIds) {
    const targetOrder = candidateAudienceOrders[audienceId];
    if (typeof targetOrder !== 'number' || !Number.isFinite(targetOrder)) continue;
    const audienceObj = customAudiencesList.find((a) => a.id === audienceId);
    const label = audienceObj ? audienceObj.name : `Custom Audience (${audienceId})`;

    for (const v of existingVideos) {
      if (excludeVideoId && v.id === excludeVideoId) continue;
      if (v.onboardingStage !== candidate.onboardingStage) continue;
      if (!videoBelongsToCustomAudience(v, audienceId)) continue;
      if (getVideoOrderForCustomAudience(v, audienceId) === targetOrder) {
        clashes.push({
          track: 'custom',
          customAudienceId: audienceId,
          trackLabel: label,
          orderNumber: targetOrder,
          existingVideoId: v.id,
          existingVideoTitle: v.title,
        });
      }
    }
  }

  return clashes;
}

function mapVideoDoc(d: QueryDocumentSnapshot): TrainingVideo {
  const data = d.data();
  const stage: OnboardingStage =
    data.onboardingStage === 'post_onboarding' ? 'post_onboarding' : 'pre_onboarding';
  const segment = (data.segment as Segment) ?? 'operations';
  const rawOrder = Number(data.orderIndex ?? 0);

  const rawAudiences: TrackSegment[] = Array.isArray(data.audiences)
    ? (data.audiences.filter(
        (a: unknown): a is TrackSegment => a === 'operations' || a === 'sales' || a === 'custom',
      ) as TrackSegment[])
    : deriveAudiencesFromLegacy(segment);

  const customEmails = Array.isArray(data.customEmails)
    ? data.customEmails.map((e: unknown) => normalizeEmail(String(e))).filter(Boolean)
    : [];

  const customAudienceIds = Array.isArray(data.customAudienceIds)
    ? data.customAudienceIds
        .map((id: unknown) => String(id ?? '').trim())
        .filter((id: string) => id.length > 0 && BLUEPRINT_LIMITS.ID_PATTERN.test(id))
    : [];

  const rawCustomAudienceOrders =
    data.customAudienceOrders && typeof data.customAudienceOrders === 'object'
      ? (data.customAudienceOrders as Record<string, unknown>)
      : {};
  const customAudienceOrders: Record<string, number> = {};
  for (const audId of customAudienceIds) {
    const val = rawCustomAudienceOrders[audId];
    if (typeof val === 'number' && Number.isFinite(val)) {
      customAudienceOrders[audId] = Number(val);
    } else {
      customAudienceOrders[audId] = rawOrder;
    }
  }

  const rawTrackOrders =
    data.trackOrders && typeof data.trackOrders === 'object'
      ? (data.trackOrders as Record<string, unknown>)
      : {};
  const trackOrders: TrackOrdersMap = {};
  for (const t of ['operations', 'sales', 'custom'] as const) {
    if (typeof rawTrackOrders[t] === 'number' && Number.isFinite(rawTrackOrders[t])) {
      trackOrders[t] = Number(rawTrackOrders[t]);
    } else if (rawAudiences.includes(t) || (t === 'custom' && customEmails.length > 0)) {
      trackOrders[t] = rawOrder;
    }
  }

  const pdfResources: PdfResource[] = Array.isArray(data.pdfResources)
    ? data.pdfResources
        .filter((item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          title: String(item.title ?? '').trim(),
          url: String(item.url ?? '').trim(),
        }))
        .filter((p) => p.title.length > 0 && p.url.startsWith('https://'))
    : [];

  const rawTrigger = String(data.completionPopupTrigger ?? 'after_quiz_pass');
  const completionPopupTrigger: CompletionPopupTrigger =
    rawTrigger === 'after_video_watch' || rawTrigger === 'both' ? rawTrigger : 'after_quiz_pass';

  const rawCertTrigger = String(data.certificateTrigger ?? 'none');
  const certificateTrigger: CertificateTrigger =
    rawCertTrigger === 'preliminary' || rawCertTrigger === 'course_completion'
      ? rawCertTrigger
      : 'none';

  return {
    id: d.id,
    title: String(data.title ?? ''),
    description: String(data.description ?? ''),
    driveUrl: String(data.driveUrl ?? ''),
    driveFileId: String(data.driveFileId ?? ''),
    segment,
    audiences: rawAudiences,
    customAudienceIds,
    customAudienceOrders,
    trackOrders,
    onboardingStage: stage,
    customEmails,
    pdfResources,
    completionPopupTitle: String(data.completionPopupTitle ?? ''),
    completionPopupText: String(data.completionPopupText ?? ''),
    completionPopupTrigger,
    certificateTrigger,
    certificateCourseTitle: String(data.certificateCourseTitle ?? ''),
    orderIndex: rawOrder,
    passingScore: Number(data.passingScore ?? 70),
    questions: Array.isArray(data.questions) ? (data.questions as QuizQuestion[]) : [],
    createdBy: String(data.createdBy ?? ''),
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

function mapUserProfileData(
  id: string,
  data: Record<string, unknown>,
): UserProfileRecord {
  return {
    uid: String(data.uid ?? id),
    email: normalizeEmail(String(data.email ?? '')),
    displayName: String(data.displayName ?? ''),
    photoURL: String(data.photoURL ?? ''),
    legalName: String(data.legalName ?? ''),
    phone: String(data.phone ?? ''),
    country: String(data.country ?? ''),
    address: String(data.address ?? ''),
    nationalIdNumber: String(data.nationalIdNumber ?? ''),
    nationalIdDocumentDataUrl: String(data.nationalIdDocumentDataUrl ?? ''),
    contactEmail: normalizeEmail(String(data.contactEmail ?? data.email ?? '')),
    referenceEmail: data.referenceEmail ? normalizeEmail(String(data.referenceEmail)) : '',
    bankAccountNumber: String(data.bankAccountNumber ?? ''),
    bankIfscCode: String(data.bankIfscCode ?? ''),
    paypalPaymentLink: String(data.paypalPaymentLink ?? ''),
    preferredPaymentMethod: String(data.preferredPaymentMethod ?? ''),
    onboardingProfileCompletedAt:
      (data.onboardingProfileCompletedAt as UserProfileRecord['onboardingProfileCompletedAt']) ??
      null,
    acceptedLegalAt:
      (data.acceptedLegalAt as UserProfileRecord['acceptedLegalAt']) ?? null,
    acceptedLegalVersion: String(data.acceptedLegalVersion ?? ''),
    createdAt: (data.createdAt as UserProfileRecord['createdAt']) ?? null,
    updatedAt: (data.updatedAt as UserProfileRecord['updatedAt']) ?? null,
  };
}

export async function syncSignedInUserProfile(
  user: User,
  recordAcceptanceNow = false,
): Promise<{
  hasAcceptedLegal: boolean;
  hasCompletedOnboardingProfile: boolean;
  profile: UserProfileRecord | null;
}> {
  if (!user.email) {
    return {
      hasAcceptedLegal: false,
      hasCompletedOnboardingProfile: false,
      profile: null,
    };
  }
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const safeName = (user.displayName ?? '').trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const safePhoto = (user.photoURL ?? '').trim().slice(0, 500);
  const email = normalizeEmail(user.email);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const rawData = snap.data() as Record<string, unknown>;
      const profile = mapUserProfileData(snap.id, rawData);
      const alreadyAccepted = Boolean(
        profile.acceptedLegalAt && profile.acceptedLegalVersion === LEGAL_POLICY_VERSION,
      );
      const hasCompletedOnboardingProfile = Boolean(
        profile.onboardingProfileCompletedAt &&
          profile.legalName.trim().length >= 2 &&
          profile.phone.trim().length >= 6 &&
          profile.country.trim().length >= 2 &&
          profile.address.trim().length >= 8 &&
          profile.nationalIdNumber.trim().length >= 4 &&
          isValidEmail(profile.contactEmail || profile.email),
      );
      const updatePayload: Record<string, unknown> = {
        displayName: safeName,
        photoURL: safePhoto,
        updatedAt: serverTimestamp(),
      };
      if (!alreadyAccepted && recordAcceptanceNow) {
        updatePayload.acceptedLegalAt = serverTimestamp();
        updatePayload.acceptedLegalVersion = LEGAL_POLICY_VERSION;
      }
      await updateDoc(ref, updatePayload);
      if (!alreadyAccepted && recordAcceptanceNow) {
        void recordAutoBackup({
          scope: 'learner',
          collectionName: 'users',
          documentId: user.uid,
          action: 'update',
          summary: `Accepted Terms & Privacy (${LEGAL_POLICY_VERSION}) — ${email}`,
          payload: {
            uid: user.uid,
            email,
            displayName: safeName,
            acceptedLegalVersion: LEGAL_POLICY_VERSION,
            acceptedAtIso: new Date().toISOString(),
          },
          actorUid: user.uid,
          actorEmail: email,
        });
      }
      return {
        hasAcceptedLegal: alreadyAccepted || recordAcceptanceNow,
        hasCompletedOnboardingProfile,
        profile: {
          ...profile,
          displayName: safeName,
          photoURL: safePhoto,
        },
      };
    } else {
      const createPayload: Record<string, unknown> = {
        uid: user.uid,
        email,
        displayName: safeName,
        photoURL: safePhoto,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (recordAcceptanceNow) {
        createPayload.acceptedLegalAt = serverTimestamp();
        createPayload.acceptedLegalVersion = LEGAL_POLICY_VERSION;
      }
      await setDoc(ref, createPayload);
      void recordAutoBackup({
        scope: 'learner',
        collectionName: 'users',
        documentId: user.uid,
        action: 'create',
        summary: recordAcceptanceNow
          ? `New account created & accepted Terms/Privacy — ${email}`
          : `New user profile initialized — ${email}`,
        payload: {
          uid: user.uid,
          email,
          displayName: safeName,
          acceptedLegal: recordAcceptanceNow,
          acceptedLegalVersion: recordAcceptanceNow ? LEGAL_POLICY_VERSION : '',
        },
        actorUid: user.uid,
        actorEmail: email,
      });
      return {
        hasAcceptedLegal: recordAcceptanceNow,
        hasCompletedOnboardingProfile: false,
        profile: {
          uid: user.uid,
          email,
          displayName: safeName,
          photoURL: safePhoto,
          legalName: '',
          phone: '',
          country: '',
          address: '',
          nationalIdNumber: '',
          nationalIdDocumentDataUrl: '',
          contactEmail: email,
          referenceEmail: '',
          bankAccountNumber: '',
          bankIfscCode: '',
          paypalPaymentLink: '',
          preferredPaymentMethod: '',
          onboardingProfileCompletedAt: null,
          acceptedLegalAt: null,
          acceptedLegalVersion: recordAcceptanceNow ? LEGAL_POLICY_VERSION : '',
          createdAt: null,
          updatedAt: null,
        },
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveOnboardingProfile(
  user: User,
  input: OnboardingProfileInput,
): Promise<UserProfileRecord> {
  if (!user.email) {
    throw new Error('Verified Google account email is required.');
  }
  const legalName = input.legalName.trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const phone = input.phone.trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_PHONE_MAX);
  const country = input.country.trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_COUNTRY_MAX);
  const address = input.address.trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_ADDRESS_MAX);
  const nationalIdNumber = input.nationalIdNumber
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CONTRACT_NATIONAL_ID_MAX);
  const nationalIdDocumentDataUrl = (input.nationalIdDocumentDataUrl ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CONTRACT_IMAGE_DATA_URL_MAX);
  const contactEmail = normalizeEmail(input.contactEmail);
  const rawReferenceEmail = (input.referenceEmail ?? '').trim();
  const referenceEmail = rawReferenceEmail ? normalizeEmail(rawReferenceEmail) : '';

  const india = isCountryIndia(country);
  let bankAccountNumber = (input.bankAccountNumber ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.BANK_ACCOUNT_MAX);
  let bankIfscCode = normalizeIfscCode(input.bankIfscCode ?? '').slice(
    0,
    BLUEPRINT_LIMITS.BANK_IFSC_MAX,
  );
  let paypalPaymentLink = (input.paypalPaymentLink ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.PAYPAL_LINK_MAX);

  if (legalName.length < 2) {
    throw new Error('Please enter your full name as per your National ID proof.');
  }
  if (phone.length < 6) {
    throw new Error('Please enter a valid phone number including country code.');
  }
  if (country.length < 2) {
    throw new Error('Please select or enter your country.');
  }
  if (nationalIdNumber.length < 4) {
    throw new Error('Please enter your National ID Number (as per government ID proof).');
  }
  if (
    nationalIdDocumentDataUrl.length < 30 ||
    !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(nationalIdDocumentDataUrl)
  ) {
    throw new Error('Please upload a clear photo/scan of your National ID proof (mandatory).');
  }
  if (address.length < 8) {
    throw new Error('Please enter your complete address as per your National ID proof.');
  }
  if (!isValidEmail(contactEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (referenceEmail && !isValidEmail(referenceEmail)) {
    throw new Error('Please enter a valid Reference Email ID, or leave it blank.');
  }

  // Payout details are optional on first login (can be skipped until contract signing),
  // but if partially entered, enforce valid complete format for the selected country.
  if (india) {
    paypalPaymentLink = '';
    if (bankAccountNumber || bankIfscCode) {
      if (!isValidBankAccountNumber(bankAccountNumber)) {
        throw new Error(
          'Please enter a valid Indian Bank Account Number (6–34 digits), or leave both Bank fields blank to skip until contract signing.',
        );
      }
      if (!isValidIfscCode(bankIfscCode)) {
        throw new Error(
          'Please enter a valid 11-character Indian IFSC Code (e.g. HDFC0001234), or leave both Bank fields blank to skip until contract signing.',
        );
      }
    }
  } else {
    bankAccountNumber = '';
    bankIfscCode = '';
    if (paypalPaymentLink && !isValidPayPalPaymentLink(paypalPaymentLink)) {
      throw new Error(
        'Please enter a valid PayPal payment link starting with https://paypal.me/ or https://www.paypal.com/, or leave it blank to skip until contract signing.',
      );
    }
  }

  const structuredSummary = formatStructuredPayoutSummary({
    countryType: india ? 'india' : 'international',
    bankAccountNumber,
    bankIfscCode,
    paypalPaymentLink,
  });
  const preferredPaymentMethod = (
    structuredSummary ||
    (input.preferredPaymentMethod ?? '').trim()
  ).slice(0, BLUEPRINT_LIMITS.CONTRACT_PAYMENT_MAX);

  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    await updateDoc(ref, {
      legalName,
      phone,
      country,
      address,
      nationalIdNumber,
      nationalIdDocumentDataUrl,
      contactEmail,
      referenceEmail,
      bankAccountNumber,
      bankIfscCode,
      paypalPaymentLink,
      preferredPaymentMethod,
      onboardingProfileCompletedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'learner',
      collectionName: 'users',
      documentId: user.uid,
      action: 'update',
      summary: `Saved onboarding legal/agreement details — ${legalName} (${country})`,
      payload: {
        uid: user.uid,
        email: normalizeEmail(user.email),
        legalName,
        phone,
        country,
        address,
        nationalIdNumber,
        hasNationalIdDocument: nationalIdDocumentDataUrl.length >= 30,
        contactEmail,
        referenceEmail,
        bankAccountNumber,
        bankIfscCode,
        paypalPaymentLink,
        preferredPaymentMethod,
        onboardingProfileCompletedAtIso: new Date().toISOString(),
      },
      actorUid: user.uid,
      actorEmail: user.email,
    });
    const updatedSnap = await getDoc(ref);
    if (updatedSnap.exists()) {
      return mapUserProfileData(updatedSnap.id, updatedSnap.data() as Record<string, unknown>);
    }
    return {
      uid: user.uid,
      email: normalizeEmail(user.email),
      displayName: (user.displayName ?? '').trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX),
      photoURL: (user.photoURL ?? '').trim().slice(0, 500),
      legalName,
      phone,
      country,
      address,
      nationalIdNumber,
      nationalIdDocumentDataUrl,
      contactEmail,
      referenceEmail,
      bankAccountNumber,
      bankIfscCode,
      paypalPaymentLink,
      preferredPaymentMethod,
      onboardingProfileCompletedAt: null,
      acceptedLegalAt: null,
      acceptedLegalVersion: LEGAL_POLICY_VERSION,
      createdAt: null,
      updatedAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeAllUserProfiles(
  onData: (profiles: UserProfileRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'users'), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const rows = snapshot.docs.map((d) =>
        mapUserProfileData(d.id, d.data() as Record<string, unknown>),
      );
      rows.sort((a, b) => {
        const aSec = a.onboardingProfileCompletedAt?.seconds ?? a.createdAt?.seconds ?? 0;
        const bSec = b.onboardingProfileCompletedAt?.seconds ?? b.createdAt?.seconds ?? 0;
        return bSec - aSec;
      });
      onData(rows);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'users');
    },
  );
}

export async function recordLegalAcceptance(user: User): Promise<void> {
  if (!user.email) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    await updateDoc(ref, {
      acceptedLegalAt: serverTimestamp(),
      acceptedLegalVersion: LEGAL_POLICY_VERSION,
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'learner',
      collectionName: 'users',
      documentId: user.uid,
      action: 'update',
      summary: `Confirmed Terms & Privacy Policy (${LEGAL_POLICY_VERSION}) — ${normalizeEmail(user.email)}`,
      payload: {
        uid: user.uid,
        email: normalizeEmail(user.email),
        acceptedLegalVersion: LEGAL_POLICY_VERSION,
        acceptedAtIso: new Date().toISOString(),
      },
      actorUid: user.uid,
      actorEmail: user.email,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resolveUserAccess(user: User): Promise<AuthAccessState> {
  if (!user.email || !user.emailVerified) {
    return {
      isAdmin: false,
      isBootstrapAdmin: false,
      operationsAccess: false,
      salesAccess: false,
      customAccess: false,
      customAudienceIds: [],
      hasDirectCustomVideos: false,
      hasSalesContractInvite: false,
    };
  }
  const email = normalizeEmail(user.email);
  const isBootstrapAdmin = (BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(email);
  let isAdmin = isBootstrapAdmin;

  if (!isAdmin) {
    const adminPath = `admins/${email}`;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', email));
      isAdmin = adminSnap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, adminPath);
    }
  }

  let operationsAccess = false;
  let salesAccess = false;
  let customAccess = false;
  let customAudienceIds: string[] = [];
  const accessPath = `teamAccess/${email}`;
  try {
    const accessSnap = await getDoc(doc(db, 'teamAccess', email));
    if (accessSnap.exists()) {
      const data = accessSnap.data() as Partial<TeamAccessRecord>;
      operationsAccess = Boolean(data.operationsAccess);
      salesAccess = Boolean(data.salesAccess);
      customAccess = Boolean(data.customAccess);
      customAudienceIds = Array.isArray(data.customAudienceIds)
        ? data.customAudienceIds
            .map((id) => String(id ?? '').trim())
            .filter((id) => id.length > 0 && BLUEPRINT_LIMITS.ID_PATTERN.test(id))
        : [];
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, accessPath);
  }

  // Also check if the user has been directly assigned to any specific custom audience videos
  let hasDirectCustomVideos = false;
  if (!isAdmin) {
    try {
      const directSnap = await getDocs(
        query(collection(db, 'videos'), where('customEmails', 'array-contains', email), limit(1)),
      );
      if (!directSnap.empty) {
        hasDirectCustomVideos = true;
      }
    } catch (error) {
      console.warn('Direct custom video lookup skipped:', error);
    }
  }

  // Check if the user has been invited to sign a Sales Contractor Agreement
  let hasSalesContractInvite = false;
  if (!isAdmin) {
    try {
      const contractSnap = await getDoc(doc(db, 'salesContracts', email));
      if (contractSnap.exists()) {
        hasSalesContractInvite = true;
      }
    } catch (error) {
      console.warn('Sales contract lookup skipped:', error);
    }
  }

  return {
    isAdmin,
    isBootstrapAdmin,
    operationsAccess,
    salesAccess,
    customAccess,
    customAudienceIds,
    hasDirectCustomVideos,
    hasSalesContractInvite,
  };
}

export function subscribeTrainingVideos(
  access: AuthAccessState,
  userEmail: string,
  onData: (videos: TrainingVideo[]) => void,
): Unsubscribe {
  const colRef = collection(db, 'videos');

  if (access.isAdmin) {
    return onSnapshot(
      query(colRef, limit(500)),
      (snapshot) => {
        onData(sortTrainingVideos(snapshot.docs.map(mapVideoDoc)));
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'videos');
      },
    );
  }

  const allowedSegments: Segment[] = [];
  const allowedAudiences: TrackSegment[] = [];
  if (access.operationsAccess) {
    allowedSegments.push('operations');
    allowedAudiences.push('operations');
  }
  if (access.salesAccess) {
    allowedSegments.push('sales');
    allowedAudiences.push('sales');
  }
  if (access.operationsAccess || access.salesAccess) allowedSegments.push('both');
  if (access.customAccess) {
    allowedSegments.push('custom');
    allowedAudiences.push('custom');
  }

  const normEmail = normalizeEmail(userEmail);
  const buckets = new Map<string, TrainingVideo[]>();

  const emitMerged = () => {
    const map = new Map<string, TrainingVideo>();
    buckets.forEach((list) => {
      list.forEach((v) => map.set(v.id, v));
    });
    onData(sortTrainingVideos(Array.from(map.values())));
  };

  const unsubs: Unsubscribe[] = [];

  // 1. Legacy segment query for backward compatibility
  if (allowedSegments.length > 0) {
    const segQuery = query(colRef, where('segment', 'in', allowedSegments), limit(250));
    unsubs.push(
      onSnapshot(
        segQuery,
        (snapshot) => {
          buckets.set('legacy_segments', snapshot.docs.map(mapVideoDoc));
          emitMerged();
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'videos');
        },
      ),
    );
  }

  // 2. Per-track multi-audience queries (single-field array-contains, 100% statically provable)
  for (const track of allowedAudiences) {
    const audQuery = query(colRef, where('audiences', 'array-contains', track), limit(250));
    unsubs.push(
      onSnapshot(
        audQuery,
        (snapshot) => {
          buckets.set(`audience_${track}`, snapshot.docs.map(mapVideoDoc));
          emitMerged();
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'videos');
        },
      ),
    );
  }

  // 3. Named custom audiences (chunked by 10 for Firestore array-contains-any limit)
  const customAudienceIds = access.customAudienceIds ?? [];
  for (let i = 0; i < customAudienceIds.length; i += 10) {
    const chunk = customAudienceIds.slice(i, i + 10);
    if (chunk.length === 0) continue;
    const namedAudQuery = query(
      colRef,
      where('customAudienceIds', 'array-contains-any', chunk),
      limit(250),
    );
    unsubs.push(
      onSnapshot(
        namedAudQuery,
        (snapshot) => {
          buckets.set(`custom_aud_${i}`, snapshot.docs.map(mapVideoDoc));
          emitMerged();
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'videos');
        },
      ),
    );
  }

  // 4. Direct email-targeted custom videos
  if (normEmail) {
    const directQuery = query(colRef, where('customEmails', 'array-contains', normEmail), limit(250));
    unsubs.push(
      onSnapshot(
        directQuery,
        (snapshot) => {
          buckets.set('direct_custom', snapshot.docs.map(mapVideoDoc));
          emitMerged();
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, 'videos');
        },
      ),
    );
  }

  if (unsubs.length === 0) {
    onData([]);
    return () => {};
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

function mapProgressDoc(d: QueryDocumentSnapshot): UserVideoProgress {
  const data = d.data();
  const passed = Boolean(data.passed);
  const rawWatchedPercent = Number(data.watchedPercent ?? (passed ? 100 : 0));
  const watchedPercent = Number.isFinite(rawWatchedPercent)
    ? Math.max(0, Math.min(100, Math.round(rawWatchedPercent)))
    : passed
      ? 100
      : 0;
  const rawCompletedTrack = String(data.completedTrack ?? '');
  const completedTrack: TrackSegment | '' =
    rawCompletedTrack === 'sales' ||
    rawCompletedTrack === 'operations' ||
    rawCompletedTrack === 'custom'
      ? rawCompletedTrack
      : '';

  return {
    id: d.id,
    uid: String(data.uid ?? ''),
    userEmail: String(data.userEmail ?? ''),
    userName: String(data.userName ?? ''),
    videoId: String(data.videoId ?? ''),
    segment: (data.segment as Segment) ?? 'operations',
    viewCount: Number(data.viewCount ?? 0),
    watchSeconds: Number(data.watchSeconds ?? 0),
    watchedPercent,
    maxWatchedSeconds: Number(data.maxWatchedSeconds ?? 0),
    lastPlaybackSeconds: Number(data.lastPlaybackSeconds ?? 0),
    videoDurationSeconds: Number(data.videoDurationSeconds ?? 0),
    videoFullyWatched: Boolean(data.videoFullyWatched) || watchedPercent >= 100 || passed,
    attempts: Number(data.attempts ?? 0),
    bestScore: Number(data.bestScore ?? 0),
    lastScore: Number(data.lastScore ?? 0),
    passed,
    completedAt: data.completedAt ?? null,
    completedTrack,
    completedAudienceId: String(data.completedAudienceId ?? ''),
    lastAccessedAt: data.lastAccessedAt ?? null,
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

export function subscribeUserProgress(
  uid: string,
  onData: (progressMap: Record<string, UserVideoProgress>) => void,
): Unsubscribe {
  const q = query(collection(db, 'progress'), where('uid', '==', uid), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const map: Record<string, UserVideoProgress> = {};
      snapshot.docs.forEach((d) => {
        const rec = mapProgressDoc(d);
        map[rec.videoId] = rec;
      });
      onData(map);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'progress');
    },
  );
}

export function subscribeTeamAccessList(
  onData: (records: TeamAccessRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'teamAccess'), limit(1000));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: TeamAccessRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          email: String(data.email ?? d.id),
          displayName: data.displayName ? String(data.displayName) : '',
          operationsAccess: Boolean(data.operationsAccess),
          salesAccess: Boolean(data.salesAccess),
          customAccess: Boolean(data.customAccess),
          customAudienceIds: Array.isArray(data.customAudienceIds)
            ? data.customAudienceIds.map((id: unknown) => String(id ?? '').trim()).filter(Boolean)
            : [],
          updatedBy: String(data.updatedBy ?? ''),
          createdAt: data.createdAt ?? null,
          updatedAt: data.updatedAt ?? null,
        };
      });
      list.sort((a, b) => a.email.localeCompare(b.email));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'teamAccess');
    },
  );
}

export function subscribeAdminsList(
  onData: (records: AdminUserRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'admins'), limit(200));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: AdminUserRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          email: String(data.email ?? d.id),
          addedBy: String(data.addedBy ?? ''),
          createdAt: data.createdAt ?? null,
        };
      });
      list.sort((a, b) => a.email.localeCompare(b.email));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'admins');
    },
  );
}

export function subscribeAllProgress(
  onData: (records: UserVideoProgress[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'progress'), limit(2000));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: UserVideoProgress[] = snapshot.docs.map(mapProgressDoc);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'progress');
    },
  );
}

export function subscribeEngagementEvents(
  onData: (events: EngagementEvent[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'engagementEvents'), orderBy('createdAt', 'desc'), limit(1000));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: EngagementEvent[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          uid: String(data.uid ?? ''),
          userEmail: String(data.userEmail ?? ''),
          videoId: String(data.videoId ?? ''),
          videoTitle: String(data.videoTitle ?? ''),
          segment: (data.segment as Segment) ?? 'operations',
          eventType: data.eventType,
          score: Number(data.score ?? 0),
          watchSecondsDelta: Number(data.watchSecondsDelta ?? 0),
          createdAt: data.createdAt ?? null,
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'engagementEvents');
    },
  );
}

export async function grantTeamAccessEmails(
  rawEmails: string[],
  team: TrackSegment,
  adminUid: string,
): Promise<{ added: string[]; invalid: string[] }> {
  const added: string[] = [];
  const invalid: string[] = [];

  const fieldName =
    team === 'operations'
      ? 'operationsAccess'
      : team === 'sales'
        ? 'salesAccess'
        : 'customAccess';

  for (const raw of rawEmails) {
    const email = normalizeEmail(raw);
    if (!email) continue;
    if (!isValidEmail(email)) {
      invalid.push(raw.trim());
      continue;
    }

    const path = `teamAccess/${email}`;
    const ref = doc(db, 'teamAccess', email);
    try {
      const snap = await getDoc(ref);
      const existed = snap.exists();
      const prevData = existed ? (snap.data() as Partial<TeamAccessRecord>) : {};
      const nextOps = team === 'operations' ? true : Boolean(prevData.operationsAccess);
      const nextSales = team === 'sales' ? true : Boolean(prevData.salesAccess);
      const nextCustom = team === 'custom' ? true : Boolean(prevData.customAccess);

      if (existed) {
        await updateDoc(ref, {
          [fieldName]: true,
          updatedBy: adminUid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          email,
          displayName: '',
          operationsAccess: team === 'operations',
          salesAccess: team === 'sales',
          customAccess: team === 'custom',
          updatedBy: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      added.push(email);
      void recordAutoBackup({
        scope: 'admin',
        collectionName: 'teamAccess',
        documentId: email,
        action: existed ? 'update' : 'create',
        summary: `Granted ${team} window access to ${email}`,
        payload: {
          email,
          displayName: String(prevData.displayName ?? ''),
          operationsAccess: nextOps,
          salesAccess: nextSales,
          customAccess: nextCustom,
          grantedTeam: team,
          updatedBy: adminUid,
        },
        actorUid: adminUid,
      });
      // Operations Team is exempt from Sales Contract gate in the CRM
      if (team === 'operations') {
        void syncCrmContractCheck(email, true, 'operations_exempt', '');
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return { added, invalid };
}

export async function revokeTeamAccessEmail(
  emailInput: string,
  team: TrackSegment,
  adminUid: string,
): Promise<void> {
  const email = normalizeEmail(emailInput);
  const path = `teamAccess/${email}`;
  const ref = doc(db, 'teamAccess', email);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const current = snap.data() as Partial<TeamAccessRecord>;
    const nextOps = team === 'operations' ? false : Boolean(current.operationsAccess);
    const nextSales = team === 'sales' ? false : Boolean(current.salesAccess);
    const nextCustom = team === 'custom' ? false : Boolean(current.customAccess);
    const existingNamedAudiences = Array.isArray(current.customAudienceIds)
      ? current.customAudienceIds.filter(Boolean)
      : [];
    const deletedCompletely =
      !nextOps && !nextSales && !nextCustom && existingNamedAudiences.length === 0;

    if (deletedCompletely) {
      await deleteDoc(ref);
    } else {
      await updateDoc(ref, {
        operationsAccess: nextOps,
        salesAccess: nextSales,
        customAccess: nextCustom,
        updatedBy: adminUid,
        updatedAt: serverTimestamp(),
      });
    }

    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'teamAccess',
      documentId: email,
      action: deletedCompletely ? 'delete' : 'update',
      summary: `Revoked ${team} access from ${email}${deletedCompletely ? ' (record removed)' : ''}`,
      payload: {
        email,
        revokedTeam: team,
        previous: {
          email,
          displayName: String(current.displayName ?? ''),
          operationsAccess: Boolean(current.operationsAccess),
          salesAccess: Boolean(current.salesAccess),
          customAccess: Boolean(current.customAccess),
        },
        next: {
          operationsAccess: nextOps,
          salesAccess: nextSales,
          customAccess: nextCustom,
        },
      },
      actorUid: adminUid,
    });

    // If Operations access was revoked, re-evaluate CRM contract check (keep approved if admin or approved sales contract)
    if (team === 'operations') {
      const isBoot = (BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(email);
      if (!isBoot) {
        try {
          const contractSnap = await getDoc(doc(db, 'salesContracts', email));
          const approvedContract =
            contractSnap.exists() && contractSnap.data().status === 'approved';
          if (approvedContract) {
            await syncCrmContractCheck(
              email,
              true,
              'sales_approved',
              String(contractSnap.data().contractRefNo ?? ''),
            );
          } else {
            await syncCrmContractCheck(email, false, 'revoked', '');
          }
        } catch {
          // Non-fatal sync
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function addAdminEmail(emailInput: string, adminUid: string): Promise<void> {
  const email = normalizeEmail(emailInput);
  if (!isValidEmail(email)) {
    throw new Error('Please enter a valid email address.');
  }
  const path = `admins/${email}`;
  try {
    await setDoc(doc(db, 'admins', email), {
      email,
      addedBy: adminUid,
      createdAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'admins',
      documentId: email,
      action: 'create',
      summary: `Added administrator account: ${email}`,
      payload: { email, addedBy: adminUid },
      actorUid: adminUid,
    });
    void syncCrmContractCheck(email, true, 'admin_exempt', '');
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeAdminEmail(emailInput: string): Promise<void> {
  const email = normalizeEmail(emailInput);
  if ((BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(email)) {
    throw new Error('Primary bootstrap administrators cannot be removed.');
  }
  const path = `admins/${email}`;
  try {
    await deleteDoc(doc(db, 'admins', email));
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'admins',
      documentId: email,
      action: 'delete',
      summary: `Removed administrator account: ${email}`,
      payload: { email },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export interface SaveVideoInput {
  title: string;
  description: string;
  driveUrl: string;
  driveFileId: string;
  audiences: TrackSegment[];
  customAudienceIds?: string[];
  customAudienceOrders?: Record<string, number>;
  trackOrders: TrackOrdersMap;
  onboardingStage: OnboardingStage;
  customEmails: string[];
  pdfResources: PdfResource[];
  completionPopupTitle: string;
  completionPopupText: string;
  completionPopupTrigger: CompletionPopupTrigger;
  certificateTrigger?: CertificateTrigger;
  certificateCourseTitle?: string;
  passingScore: number;
  questions: QuizQuestion[];
}

function sanitizeQuestions(questions: QuizQuestion[]): QuizQuestion[] {
  return questions.slice(0, BLUEPRINT_LIMITS.MAX_QUESTIONS).map((q) => ({
    question: q.question.trim().slice(0, BLUEPRINT_LIMITS.QUESTION_MAX) || 'Question',
    options: [
      (q.options[0] ?? 'Option 1').trim().slice(0, BLUEPRINT_LIMITS.OPTION_MAX) || 'Option 1',
      (q.options[1] ?? 'Option 2').trim().slice(0, BLUEPRINT_LIMITS.OPTION_MAX) || 'Option 2',
      (q.options[2] ?? 'Option 3').trim().slice(0, BLUEPRINT_LIMITS.OPTION_MAX) || 'Option 3',
      (q.options[3] ?? 'Option 4').trim().slice(0, BLUEPRINT_LIMITS.OPTION_MAX) || 'Option 4',
    ],
    correctIndex: Math.min(3, Math.max(0, Math.trunc(Number(q.correctIndex) || 0))),
  }));
}

function sanitizeCustomEmails(emails: string[]): string[] {
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of emails) {
    const email = normalizeEmail(raw);
    if (isValidEmail(email) && !seen.has(email)) {
      seen.add(email);
      valid.push(email);
      if (valid.length >= BLUEPRINT_LIMITS.MAX_CUSTOM_EMAILS) break;
    }
  }
  return valid;
}

function sanitizeCustomAudienceIds(ids: string[] | undefined): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const raw of ids) {
    const id = String(raw ?? '').trim();
    if (id && BLUEPRINT_LIMITS.ID_PATTERN.test(id) && !seen.has(id)) {
      seen.add(id);
      valid.push(id);
      if (valid.length >= BLUEPRINT_LIMITS.MAX_CUSTOM_AUDIENCES_PER_RECORD) break;
    }
  }
  return valid;
}

function sanitizeCustomAudienceOrders(
  rawOrders: Record<string, number> | undefined,
  cleanCustomAudienceIds: string[],
): Record<string, number> {
  const clean: Record<string, number> = {};
  const clampOrder = (val: unknown) =>
    Math.max(0, Math.min(10000, Math.trunc(Number(val) || 1)));
  for (const id of cleanCustomAudienceIds) {
    clean[id] = clampOrder(rawOrders?.[id]);
  }
  return clean;
}

function sanitizeAudiences(audiences: TrackSegment[]): TrackSegment[] {
  const allowed: TrackSegment[] = [];
  for (const t of ['operations', 'sales', 'custom'] as const) {
    if (audiences.includes(t)) allowed.push(t);
  }
  return allowed;
}

function sanitizeTrackOrders(
  trackOrders: TrackOrdersMap,
  audiences: TrackSegment[],
  customEmails: string[],
  customAudienceOrders: Record<string, number> = {},
): { cleanTrackOrders: TrackOrdersMap; fallbackOrderIndex: number } {
  const cleanTrackOrders: TrackOrdersMap = {};
  const values: number[] = [];

  const clampOrder = (val: unknown) =>
    Math.max(0, Math.min(10000, Math.trunc(Number(val) || 1)));

  if (audiences.includes('operations')) {
    const ord = clampOrder(trackOrders.operations);
    cleanTrackOrders.operations = ord;
    values.push(ord);
  }
  if (audiences.includes('sales')) {
    const ord = clampOrder(trackOrders.sales);
    cleanTrackOrders.sales = ord;
    values.push(ord);
  }
  if (audiences.includes('custom') || customEmails.length > 0) {
    const ord = clampOrder(trackOrders.custom);
    cleanTrackOrders.custom = ord;
    values.push(ord);
  }
  Object.values(customAudienceOrders).forEach((ord) => {
    if (typeof ord === 'number' && Number.isFinite(ord)) {
      values.push(ord);
    }
  });

  return {
    cleanTrackOrders,
    fallbackOrderIndex: values.length > 0 ? Math.min(...values) : 1,
  };
}

function sanitizePdfResources(resources: PdfResource[]): PdfResource[] {
  const clean: PdfResource[] = [];
  for (const item of resources) {
    const title = item.title.trim().slice(0, BLUEPRINT_LIMITS.PDF_TITLE_MAX);
    const url = item.url.trim().slice(0, BLUEPRINT_LIMITS.PDF_URL_MAX);
    if (title.length >= 1 && url.length >= 10 && url.startsWith('https://')) {
      clean.push({ title, url });
      if (clean.length >= BLUEPRINT_LIMITS.MAX_PDF_RESOURCES) break;
    }
  }
  return clean;
}

export async function shiftConflictingVideosDown(
  existingVideos: TrainingVideo[],
  onboardingStage: OnboardingStage,
  clashes: OrderClash[],
  excludeVideoId?: string | null,
): Promise<void> {
  // Unique tracks & named custom audiences that had clashes + lowest clashing order per bucket
  const trackMinClash = new Map<TrackSegment, number>();
  const audienceMinClash = new Map<string, number>();
  clashes.forEach((c) => {
    if (c.customAudienceId) {
      const prev = audienceMinClash.get(c.customAudienceId);
      if (prev === undefined || c.orderNumber < prev) {
        audienceMinClash.set(c.customAudienceId, c.orderNumber);
      }
    } else {
      const prev = trackMinClash.get(c.track);
      if (prev === undefined || c.orderNumber < prev) {
        trackMinClash.set(c.track, c.orderNumber);
      }
    }
  });

  const updates = new Map<
    string,
    { trackOrders: TrackOrdersMap; customAudienceOrders: Record<string, number>; orderIndex: number }
  >();

  existingVideos.forEach((v) => {
    if (excludeVideoId && v.id === excludeVideoId) return;
    if (v.onboardingStage !== onboardingStage) return;

    let changed = false;
    const nextOrders: TrackOrdersMap = { ...v.trackOrders };
    const nextCustomOrders: Record<string, number> = { ...(v.customAudienceOrders ?? {}) };

    trackMinClash.forEach((minOrder, track) => {
      const inTrack = track === 'custom' ? videoUsesCustomTrack(v) : v.audiences.includes(track);
      if (!inTrack) return;
      const curOrder = getVideoOrderForTrack(v, track);
      if (curOrder >= minOrder) {
        nextOrders[track] = Math.min(10000, curOrder + 1);
        changed = true;
      }
    });

    audienceMinClash.forEach((minOrder, audienceId) => {
      if (!videoBelongsToCustomAudience(v, audienceId)) return;
      const curOrder = getVideoOrderForCustomAudience(v, audienceId);
      if (curOrder >= minOrder) {
        nextCustomOrders[audienceId] = Math.min(10000, curOrder + 1);
        changed = true;
      }
    });

    if (changed) {
      const nums = [
        ...Object.values(nextOrders),
        ...Object.values(nextCustomOrders),
      ].filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
      updates.set(v.id, {
        trackOrders: nextOrders,
        customAudienceOrders: nextCustomOrders,
        orderIndex: nums.length > 0 ? Math.min(...nums) : v.orderIndex + 1,
      });
    }
  });

  for (const [videoId, patch] of updates.entries()) {
    const path = `videos/${videoId}`;
    try {
      await updateDoc(doc(db, 'videos', videoId), {
        trackOrders: patch.trackOrders,
        customAudienceOrders: patch.customAudienceOrders,
        orderIndex: patch.orderIndex,
        updatedAt: serverTimestamp(),
      });
      const existingVid = existingVideos.find((v) => v.id === videoId);
      void recordAutoBackup({
        scope: 'admin',
        collectionName: 'videos',
        documentId: videoId,
        action: 'update',
        summary: `Reordered video "${existingVid?.title ?? videoId}" to order #${patch.orderIndex}`,
        payload: existingVid
          ? {
              ...existingVid,
              trackOrders: patch.trackOrders,
              customAudienceOrders: patch.customAudienceOrders,
              orderIndex: patch.orderIndex,
            }
          : {
              id: videoId,
              trackOrders: patch.trackOrders,
              customAudienceOrders: patch.customAudienceOrders,
              orderIndex: patch.orderIndex,
            },
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
}

export async function createTrainingVideo(
  input: SaveVideoInput,
  adminUid: string,
): Promise<string> {
  const videoId = makeSafeId('vid');
  const path = `videos/${videoId}`;
  const cleanAudiences = sanitizeAudiences(input.audiences);
  const cleanCustomEmails = sanitizeCustomEmails(input.customEmails);
  const cleanCustomAudienceIds = sanitizeCustomAudienceIds(input.customAudienceIds);
  const cleanCustomAudienceOrders = sanitizeCustomAudienceOrders(
    input.customAudienceOrders,
    cleanCustomAudienceIds,
  );
  const segment = deriveLegacySegment(cleanAudiences, cleanCustomEmails, cleanCustomAudienceIds);
  const { cleanTrackOrders, fallbackOrderIndex } = sanitizeTrackOrders(
    input.trackOrders,
    cleanAudiences,
    cleanCustomEmails,
    cleanCustomAudienceOrders,
  );
  const cleanPdfs = sanitizePdfResources(input.pdfResources);
  const safeTitle = input.title.trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
  const safeDescription = input.description.trim().slice(0, BLUEPRINT_LIMITS.DESCRIPTION_MAX);
  const safeDriveUrl = input.driveUrl.trim().slice(0, BLUEPRINT_LIMITS.DRIVE_URL_MAX);
  const safeDriveFileId = input.driveFileId.trim().slice(0, BLUEPRINT_LIMITS.DRIVE_FILE_ID_MAX);
  const safePopupTitle = input.completionPopupTitle
    .trim()
    .slice(0, BLUEPRINT_LIMITS.POPUP_TITLE_MAX);
  const safePopupText = input.completionPopupText
    .trim()
    .slice(0, BLUEPRINT_LIMITS.POPUP_TEXT_MAX);
  const safeCertTrigger: CertificateTrigger =
    input.certificateTrigger === 'preliminary' || input.certificateTrigger === 'course_completion'
      ? input.certificateTrigger
      : 'none';
  const safeCertCourseTitle = (input.certificateCourseTitle ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CERT_COURSE_TITLE_MAX);
  const safePassingScore = Math.max(1, Math.min(100, Math.trunc(input.passingScore)));
  const safeQuestions = sanitizeQuestions(input.questions);

  try {
    await setDoc(doc(db, 'videos', videoId), {
      title: safeTitle,
      description: safeDescription,
      driveUrl: safeDriveUrl,
      driveFileId: safeDriveFileId,
      segment,
      audiences: cleanAudiences,
      customAudienceIds: cleanCustomAudienceIds,
      customAudienceOrders: cleanCustomAudienceOrders,
      trackOrders: cleanTrackOrders,
      onboardingStage: input.onboardingStage,
      customEmails: cleanCustomEmails,
      pdfResources: cleanPdfs,
      completionPopupTitle: safePopupTitle,
      completionPopupText: safePopupText,
      completionPopupTrigger: input.completionPopupTrigger,
      certificateTrigger: safeCertTrigger,
      certificateCourseTitle: safeCertCourseTitle,
      orderIndex: fallbackOrderIndex,
      passingScore: safePassingScore,
      questions: safeQuestions,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'videos',
      documentId: videoId,
      action: 'create',
      summary: `Created training video "${safeTitle}" (${cleanAudiences.join(', ') || segment})`,
      payload: {
        id: videoId,
        title: safeTitle,
        description: safeDescription,
        driveUrl: safeDriveUrl,
        driveFileId: safeDriveFileId,
        segment,
        audiences: cleanAudiences,
        customAudienceIds: cleanCustomAudienceIds,
        customAudienceOrders: cleanCustomAudienceOrders,
        trackOrders: cleanTrackOrders,
        onboardingStage: input.onboardingStage,
        customEmails: cleanCustomEmails,
        pdfResources: cleanPdfs,
        completionPopupTitle: safePopupTitle,
        completionPopupText: safePopupText,
        completionPopupTrigger: input.completionPopupTrigger,
        certificateTrigger: safeCertTrigger,
        certificateCourseTitle: safeCertCourseTitle,
        orderIndex: fallbackOrderIndex,
        passingScore: safePassingScore,
        questions: safeQuestions,
      },
      actorUid: adminUid,
    });
    return videoId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTrainingVideo(
  videoId: string,
  input: SaveVideoInput,
): Promise<void> {
  const path = `videos/${videoId}`;
  const cleanAudiences = sanitizeAudiences(input.audiences);
  const cleanCustomEmails = sanitizeCustomEmails(input.customEmails);
  const cleanCustomAudienceIds = sanitizeCustomAudienceIds(input.customAudienceIds);
  const cleanCustomAudienceOrders = sanitizeCustomAudienceOrders(
    input.customAudienceOrders,
    cleanCustomAudienceIds,
  );
  const segment = deriveLegacySegment(cleanAudiences, cleanCustomEmails, cleanCustomAudienceIds);
  const { cleanTrackOrders, fallbackOrderIndex } = sanitizeTrackOrders(
    input.trackOrders,
    cleanAudiences,
    cleanCustomEmails,
    cleanCustomAudienceOrders,
  );
  const cleanPdfs = sanitizePdfResources(input.pdfResources);
  const safeTitle = input.title.trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
  const safeDescription = input.description.trim().slice(0, BLUEPRINT_LIMITS.DESCRIPTION_MAX);
  const safeDriveUrl = input.driveUrl.trim().slice(0, BLUEPRINT_LIMITS.DRIVE_URL_MAX);
  const safeDriveFileId = input.driveFileId.trim().slice(0, BLUEPRINT_LIMITS.DRIVE_FILE_ID_MAX);
  const safePopupTitle = input.completionPopupTitle
    .trim()
    .slice(0, BLUEPRINT_LIMITS.POPUP_TITLE_MAX);
  const safePopupText = input.completionPopupText
    .trim()
    .slice(0, BLUEPRINT_LIMITS.POPUP_TEXT_MAX);
  const safeCertTrigger: CertificateTrigger =
    input.certificateTrigger === 'preliminary' || input.certificateTrigger === 'course_completion'
      ? input.certificateTrigger
      : 'none';
  const safeCertCourseTitle = (input.certificateCourseTitle ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CERT_COURSE_TITLE_MAX);
  const safePassingScore = Math.max(1, Math.min(100, Math.trunc(input.passingScore)));
  const safeQuestions = sanitizeQuestions(input.questions);

  try {
    await updateDoc(doc(db, 'videos', videoId), {
      title: safeTitle,
      description: safeDescription,
      driveUrl: safeDriveUrl,
      driveFileId: safeDriveFileId,
      segment,
      audiences: cleanAudiences,
      customAudienceIds: cleanCustomAudienceIds,
      customAudienceOrders: cleanCustomAudienceOrders,
      trackOrders: cleanTrackOrders,
      onboardingStage: input.onboardingStage,
      customEmails: cleanCustomEmails,
      pdfResources: cleanPdfs,
      completionPopupTitle: safePopupTitle,
      completionPopupText: safePopupText,
      completionPopupTrigger: input.completionPopupTrigger,
      certificateTrigger: safeCertTrigger,
      certificateCourseTitle: safeCertCourseTitle,
      orderIndex: fallbackOrderIndex,
      passingScore: safePassingScore,
      questions: safeQuestions,
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'videos',
      documentId: videoId,
      action: 'update',
      summary: `Updated training video "${safeTitle}"`,
      payload: {
        id: videoId,
        title: safeTitle,
        description: safeDescription,
        driveUrl: safeDriveUrl,
        driveFileId: safeDriveFileId,
        segment,
        audiences: cleanAudiences,
        customAudienceIds: cleanCustomAudienceIds,
        customAudienceOrders: cleanCustomAudienceOrders,
        trackOrders: cleanTrackOrders,
        onboardingStage: input.onboardingStage,
        customEmails: cleanCustomEmails,
        pdfResources: cleanPdfs,
        completionPopupTitle: safePopupTitle,
        completionPopupText: safePopupText,
        completionPopupTrigger: input.completionPopupTrigger,
        certificateTrigger: safeCertTrigger,
        certificateCourseTitle: safeCertCourseTitle,
        orderIndex: fallbackOrderIndex,
        passingScore: safePassingScore,
        questions: safeQuestions,
      },
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTrainingVideo(videoId: string): Promise<void> {
  const path = `videos/${videoId}`;
  const ref = doc(db, 'videos', videoId);
  try {
    let existingPayload: Record<string, unknown> = { id: videoId };
    let existingTitle = videoId;
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const data = snap.data() as Record<string, unknown>;
        existingPayload = { id: videoId, ...data };
        existingTitle = String(data.title ?? videoId);
      }
    } catch {
      // Proceed even if pre-read fails
    }
    await deleteDoc(ref);
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'videos',
      documentId: videoId,
      action: 'delete',
      summary: `Deleted training video "${existingTitle}" (full copy preserved for restore)`,
      payload: existingPayload,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

const VALID_SEGMENTS = new Set<Segment>(['sales', 'operations', 'both', 'custom', 'custom_list']);

function sanitizeSegment(segment: Segment | string | undefined): Segment {
  if (segment && VALID_SEGMENTS.has(segment as Segment)) {
    return segment as Segment;
  }
  return 'operations';
}

export async function recordVideoOpen(user: User, video: TrainingVideo): Promise<void> {
  if (!user.email || !video.id) return;
  const progressId = `${user.uid}_${video.id}`;
  const progressPath = `progress/${progressId}`;
  const progressRef = doc(db, 'progress', progressId);
  const email = normalizeEmail(user.email);
  const userName = (user.displayName ?? email).trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const safeSegment = sanitizeSegment(video.segment);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(progressRef);
      if (snap.exists()) {
        const existing = snap.data() as Partial<UserVideoProgress>;
        const nextViewCount = Math.min(
          100000,
          Math.max(0, Math.trunc(Number(existing.viewCount) || 0)) + 1,
        );
        tx.update(progressRef, {
          userName,
          segment: safeSegment,
          viewCount: nextViewCount,
          lastAccessedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(progressRef, {
          uid: user.uid,
          userEmail: email,
          userName,
          videoId: video.id,
          segment: safeSegment,
          viewCount: 1,
          watchSeconds: 0,
          watchedPercent: 0,
          maxWatchedSeconds: 0,
          lastPlaybackSeconds: 0,
          videoDurationSeconds: 0,
          videoFullyWatched: false,
          attempts: 0,
          bestScore: 0,
          lastScore: 0,
          passed: false,
          lastAccessedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, progressPath);
  }

  const eventId = makeSafeId('evt');
  const eventPath = `engagementEvents/${eventId}`;
  try {
    await setDoc(doc(db, 'engagementEvents', eventId), {
      uid: user.uid,
      userEmail: email,
      videoId: video.id,
      videoTitle: (video.title.trim() || video.id).slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
      segment: safeSegment,
      eventType: 'video_open',
      score: 0,
      watchSecondsDelta: 0,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, eventPath);
  }
}

export async function saveVideoWatchProgressCheckpoint(
  user: User,
  video: TrainingVideo,
  checkpoint: {
    watchedPercent: number;
    maxWatchedSeconds: number;
    lastPlaybackSeconds: number;
    videoDurationSeconds: number;
    videoFullyWatched: boolean;
    watchSecondsDelta?: number;
  },
): Promise<void> {
  if (!user.email || !video.id) return;
  const progressId = `${user.uid}_${video.id}`;
  const progressPath = `progress/${progressId}`;
  const progressRef = doc(db, 'progress', progressId);
  const email = normalizeEmail(user.email);
  const userName = (user.displayName ?? email).trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const safeSegment = sanitizeSegment(video.segment);

  const boundedDuration = Math.max(
    0,
    Math.min(1000000, Number.isFinite(checkpoint.videoDurationSeconds) ? checkpoint.videoDurationSeconds : 0),
  );
  const boundedMaxWatched = Math.max(
    0,
    Math.min(1000000, Number.isFinite(checkpoint.maxWatchedSeconds) ? checkpoint.maxWatchedSeconds : 0),
  );
  const boundedLastPlayback = Math.max(
    0,
    Math.min(
      boundedMaxWatched > 0 ? Math.max(boundedMaxWatched, checkpoint.lastPlaybackSeconds) : 1000000,
      Number.isFinite(checkpoint.lastPlaybackSeconds) ? checkpoint.lastPlaybackSeconds : 0,
    ),
  );
  const boundedPercent = Math.max(
    0,
    Math.min(100, Math.round(Number.isFinite(checkpoint.watchedPercent) ? checkpoint.watchedPercent : 0)),
  );
  const boundedDelta = Math.max(
    0,
    Math.min(3600, Math.trunc(Number(checkpoint.watchSecondsDelta ?? 0) || 0)),
  );

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(progressRef);
      if (snap.exists()) {
        const existing = snap.data() as Partial<UserVideoProgress>;
        const prevMax = Math.max(0, Number(existing.maxWatchedSeconds ?? 0) || 0);
        const prevPct = Math.max(0, Math.min(100, Math.round(Number(existing.watchedPercent ?? 0) || 0)));
        const prevDur = Math.max(0, Number(existing.videoDurationSeconds ?? 0) || 0);
        const prevFull = Boolean(existing.videoFullyWatched);
        const nextMax = Math.max(prevMax, boundedMaxWatched);
        const nextFull = prevFull || checkpoint.videoFullyWatched || boundedPercent >= 100;
        const nextPct = nextFull ? 100 : Math.max(prevPct, boundedPercent);
        const nextDur = Math.max(prevDur, boundedDuration);
        const nextWatchSeconds = Math.min(
          10000000,
          Math.max(0, Math.trunc(Number(existing.watchSeconds) || 0)) + boundedDelta,
        );
        const safeResumePos = Math.min(nextMax, boundedLastPlayback);
        tx.update(progressRef, {
          userName,
          segment: safeSegment,
          watchSeconds: nextWatchSeconds,
          watchedPercent: nextPct,
          maxWatchedSeconds: Math.round(nextMax * 10) / 10,
          lastPlaybackSeconds: Math.round(safeResumePos * 10) / 10,
          videoDurationSeconds: Math.round(nextDur * 10) / 10,
          videoFullyWatched: nextFull,
          lastAccessedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const nextFull = checkpoint.videoFullyWatched || boundedPercent >= 100;
        const nextPct = nextFull ? 100 : boundedPercent;
        tx.set(progressRef, {
          uid: user.uid,
          userEmail: email,
          userName,
          videoId: video.id,
          segment: safeSegment,
          viewCount: 1,
          watchSeconds: boundedDelta,
          watchedPercent: nextPct,
          maxWatchedSeconds: Math.round(boundedMaxWatched * 10) / 10,
          lastPlaybackSeconds: Math.round(Math.min(boundedMaxWatched, boundedLastPlayback) * 10) / 10,
          videoDurationSeconds: Math.round(boundedDuration * 10) / 10,
          videoFullyWatched: nextFull,
          attempts: 0,
          bestScore: 0,
          lastScore: 0,
          passed: false,
          lastAccessedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    // Non-fatal background checkpoint failure — log warning without crashing playback
    console.warn(`Watch progress checkpoint write skipped at ${progressPath}:`, error);
  }
}

export async function recordWatchHeartbeat(
  user: User,
  video: TrainingVideo,
  deltaSeconds: number,
): Promise<void> {
  if (!user.email || !video.id || deltaSeconds <= 0) return;
  const boundedDelta = Math.min(3600, Math.max(1, Math.trunc(deltaSeconds)));
  const progressId = `${user.uid}_${video.id}`;
  const progressPath = `progress/${progressId}`;
  const progressRef = doc(db, 'progress', progressId);
  const email = normalizeEmail(user.email);
  const userName = (user.displayName ?? email).trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const safeSegment = sanitizeSegment(video.segment);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(progressRef);
      if (snap.exists()) {
        const existing = snap.data() as Partial<UserVideoProgress>;
        const nextWatchSeconds = Math.min(
          10000000,
          Math.max(0, Math.trunc(Number(existing.watchSeconds) || 0)) + boundedDelta,
        );
        tx.update(progressRef, {
          userName,
          segment: safeSegment,
          watchSeconds: nextWatchSeconds,
          lastAccessedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, progressPath);
  }

  const eventId = makeSafeId('evt');
  try {
    await setDoc(doc(db, 'engagementEvents', eventId), {
      uid: user.uid,
      userEmail: email,
      videoId: video.id,
      videoTitle: (video.title.trim() || video.id).slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
      segment: safeSegment,
      eventType: 'watch_heartbeat',
      score: 0,
      watchSecondsDelta: boundedDelta,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `engagementEvents/${eventId}`);
  }
}

export interface QuizSubmissionResult {
  score: number;
  correctCount: number;
  totalQuestions: number;
  passed: boolean;
}

export async function submitQuestionnaireAttempt(
  user: User,
  video: TrainingVideo,
  selectedAnswers: Record<number, number>,
  completionContext?: {
    completedTrack?: TrackSegment;
    completedAudienceId?: string;
  },
): Promise<QuizSubmissionResult> {
  if (!user.email) {
    throw new Error('Authenticated user email is required.');
  }
  const totalQuestions = video.questions.length;
  let correctCount = 0;

  if (totalQuestions > 0) {
    video.questions.forEach((q, idx) => {
      if (selectedAnswers[idx] === q.correctIndex) {
        correctCount += 1;
      }
    });
  }

  const score = totalQuestions === 0 ? 100 : Math.round((correctCount / totalQuestions) * 100);
  const passedNow = totalQuestions === 0 ? true : score >= video.passingScore;

  const progressId = `${user.uid}_${video.id}`;
  const progressPath = `progress/${progressId}`;
  const progressRef = doc(db, 'progress', progressId);
  const email = normalizeEmail(user.email);
  const userName = (user.displayName ?? email).trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const safeSegment = sanitizeSegment(video.segment);
  const safeCompletedTrack: TrackSegment | '' =
    completionContext?.completedTrack === 'sales' ||
    completionContext?.completedTrack === 'operations' ||
    completionContext?.completedTrack === 'custom'
      ? completionContext.completedTrack
      : '';
  const safeCompletedAudienceId =
    completionContext?.completedAudienceId &&
    BLUEPRINT_LIMITS.ID_PATTERN.test(completionContext.completedAudienceId)
      ? completionContext.completedAudienceId.slice(0, 128)
      : '';

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(progressRef);
      if (snap.exists()) {
        const existing = snap.data() as Partial<UserVideoProgress>;
        const nextAttempts = Math.min(
          10000,
          Math.max(0, Math.trunc(Number(existing.attempts) || 0)) + 1,
        );
        const existingBest = Math.min(100, Math.max(0, Math.trunc(Number(existing.bestScore) || 0)));
        const updatePayload: Record<string, unknown> = {
          userName,
          segment: safeSegment,
          attempts: nextAttempts,
          lastScore: score,
          bestScore: Math.max(existingBest, score),
          passed: Boolean(existing.passed) || passedNow,
          lastAccessedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (passedNow) {
          updatePayload.watchedPercent = 100;
          updatePayload.videoFullyWatched = true;
          if (!existing.passed) {
            updatePayload.completedAt = serverTimestamp();
          }
          if (safeCompletedTrack) {
            updatePayload.completedTrack = safeCompletedTrack;
          }
          if (safeCompletedAudienceId) {
            updatePayload.completedAudienceId = safeCompletedAudienceId;
          }
        }
        tx.update(progressRef, updatePayload);
      } else {
        tx.set(progressRef, {
          uid: user.uid,
          userEmail: email,
          userName,
          videoId: video.id,
          segment: safeSegment,
          viewCount: 1,
          watchSeconds: 0,
          watchedPercent: passedNow ? 100 : 0,
          maxWatchedSeconds: 0,
          lastPlaybackSeconds: 0,
          videoDurationSeconds: 0,
          videoFullyWatched: passedNow,
          attempts: 1,
          bestScore: score,
          lastScore: score,
          passed: passedNow,
          completedAt: passedNow ? serverTimestamp() : null,
          completedTrack: passedNow ? safeCompletedTrack : '',
          completedAudienceId: passedNow ? safeCompletedAudienceId : '',
          lastAccessedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, progressPath);
  }

  const eventId = makeSafeId('evt');
  try {
    await setDoc(doc(db, 'engagementEvents', eventId), {
      uid: user.uid,
      userEmail: email,
      videoId: video.id,
      videoTitle: (video.title.trim() || video.id).slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
      segment: safeSegment,
      eventType: passedNow ? 'quiz_pass' : 'quiz_submit',
      score,
      watchSecondsDelta: 0,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `engagementEvents/${eventId}`);
  }

  void recordAutoBackup({
    scope: 'learner',
    collectionName: 'progress',
    documentId: progressId,
    action: 'update',
    summary: `${passedNow ? 'Passed' : 'Attempted'} quiz for "${video.title.slice(0, 80)}" (${score}%) — ${email}`,
    payload: {
      progressId,
      uid: user.uid,
      userEmail: email,
      userName,
      videoId: video.id,
      videoTitle: video.title,
      segment: video.segment,
      score,
      correctCount,
      totalQuestions,
      passed: passedNow,
      completedTrack: safeCompletedTrack,
      completedAudienceId: safeCompletedAudienceId,
      submittedAtIso: new Date().toISOString(),
    },
    actorUid: user.uid,
    actorEmail: email,
  });

  return {
    score,
    correctCount,
    totalQuestions,
    passed: passedNow,
  };
}

export async function fetchTeamAccessOnce(): Promise<TeamAccessRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'teamAccess'), limit(1000)));
    return snap.docs.map((d) => d.data() as TeamAccessRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'teamAccess');
  }
}

// ---------------------------------------------------------------------------
// Sales Team (BDM) Access Approval Requests
// ---------------------------------------------------------------------------

function mapAccessRequest(id: string, data: Record<string, unknown>): AccessRequestRecord {
  const rawStatus = String(data.status ?? 'pending');
  const status: AccessRequestStatus =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending';
  return {
    uid: String(data.uid ?? ''),
    email: normalizeEmail(String(data.email ?? id)),
    displayName: String(data.displayName ?? ''),
    requestedTeam: 'sales',
    note: String(data.note ?? ''),
    status,
    reviewedBy: String(data.reviewedBy ?? ''),
    reviewedAt: (data.reviewedAt as AccessRequestRecord['reviewedAt']) ?? null,
    reviewNote: String(data.reviewNote ?? ''),
    createdAt: (data.createdAt as AccessRequestRecord['createdAt']) ?? null,
    updatedAt: (data.updatedAt as AccessRequestRecord['updatedAt']) ?? null,
  };
}

export async function ensureSalesAccessRequest(
  user: User,
  initialNote = '',
): Promise<AccessRequestRecord | null> {
  if (!user.email) return null;
  const email = normalizeEmail(user.email);
  if (!isValidEmail(email)) return null;
  const path = `accessRequests/${email}`;
  const ref = doc(db, 'accessRequests', email);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return mapAccessRequest(snap.id, snap.data() as Record<string, unknown>);
    }

    const safeName = (user.displayName ?? email).trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
    const safeNote = initialNote.trim().slice(0, 300);

    await setDoc(ref, {
      uid: user.uid,
      email,
      displayName: safeName,
      requestedTeam: 'sales',
      note: safeNote,
      status: 'pending',
      reviewedBy: '',
      reviewedAt: null,
      reviewNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    void recordAutoBackup({
      scope: 'learner',
      collectionName: 'accessRequests',
      documentId: email,
      action: 'create',
      summary: `Submitted Sales Team (BDM) access request — ${email}`,
      payload: {
        uid: user.uid,
        email,
        displayName: safeName,
        requestedTeam: 'sales',
        note: safeNote,
        status: 'pending',
      },
      actorUid: user.uid,
      actorEmail: email,
    });

    const createdSnap = await getDoc(ref);
    return createdSnap.exists()
      ? mapAccessRequest(createdSnap.id, createdSnap.data() as Record<string, unknown>)
      : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateMySalesAccessRequest(
  user: User,
  displayName: string,
  note: string,
  resubmit = false,
): Promise<void> {
  if (!user.email) return;
  const email = normalizeEmail(user.email);
  const path = `accessRequests/${email}`;
  const ref = doc(db, 'accessRequests', email);

  const safeName = (displayName || user.displayName || email)
    .trim()
    .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const safeNote = note.trim().slice(0, 300);

  try {
    if (resubmit) {
      await updateDoc(ref, {
        displayName: safeName,
        note: safeNote,
        status: 'pending',
        reviewedBy: '',
        reviewedAt: null,
        reviewNote: '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName: safeName,
        note: safeNote,
        updatedAt: serverTimestamp(),
      });
    }
    void recordAutoBackup({
      scope: 'learner',
      collectionName: 'accessRequests',
      documentId: email,
      action: 'update',
      summary: `${resubmit ? 'Resubmitted' : 'Updated'} Sales BDM access request — ${email}`,
      payload: {
        uid: user.uid,
        email,
        displayName: safeName,
        note: safeNote,
        resubmitted: resubmit,
      },
      actorUid: user.uid,
      actorEmail: email,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeMyAccessRequest(
  userEmail: string,
  onData: (record: AccessRequestRecord | null) => void,
): Unsubscribe {
  const email = normalizeEmail(userEmail);
  if (!email) {
    onData(null);
    return () => {};
  }
  const ref = doc(db, 'accessRequests', email);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapAccessRequest(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, `accessRequests/${email}`);
    },
  );
}

export function subscribeMyTeamAccess(
  userEmail: string,
  onData: (record: TeamAccessRecord | null) => void,
): Unsubscribe {
  const email = normalizeEmail(userEmail);
  if (!email) {
    onData(null);
    return () => {};
  }
  const ref = doc(db, 'teamAccess', email);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data();
      onData({
        email: String(data.email ?? snap.id),
        displayName: data.displayName ? String(data.displayName) : '',
        operationsAccess: Boolean(data.operationsAccess),
        salesAccess: Boolean(data.salesAccess),
        customAccess: Boolean(data.customAccess),
        customAudienceIds: Array.isArray(data.customAudienceIds)
          ? data.customAudienceIds.map((id: unknown) => String(id ?? '').trim()).filter(Boolean)
          : [],
        updatedBy: String(data.updatedBy ?? ''),
        createdAt: data.createdAt ?? null,
        updatedAt: data.updatedAt ?? null,
      });
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, `teamAccess/${email}`);
    },
  );
}

export function subscribeAccessRequests(
  onData: (records: AccessRequestRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'accessRequests'), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapAccessRequest(d.id, d.data() as Record<string, unknown>),
      );
      const rank = (status: AccessRequestStatus) =>
        status === 'pending' ? 0 : status === 'rejected' ? 1 : 2;
      list.sort((a, b) => {
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        const aMs = a.updatedAt ? a.updatedAt.toMillis() : 0;
        const bMs = b.updatedAt ? b.updatedAt.toMillis() : 0;
        return bMs - aMs;
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'accessRequests');
    },
  );
}

export async function approveSalesAccessRequest(
  reqRecord: AccessRequestRecord,
  adminUid: string,
  reviewNote = '',
): Promise<void> {
  const email = normalizeEmail(reqRecord.email);
  const safeReviewNote = reviewNote.trim().slice(0, 300);

  // 1. Grant Sales Team Window access (preserving any existing flags & saving displayName)
  const accessRef = doc(db, 'teamAccess', email);
  try {
    const existingSnap = await getDoc(accessRef);
    const safeDisplayName = reqRecord.displayName
      .trim()
      .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      await updateDoc(accessRef, {
        salesAccess: true,
        displayName: existingData.displayName || safeDisplayName,
        updatedBy: adminUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(accessRef, {
        email,
        displayName: safeDisplayName,
        operationsAccess: false,
        salesAccess: true,
        customAccess: false,
        updatedBy: adminUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `teamAccess/${email}`);
  }

  // 2. Mark request approved
  const reqRef = doc(db, 'accessRequests', email);
  try {
    await updateDoc(reqRef, {
      status: 'approved',
      reviewedBy: adminUid,
      reviewedAt: serverTimestamp(),
      reviewNote: safeReviewNote,
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'accessRequests',
      documentId: email,
      action: 'update',
      summary: `Approved Sales Team (BDM) access request for ${email}`,
      payload: {
        email,
        displayName: reqRecord.displayName,
        status: 'approved',
        reviewedBy: adminUid,
        reviewNote: safeReviewNote,
        salesAccessGranted: true,
      },
      actorUid: adminUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `accessRequests/${email}`);
  }
}

export async function rejectSalesAccessRequest(
  rawEmail: string,
  adminUid: string,
  reviewNote = '',
): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const safeReviewNote = reviewNote.trim().slice(0, 300);
  const reqRef = doc(db, 'accessRequests', email);
  try {
    await updateDoc(reqRef, {
      status: 'rejected',
      reviewedBy: adminUid,
      reviewedAt: serverTimestamp(),
      reviewNote: safeReviewNote,
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'accessRequests',
      documentId: email,
      action: 'update',
      summary: `Declined Sales Team (BDM) access request for ${email}`,
      payload: {
        email,
        status: 'rejected',
        reviewedBy: adminUid,
        reviewNote: safeReviewNote,
      },
      actorUid: adminUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `accessRequests/${email}`);
  }
}

// ---------------------------------------------------------------------------
// Immutable Login Audit Logs
// ---------------------------------------------------------------------------

function detectDeviceSummary(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  let os = 'Unknown OS';
  if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return `${browser} on ${os}`.slice(0, 160);
}

export async function recordLoginLog(
  user: User,
  access: AuthAccessState,
  requestStatus?: AccessRequestStatus | null,
): Promise<void> {
  if (!user.email) return;
  const email = normalizeEmail(user.email);
  if (!isValidEmail(email)) return;

  const hasCustom =
    access.customAccess ||
    access.hasDirectCustomVideos ||
    (access.customAudienceIds?.length ?? 0) > 0;
  const hasAccess =
    access.isAdmin || access.operationsAccess || access.salesAccess || hasCustom;

  let accessRole: LoginAccessRole = 'pending_approval';
  if (access.isAdmin) {
    accessRole = 'admin';
  } else {
    const teamCount =
      (access.operationsAccess ? 1 : 0) +
      (access.salesAccess ? 1 : 0) +
      (hasCustom ? 1 : 0);
    if (teamCount > 1) accessRole = 'multi_team';
    else if (access.operationsAccess) accessRole = 'operations';
    else if (access.salesAccess) accessRole = 'sales';
    else if (hasCustom) accessRole = 'custom';
  }

  const status: LoginStatus = hasAccess
    ? 'granted'
    : requestStatus === 'rejected'
      ? 'rejected'
      : 'pending_approval';

  const logId = makeSafeId('login');
  const path = `loginLogs/${logId}`;
  const userName = (user.displayName ?? email).trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

  try {
    await setDoc(doc(db, 'loginLogs', logId), {
      uid: user.uid,
      userEmail: email,
      userName,
      accessRole,
      status,
      deviceInfo: detectDeviceSummary(),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function subscribeLoginLogs(
  onData: (logs: LoginLogRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'loginLogs'), orderBy('createdAt', 'desc'), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: LoginLogRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          uid: String(data.uid ?? ''),
          userEmail: normalizeEmail(String(data.userEmail ?? '')),
          userName: String(data.userName ?? ''),
          accessRole: (data.accessRole as LoginAccessRole) ?? 'pending_approval',
          status: (data.status as LoginStatus) ?? 'granted',
          deviceInfo: String(data.deviceInfo ?? ''),
          createdAt: data.createdAt ?? null,
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'loginLogs');
    },
  );
}

// ---------------------------------------------------------------------------
// Assessment Camera Proctoring & Anti-Cheat Integrity Audit Logs
// ---------------------------------------------------------------------------

const VALID_PROCTOR_EVENTS = new Set<ProctoringEventType>([
  'camera_granted',
  'camera_denied',
  'camera_revoked',
  'camera_unavailable',
  'camera_occluded',
  'tab_switch',
  'window_blur',
  'screenshot_shortcut',
  'copy_attempt',
  'paste_attempt',
  'cut_attempt',
  'context_menu',
  'print_attempt',
  'devtools_shortcut',
]);

const VALID_CAMERA_STATUSES = new Set<ProctoringCameraStatus>([
  'active',
  'denied',
  'unavailable',
  'revoked',
  'not_started',
]);

export async function recordProctoringLog(params: {
  user: User;
  userName?: string;
  video: TrainingVideo;
  stage: 'watch' | 'quiz';
  eventType: ProctoringEventType;
  eventLabel: string;
  details?: string;
  cameraStatus: ProctoringCameraStatus;
}): Promise<void> {
  const { user, video } = params;
  if (!user.email || !video.id) return;
  const email = normalizeEmail(user.email);
  if (!isValidEmail(email)) return;

  const logId = makeSafeId('proc');
  const path = `proctoringLogs/${logId}`;
  const safeName = (params.userName || user.displayName || email)
    .trim()
    .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const safeVideoTitle = (video.title.trim() || video.id).slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
  const safeEventType: ProctoringEventType = VALID_PROCTOR_EVENTS.has(params.eventType)
    ? params.eventType
    : 'window_blur';
  const safeCameraStatus: ProctoringCameraStatus = VALID_CAMERA_STATUSES.has(params.cameraStatus)
    ? params.cameraStatus
    : 'not_started';
  const safeEventLabel =
    params.eventLabel.trim().slice(0, BLUEPRINT_LIMITS.PROCTOR_EVENT_LABEL_MAX) || safeEventType;
  const safeDetails = (params.details ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.PROCTOR_DETAILS_MAX);

  try {
    await setDoc(doc(db, 'proctoringLogs', logId), {
      uid: user.uid,
      userEmail: email,
      userName: safeName,
      videoId: video.id,
      videoTitle: safeVideoTitle,
      segment: sanitizeSegment(video.segment),
      stage: params.stage === 'quiz' ? 'quiz' : 'watch',
      eventType: safeEventType,
      eventLabel: safeEventLabel,
      details: safeDetails,
      cameraStatus: safeCameraStatus,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    // Non-blocking fallback warning so proctoring logging failures never crash learner UI
    console.warn(`Proctoring log write failed at ${path}:`, error);
  }
}

export function subscribeProctoringLogs(
  onData: (logs: ProctoringLogRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'proctoringLogs'), orderBy('createdAt', 'desc'), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: ProctoringLogRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        const rawEvent = String(data.eventType ?? 'window_blur') as ProctoringEventType;
        const rawCam = String(data.cameraStatus ?? 'not_started') as ProctoringCameraStatus;
        return {
          id: d.id,
          uid: String(data.uid ?? ''),
          userEmail: normalizeEmail(String(data.userEmail ?? '')),
          userName: String(data.userName ?? ''),
          videoId: String(data.videoId ?? ''),
          videoTitle: String(data.videoTitle ?? ''),
          segment: sanitizeSegment(String(data.segment ?? 'operations')),
          stage: data.stage === 'quiz' ? 'quiz' : 'watch',
          eventType: VALID_PROCTOR_EVENTS.has(rawEvent) ? rawEvent : 'window_blur',
          eventLabel: String(data.eventLabel ?? rawEvent),
          details: String(data.details ?? ''),
          cameraStatus: VALID_CAMERA_STATUSES.has(rawCam) ? rawCam : 'not_started',
          createdAt: data.createdAt ?? null,
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'proctoringLogs');
    },
  );
}

// ---------------------------------------------------------------------------
// Sales Team Independent Contractor Agreements & Cross-Project CRM Gate
// ---------------------------------------------------------------------------

function generateContractRefNo(): string {
  const year = new Date().getFullYear();
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `RACF-SA-${year}-${suffix}`;
}

function mapSalesContract(id: string, data: Record<string, unknown>): SalesContractRecord {
  const rawStatus = String(data.status ?? 'invited');
  const status: SalesContractStatus =
    rawStatus === 'submitted' || rawStatus === 'approved' || rawStatus === 'changes_requested'
      ? rawStatus
      : 'invited';
  const countryType: ContractCountryType =
    data.countryType === 'international' ? 'international' : 'india';

  return {
    email: normalizeEmail(String(data.email ?? id)),
    uid: String(data.uid ?? ''),
    status,
    contractRefNo: String(data.contractRefNo ?? ''),
    invitedBy: normalizeEmail(String(data.invitedBy ?? '')),
    invitedNote: String(data.invitedNote ?? ''),
    trainingDeadline: String(data.trainingDeadline ?? ''),
    fullName: String(data.fullName ?? ''),
    phone: String(data.phone ?? ''),
    countryType,
    countryName: String(data.countryName ?? (countryType === 'india' ? 'India' : '')),
    address: String(data.address ?? ''),
    nationalIdNumber: String(data.nationalIdNumber ?? ''),
    nationalIdDocumentDataUrl: String(data.nationalIdDocumentDataUrl ?? ''),
    referenceEmail: data.referenceEmail ? normalizeEmail(String(data.referenceEmail)) : '',
    bankAccountNumber: String(data.bankAccountNumber ?? ''),
    bankIfscCode: String(data.bankIfscCode ?? ''),
    paypalPaymentLink: String(data.paypalPaymentLink ?? ''),
    paymentMethod: String(data.paymentMethod ?? ''),
    gbpBusinessName: String(data.gbpBusinessName ?? ''),
    gbpProfileUrl: String(data.gbpProfileUrl ?? ''),
    gbpRegisteredPhone: String(data.gbpRegisteredPhone ?? ''),
    profilePhotoDataUrl: String(data.profilePhotoDataUrl ?? ''),
    acceptedClauses: Array.isArray(data.acceptedClauses)
      ? data.acceptedClauses.map((c) => String(c)).filter(Boolean)
      : [],
    signatureDataUrl: String(data.signatureDataUrl ?? ''),
    submittedAt: (data.submittedAt as SalesContractRecord['submittedAt']) ?? null,
    reviewedBy: normalizeEmail(String(data.reviewedBy ?? '')),
    reviewedAt: (data.reviewedAt as SalesContractRecord['reviewedAt']) ?? null,
    reviewNote: String(data.reviewNote ?? ''),
    autoIssuedByVideoId: data.autoIssuedByVideoId ? String(data.autoIssuedByVideoId) : undefined,
    createdAt: (data.createdAt as SalesContractRecord['createdAt']) ?? null,
    updatedAt: (data.updatedAt as SalesContractRecord['updatedAt']) ?? null,
  };
}

export async function syncCrmContractCheck(
  rawEmail: string,
  approved: boolean,
  accessMode: CrmAccessMode,
  contractRefNo = '',
): Promise<void> {
  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) return;
  const emailHash = await hashEmailSha256(email);
  const path = `crmContractChecks/${emailHash}`;
  try {
    await setDoc(doc(db, 'crmContractChecks', emailHash), {
      approved,
      accessMode,
      contractRefNo: contractRefNo.trim().slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function syncAllCrmGateStatuses(
  teamAccessList: TeamAccessRecord[],
  adminsList: AdminUserRecord[],
  contracts: SalesContractRecord[],
): Promise<number> {
  const synced = new Set<string>();

  // 1. Bootstrap admins & listed admins -> admin_exempt
  const allAdmins = new Set<string>([
    ...BOOTSTRAP_ADMIN_EMAILS.map(normalizeEmail),
    ...adminsList.map((a) => normalizeEmail(a.email)),
  ]);
  for (const email of allAdmins) {
    await syncCrmContractCheck(email, true, 'admin_exempt', '');
    synced.add(email);
  }

  // 2. Operations Team members -> operations_exempt (Sales Contract does NOT apply to Operations)
  for (const member of teamAccessList) {
    const email = normalizeEmail(member.email);
    if (member.operationsAccess && !synced.has(email)) {
      await syncCrmContractCheck(email, true, 'operations_exempt', '');
      synced.add(email);
    }
  }

  // 3. Sales Contracts -> sales_approved if approved, revoked otherwise (unless exempt above)
  for (const contract of contracts) {
    const email = normalizeEmail(contract.email);
    if (synced.has(email)) continue;
    if (contract.status === 'approved') {
      await syncCrmContractCheck(email, true, 'sales_approved', contract.contractRefNo);
    } else {
      await syncCrmContractCheck(email, false, 'revoked', '');
    }
    synced.add(email);
  }

  return synced.size;
}

export async function shareSalesContracts(
  rawEmails: string[],
  adminEmail: string,
  adminUid: string,
  options: {
    invitedNote?: string;
    trainingDeadline?: string;
    alsoGrantSalesAccess?: boolean;
  } = {},
): Promise<{ sent: string[]; updated: string[]; skippedAlreadySigned: string[]; invalid: string[] }> {
  const sent: string[] = [];
  const updated: string[] = [];
  const skippedAlreadySigned: string[] = [];
  const invalid: string[] = [];

  const safeAdminEmail = normalizeEmail(adminEmail);
  const safeNote = (options.invitedNote ?? '').trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_NOTE_MAX);
  const safeDeadline = (options.trainingDeadline ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CONTRACT_DEADLINE_MAX);

  const seen = new Set<string>();
  for (const raw of rawEmails) {
    const email = normalizeEmail(raw);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    if (!isValidEmail(email)) {
      invalid.push(raw.trim());
      continue;
    }

    const path = `salesContracts/${email}`;
    const ref = doc(db, 'salesContracts', email);
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const current = snap.data();
        if (current.status === 'approved' || current.status === 'submitted') {
          skippedAlreadySigned.push(email);
        } else {
          const nextNote = safeNote || String(current.invitedNote ?? '');
          const nextDeadline = safeDeadline || String(current.trainingDeadline ?? '');
          await updateDoc(ref, {
            invitedNote: nextNote,
            trainingDeadline: nextDeadline,
            updatedAt: serverTimestamp(),
          });
          updated.push(email);
          void recordAutoBackup({
            scope: 'admin',
            collectionName: 'salesContracts',
            documentId: email,
            action: 'update',
            summary: `Updated Sales Contract invite for ${email}`,
            payload: {
              email,
              contractRefNo: String(current.contractRefNo ?? ''),
              status: String(current.status ?? 'invited'),
              invitedNote: nextNote,
              trainingDeadline: nextDeadline,
              invitedBy: safeAdminEmail,
            },
            actorUid: adminUid,
            actorEmail: safeAdminEmail,
          });
        }
      } else {
        const refNo = generateContractRefNo();
        await setDoc(ref, {
          email,
          uid: '',
          status: 'invited',
          contractRefNo: refNo,
          invitedBy: safeAdminEmail,
          invitedNote: safeNote,
          trainingDeadline: safeDeadline,
          fullName: '',
          phone: '',
          countryType: 'india',
          countryName: 'India',
          address: '',
          nationalIdNumber: '',
          nationalIdDocumentDataUrl: '',
          referenceEmail: '',
          bankAccountNumber: '',
          bankIfscCode: '',
          paypalPaymentLink: '',
          paymentMethod: '',
          gbpBusinessName: '',
          gbpProfileUrl: '',
          gbpRegisteredPhone: '',
          profilePhotoDataUrl: '',
          acceptedClauses: [],
          signatureDataUrl: '',
          submittedAt: null,
          reviewedBy: '',
          reviewedAt: null,
          reviewNote: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        sent.push(email);
        void recordAutoBackup({
          scope: 'admin',
          collectionName: 'salesContracts',
          documentId: email,
          action: 'create',
          summary: `Shared Sales Contract invite (${refNo}) to ${email}`,
          payload: {
            email,
            contractRefNo: refNo,
            status: 'invited',
            invitedBy: safeAdminEmail,
            invitedNote: safeNote,
            trainingDeadline: safeDeadline,
          },
          actorUid: adminUid,
          actorEmail: safeAdminEmail,
        });
      }

      if (options.alsoGrantSalesAccess) {
        await grantTeamAccessEmails([email], 'sales', adminUid);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return { sent, updated, skippedAlreadySigned, invalid };
}

/**
 * Automatically issues a Sales Contractor Agreement (`status: 'invited'`) for a verified
 * Sales Team learner strictly AFTER passing a certificate-attached video.
 * Idempotent: skips creation if a contract record already exists for the learner.
 */
export async function autoIssueSalesContractOnCertificatePass(
  user: User,
  qualifyingVideo: TrainingVideo,
): Promise<{ created: boolean; alreadyExists: boolean; contractRefNo: string }> {
  if (!user.email) {
    return { created: false, alreadyExists: false, contractRefNo: '' };
  }
  if (
    qualifyingVideo.certificateTrigger !== 'preliminary' &&
    qualifyingVideo.certificateTrigger !== 'course_completion'
  ) {
    return { created: false, alreadyExists: false, contractRefNo: '' };
  }

  const email = normalizeEmail(user.email);
  if (!isValidEmail(email)) {
    return { created: false, alreadyExists: false, contractRefNo: '' };
  }

  const path = `salesContracts/${email}`;
  const ref = doc(db, 'salesContracts', email);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return {
        created: false,
        alreadyExists: true,
        contractRefNo: String(existing.data().contractRefNo ?? ''),
      };
    }

    const contractRefNo = generateContractRefNo();
    const invitedNote = `Auto-issued after passing certificate module: ${qualifyingVideo.title}`.slice(
      0,
      BLUEPRINT_LIMITS.CONTRACT_NOTE_MAX,
    );

    await setDoc(ref, {
      email,
      uid: '',
      status: 'invited',
      contractRefNo,
      invitedBy: 'admin@racforge.com',
      invitedNote,
      trainingDeadline: '',
      fullName: '',
      phone: '',
      countryType: 'india',
      countryName: 'India',
      address: '',
      nationalIdNumber: '',
      nationalIdDocumentDataUrl: '',
      referenceEmail: '',
      bankAccountNumber: '',
      bankIfscCode: '',
      paypalPaymentLink: '',
      paymentMethod: '',
      gbpBusinessName: '',
      gbpProfileUrl: '',
      gbpRegisteredPhone: '',
      profilePhotoDataUrl: '',
      acceptedClauses: [],
      signatureDataUrl: '',
      submittedAt: null,
      reviewedBy: '',
      reviewedAt: null,
      reviewNote: '',
      autoIssuedByVideoId: qualifyingVideo.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    void recordAutoBackup({
      scope: 'learner',
      collectionName: 'salesContracts',
      documentId: email,
      action: 'create',
      summary: `Auto-issued Sales Contract (${contractRefNo}) after certificate pass: ${qualifyingVideo.title}`,
      payload: {
        email,
        contractRefNo,
        status: 'invited',
        invitedBy: 'admin@racforge.com',
        autoIssuedByVideoId: qualifyingVideo.id,
      },
      actorUid: user.uid,
      actorEmail: email,
    });

    return { created: true, alreadyExists: false, contractRefNo };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function submitSalesContract(
  user: User,
  input: SalesContractSubmissionInput,
): Promise<void> {
  if (!user.email) {
    throw new Error('Verified Google account email is required to sign the contract.');
  }
  const email = normalizeEmail(user.email);
  const path = `salesContracts/${email}`;
  const ref = doc(db, 'salesContracts', email);

  const safeFullName = input.fullName.trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const safePhone = input.phone.trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_PHONE_MAX);
  const safeCountryName = (
    input.countryType === 'india' ? 'India' : input.countryName.trim()
  ).slice(0, BLUEPRINT_LIMITS.CONTRACT_COUNTRY_MAX);
  const safeAddress = input.address.trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_ADDRESS_MAX);
  const safeNationalId = input.nationalIdNumber
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CONTRACT_NATIONAL_ID_MAX);
  const safeNationalIdDoc = (input.nationalIdDocumentDataUrl ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CONTRACT_IMAGE_DATA_URL_MAX);
  if (
    safeNationalIdDoc.length < 30 ||
    !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(safeNationalIdDoc)
  ) {
    throw new Error('Uploading a clear National ID proof image is mandatory before signing.');
  }
  const rawReferenceEmail = (input.referenceEmail ?? '').trim();
  const safeReferenceEmail = rawReferenceEmail ? normalizeEmail(rawReferenceEmail) : '';
  if (safeReferenceEmail && !isValidEmail(safeReferenceEmail)) {
    throw new Error('Please enter a valid Reference Email ID, or leave it blank.');
  }

  const safeBankAccount =
    input.countryType === 'india'
      ? (input.bankAccountNumber ?? '').trim().slice(0, BLUEPRINT_LIMITS.BANK_ACCOUNT_MAX)
      : '';
  const safeBankIfsc =
    input.countryType === 'india'
      ? normalizeIfscCode(input.bankIfscCode ?? '').slice(0, BLUEPRINT_LIMITS.BANK_IFSC_MAX)
      : '';
  const safePaypalLink =
    input.countryType === 'international'
      ? (input.paypalPaymentLink ?? '').trim().slice(0, BLUEPRINT_LIMITS.PAYPAL_LINK_MAX)
      : '';

  if (input.countryType === 'india') {
    if (!isValidBankAccountNumber(safeBankAccount)) {
      throw new Error('Bank Account Number (6–34 digits) is mandatory for contractors in India.');
    }
    if (!isValidIfscCode(safeBankIfsc)) {
      throw new Error(
        'A valid 11-character IFSC Code (e.g. HDFC0001234) is mandatory for contractors in India.',
      );
    }
  } else {
    if (!isValidPayPalPaymentLink(safePaypalLink)) {
      throw new Error(
        'A valid PayPal payment link (https://paypal.me/... or https://www.paypal.com/...) is mandatory for international contractors.',
      );
    }
  }

  const computedPayment = formatStructuredPayoutSummary({
    countryType: input.countryType,
    bankAccountNumber: safeBankAccount,
    bankIfscCode: safeBankIfsc,
    paypalPaymentLink: safePaypalLink,
  });
  const safePayment = (computedPayment || input.paymentMethod.trim()).slice(
    0,
    BLUEPRINT_LIMITS.CONTRACT_PAYMENT_MAX,
  );

  const safeGbp = input.gbpBusinessName.trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_GBP_MAX);
  const safeGbpUrl = input.gbpProfileUrl.trim().slice(0, BLUEPRINT_LIMITS.GBP_URL_MAX);
  const safeGbpPhone = input.gbpRegisteredPhone
    .trim()
    .slice(0, BLUEPRINT_LIMITS.CONTRACT_PHONE_MAX);

  if (safeGbp.length < 2) {
    throw new Error('Google Business Profile Business Name is mandatory.');
  }
  if (!isValidGbpProfileUrl(safeGbpUrl)) {
    throw new Error('A valid Google Business Profile Link (https://...) is mandatory.');
  }
  if (safeGbpPhone.length < 6) {
    throw new Error('Google Business Profile Registered Mobile Number is mandatory.');
  }

  const safeClauses = Array.from(new Set(input.acceptedClauses)).slice(0, 20);

  try {
    await updateDoc(ref, {
      uid: user.uid,
      status: 'submitted',
      fullName: safeFullName,
      phone: safePhone,
      countryType: input.countryType,
      countryName: safeCountryName,
      address: safeAddress,
      nationalIdNumber: safeNationalId,
      nationalIdDocumentDataUrl: safeNationalIdDoc,
      referenceEmail: safeReferenceEmail,
      bankAccountNumber: safeBankAccount,
      bankIfscCode: safeBankIfsc,
      paypalPaymentLink: safePaypalLink,
      paymentMethod: safePayment,
      gbpBusinessName: safeGbp,
      gbpProfileUrl: safeGbpUrl,
      gbpRegisteredPhone: safeGbpPhone,
      profilePhotoDataUrl: input.profilePhotoDataUrl.slice(
        0,
        BLUEPRINT_LIMITS.CONTRACT_IMAGE_DATA_URL_MAX,
      ),
      acceptedClauses: safeClauses,
      signatureDataUrl: input.signatureDataUrl.slice(
        0,
        BLUEPRINT_LIMITS.CONTRACT_IMAGE_DATA_URL_MAX,
      ),
      submittedAt: serverTimestamp(),
      reviewedBy: '',
      reviewedAt: null,
      reviewNote: '',
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'learner',
      collectionName: 'salesContracts',
      documentId: email,
      action: 'update',
      summary: `Signed & submitted Sales Contractor Agreement — ${safeFullName} (${safeCountryName})`,
      payload: {
        email,
        uid: user.uid,
        status: 'submitted',
        fullName: safeFullName,
        phone: safePhone,
        countryType: input.countryType,
        countryName: safeCountryName,
        address: safeAddress,
        nationalIdNumber: safeNationalId,
        hasNationalIdDocument: safeNationalIdDoc.length >= 30,
        referenceEmail: safeReferenceEmail,
        bankAccountNumber: safeBankAccount,
        bankIfscCode: safeBankIfsc,
        paypalPaymentLink: safePaypalLink,
        paymentMethod: safePayment,
        gbpBusinessName: safeGbp,
        gbpProfileUrl: safeGbpUrl,
        gbpRegisteredPhone: safeGbpPhone,
        acceptedClauses: safeClauses,
        hasProfilePhoto: input.profilePhotoDataUrl.length >= 30,
        hasSignature: input.signatureDataUrl.length >= 30,
        submittedAtIso: new Date().toISOString(),
      },
      actorUid: user.uid,
      actorEmail: email,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function approveSalesContract(
  contract: SalesContractRecord,
  adminEmail: string,
  reviewNote = '',
): Promise<void> {
  const email = normalizeEmail(contract.email);
  const path = `salesContracts/${email}`;
  const refNo = contract.contractRefNo || generateContractRefNo();
  const safeNote = reviewNote.trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_NOTE_MAX);

  try {
    await updateDoc(doc(db, 'salesContracts', email), {
      status: 'approved',
      contractRefNo: refNo,
      reviewedBy: normalizeEmail(adminEmail),
      reviewedAt: serverTimestamp(),
      reviewNote: safeNote,
      updatedAt: serverTimestamp(),
    });
    await syncCrmContractCheck(email, true, 'sales_approved', refNo);
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'salesContracts',
      documentId: email,
      action: 'update',
      summary: `Approved Sales Contract (${refNo}) for ${contract.fullName || email}`,
      payload: {
        email,
        contractRefNo: refNo,
        status: 'approved',
        fullName: contract.fullName,
        phone: contract.phone,
        countryType: contract.countryType,
        countryName: contract.countryName,
        address: contract.address,
        nationalIdNumber: contract.nationalIdNumber,
        referenceEmail: contract.referenceEmail,
        bankAccountNumber: contract.bankAccountNumber,
        bankIfscCode: contract.bankIfscCode,
        paypalPaymentLink: contract.paypalPaymentLink,
        paymentMethod: contract.paymentMethod,
        gbpBusinessName: contract.gbpBusinessName,
        gbpProfileUrl: contract.gbpProfileUrl,
        gbpRegisteredPhone: contract.gbpRegisteredPhone,
        acceptedClauses: contract.acceptedClauses,
        reviewedBy: normalizeEmail(adminEmail),
        reviewNote: safeNote,
        approvedAtIso: new Date().toISOString(),
      },
      actorEmail: adminEmail,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function requestSalesContractChanges(
  rawEmail: string,
  adminEmail: string,
  reviewNote: string,
  isExemptFromSalesGate = false,
): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const path = `salesContracts/${email}`;
  const safeNote = reviewNote.trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_NOTE_MAX);

  try {
    await updateDoc(doc(db, 'salesContracts', email), {
      status: 'changes_requested',
      reviewedBy: normalizeEmail(adminEmail),
      reviewedAt: serverTimestamp(),
      reviewNote: safeNote,
      updatedAt: serverTimestamp(),
    });
    if (!isExemptFromSalesGate) {
      await syncCrmContractCheck(email, false, 'revoked', '');
    }
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'salesContracts',
      documentId: email,
      action: 'update',
      summary: `Requested Sales Contract revisions from ${email}`,
      payload: {
        email,
        status: 'changes_requested',
        reviewedBy: normalizeEmail(adminEmail),
        reviewNote: safeNote,
      },
      actorEmail: adminEmail,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSalesContract(
  rawEmail: string,
  isExemptFromSalesGate = false,
): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const path = `salesContracts/${email}`;
  const ref = doc(db, 'salesContracts', email);
  try {
    let existingPayload: Record<string, unknown> = { email };
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        existingPayload = { email, ...(snap.data() as Record<string, unknown>) };
      }
    } catch {
      // Proceed even if pre-read fails
    }
    await deleteDoc(ref);
    if (!isExemptFromSalesGate) {
      await syncCrmContractCheck(email, false, 'revoked', '');
    }
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'salesContracts',
      documentId: email,
      action: 'delete',
      summary: `Deleted Sales Contract record for ${email} (metadata archived)`,
      payload: existingPayload,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeAllSalesContracts(
  onData: (contracts: SalesContractRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'salesContracts'), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapSalesContract(d.id, d.data() as Record<string, unknown>),
      );
      const rank = (s: SalesContractStatus) =>
        s === 'submitted' ? 0 : s === 'changes_requested' ? 1 : s === 'invited' ? 2 : 3;
      list.sort((a, b) => {
        const diff = rank(a.status) - rank(b.status);
        if (diff !== 0) return diff;
        const aMs = a.updatedAt ? a.updatedAt.toMillis() : 0;
        const bMs = b.updatedAt ? b.updatedAt.toMillis() : 0;
        return bMs - aMs;
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'salesContracts');
    },
  );
}

export function subscribeMySalesContract(
  userEmail: string,
  onData: (contract: SalesContractRecord | null) => void,
): Unsubscribe {
  const email = normalizeEmail(userEmail);
  if (!email) {
    onData(null);
    return () => {};
  }
  const ref = doc(db, 'salesContracts', email);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapSalesContract(snap.id, snap.data() as Record<string, unknown>));
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, `salesContracts/${email}`);
    },
  );
}

// ---------------------------------------------------------------------------
// Automatic Change-Triggered Cloud Backups & Recovery
// ---------------------------------------------------------------------------

export function subscribeBackupSnapshots(
  onData: (snapshots: BackupSnapshotRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'backupSnapshots'),
    orderBy('createdAt', 'desc'),
    limit(200),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: BackupSnapshotRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        const scope: BackupScope = data.scope === 'learner' ? 'learner' : 'admin';
        const rawAction = String(data.action ?? 'update');
        const action: BackupAction =
          rawAction === 'create' || rawAction === 'delete' ? rawAction : 'update';
        const rawCol = String(data.collectionName ?? 'users');
        const collectionName: BackupCollectionName =
          rawCol === 'videos' ||
          rawCol === 'teamAccess' ||
          rawCol === 'admins' ||
          rawCol === 'progress' ||
          rawCol === 'accessRequests' ||
          rawCol === 'salesContracts' ||
          rawCol === 'customAudiences' ||
          rawCol === 'audiencePayments' ||
          rawCol === 'portalSettings'
            ? rawCol
            : 'users';
        return {
          id: d.id,
          scope,
          collectionName,
          documentId: String(data.documentId ?? ''),
          action,
          actorUid: String(data.actorUid ?? ''),
          actorEmail: normalizeEmail(String(data.actorEmail ?? '')),
          summary: String(data.summary ?? ''),
          payloadJson: String(data.payloadJson ?? '{}'),
          createdAt: data.createdAt ?? null,
        };
      });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'backupSnapshots');
    },
  );
}

export async function restoreVideoFromBackup(
  snapshot: BackupSnapshotRecord,
  adminUid: string,
): Promise<string> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(snapshot.payloadJson) as Record<string, unknown>;
  } catch {
    throw new Error('This backup snapshot payload could not be parsed.');
  }
  const title = String(parsed.title ?? '').trim();
  const driveUrl = String(parsed.driveUrl ?? '').trim();
  const driveFileId = String(parsed.driveFileId ?? '').trim();
  if (!title || !driveUrl || !driveFileId) {
    throw new Error(
      'This snapshot only contains partial metadata (e.g. an order change) and cannot be restored as a full video.',
    );
  }
  const rawAudiences = Array.isArray(parsed.audiences)
    ? parsed.audiences.filter(
        (a): a is TrackSegment => a === 'operations' || a === 'sales' || a === 'custom',
      )
    : deriveAudiencesFromLegacy((parsed.segment as Segment) ?? 'operations');
  const rawCustomAudienceIds = Array.isArray(parsed.customAudienceIds)
    ? parsed.customAudienceIds.map((id) => String(id))
    : [];
  const rawCustomAudienceOrders =
    parsed.customAudienceOrders && typeof parsed.customAudienceOrders === 'object'
      ? (parsed.customAudienceOrders as Record<string, number>)
      : {};
  const rawCustomEmails = Array.isArray(parsed.customEmails)
    ? parsed.customEmails.map((e) => String(e))
    : [];
  const rawTrackOrders =
    parsed.trackOrders && typeof parsed.trackOrders === 'object'
      ? (parsed.trackOrders as TrackOrdersMap)
      : { operations: Number(parsed.orderIndex ?? 1) || 1 };
  const rawStage: OnboardingStage =
    parsed.onboardingStage === 'post_onboarding' ? 'post_onboarding' : 'pre_onboarding';
  const rawPdfs: PdfResource[] = Array.isArray(parsed.pdfResources)
    ? parsed.pdfResources
        .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
        .map((p) => ({ title: String(p.title ?? ''), url: String(p.url ?? '') }))
    : [];
  const rawTrigger = String(parsed.completionPopupTrigger ?? 'after_quiz_pass');
  const completionPopupTrigger: CompletionPopupTrigger =
    rawTrigger === 'after_video_watch' || rawTrigger === 'both' ? rawTrigger : 'after_quiz_pass';
  const rawQuestions: QuizQuestion[] = Array.isArray(parsed.questions)
    ? (parsed.questions as QuizQuestion[])
    : [];

  const rawCertTrigger = String(parsed.certificateTrigger ?? 'none');
  const certificateTrigger: CertificateTrigger =
    rawCertTrigger === 'preliminary' || rawCertTrigger === 'course_completion'
      ? rawCertTrigger
      : 'none';

  return createTrainingVideo(
    {
      title: `${title} (Restored)`.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
      description: String(parsed.description ?? ''),
      driveUrl,
      driveFileId,
      audiences: rawAudiences.length > 0 || rawCustomAudienceIds.length > 0 ? rawAudiences : ['operations'],
      customAudienceIds: rawCustomAudienceIds,
      customAudienceOrders: rawCustomAudienceOrders,
      trackOrders: rawTrackOrders,
      onboardingStage: rawStage,
      customEmails: rawCustomEmails,
      pdfResources: rawPdfs,
      completionPopupTitle: String(parsed.completionPopupTitle ?? ''),
      completionPopupText: String(parsed.completionPopupText ?? ''),
      completionPopupTrigger,
      certificateTrigger,
      certificateCourseTitle: String(parsed.certificateCourseTitle ?? ''),
      passingScore: Number(parsed.passingScore ?? 70) || 70,
      questions: rawQuestions,
    },
    adminUid,
  );
}

export async function restoreTeamAccessFromBackup(
  snapshot: BackupSnapshotRecord,
  adminUid: string,
): Promise<string> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(snapshot.payloadJson) as Record<string, unknown>;
  } catch {
    throw new Error('This backup snapshot payload could not be parsed.');
  }
  const source =
    parsed.previous && typeof parsed.previous === 'object'
      ? (parsed.previous as Record<string, unknown>)
      : parsed;
  const email = normalizeEmail(String(source.email ?? parsed.email ?? snapshot.documentId ?? ''));
  if (!isValidEmail(email)) {
    throw new Error('No valid email address found in this team access backup.');
  }
  const restoredTeams: TrackSegment[] = [];
  if (source.operationsAccess === true) {
    await grantTeamAccessEmails([email], 'operations', adminUid);
    restoredTeams.push('operations');
  }
  if (source.salesAccess === true) {
    await grantTeamAccessEmails([email], 'sales', adminUid);
    restoredTeams.push('sales');
  }
  if (source.customAccess === true) {
    await grantTeamAccessEmails([email], 'custom', adminUid);
    restoredTeams.push('custom');
  }
  if (restoredTeams.length === 0) {
    throw new Error('This snapshot had no active team windows to restore.');
  }
  return `${email} (${restoredTeams.join(', ')})`;
}

// ---------------------------------------------------------------------------
// Unlimited Named Custom Audiences, Custom Certificates & Optional Razorpay Paywalls
// ---------------------------------------------------------------------------

function mapCustomAudience(id: string, data: Record<string, unknown>): CustomAudienceRecord {
  const rawMode = String(data.paymentMode ?? 'free');
  const paymentMode: CustomAudiencePaymentMode =
    rawMode === 'before_course' || rawMode === 'before_certificate' ? rawMode : 'free';
  const rawCurrency = String(data.paymentCurrency ?? 'INR');
  const paymentCurrency: CustomAudienceCurrency = rawCurrency === 'USD' ? 'USD' : 'INR';
  const rawAmount = Number(data.paymentAmount ?? 0);
  const paymentAmount = Number.isFinite(rawAmount) ? Math.max(0, Math.min(1000000, rawAmount)) : 0;

  return {
    id,
    name: String(data.name ?? ''),
    certificateTitle: String(data.certificateTitle ?? ''),
    description: String(data.description ?? ''),
    paymentMode,
    paymentAmount,
    paymentCurrency,
    createdBy: String(data.createdBy ?? ''),
    createdAt: (data.createdAt as CustomAudienceRecord['createdAt']) ?? null,
    updatedAt: (data.updatedAt as CustomAudienceRecord['updatedAt']) ?? null,
  };
}

export interface SaveCustomAudienceInput {
  name: string;
  certificateTitle: string;
  description?: string;
  paymentMode: CustomAudiencePaymentMode;
  paymentAmount: number;
  paymentCurrency: CustomAudienceCurrency;
}

export function subscribeAllCustomAudiences(
  onData: (audiences: CustomAudienceRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'customAudiences'), limit(200));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapCustomAudience(d.id, d.data() as Record<string, unknown>),
      );
      list.sort((a, b) => a.name.localeCompare(b.name));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'customAudiences');
    },
  );
}

/**
 * Subscribes to specific Custom Audience docs by ID using individual `doc()` listeners
 * so learners only need `allow get` (zero collection-wide list leak).
 */
export function subscribeCustomAudiencesByIds(
  audienceIds: string[],
  onData: (audiences: CustomAudienceRecord[]) => void,
): Unsubscribe {
  const uniqueIds = Array.from(
    new Set(audienceIds.filter((id) => id && BLUEPRINT_LIMITS.ID_PATTERN.test(id))),
  );
  if (uniqueIds.length === 0) {
    onData([]);
    return () => {};
  }

  const recordMap = new Map<string, CustomAudienceRecord>();
  const emit = () => {
    const list = Array.from(recordMap.values()).sort((a, b) => a.name.localeCompare(b.name));
    onData(list);
  };

  const unsubs = uniqueIds.map((id) =>
    onSnapshot(
      doc(db, 'customAudiences', id),
      (snap) => {
        if (snap.exists()) {
          recordMap.set(id, mapCustomAudience(snap.id, snap.data() as Record<string, unknown>));
        } else {
          recordMap.delete(id);
        }
        emit();
      },
      (error) => {
        console.warn(`Custom audience listener skipped for ${id}:`, error);
      },
    ),
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}

export async function createCustomAudience(
  input: SaveCustomAudienceInput,
  adminUid: string,
): Promise<string> {
  const name = input.name.trim().slice(0, BLUEPRINT_LIMITS.AUDIENCE_NAME_MAX);
  const certificateTitle = input.certificateTitle
    .trim()
    .slice(0, BLUEPRINT_LIMITS.AUDIENCE_CERT_TITLE_MAX);
  const description = (input.description ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.AUDIENCE_DESC_MAX);
  const paymentMode: CustomAudiencePaymentMode =
    input.paymentMode === 'before_course' || input.paymentMode === 'before_certificate'
      ? input.paymentMode
      : 'free';
  const paymentCurrency: CustomAudienceCurrency = input.paymentCurrency === 'USD' ? 'USD' : 'INR';
  const paymentAmount =
    paymentMode === 'free'
      ? 0
      : Math.max(1, Math.min(1000000, Math.round(Number(input.paymentAmount) || 0)));

  if (name.length < 2) {
    throw new Error('Custom audience name must be at least 2 characters.');
  }
  if (certificateTitle.length < 2) {
    throw new Error('Custom certificate title must be at least 2 characters.');
  }

  const audienceId = makeSafeId('aud');
  const path = `customAudiences/${audienceId}`;
  try {
    await setDoc(doc(db, 'customAudiences', audienceId), {
      name,
      certificateTitle,
      description,
      paymentMode,
      paymentAmount,
      paymentCurrency,
      createdBy: adminUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'customAudiences',
      documentId: audienceId,
      action: 'create',
      summary: `Created custom audience "${name}" (cert: "${certificateTitle}")`,
      payload: {
        id: audienceId,
        name,
        certificateTitle,
        description,
        paymentMode,
        paymentAmount,
        paymentCurrency,
      },
      actorUid: adminUid,
    });
    return audienceId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomAudience(
  audienceId: string,
  input: SaveCustomAudienceInput,
  adminUid: string,
): Promise<void> {
  const name = input.name.trim().slice(0, BLUEPRINT_LIMITS.AUDIENCE_NAME_MAX);
  const certificateTitle = input.certificateTitle
    .trim()
    .slice(0, BLUEPRINT_LIMITS.AUDIENCE_CERT_TITLE_MAX);
  const description = (input.description ?? '')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.AUDIENCE_DESC_MAX);
  const paymentMode: CustomAudiencePaymentMode =
    input.paymentMode === 'before_course' || input.paymentMode === 'before_certificate'
      ? input.paymentMode
      : 'free';
  const paymentCurrency: CustomAudienceCurrency = input.paymentCurrency === 'USD' ? 'USD' : 'INR';
  const paymentAmount =
    paymentMode === 'free'
      ? 0
      : Math.max(1, Math.min(1000000, Math.round(Number(input.paymentAmount) || 0)));

  if (name.length < 2) {
    throw new Error('Custom audience name must be at least 2 characters.');
  }
  if (certificateTitle.length < 2) {
    throw new Error('Custom certificate title must be at least 2 characters.');
  }

  const path = `customAudiences/${audienceId}`;
  try {
    await updateDoc(doc(db, 'customAudiences', audienceId), {
      name,
      certificateTitle,
      description,
      paymentMode,
      paymentAmount,
      paymentCurrency,
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'customAudiences',
      documentId: audienceId,
      action: 'update',
      summary: `Updated custom audience "${name}" (${paymentMode})`,
      payload: {
        id: audienceId,
        name,
        certificateTitle,
        description,
        paymentMode,
        paymentAmount,
        paymentCurrency,
      },
      actorUid: adminUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomAudience(
  audienceId: string,
  adminUid: string,
): Promise<void> {
  const path = `customAudiences/${audienceId}`;
  try {
    const snap = await getDoc(doc(db, 'customAudiences', audienceId));
    const existingData = snap.exists() ? snap.data() : { id: audienceId };
    await deleteDoc(doc(db, 'customAudiences', audienceId));
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'customAudiences',
      documentId: audienceId,
      action: 'delete',
      summary: `Deleted custom audience "${String(existingData.name ?? audienceId)}"`,
      payload: { id: audienceId, ...existingData },
      actorUid: adminUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function grantCustomAudienceEmails(
  rawEmails: string[],
  audienceId: string,
  adminUid: string,
): Promise<{ added: string[]; invalid: string[] }> {
  const added: string[] = [];
  const invalid: string[] = [];
  if (!audienceId || !BLUEPRINT_LIMITS.ID_PATTERN.test(audienceId)) {
    throw new Error('Valid custom audience ID is required.');
  }

  for (const raw of rawEmails) {
    const email = normalizeEmail(raw);
    if (!email) continue;
    if (!isValidEmail(email)) {
      invalid.push(raw.trim());
      continue;
    }

    const path = `teamAccess/${email}`;
    const ref = doc(db, 'teamAccess', email);
    try {
      const snap = await getDoc(ref);
      const existed = snap.exists();
      const prevData = existed ? (snap.data() as Partial<TeamAccessRecord>) : {};
      const prevIds = Array.isArray(prevData.customAudienceIds)
        ? prevData.customAudienceIds.filter(Boolean)
        : [];
      const nextIds = Array.from(new Set([...prevIds, audienceId])).slice(
        0,
        BLUEPRINT_LIMITS.MAX_CUSTOM_AUDIENCES_PER_RECORD,
      );

      if (existed) {
        await updateDoc(ref, {
          customAudienceIds: nextIds,
          updatedBy: adminUid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          email,
          displayName: '',
          operationsAccess: false,
          salesAccess: false,
          customAccess: false,
          customAudienceIds: nextIds,
          updatedBy: adminUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      added.push(email);
      void recordAutoBackup({
        scope: 'admin',
        collectionName: 'teamAccess',
        documentId: email,
        action: existed ? 'update' : 'create',
        summary: `Added ${email} to custom audience ${audienceId}`,
        payload: {
          email,
          customAudienceIds: nextIds,
          addedAudienceId: audienceId,
        },
        actorUid: adminUid,
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return { added, invalid };
}

export async function revokeCustomAudienceEmail(
  emailInput: string,
  audienceId: string,
  adminUid: string,
): Promise<void> {
  const email = normalizeEmail(emailInput);
  const path = `teamAccess/${email}`;
  const ref = doc(db, 'teamAccess', email);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const current = snap.data() as Partial<TeamAccessRecord>;
    const prevIds = Array.isArray(current.customAudienceIds)
      ? current.customAudienceIds.filter(Boolean)
      : [];
    const nextIds = prevIds.filter((id) => id !== audienceId);
    const nextOps = Boolean(current.operationsAccess);
    const nextSales = Boolean(current.salesAccess);
    const nextCustom = Boolean(current.customAccess);
    const deletedCompletely = !nextOps && !nextSales && !nextCustom && nextIds.length === 0;

    if (deletedCompletely) {
      await deleteDoc(ref);
    } else {
      await updateDoc(ref, {
        customAudienceIds: nextIds,
        updatedBy: adminUid,
        updatedAt: serverTimestamp(),
      });
    }
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'teamAccess',
      documentId: email,
      action: deletedCompletely ? 'delete' : 'update',
      summary: `Removed ${email} from custom audience ${audienceId}`,
      payload: {
        email,
        removedAudienceId: audienceId,
        nextCustomAudienceIds: nextIds,
      },
      actorUid: adminUid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ---------------------------------------------------------------------------
// Custom Audience Payment & Waiver Records (Razorpay Integration)
// ---------------------------------------------------------------------------

function mapAudiencePayment(id: string, data: Record<string, unknown>): AudiencePaymentRecord {
  const rawMode = String(data.paymentMode ?? 'free');
  const paymentMode: CustomAudiencePaymentMode =
    rawMode === 'before_course' || rawMode === 'before_certificate' ? rawMode : 'free';
  const rawCurrency = String(data.currency ?? 'INR');
  const currency: CustomAudienceCurrency = rawCurrency === 'USD' ? 'USD' : 'INR';
  const rawStatus = String(data.status ?? 'paid');
  const status: AudiencePaymentStatus = rawStatus === 'waived' ? 'waived' : 'paid';

  return {
    id,
    uid: String(data.uid ?? ''),
    userEmail: normalizeEmail(String(data.userEmail ?? '')),
    audienceId: String(data.audienceId ?? ''),
    paymentMode,
    amount: Number(data.amount ?? 0),
    currency,
    status,
    razorpayOrderId: String(data.razorpayOrderId ?? ''),
    razorpayPaymentId: String(data.razorpayPaymentId ?? ''),
    verificationSignature: String(data.verificationSignature ?? ''),
    paidAt: (data.paidAt as AudiencePaymentRecord['paidAt']) ?? null,
    updatedBy: String(data.updatedBy ?? ''),
    createdAt: (data.createdAt as AudiencePaymentRecord['createdAt']) ?? null,
    updatedAt: (data.updatedAt as AudiencePaymentRecord['updatedAt']) ?? null,
  };
}

export function subscribeMyAudiencePayments(
  uid: string,
  onData: (paymentsMap: Record<string, AudiencePaymentRecord>) => void,
): Unsubscribe {
  if (!uid) {
    onData({});
    return () => {};
  }
  const q = query(collection(db, 'audiencePayments'), where('uid', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const map: Record<string, AudiencePaymentRecord> = {};
      snapshot.docs.forEach((d) => {
        const rec = mapAudiencePayment(d.id, d.data() as Record<string, unknown>);
        map[rec.audienceId] = rec;
      });
      onData(map);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'audiencePayments');
    },
  );
}

export function subscribeAllAudiencePayments(
  onData: (records: AudiencePaymentRecord[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'audiencePayments'), limit(1000));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        mapAudiencePayment(d.id, d.data() as Record<string, unknown>),
      );
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'audiencePayments');
    },
  );
}

export async function recordVerifiedAudiencePayment(params: {
  user: User;
  audience: CustomAudienceRecord;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  verificationSignature: string;
}): Promise<void> {
  const { user, audience, razorpayOrderId, razorpayPaymentId, verificationSignature } = params;
  if (!user.email) {
    throw new Error('Verified email is required to record payment.');
  }
  const email = normalizeEmail(user.email);
  const paymentId = `${user.uid}_${audience.id}`;
  const path = `audiencePayments/${paymentId}`;
  const ref = doc(db, 'audiencePayments', paymentId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        paymentMode: audience.paymentMode,
        amount: audience.paymentAmount,
        currency: audience.paymentCurrency,
        status: 'paid',
        razorpayOrderId: razorpayOrderId.trim().slice(0, 128),
        razorpayPaymentId: razorpayPaymentId.trim().slice(0, 128),
        verificationSignature: verificationSignature.trim().toLowerCase().slice(0, 128),
        paidAt: serverTimestamp(),
        updatedBy: email,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: user.uid,
        userEmail: email,
        audienceId: audience.id,
        paymentMode: audience.paymentMode,
        amount: audience.paymentAmount,
        currency: audience.paymentCurrency,
        status: 'paid',
        razorpayOrderId: razorpayOrderId.trim().slice(0, 128),
        razorpayPaymentId: razorpayPaymentId.trim().slice(0, 128),
        verificationSignature: verificationSignature.trim().toLowerCase().slice(0, 128),
        paidAt: serverTimestamp(),
        updatedBy: email,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    void recordAutoBackup({
      scope: 'learner',
      collectionName: 'audiencePayments',
      documentId: paymentId,
      action: snap.exists() ? 'update' : 'create',
      summary: `Verified Razorpay payment (${audience.paymentCurrency} ${audience.paymentAmount}) for "${audience.name}" — ${email}`,
      payload: {
        paymentId,
        uid: user.uid,
        userEmail: email,
        audienceId: audience.id,
        audienceName: audience.name,
        amount: audience.paymentAmount,
        currency: audience.paymentCurrency,
        razorpayOrderId,
        razorpayPaymentId,
        status: 'paid',
      },
      actorUid: user.uid,
      actorEmail: email,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setAdminAudiencePaymentWaiver(params: {
  learnerUid: string;
  learnerEmail: string;
  audience: CustomAudienceRecord;
  adminEmail: string;
}): Promise<void> {
  const email = normalizeEmail(params.learnerEmail);
  const paymentId = `${params.learnerUid}_${params.audience.id}`;
  const path = `audiencePayments/${paymentId}`;
  const ref = doc(db, 'audiencePayments', paymentId);

  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        status: 'waived',
        paymentMode: params.audience.paymentMode,
        amount: 0,
        currency: params.audience.paymentCurrency,
        updatedBy: normalizeEmail(params.adminEmail),
        paidAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: params.learnerUid,
        userEmail: email,
        audienceId: params.audience.id,
        paymentMode: params.audience.paymentMode,
        amount: 0,
        currency: params.audience.paymentCurrency,
        status: 'waived',
        razorpayOrderId: '',
        razorpayPaymentId: '',
        verificationSignature: '',
        paidAt: serverTimestamp(),
        updatedBy: normalizeEmail(params.adminEmail),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'audiencePayments',
      documentId: paymentId,
      action: snap.exists() ? 'update' : 'create',
      summary: `Waived fee for ${email} in "${params.audience.name}"`,
      payload: {
        paymentId,
        learnerUid: params.learnerUid,
        learnerEmail: email,
        audienceId: params.audience.id,
        status: 'waived',
      },
      actorEmail: params.adminEmail,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function revokeAdminAudiencePaymentWaiver(
  learnerUid: string,
  audienceId: string,
): Promise<void> {
  const paymentId = `${learnerUid}_${audienceId}`;
  const path = `audiencePayments/${paymentId}`;
  try {
    await deleteDoc(doc(db, 'audiencePayments', paymentId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------------------------------------------------------------------------
// Global Portal Settings (e.g. Google Business Profile Tutorial Video URL)
// ---------------------------------------------------------------------------

export function subscribePortalSettings(
  onData: (settings: PortalSettingsRecord) => void,
): Unsubscribe {
  const ref = doc(db, 'portalSettings', 'general');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData({ gbpGuideVideoUrl: '', updatedBy: '', updatedAt: null });
        return;
      }
      const data = snap.data();
      onData({
        gbpGuideVideoUrl: String(data.gbpGuideVideoUrl ?? ''),
        updatedBy: String(data.updatedBy ?? ''),
        updatedAt: (data.updatedAt as PortalSettingsRecord['updatedAt']) ?? null,
      });
    },
    (error) => {
      console.warn('Portal settings listener fallback:', error);
      onData({ gbpGuideVideoUrl: '', updatedBy: '', updatedAt: null });
    },
  );
}

export async function savePortalSettings(
  gbpGuideVideoUrl: string,
  adminEmail: string,
): Promise<void> {
  const cleanUrl = gbpGuideVideoUrl.trim().slice(0, 500);
  if (cleanUrl && !/^https:\/\/.+/i.test(cleanUrl)) {
    throw new Error('Google Business Profile Tutorial Video Link must start with https://');
  }
  const path = 'portalSettings/general';
  try {
    await setDoc(doc(db, 'portalSettings', 'general'), {
      gbpGuideVideoUrl: cleanUrl,
      updatedBy: normalizeEmail(adminEmail) || 'admin@racforge.com',
      updatedAt: serverTimestamp(),
    });
    void recordAutoBackup({
      scope: 'admin',
      collectionName: 'portalSettings',
      documentId: 'general',
      action: 'update',
      summary: `Updated Portal Settings (GBP Tutorial Video Link)`,
      payload: { gbpGuideVideoUrl: cleanUrl },
      actorEmail: adminEmail,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
