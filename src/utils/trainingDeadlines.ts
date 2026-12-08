import type {
  AccessRequestRecord,
  LoginLogRecord,
  SalesContractRecord,
  TeamAccessRecord,
  TrainingVideo,
  UserProfileRecord,
  UserVideoProgress,
} from '../types';

export const VIDEO_COMPLETION_WINDOW_HOURS = 24;
export const VIDEO_COMPLETION_WINDOW_MS = VIDEO_COMPLETION_WINDOW_HOURS * 60 * 60 * 1000;
const WARNING_THRESHOLD_MS = 4 * 60 * 60 * 1000;

export type VideoDeadlineState =
  | 'completed_on_time'
  | 'completed_late'
  | 'overdue'
  | 'due_soon'
  | 'on_track'
  | 'locked_contract'
  | 'locked_sequence';

export interface VideoDeadlineInfo {
  videoId: string;
  unlockedAtMs: number;
  dueAtMs: number;
  state: VideoDeadlineState;
  isOverdue: boolean;
  overdueByMs: number;
  remainingMs: number;
}

export interface LearnerClockInputs {
  teamAccess?: TeamAccessRecord | null;
  accessRequest?: AccessRequestRecord | null;
  userProfile?: UserProfileRecord | null;
  loginLogs?: LoginLogRecord[];
}

function toMs(ts: { toMillis: () => number } | null | undefined): number {
  if (!ts || typeof ts.toMillis !== 'function') return 0;
  try {
    return ts.toMillis();
  } catch {
    return 0;
  }
}

/**
 * Resolves the learner's 24-hour training clock start timestamp:
 * - If approved via Sales BDM request: starts at approval time (or first granted login after approval).
 * - If pre-approved via Team Access allowlist: starts at first login once they sign in,
 *   or at teamAccess creation time if they have been approved for >24h without logging in yet.
 */
export function resolveLearnerClockAnchorMs(inputs: LearnerClockInputs): number {
  const approvedRequestMs =
    inputs.accessRequest?.status === 'approved'
      ? toMs(inputs.accessRequest.reviewedAt) || toMs(inputs.accessRequest.updatedAt)
      : 0;

  const teamAccessMs = toMs(inputs.teamAccess?.createdAt);
  const approvalMs = approvedRequestMs || teamAccessMs;

  let earliestGrantedLoginMs = 0;
  if (inputs.loginLogs && inputs.loginLogs.length > 0) {
    for (const log of inputs.loginLogs) {
      if (log.status === 'granted') {
        const ms = toMs(log.createdAt);
        if (ms > 0 && (earliestGrantedLoginMs === 0 || ms < earliestGrantedLoginMs)) {
          earliestGrantedLoginMs = ms;
        }
      }
    }
  }

  const onboardingProfileMs = toMs(inputs.userProfile?.onboardingProfileCompletedAt);
  const profileCreatedMs = toMs(inputs.userProfile?.createdAt);
  const firstLoginMs = earliestGrantedLoginMs || onboardingProfileMs || profileCreatedMs;

  if (approvalMs > 0 && firstLoginMs > 0) {
    // If BDM applied before approval, clock starts at approval (max).
    // If pre-approved before first login, clock starts at first login (max).
    return Math.max(approvalMs, firstLoginMs);
  }
  if (firstLoginMs > 0) return firstLoginMs;
  if (approvalMs > 0) return approvalMs;
  return 0;
}

export interface ComputeDeadlinesOptions {
  orderedVideos: TrainingVideo[];
  progressByVideoId: Record<string, UserVideoProgress | undefined>;
  anchorMs: number;
  nowMs?: number;
  enforceSalesContractGate?: boolean;
  salesContract?: SalesContractRecord | null;
}

/**
 * Computes sequential 24-hour completion deadlines for an ordered list of training videos.
 * - Video 1 is due 24h after login approval / first login (or video publish time, whichever is later).
 * - Each subsequent video is due 24h after the previous video is passed (or projected +24h per level).
 */
