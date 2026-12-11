import type { Timestamp } from 'firebase/firestore';

export type Segment = 'sales' | 'operations' | 'both' | 'custom' | 'custom_list';
export type TrackSegment = 'sales' | 'operations' | 'custom';
export type OnboardingStage = 'pre_onboarding' | 'post_onboarding';
export type CompletionPopupTrigger = 'after_quiz_pass' | 'after_video_watch' | 'both';
export type CertificateTrigger = 'none' | 'preliminary' | 'course_completion';

export type CustomAudiencePaymentMode = 'free' | 'before_course' | 'before_certificate';
export type CustomAudienceCurrency = 'INR' | 'USD';
export type AudiencePaymentStatus = 'paid' | 'waived';

export const BLUEPRINT_LIMITS = {
  TITLE_MAX: 200,
  DESCRIPTION_MAX: 1000,
  DRIVE_URL_MAX: 500,
  DRIVE_FILE_ID_MAX: 128,
  EMAIL_MAX: 254,
  DISPLAY_NAME_MAX: 120,
  MAX_QUESTIONS: 50,
  MAX_CUSTOM_EMAILS: 50,
  MAX_PDF_RESOURCES: 10,
  PDF_TITLE_MAX: 150,
  PDF_URL_MAX: 500,
  POPUP_TITLE_MAX: 160,
  POPUP_TEXT_MAX: 2000,
  CERT_COURSE_TITLE_MAX: 160,
  QUESTION_MAX: 500,
  OPTION_MAX: 300,
  CONTRACT_PHONE_MAX: 40,
  CONTRACT_COUNTRY_MAX: 80,
  CONTRACT_ADDRESS_MAX: 500,
  CONTRACT_NATIONAL_ID_MAX: 80,
  CONTRACT_PAYMENT_MAX: 200,
  CONTRACT_GBP_MAX: 160,
  CONTRACT_NOTE_MAX: 500,
  CONTRACT_DEADLINE_MAX: 80,
  CONTRACT_IMAGE_DATA_URL_MAX: 200000,
  BANK_ACCOUNT_MAX: 40,
  BANK_IFSC_MAX: 16,
  PAYPAL_LINK_MAX: 300,
  GBP_URL_MAX: 500,
  AUDIENCE_NAME_MAX: 100,
  AUDIENCE_CERT_TITLE_MAX: 160,
  AUDIENCE_DESC_MAX: 300,
  MAX_CUSTOM_AUDIENCES_PER_RECORD: 30,
  BACKUP_SUMMARY_MAX: 240,
  BACKUP_PAYLOAD_MAX: 60000,
  PROCTOR_EVENT_LABEL_MAX: 120,
  PROCTOR_DETAILS_MAX: 300,
  EMAIL_PATTERN: /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/,
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  BANK_IFSC_PATTERN: /^[A-Z]{4}0[A-Z0-9]{6}$/,
} as const;

export interface QuizQuestion {
  question: string;
  options: [string, string, string, string];
  correctIndex: number; // 0..3
}

export interface PdfResource {
  title: string;
  url: string;
}

export type TrackOrdersMap = Partial<Record<TrackSegment, number>>;

