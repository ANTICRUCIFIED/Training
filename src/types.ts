import type { Timestamp } from 'firebase/firestore';

export type Segment = 'sales' | 'operations' | 'both' | 'custom' | 'custom_list';
export type TrackSegment = 'sales' | 'operations' | 'custom';
export type OnboardingStage = 'pre_onboarding' | 'post_onboarding';
export type CompletionPopupTrigger = 'after_quiz_pass' | 'after_video_watch' | 'both';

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
  QUESTION_MAX: 500,
  OPTION_MAX: 300,
  EMAIL_PATTERN: /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/,
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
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

export interface TrainingVideo {
  id: string;
  title: string;
  description: string;
  driveUrl: string;
  driveFileId: string;
  segment: Segment;
  audiences: TrackSegment[];
  trackOrders: TrackOrdersMap;
  onboardingStage: OnboardingStage;
  customEmails: string[];
  pdfResources: PdfResource[];
  completionPopupTitle: string;
  completionPopupText: string;
  completionPopupTrigger: CompletionPopupTrigger;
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
  attempts: number;
  bestScore: number;
  lastScore: number;
  passed: boolean;
  completedAt?: Timestamp | null;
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
  operationsAccess: boolean;
  salesAccess: boolean;
  customAccess: boolean;
  hasDirectCustomVideos: boolean;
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