export function computeSequentialVideoDeadlines(
  options: ComputeDeadlinesOptions,
): Record<string, VideoDeadlineInfo> {
  const {
    orderedVideos,
    progressByVideoId,
    anchorMs,
    nowMs = Date.now(),
    enforceSalesContractGate = false,
    salesContract = null,
  } = options;

  const result: Record<string, VideoDeadlineInfo> = {};
  if (orderedVideos.length === 0) return result;

  const contractSigned =
    salesContract?.status === 'submitted' || salesContract?.status === 'approved';
  const contractSignedAtMs = contractSigned
    ? toMs(salesContract?.submittedAt) || toMs(salesContract?.reviewedAt) || toMs(salesContract?.updatedAt)
    : 0;

  let prevPassed = true;
  let prevCompletedAtMs = 0;
  let prevDueAtMs = anchorMs;

  orderedVideos.forEach((video, idx) => {
    const prog = progressByVideoId[video.id];
    const passed = Boolean(prog?.passed);
    const completedAtMs = toMs(prog?.completedAt) || toMs(prog?.updatedAt);
    const videoCreatedAtMs = toMs(video.createdAt);

    const requiresContractLock =
      enforceSalesContractGate && video.onboardingStage === 'post_onboarding' && !contractSigned;

    const isUnlocked = !requiresContractLock && (idx === 0 || prevPassed);

    let unlockedAtMs = 0;
    if (anchorMs > 0) {
      if (idx === 0) {
        unlockedAtMs = Math.max(anchorMs, videoCreatedAtMs);
      } else if (prevPassed) {
        const baseAfterPrev = prevCompletedAtMs > 0 ? prevCompletedAtMs : anchorMs;
        unlockedAtMs = Math.max(baseAfterPrev, videoCreatedAtMs);
      } else {
        // Still locked behind an earlier video: project sequentially from previous due date
        unlockedAtMs = Math.max(prevDueAtMs, videoCreatedAtMs);
      }

      if (
        enforceSalesContractGate &&
        video.onboardingStage === 'post_onboarding' &&
        contractSignedAtMs > 0
      ) {
        unlockedAtMs = Math.max(unlockedAtMs, contractSignedAtMs);
      }
    }

    const dueAtMs = unlockedAtMs > 0 ? unlockedAtMs + VIDEO_COMPLETION_WINDOW_MS : 0;

    let state: VideoDeadlineState;
    let isOverdue = false;
    let overdueByMs = 0;
    let remainingMs = 0;

    if (passed) {
      const finishedLate = completedAtMs > 0 && dueAtMs > 0 && completedAtMs > dueAtMs;
      state = finishedLate ? 'completed_late' : 'completed_on_time';
    } else if (requiresContractLock) {
      state = 'locked_contract';
    } else if (!isUnlocked) {
      state = 'locked_sequence';
      if (dueAtMs > 0) {
        remainingMs = Math.max(0, dueAtMs - nowMs);
        overdueByMs = Math.max(0, nowMs - dueAtMs);
      }
    } else if (dueAtMs === 0) {
      state = 'on_track';
    } else if (nowMs > dueAtMs) {
      state = 'overdue';
      isOverdue = true;
      overdueByMs = nowMs - dueAtMs;
    } else {
      remainingMs = dueAtMs - nowMs;
      state = remainingMs <= WARNING_THRESHOLD_MS ? 'due_soon' : 'on_track';
    }

    result[video.id] = {
      videoId: video.id,
      unlockedAtMs,
      dueAtMs,
      state,
      isOverdue,
      overdueByMs,
      remainingMs,
    };

    prevPassed = prevPassed && passed;
    if (passed && completedAtMs > 0) {
      prevCompletedAtMs = completedAtMs;
    }
    if (dueAtMs > 0) {
      prevDueAtMs = dueAtMs;
    }
  });

  return result;
}

export function formatDeadlineDuration(ms: number): string {
  const safeMs = Math.max(0, ms);
  const totalMinutes = Math.floor(safeMs / 60000);
  if (totalMinutes < 1) return '< 1m';
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${mins}m`;
}

export function formatDueTimestamp(ms: number): string {
  if (!ms) return 'Within 24 hours';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