export interface CustomAudienceRecord {
  id: string;
  name: string;
  certificateTitle: string;
  description: string;
  paymentMode: CustomAudiencePaymentMode;
  paymentAmount: number;
  paymentCurrency: CustomAudienceCurrency;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AudiencePaymentRecord {
  id: string;
  uid: string;
  userEmail: string;
  audienceId: string;
  paymentMode: CustomAudiencePaymentMode;
  amount: number;
  currency: CustomAudienceCurrency;
  status: AudiencePaymentStatus;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  verificationSignature: string;
  paidAt: Timestamp | null;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PortalSettingsRecord {
  gbpGuideVideoUrl: string;
  updatedBy: string;
  updatedAt: Timestamp | null;
}

export interface TrainingVideo {
  id: string;
  title: string;
  description: string;
  driveUrl: string;
  driveFileId: string;
  segment: Segment;
  audiences: TrackSegment[];
  customAudienceIds: string[];
  customAudienceOrders: Record<string, number>;
  trackOrders: TrackOrdersMap;
  onboardingStage: OnboardingStage;
  customEmails: string[];
  pdfResources: PdfResource[];
  completionPopupTitle: string;
  completionPopupText: string;
  completionPopupTrigger: CompletionPopupTrigger;
  certificateTrigger: CertificateTrigger;
  certificateCourseTitle: string;
  orderIndex: number;
  passingScore: number;
  questions: QuizQuestion[];
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface TeamAccessRecord {
  email: string;
  displayName?: string;
  operationsAccess: boolean;
  salesAccess: boolean;
  customAccess: boolean;
  customAudienceIds: string[];
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AdminUserRecord {
  email: string;
  addedBy: string;
  createdAt: Timestamp | null;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  legalName: string;
  phone: string;
  country: string;
  address: string;
  nationalIdNumber: string;
  nationalIdDocumentDataUrl?: string;
  contactEmail: string;
  referenceEmail?: string;
  bankAccountNumber?: string;
  bankIfscCode?: string;
  paypalPaymentLink?: string;
  preferredPaymentMethod?: string;
  onboardingProfileCompletedAt: Timestamp | null;
  acceptedLegalAt?: Timestamp | null;
  acceptedLegalVersion?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserVideoProgress {
  id: string;
  uid: string;
  userEmail: string;
  userName: string;
  videoId: string;
  segment: Segment;
  viewCount: number;
  watchSeconds: number;
  watchedPercent: number;
  maxWatchedSeconds: number;
  lastPlaybackSeconds: number;
  videoDurationSeconds: number;
  videoFullyWatched: boolean;
  attempts: number;
  bestScore: number;
  lastScore: number;
  passed: boolean;
  completedAt?: Timestamp | null;
  completedTrack?: TrackSegment | '';
  completedAudienceId?: string;
  lastAccessedAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type EngagementEventType =
  | 'video_open'
  | 'watch_heartbeat'
  | 'quiz_submit'
  | 'quiz_pass';

export interface EngagementEvent {
  id: string;
  uid: string;
  userEmail: string;
  videoId: string;
  videoTitle: string;
  segment: Segment;
  eventType: EngagementEventType;
  score: number;
  watchSecondsDelta: number;
  createdAt: Timestamp | null;
}

export interface AuthAccessState {
  isAdmin: boolean;
  isBootstrapAdmin: boolean;
  operationsAccess: boolean;
  salesAccess: boolean;
  customAccess: boolean;
  customAudienceIds: string[];
  hasDirectCustomVideos: boolean;
  hasSalesContractInvite: boolean;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AccessRequestRecord {
  uid: string;
  email: string;
  displayName: string;
  requestedTeam: 'sales';
  note: string;
  status: AccessRequestStatus;
  reviewedBy: string;
  reviewedAt: Timestamp | null;
  reviewNote: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type LoginAccessRole =
  | 'admin'
  | 'operations'
  | 'sales'
  | 'custom'
  | 'multi_team'
  | 'pending_approval';

export type LoginStatus = 'granted' | 'pending_approval' | 'rejected';

export interface LoginLogRecord {
  id: string;
  uid: string;
  userEmail: string;
  userName: string;
  accessRole: LoginAccessRole;
  status: LoginStatus;
  deviceInfo: string;
  createdAt: Timestamp | null;
}

export type SalesContractStatus = 'invited' | 'submitted' | 'approved' | 'changes_requested';
export type ContractCountryType = 'india' | 'international';
export type CrmAccessMode = 'sales_approved' | 'operations_exempt' | 'admin_exempt' | 'revoked';

export interface SalesContractRecord {
  email: string;
  uid: string;
  status: SalesContractStatus;
  contractRefNo: string;
  invitedBy: string;
  invitedNote: string;
  trainingDeadline: string;
  fullName: string;
  phone: string;
  countryType: ContractCountryType;
  countryName: string;
  address: string;
  nationalIdNumber: string;
  nationalIdDocumentDataUrl?: string;
  referenceEmail: string;
  bankAccountNumber: string;
  bankIfscCode: string;
  paypalPaymentLink: string;
  paymentMethod: string;
  gbpBusinessName: string;
  gbpProfileUrl: string;
  gbpRegisteredPhone: string;
  profilePhotoDataUrl: string;
  acceptedClauses: string[];
  signatureDataUrl: string;
  submittedAt: Timestamp | null;
  reviewedBy: string;
  reviewedAt: Timestamp | null;
  reviewNote: string;
  autoIssuedByVideoId?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SalesContractSubmissionInput {
  fullName: string;
  phone: string;
  countryType: ContractCountryType;
  countryName: string;
  address: string;
  nationalIdNumber: string;
  nationalIdDocumentDataUrl: string;
  referenceEmail?: string;
  bankAccountNumber?: string;
  bankIfscCode?: string;
  paypalPaymentLink?: string;
  paymentMethod: string;
  gbpBusinessName: string;
  gbpProfileUrl: string;
  gbpRegisteredPhone: string;
  profilePhotoDataUrl: string;
  acceptedClauses: string[];
  signatureDataUrl: string;
}

export interface OnboardingProfileInput {
  legalName: string;
  phone: string;
  country: string;
  address: string;
  nationalIdNumber: string;
  nationalIdDocumentDataUrl: string;
  contactEmail: string;
  referenceEmail?: string;
  bankAccountNumber?: string;
  bankIfscCode?: string;
  paypalPaymentLink?: string;
  preferredPaymentMethod?: string;
}

export type BackupScope = 'learner' | 'admin';
export type BackupAction = 'create' | 'update' | 'delete';
export type BackupCollectionName =
  | 'users'
  | 'videos'
  | 'teamAccess'
  | 'admins'
  | 'progress'
  | 'accessRequests'
  | 'salesContracts'
  | 'customAudiences'
  | 'audiencePayments'
  | 'portalSettings';

export interface BackupSnapshotRecord {
  id: string;
  scope: BackupScope;
  collectionName: BackupCollectionName;
  documentId: string;
  action: BackupAction;
  actorUid: string;
  actorEmail: string;
  summary: string;
  payloadJson: string;
  createdAt: Timestamp | null;
}

export type ProctoringEventType =
  | 'camera_granted'
  | 'camera_denied'
  | 'camera_revoked'
  | 'camera_unavailable'
  | 'camera_occluded'
  | 'tab_switch'
  | 'window_blur'
  | 'screenshot_shortcut'
  | 'copy_attempt'
  | 'paste_attempt'
  | 'cut_attempt'
  | 'context_menu'
  | 'print_attempt'
  | 'devtools_shortcut';

export type ProctoringCameraStatus =
  | 'active'
  | 'denied'
  | 'unavailable'
  | 'revoked'
  | 'not_started';

export interface ProctoringLogRecord {
  id: string;
  uid: string;
  userEmail: string;
  userName: string;
  videoId: string;
  videoTitle: string;
  segment: Segment;
  stage: 'watch' | 'quiz';
  eventType: ProctoringEventType;
  eventLabel: string;
  details: string;
  cameraStatus: ProctoringCameraStatus;
  createdAt: Timestamp | null;
}
