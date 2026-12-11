import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  FileSignature,
  FileText,
  HelpCircle,
  Lock,
  Maximize2,
  MessageSquareText,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  VideoOff,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  autoIssueSalesContractOnCertificatePass,
  getVideoOrderForCustomAudience,
  getVideoOrderForTrack,
  normalizeEmail,
  recordProctoringLog,
  recordVerifiedAudiencePayment,
  recordVideoOpen,
  recordWatchHeartbeat,
  saveVideoWatchProgressCheckpoint,
  sortTrainingVideosForCustomAudience,
  sortTrainingVideosForTrack,
  submitQuestionnaireAttempt,
  videoBelongsToCustomAudience,
  videoBelongsToTrack,
  type QuizSubmissionResult,
} from '../services/firestoreService';
import {
  fetchRazorpayStatus,
  launchRazorpayCheckout,
  type RazorpayGatewayStatus,
} from '../services/paymentService';
import {
  getTeamDisplayLabel,
  pushCrmPortalSyncEvent,
  resolveDirectVideoStream,
  sendAdminAlertEmail,
  sendLearnerLifecycleEmail,
} from '../services/mailNotificationService';
import type {
  AccessRequestRecord,
  AudiencePaymentRecord,
  CustomAudienceRecord,
  PortalSettingsRecord,
  ProctoringCameraStatus,
  ProctoringEventType,
  SalesContractRecord,
  SalesContractStatus,
  TeamAccessRecord,
  TrackSegment,
  TrainingVideo,
  UserProfileRecord,
  UserVideoProgress,
} from '../types';
import {
  buildCertificateId,
  CERTIFICATE_ROLE_CONFIG,
  downloadTrainingCertificatePdf,
  formatCertificateDate,
  openPrintableTrainingCertificatePdf,
  resolveCertificateAudienceFromHistory,
} from '../utils/certificatePdfGenerator';
import { getDriveAutoplayPreviewUrl, resolvePdfActionUrls } from '../utils/drive';
import {
  computeSequentialVideoDeadlines,
  formatDeadlineDuration,
  formatDueTimestamp,
  resolveLearnerClockAnchorMs,
  VIDEO_COMPLETION_WINDOW_MS,
} from '../utils/trainingDeadlines';
import { formatStageLabel } from './VideoUploadManager';

interface TrainingTrackViewProps {
  track: TrackSegment;
  videos: TrainingVideo[];
  progressMap: Record<string, UserVideoProgress>;
  user: User;
  isAdmin: boolean;
  salesContractStatus?: SalesContractStatus | 'none';
  salesContract?: SalesContractRecord | null;
  teamAccessRecord?: TeamAccessRecord | null;
  accessRequestRecord?: AccessRequestRecord | null;
  userProfile?: UserProfileRecord | null;
  activeCustomAudience?: CustomAudienceRecord | null;
  customAudiences?: CustomAudienceRecord[];
  audiencePayment?: AudiencePaymentRecord | null;
  portalSettings?: PortalSettingsRecord;
  onOpenSalesContract?: () => void;
}

type VideoViewStage = 'watch' | 'quiz';
type StreamMode = 'loading' | 'native' | 'unavailable';

const formatMediaClock = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
};

// Versioned key (v2) automatically invalidates stale v1 flags written by the old fallback timer
const getVideoWatchedStorageKey = (uid: string, videoId: string): string =>
  `racforge_video_watched_v2_${uid}_${videoId}`;

const readVideoWatchedFlag = (uid: string, videoId: string): boolean => {
  try {
    return window.localStorage.getItem(getVideoWatchedStorageKey(uid, videoId)) === '1';
  } catch {
    return false;
  }
};

const writeVideoWatchedFlag = (uid: string, videoId: string): void => {
  try {
    window.localStorage.setItem(getVideoWatchedStorageKey(uid, videoId), '1');
  } catch {
    // Ignore storage quota / privacy mode errors
  }
};

export const TrainingTrackView: React.FC<TrainingTrackViewProps> = ({
  track,
  videos,
  progressMap,
  user,
  isAdmin,
  salesContractStatus = 'none',
  salesContract = null,
  teamAccessRecord = null,
  accessRequestRecord = null,
  userProfile = null,
  activeCustomAudience = null,
  customAudiences = [],
  audiencePayment = null,
  portalSettings,
  onOpenSalesContract,
}) => {
  const userEmail = normalizeEmail(user.email ?? '');
  const learnerDisplayName =
    (userProfile?.legalName || user.displayName || userEmail.split('@')[0] || 'Learner').trim();

  const trackVideos = useMemo(() => {
    if (activeCustomAudience) {
      const filtered = videos.filter((v) =>
        videoBelongsToCustomAudience(v, activeCustomAudience.id),
      );
      return sortTrainingVideosForCustomAudience(filtered, activeCustomAudience.id);
    }
    const filtered = videos.filter((v) => videoBelongsToTrack(v, track, userEmail, isAdmin));
    return sortTrainingVideosForTrack(filtered, track);
  }, [videos, track, isAdmin, userEmail, activeCustomAudience]);

  const getModuleOrderNumber = (video: TrainingVideo): number =>
    activeCustomAudience
      ? getVideoOrderForCustomAudience(video, activeCustomAudience.id)
      : getVideoOrderForTrack(video, track);

  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [viewStage, setViewStage] = useState<VideoViewStage>('watch');
  const [streamMode, setStreamMode] = useState<StreamMode>('loading');
  const [directStreamUrl, setDirectStreamUrl] = useState<string | null>(null);
  const [autoplayMuted, setAutoplayMuted] = useState<boolean>(false);

  // Strict non-forwardable playback & dual-signal full-watch completion gate state
  const [videoDuration, setVideoDuration] = useState<number>(0);
  const [currentPlaybackTime, setCurrentPlaybackTime] = useState<number>(0);
  const [maxWatchedTime, setMaxWatchedTime] = useState<number>(0);
  const [verifiedWatchedSeconds, setVerifiedWatchedSeconds] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [videoFullyWatched, setVideoFullyWatched] = useState<boolean>(false);
  const [forwardBlockedNotice, setForwardBlockedNotice] = useState<string | null>(null);
  const [resumedNotice, setResumedNotice] = useState<string | null>(null);
  const [streamUnavailableMessage, setStreamUnavailableMessage] = useState<string | null>(null);
  const [streamRetryNonce, setStreamRetryNonce] = useState<number>(0);
  const [theaterFullscreen, setTheaterFullscreen] = useState<boolean>(false);
  const [isFullscreenActive, setIsFullscreenActive] = useState<boolean>(false);
  const [adminShowDrivePreview, setAdminShowDrivePreview] = useState<boolean>(false);

  // Optional Razorpay payment state for paid Custom Audiences
  const [razorpayGatewayStatus, setRazorpayGatewayStatus] = useState<RazorpayGatewayStatus | null>(
    null,
  );
  const [payingAudience, setPayingAudience] = useState<boolean>(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSuccessNote, setPaymentSuccessNote] = useState<string | null>(null);
  const [localPaidOverride, setLocalPaidOverride] = useState<boolean>(false);

  const [adminUnlockAll, setAdminUnlockAll] = useState<boolean>(false);
  const [adminTestUnwatched, setAdminTestUnwatched] = useState<boolean>(false);
  // Strictly hide internal admin metadata ("Before Onboarding", "#4") by default — learners never see it
  const [showAdminTags, setShowAdminTags] = useState<boolean>(false);

  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [submittingQuiz, setSubmittingQuiz] = useState<boolean>(false);
  const [quizResult, setQuizResult] = useState<QuizSubmissionResult | null>(null);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [downloadingCert, setDownloadingCert] = useState<boolean>(false);
  const [emailDispatchNote, setEmailDispatchNote] = useState<string | null>(null);
  const [completionModalOpen, setCompletionModalOpen] = useState<boolean>(false);
  const [completionModalSource, setCompletionModalSource] = useState<'quiz' | 'video'>('quiz');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [quizPrivacyShield, setQuizPrivacyShield] = useState<boolean>(false);
  const [cheatWarning, setCheatWarning] = useState<string | null>(null);
  const [detectionPopup, setDetectionPopup] = useState<{
    eventLabel: string;
    message: string;
    severity: 'warning' | 'critical';
    requiresCameraRetry?: boolean;
  } | null>(null);
  const [cameraUiState, setCameraUiState] = useState<
    'idle' | 'requesting' | 'active' | 'denied' | 'unavailable' | 'revoked'
  >('idle');
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [cameraRetryNonce, setCameraRetryNonce] = useState<number>(0);

  const mainStageRef = useRef<HTMLDivElement | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoElementRef = useRef<HTMLVideoElement | null>(null);
  const maxWatchedTimeRef = useRef<number>(0);
  const verifiedWatchedSecondsRef = useRef<number>(0);
  const lastSafeTimeRef = useRef<number>(0);
  const pendingResumeTimeRef = useRef<number>(0);
  const hasAppliedResumeRef = useRef<boolean>(false);
  const lastCheckpointAtRef = useRef<number>(0);
  const lastCheckpointPctRef = useRef<number>(-1);
  const pendingCheckpointWatchDeltaRef = useRef<number>(0);
  const streamAutoRetryRef = useRef<number>(0);
  const forwardNoticeTimerRef = useRef<number | null>(null);
  const proctorVideoRef = useRef<HTMLVideoElement | null>(null);
  const warningTimerRef = useRef<number | null>(null);
  const lastLoggedEventAtRef = useRef<Record<string, number>>({});
  const lastFocusSwitchAtRef = useRef<number>(0);
  const occlusionStrikesRef = useRef<number>(0);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraUiStateRef = useRef(cameraUiState);
  cameraUiStateRef.current = cameraUiState;

  useEffect(() => {
    setLocalPaidOverride(false);
    setPaymentError(null);
    setPaymentSuccessNote(null);
    if (activeCustomAudience && activeCustomAudience.paymentMode !== 'free') {
      let active = true;
      void fetchRazorpayStatus().then((status) => {
        if (active) setRazorpayGatewayStatus(status);
      });
      return () => {
        active = false;
      };
    }
    setRazorpayGatewayStatus(null);
    return undefined;
  }, [activeCustomAudience?.id, activeCustomAudience?.paymentMode]);

  const isAudiencePaidOrWaived =
    !activeCustomAudience ||
    activeCustomAudience.paymentMode === 'free' ||
    (isAdmin && adminUnlockAll) ||
    localPaidOverride ||
    audiencePayment?.status === 'paid' ||
    audiencePayment?.status === 'waived';

  const requiresPaymentBeforeCourse = Boolean(
    activeCustomAudience &&
      activeCustomAudience.paymentMode === 'before_course' &&
      !isAudiencePaidOrWaived,
  );

  const requiresPaymentBeforeCertificate = Boolean(
    activeCustomAudience &&
      activeCustomAudience.paymentMode === 'before_certificate' &&
      !isAudiencePaidOrWaived,
  );

  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(interval);
  }, []);

  // Sales Team ONLY: After-Onboarding modules require the Sales Contractor Agreement to be signed
  const requiresSalesContractForPost = track === 'sales' && !(isAdmin && adminUnlockAll);
  const isSalesContractSigned =
    salesContractStatus === 'submitted' || salesContractStatus === 'approved';

  // 24-hour sequential completion deadlines (starting from login approval or first login)
  const learnerAnchorMs = useMemo(
    () =>
      resolveLearnerClockAnchorMs({
        teamAccess: teamAccessRecord,
        accessRequest: accessRequestRecord,
        userProfile,
      }),
    [teamAccessRecord, accessRequestRecord, userProfile],
  );

  const deadlineMap = useMemo(
    () =>
      computeSequentialVideoDeadlines({
        orderedVideos: trackVideos,
        progressByVideoId: progressMap,
        anchorMs: learnerAnchorMs,
        nowMs,
        enforceSalesContractGate: requiresSalesContractForPost,
        salesContract,
      }),
    [
      trackVideos,
      progressMap,
      learnerAnchorMs,
      nowMs,
      requiresSalesContractForPost,
      salesContract,
    ],
  );

  const overdueVideos = useMemo(
    () =>
      isAdmin && adminUnlockAll
        ? []
        : trackVideos.filter((v) => deadlineMap[v.id]?.isOverdue),
    [trackVideos, deadlineMap, isAdmin, adminUnlockAll],
  );

  // Automated 24-hour overdue training reminder (deduplicated per learner + video)
  useEffect(() => {
    if (isAdmin || overdueVideos.length === 0) return;
    const firstOverdue = overdueVideos[0];
    const dl = deadlineMap[firstOverdue.id];
    if (!dl || !dl.isOverdue || dl.dueAtMs <= 0) return;

    const trackLabel = getTeamDisplayLabel(track);
    const dueSince = formatDueTimestamp(dl.dueAtMs);

    void sendLearnerLifecycleEmail({
      eventType: 'training_overdue_reminder',
      learnerName: learnerDisplayName,
      videoTitle: firstOverdue.title,
      trackLabel,
      dueSince,
      dedupeKey: `overdue_24h_${user.uid}_${firstOverdue.id}`,
    });
    void sendAdminAlertEmail({
      eventType: 'training_overdue',
      learnerName: learnerDisplayName,
      videoTitle: firstOverdue.title,
      trackLabel,
      dueSince,
      dedupeKey: `admin_overdue_24h_${user.uid}_${firstOverdue.id}`,
    });
  }, [isAdmin, overdueVideos, deadlineMap, track, learnerDisplayName, user.uid]);

  const dueSoonVideos = useMemo(
    () =>
      isAdmin && adminUnlockAll
        ? []
        : trackVideos.filter((v) => deadlineMap[v.id]?.state === 'due_soon'),
    [trackVideos, deadlineMap, isAdmin, adminUnlockAll],
  );

  // Automated upcoming due modules email when an unlocked module enters the due-soon window (<=4h remaining).
  // Strictly excludes After-Onboarding modules locked behind an unsigned Sales Contractor Agreement.
  useEffect(() => {
    if (isAdmin || dueSoonVideos.length === 0) return;
    const firstDueSoon = dueSoonVideos[0];
    const dl = deadlineMap[firstDueSoon.id];
    if (!dl || dl.state !== 'due_soon' || dl.dueAtMs <= 0) return;

    const eligiblePending = trackVideos.filter((v) => {
      if (progressMap[v.id]?.passed) return false;
      if (requiresSalesContractForPost && v.onboardingStage === 'post_onboarding' && !isSalesContractSigned) {
        return false;
      }
      return deadlineMap[v.id]?.state !== 'locked_contract';
    });
    if (eligiblePending.length === 0) return;

    const upcomingModules = eligiblePending.slice(0, 15).map((v) => {
      const itemDl = deadlineMap[v.id];
      const statusText =
        itemDl?.state === 'due_soon'
          ? `Due in ${formatDeadlineDuration(itemDl.remainingMs)}`
          : itemDl?.state === 'on_track'
            ? `Unlocked (${formatDeadlineDuration(itemDl.remainingMs)} left)`
            : 'Upcoming (Sequential)';
      return {
        title: v.title,
        stageLabel: formatStageLabel(v.onboardingStage),
        dueText: itemDl?.dueAtMs ? formatDueTimestamp(itemDl.dueAtMs) : 'Within 24 hours',
        statusText,
      };
    });

    void sendLearnerLifecycleEmail({
      eventType: 'upcoming_due_modules_reminder',
      learnerName: learnerDisplayName,
      trackLabel: getTeamDisplayLabel(track),
      reason: 'due_soon',
      modules: upcomingModules,
      dedupeKey: `upcoming_due_soon_${user.uid}_${firstDueSoon.id}`,
    });
  }, [
    isAdmin,
    dueSoonVideos,
    deadlineMap,
    trackVideos,
    progressMap,
    requiresSalesContractForPost,
    isSalesContractSigned,
    track,
    learnerDisplayName,
    user.uid,
  ]);

  // Determine unlocked status per module sequentially
  const unlockedMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    trackVideos.forEach((video, index) => {
      if (isAdmin && adminUnlockAll) {
        map[video.id] = true;
        return;
      }
      if (
        requiresSalesContractForPost &&
        video.onboardingStage === 'post_onboarding' &&
        !isSalesContractSigned
      ) {
        map[video.id] = false;
        return;
      }
      if (index === 0) {
        map[video.id] = true;
      } else {
        const prevVideo = trackVideos[index - 1];
        map[video.id] = Boolean(progressMap[prevVideo.id]?.passed);
      }
    });
    return map;
  }, [
    trackVideos,
    progressMap,
    isAdmin,
    adminUnlockAll,
    requiresSalesContractForPost,
    isSalesContractSigned,
  ]);

  // Select first incomplete unlocked video or first unlocked video when track changes
  useEffect(() => {
    if (trackVideos.length === 0) {
      setSelectedVideoId(null);
      return;
    }
    if (
      selectedVideoId &&
      trackVideos.some((v) => v.id === selectedVideoId) &&
      unlockedMap[selectedVideoId]
    ) {
      return;
    }
    const firstIncomplete = trackVideos.find(
      (v) => unlockedMap[v.id] && !progressMap[v.id]?.passed,
    );
    const firstUnlocked = trackVideos.find((v) => unlockedMap[v.id]);
    setSelectedVideoId(firstIncomplete?.id ?? firstUnlocked?.id ?? null);
  }, [trackVideos, selectedVideoId, unlockedMap, progressMap]);

  const activeVideoIndex = trackVideos.findIndex((v) => v.id === selectedVideoId);
  const activeVideo = activeVideoIndex >= 0 ? trackVideos[activeVideoIndex] : null;
  const activeProgress = activeVideo ? progressMap[activeVideo.id] : undefined;
  const activeDeadline = activeVideo ? deadlineMap[activeVideo.id] : undefined;
  const isActivePassed = Boolean(quizResult ? quizResult.passed : activeProgress?.passed);
  const isEffectivePassed = adminTestUnwatched ? false : isActivePassed;
  const enforceFullVideoWatch = !(isAdmin && adminUnlockAll) && !isEffectivePassed;
  const canStartQuestionnaire = !enforceFullVideoWatch || videoFullyWatched;
  const watchedPercent =
    videoDuration > 1
      ? Math.min(
          100,
          Math.round((Math.min(maxWatchedTime, verifiedWatchedSeconds) / videoDuration) * 100),
        )
      : 0;
  const nextVideo =
    activeVideoIndex >= 0 && activeVideoIndex + 1 < trackVideos.length
      ? trackVideos[activeVideoIndex + 1]
      : null;
  const nextVideoLockedByContract = Boolean(
    nextVideo &&
      requiresSalesContractForPost &&
      nextVideo.onboardingStage === 'post_onboarding' &&
      !isSalesContractSigned,
  );

  const showForwardBlockedNotice = (message: string) => {
    setForwardBlockedNotice(message);
    if (forwardNoticeTimerRef.current) {
      window.clearTimeout(forwardNoticeTimerRef.current);
    }
    forwardNoticeTimerRef.current = window.setTimeout(() => {
      setForwardBlockedNotice(null);
    }, 3200);
  };

  const activeVideoRef = useRef<TrainingVideo | null>(activeVideo);
  activeVideoRef.current = activeVideo;
  const videoDurationRef = useRef<number>(videoDuration);
  videoDurationRef.current = videoDuration;
  const videoFullyWatchedRef = useRef<boolean>(videoFullyWatched);
  videoFullyWatchedRef.current = videoFullyWatched;
  const adminTestUnwatchedRef = useRef<boolean>(adminTestUnwatched);
  adminTestUnwatchedRef.current = adminTestUnwatched;

  const flushWatchProgressCheckpoint = (force = false, overrideFullyWatched = false) => {
    const vid = activeVideoRef.current;
    if (!vid || adminTestUnwatchedRef.current) return;
    const el = videoElementRef.current;
    const dur =
      el && Number.isFinite(el.duration) && el.duration > 1
        ? el.duration
        : videoDurationRef.current;
    const maxW = maxWatchedTimeRef.current;
    const verW = verifiedWatchedSecondsRef.current;
    const isFull = Boolean(overrideFullyWatched || videoFullyWatchedRef.current);
    const pct = isFull
      ? 100
      : dur > 1
        ? Math.min(100, Math.round((Math.min(maxW, verW) / dur) * 100))
        : 0;

    if (!isFull && maxW < 2 && pendingCheckpointWatchDeltaRef.current < 2) {
      return;
    }

    const now = Date.now();
    if (!force && now - lastCheckpointAtRef.current < 10000 && pct <= lastCheckpointPctRef.current) {
      return;
    }

    const deltaToSave = Math.round(pendingCheckpointWatchDeltaRef.current);
    pendingCheckpointWatchDeltaRef.current = 0;
    lastCheckpointAtRef.current = now;
    lastCheckpointPctRef.current = pct;

    const currentPos = el ? el.currentTime : lastSafeTimeRef.current;
    void saveVideoWatchProgressCheckpoint(user, vid, {
      watchedPercent: pct,
      maxWatchedSeconds: maxW,
      lastPlaybackSeconds: Math.min(maxW > 0 ? maxW : currentPos, currentPos),
      videoDurationSeconds: dur,
      videoFullyWatched: isFull || pct >= 100,
      watchSecondsDelta: deltaToSave,
    });
  };

  const flushWatchCheckpointRef = useRef(flushWatchProgressCheckpoint);
  flushWatchCheckpointRef.current = flushWatchProgressCheckpoint;

  const markActiveVideoFullyWatched = (videoId: string) => {
    setVideoFullyWatched(true);
    videoFullyWatchedRef.current = true;
    // Keep real completions persisted across refreshes & quiz retakes (skip during admin simulation)
    if (!adminTestUnwatched) {
      writeVideoWatchedFlag(user.uid, videoId);
      flushWatchProgressCheckpoint(true, true);
    }
  };

  const handleToggleAdminTestUnwatched = () => {
    setAdminTestUnwatched((prev) => {
      const next = !prev;
      if (next) {
        setAdminUnlockAll(false);
        setAdminShowDrivePreview(false);
        setViewStage('watch');
        setVideoFullyWatched(false);
        setCurrentPlaybackTime(0);
        setMaxWatchedTime(0);
        setVerifiedWatchedSeconds(0);
        setForwardBlockedNotice(null);
        setResumedNotice(null);
        maxWatchedTimeRef.current = 0;
        verifiedWatchedSecondsRef.current = 0;
        lastSafeTimeRef.current = 0;
        pendingResumeTimeRef.current = 0;
        hasAppliedResumeRef.current = true;
        const el = videoElementRef.current;
        if (el) {
          el.currentTime = 0;
          el.playbackRate = 1;
        }
      } else if (selectedVideoId) {
        const savedProg = progressMap[selectedVideoId];
        setVideoFullyWatched(
          Boolean(savedProg?.videoFullyWatched || savedProg?.passed) ||
            readVideoWatchedFlag(user.uid, selectedVideoId),
        );
      }
      return next;
    });
  };

  // Sync browser fullscreen state and allow Escape key to close mobile theater fullscreen
  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreenActive(Boolean(document.fullscreenElement));
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && theaterFullscreen) {
        setTheaterFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onEscape);
    };
  }, [theaterFullscreen]);

  // Save watch progress checkpoint when browser tab becomes hidden or page unloads
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushWatchCheckpointRef.current(true);
      }
    };
    const onBeforeUnload = () => {
      flushWatchCheckpointRef.current(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  // Reset sequential stage & hydrate saved DB watch progress whenever the active video changes
  useEffect(() => {
    setViewStage('watch');
    setSelectedAnswers({});
    setQuizResult(null);
    setQuizError(null);
    setEmailDispatchNote(null);
    setCompletionModalOpen(false);
    setIsPlaying(false);
    setIsMuted(false);
    setForwardBlockedNotice(null);
    setResumedNotice(null);
    setStreamUnavailableMessage(null);
    setTheaterFullscreen(false);
    setAdminShowDrivePreview(false);
    streamAutoRetryRef.current = 0;
    lastCheckpointAtRef.current = 0;
    lastCheckpointPctRef.current = -1;
    pendingCheckpointWatchDeltaRef.current = 0;
    hasAppliedResumeRef.current = false;

    const savedProg = selectedVideoId ? progressMap[selectedVideoId] : undefined;
    if (selectedVideoId && !adminTestUnwatched) {
      const dbFull = Boolean(
        savedProg?.videoFullyWatched || savedProg?.passed || (savedProg?.watchedPercent ?? 0) >= 100,
      );
      const persistedWatched = dbFull || readVideoWatchedFlag(user.uid, selectedVideoId);
      setVideoFullyWatched(persistedWatched);

      const savedMax = Math.max(0, Number(savedProg?.maxWatchedSeconds ?? 0) || 0);
      const savedDur = Math.max(0, Number(savedProg?.videoDurationSeconds ?? 0) || 0);
      const savedResume = Math.min(
        savedMax,
        Math.max(0, Number(savedProg?.lastPlaybackSeconds ?? savedMax) || 0),
      );

      if (!persistedWatched && savedMax > 1) {
        maxWatchedTimeRef.current = savedMax;
        verifiedWatchedSecondsRef.current = savedMax;
        lastSafeTimeRef.current = savedResume;
        pendingResumeTimeRef.current = savedResume;
        setMaxWatchedTime(savedMax);
        setVerifiedWatchedSeconds(savedMax);
        setCurrentPlaybackTime(savedResume);
        setVideoDuration(savedDur > 1 ? savedDur : 0);
      } else {
        maxWatchedTimeRef.current = 0;
        verifiedWatchedSecondsRef.current = 0;
        lastSafeTimeRef.current = 0;
        pendingResumeTimeRef.current = 0;
        setVideoDuration(0);
        setCurrentPlaybackTime(0);
        setMaxWatchedTime(0);
        setVerifiedWatchedSeconds(0);
      }
    } else {
      setVideoFullyWatched(false);
      maxWatchedTimeRef.current = 0;
      verifiedWatchedSecondsRef.current = 0;
      lastSafeTimeRef.current = 0;
      pendingResumeTimeRef.current = 0;
      setVideoDuration(0);
      setCurrentPlaybackTime(0);
      setMaxWatchedTime(0);
      setVerifiedWatchedSeconds(0);
    }

    return () => {
      flushWatchCheckpointRef.current(true);
      if (forwardNoticeTimerRef.current) {
        window.clearTimeout(forwardNoticeTimerRef.current);
      }
    };
  }, [selectedVideoId, user.uid, adminTestUnwatched]);

  // Hydrate saved DB watch progress if Firestore progress arrives after video selection
  useEffect(() => {
    if (!selectedVideoId || adminTestUnwatched) return;
    const savedProg = progressMap[selectedVideoId];
    if (!savedProg) return;
    const dbFull = Boolean(
      savedProg.videoFullyWatched || savedProg.passed || (savedProg.watchedPercent ?? 0) >= 100,
    );
    if (dbFull && !videoFullyWatchedRef.current) {
      setVideoFullyWatched(true);
      writeVideoWatchedFlag(user.uid, selectedVideoId);
      return;
    }
    const savedMax = Math.max(0, Number(savedProg.maxWatchedSeconds ?? 0) || 0);
    const savedResume = Math.min(
      savedMax,
      Math.max(0, Number(savedProg.lastPlaybackSeconds ?? savedMax) || 0),
    );
    if (!dbFull && savedMax > maxWatchedTimeRef.current + 1.5) {
      maxWatchedTimeRef.current = savedMax;
      verifiedWatchedSecondsRef.current = Math.max(verifiedWatchedSecondsRef.current, savedMax);
      setMaxWatchedTime(savedMax);
      setVerifiedWatchedSeconds(verifiedWatchedSecondsRef.current);
      if (!hasAppliedResumeRef.current && savedResume > 1) {
        pendingResumeTimeRef.current = savedResume;
        const el = videoElementRef.current;
        if (el && Number.isFinite(el.duration) && el.duration > 2 && el.currentTime < 2) {
          const targetResume = Math.min(savedResume, savedMax, Math.max(0, el.duration - 1.5));
          if (targetResume > 1) {
            hasAppliedResumeRef.current = true;
            el.currentTime = targetResume;
            lastSafeTimeRef.current = targetResume;
            setCurrentPlaybackTime(targetResume);
            const pct = Math.min(99, Math.round((targetResume / el.duration) * 100));
            setResumedNotice(
              `Resumed from ${formatMediaClock(targetResume)} (${pct}% watched) — forwarding remains locked`,
            );
          }
        }
      }
    }
  }, [selectedVideoId, progressMap, adminTestUnwatched, user.uid]);

  // Lightweight 250ms anti-seek & speed watchdog (blocks OS media keys, headphone skip, & DevTools)
  useEffect(() => {
    if (!enforceFullVideoWatch || viewStage !== 'watch' || streamMode !== 'native') {
      return;
    }
    const timer = window.setInterval(() => {
      const el = videoElementRef.current;
      if (!el) return;
      if (el.playbackRate > 1) {
        el.playbackRate = 1;
        showForwardBlockedNotice('Fast playback is disabled — please watch at 1x speed.');
      }
      if (el.currentTime > maxWatchedTimeRef.current + 1.5) {
        const safeTime = maxWatchedTimeRef.current;
        el.currentTime = safeTime;
        lastSafeTimeRef.current = safeTime;
        setCurrentPlaybackTime(safeTime);
        showForwardBlockedNotice('Forwarding is disabled — please watch the full video.');
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [enforceFullVideoWatch, viewStage, streamMode]);

  // Resolve direct native HTML5 video stream; surface a clear warning if direct streaming is unavailable
  useEffect(() => {
    if (!activeVideo || requiresPaymentBeforeCourse) {
      setStreamMode('loading');
      setDirectStreamUrl(null);
      setAutoplayMuted(false);
      setStreamUnavailableMessage(null);
      return;
    }

    const controller = new AbortController();
    setStreamMode('loading');
    setDirectStreamUrl(null);
    setAutoplayMuted(false);
    setStreamUnavailableMessage(null);

    void resolveDirectVideoStream(activeVideo.driveFileId, controller.signal).then((res) => {
      if (controller.signal.aborted) return;
      if (res.playable && res.streamUrl) {
        setDirectStreamUrl(res.streamUrl);
        setStreamMode('native');
        setStreamUnavailableMessage(null);
      } else {
        setDirectStreamUrl(null);
        setStreamMode('unavailable');
        setStreamUnavailableMessage(
          res.message ||
            'Direct non-forwardable video streaming is unavailable. Make sure this Google Drive file is shared as "Anyone with the link → Viewer".',
        );
      }
    });

    return () => {
      controller.abort();
    };
  }, [activeVideo?.id, activeVideo?.driveFileId, streamRetryNonce, requiresPaymentBeforeCourse]);

  // Attempt immediate automatic playback whenever the native stream becomes ready
  const triggerAutoplay = () => {
    const el = videoElementRef.current;
    if (!el) return;
    if (enforceFullVideoWatch && el.playbackRate > 1) {
      el.playbackRate = 1;
    }
    el.muted = false;
    setIsMuted(false);
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise
        .then(() => {
          setAutoplayMuted(false);
          setIsPlaying(true);
        })
        .catch(() => {
          // Browser autoplay policy blocked unmuted playback — auto-play muted with 1-click Unmute
          el.muted = true;
          setIsMuted(true);
          setAutoplayMuted(true);
          void el.play().catch(() => {
            setIsPlaying(false);
          });
        });
    }
  };

  // Defense-in-depth native player handlers: strictly block seeking ahead & playback speed-up
  const handleNativeLoadedMetadata = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    if (Number.isFinite(el.duration) && el.duration > 1) {
      setVideoDuration(el.duration);
      videoDurationRef.current = el.duration;

      // Cross-session resume from saved DB progress while keeping forwarding strictly locked
      if (
        !adminTestUnwatched &&
        !videoFullyWatchedRef.current &&
        !hasAppliedResumeRef.current &&
        pendingResumeTimeRef.current > 1 &&
        el.duration > 2
      ) {
        const targetResume = Math.min(
          pendingResumeTimeRef.current,
          maxWatchedTimeRef.current,
          Math.max(0, el.duration - 1.5),
        );
        if (targetResume > 1) {
          hasAppliedResumeRef.current = true;
          el.currentTime = targetResume;
          lastSafeTimeRef.current = targetResume;
          setCurrentPlaybackTime(targetResume);
          const pct = Math.min(99, Math.round((targetResume / el.duration) * 100));
          setResumedNotice(
            `Resumed from ${formatMediaClock(targetResume)} (${pct}% watched) — forwarding remains locked`,
          );
        }
      }
    }
    if (enforceFullVideoWatch && el.playbackRate > 1) {
      el.playbackRate = 1;
    }
  };

  const handleNativeTimeUpdate = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    const nowTime = el.currentTime;
    const dur = Number.isFinite(el.duration) && el.duration > 1 ? el.duration : videoDuration;
    if (dur > 1 && dur !== videoDuration) {
      setVideoDuration(dur);
      videoDurationRef.current = dur;
    }

    if (enforceFullVideoWatch) {
      if (el.playbackRate > 1) {
        el.playbackRate = 1;
        showForwardBlockedNotice('Fast playback is disabled — please watch at 1x speed.');
      }

      // Guard against any forward jump beyond the furthest legitimately watched timestamp
      if (nowTime > maxWatchedTimeRef.current + 1.5) {
        const safeTime = maxWatchedTimeRef.current;
        el.currentTime = safeTime;
        lastSafeTimeRef.current = safeTime;
        setCurrentPlaybackTime(safeTime);
        showForwardBlockedNotice('Forwarding is disabled — please watch the full video.');
        return;
      }

      const delta = nowTime - lastSafeTimeRef.current;
      if (!el.paused && delta > 0 && delta <= 1.25) {
        verifiedWatchedSecondsRef.current += delta;
        pendingCheckpointWatchDeltaRef.current += delta;
        if (nowTime > maxWatchedTimeRef.current) {
          maxWatchedTimeRef.current = nowTime;
        }
      }

      lastSafeTimeRef.current = nowTime;
      setCurrentPlaybackTime(nowTime);
      setMaxWatchedTime(maxWatchedTimeRef.current);
      setVerifiedWatchedSeconds(verifiedWatchedSecondsRef.current);

      // Dual-signal unlock: both frontier reached end AND continuous 1x playback covered >=95% of duration
      if (
        activeVideo &&
        !videoFullyWatched &&
        dur > 1 &&
        maxWatchedTimeRef.current >= Math.max(0, dur - 1.5) &&
        verifiedWatchedSecondsRef.current >= Math.max(1, dur * 0.95)
      ) {
        markActiveVideoFullyWatched(activeVideo.id);
      } else {
        flushWatchProgressCheckpoint(false);
      }
      return;
    }

    lastSafeTimeRef.current = nowTime;
    if (nowTime > maxWatchedTimeRef.current) {
      maxWatchedTimeRef.current = nowTime;
      setMaxWatchedTime(nowTime);
    }
    setCurrentPlaybackTime(nowTime);
    flushWatchProgressCheckpoint(false);
  };

  const handleNativeSeeking = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    if (enforceFullVideoWatch && el.currentTime > maxWatchedTimeRef.current + 0.5) {
      const safeTime = maxWatchedTimeRef.current;
      el.currentTime = safeTime;
      lastSafeTimeRef.current = safeTime;
      setCurrentPlaybackTime(safeTime);
      showForwardBlockedNotice('Forwarding is disabled — you can only rewind watched parts.');
      return;
    }
    lastSafeTimeRef.current = el.currentTime;
    setCurrentPlaybackTime(el.currentTime);
  };

  const handleNativeRateChange = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    if (enforceFullVideoWatch && el.playbackRate > 1) {
      el.playbackRate = 1;
      showForwardBlockedNotice('Fast playback is disabled — please watch at normal 1x speed.');
    }
  };

  const handleNativeEnded = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const el = e.currentTarget;
    setIsPlaying(false);
    if (!activeVideo) return;

    const dur = Number.isFinite(el.duration) && el.duration > 1 ? el.duration : videoDuration;
    if (enforceFullVideoWatch) {
      const frontierReached = dur > 1 && maxWatchedTimeRef.current >= Math.max(0, dur - 2.0);
      const continuousWatched = dur > 1 && verifiedWatchedSecondsRef.current >= Math.max(1, dur * 0.94);

      if (!frontierReached || !continuousWatched) {
        const safeTime = maxWatchedTimeRef.current;
        el.currentTime = safeTime;
        lastSafeTimeRef.current = safeTime;
        setCurrentPlaybackTime(safeTime);
        showForwardBlockedNotice('Please watch the complete video without forwarding.');
        return;
      }

      maxWatchedTimeRef.current = dur;
      verifiedWatchedSecondsRef.current = Math.max(verifiedWatchedSecondsRef.current, dur);
      setMaxWatchedTime(dur);
      setVerifiedWatchedSeconds(verifiedWatchedSecondsRef.current);
      setCurrentPlaybackTime(dur);
      markActiveVideoFullyWatched(activeVideo.id);
      return;
    }

    if (dur > 1) {
      maxWatchedTimeRef.current = dur;
      setMaxWatchedTime(dur);
      setCurrentPlaybackTime(dur);
      markActiveVideoFullyWatched(activeVideo.id);
    }
  };

  const handleTogglePlayPause = () => {
    const el = videoElementRef.current;
    if (!el) return;
    if (el.paused) {
      if (enforceFullVideoWatch && el.playbackRate > 1) {
        el.playbackRate = 1;
      }
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const handleRewindTenSeconds = () => {
    const el = videoElementRef.current;
    if (!el) return;
    const target = Math.max(0, el.currentTime - 10);
    el.currentTime = target;
    lastSafeTimeRef.current = target;
    setCurrentPlaybackTime(target);
  };

  const seekProgressAtClientX = (clientX: number, targetEl: HTMLDivElement) => {
    const el = videoElementRef.current;
    if (!el || videoDuration <= 1) return;
    const rect = targetEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const targetTime = ratio * videoDuration;

    if (enforceFullVideoWatch && targetTime > maxWatchedTimeRef.current + 0.25) {
      showForwardBlockedNotice('Forwarding is disabled — please watch the video in full.');
      return;
    }

    el.currentTime = targetTime;
    lastSafeTimeRef.current = targetTime;
    setCurrentPlaybackTime(targetTime);
  };

  const handleProgressBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    seekProgressAtClientX(e.clientX, e.currentTarget);
  };

  const handleToggleMute = () => {
    const el = videoElementRef.current;
    if (!el) return;
    const nextMuted = !el.muted;
    el.muted = nextMuted;
    setIsMuted(nextMuted);
    if (!nextMuted) {
      setAutoplayMuted(false);
    }
  };

  const handleToggleFullscreen = () => {
    if (theaterFullscreen) {
      setTheaterFullscreen(false);
      return;
    }
    const container = playerContainerRef.current;
    if (!container) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (typeof container.requestFullscreen === 'function') {
      void container.requestFullscreen().catch(() => {
        // Mobile Safari / restricted iframes: gracefully use CSS theater fullscreen without native seekbars
        setTheaterFullscreen(true);
      });
    } else {
      setTheaterFullscreen(true);
    }
  };

  const handlePlayerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!enforceFullVideoWatch || streamMode !== 'native') return;
    const key = e.key;
    if (
      key === 'ArrowRight' ||
      key === 'End' ||
      key === 'MediaFastForward' ||
      key === '>' ||
      key.toLowerCase() === 'l'
    ) {
      e.preventDefault();
      e.stopPropagation();
      showForwardBlockedNotice('Forwarding is disabled — please watch the full video.');
      return;
    }
    if (key === 'ArrowLeft') {
      e.preventDefault();
      handleRewindTenSeconds();
      return;
    }
    if (key === ' ' || key.toLowerCase() === 'k') {
      e.preventDefault();
      handleTogglePlayPause();
    }
  };

  // Record video_open once per video selection and send watch heartbeats every 15s while watching
  const openedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeVideo || !unlockedMap[activeVideo.id]) return;

    if (openedRef.current !== activeVideo.id) {
      openedRef.current = activeVideo.id;
      recordVideoOpen(user, activeVideo).catch((err) => {
        console.warn('Video open tracking skipped:', err);
      });
    }

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && viewStage === 'watch') {
        recordWatchHeartbeat(user, activeVideo, 15).catch((err) => {
          console.warn('Watch heartbeat skipped:', err);
        });
      }
    }, 15000);

    return () => {
      window.clearInterval(interval);
    };
  }, [activeVideo, unlockedMap, user, viewStage]);

  const isQuizProtected = Boolean(
    !isAdmin &&
      viewStage === 'quiz' &&
      activeVideo &&
      activeVideo.questions.length > 0 &&
      (!quizResult || !quizResult.passed),
  );

  const toFirestoreCameraStatus = (
    state: 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable' | 'revoked',
  ): ProctoringCameraStatus => {
    if (state === 'idle' || state === 'requesting') return 'not_started';
    return state;
  };

  // Emit a proctoring / anti-cheat event to Firestore (debounced) and show learner alert popup
  const triggerIntegrityDetection = (params: {
    eventType: ProctoringEventType;
    eventLabel: string;
    message: string;
    details?: string;
    severity?: 'warning' | 'critical';
    triggerShield?: boolean;
    requiresCameraRetry?: boolean;
    cooldownMs?: number;
    cameraStatusOverride?: ProctoringCameraStatus;
  }) => {
    const cooldown = params.cooldownMs ?? 2500;
    const videoKey = activeVideo?.id ?? 'global';
    const throttleKey = `${params.eventType}::${videoKey}`;
    const now = Date.now();
    const prevTime = lastLoggedEventAtRef.current[throttleKey] ?? 0;

    if (params.triggerShield && isQuizProtected) {
      setQuizPrivacyShield(true);
    }

    setCheatWarning(`${params.eventLabel} — logged for administrator review.`);
    if (warningTimerRef.current) {
      window.clearTimeout(warningTimerRef.current);
    }
    warningTimerRef.current = window.setTimeout(() => {
      setCheatWarning(null);
    }, 4000);

    setDetectionPopup({
      eventLabel: params.eventLabel,
      message: params.message,
      severity: params.severity ?? 'warning',
      requiresCameraRetry: params.requiresCameraRetry,
    });

    if (activeVideo && now - prevTime >= cooldown) {
      lastLoggedEventAtRef.current[throttleKey] = now;
      void recordProctoringLog({
        user,
        userName: learnerDisplayName,
        video: activeVideo,
        stage: viewStage,
        eventType: params.eventType,
        eventLabel: params.eventLabel,
        details: params.details ?? params.message,
        cameraStatus: params.cameraStatusOverride ?? toFirestoreCameraStatus(cameraUiStateRef.current),
      });

      if (params.severity === 'critical') {
        void sendAdminAlertEmail({
          eventType: 'proctoring_alert',
          learnerName: learnerDisplayName,
          videoTitle: activeVideo.title,
          alertLabel: params.eventLabel,
          alertDetails: params.details ?? params.message,
          dedupeKey: `admin_proctor_${user.uid}_${activeVideo.id}_${params.eventType}`,
        });
      }
    }
  };

  // Keep a live ref to triggerIntegrityDetection so long-lived event listeners read fresh state
  const triggerIntegrityRef = useRef(triggerIntegrityDetection);
  triggerIntegrityRef.current = triggerIntegrityDetection;

  // Clear quiz privacy shield & detection popup when leaving quiz or completing it
  useEffect(() => {
    if (!isQuizProtected) {
      setQuizPrivacyShield(false);
    }
  }, [isQuizProtected, activeVideo?.id]);

  // Quiz webcam proctoring lifecycle: request camera during quiz for learners, stop cleanly when done
  useEffect(() => {
    if (!isQuizProtected || !activeVideo) {
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((track) => track.stop());
        cameraStreamRef.current = null;
      }
      setCameraStream(null);
      setCameraUiState('idle');
      occlusionStrikesRef.current = 0;
      return;
    }

    let cancelled = false;
    occlusionStrikesRef.current = 0;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraUiState('unavailable');
      triggerIntegrityRef.current({
        eventType: 'camera_unavailable',
        eventLabel: 'No Camera Detected',
        message:
          'Camera proctoring is enabled for assessments, but no compatible camera API was found on this browser. This session has been logged for administrator review.',
        details: 'navigator.mediaDevices.getUserMedia unavailable in browser.',
        severity: 'warning',
        cooldownMs: 30000,
        cameraStatusOverride: 'unavailable',
      });
      return;
    }

    setCameraUiState('requesting');

    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (cameraStreamRef.current) {
          cameraStreamRef.current.getTracks().forEach((track) => track.stop());
        }
        cameraStreamRef.current = stream;
        setCameraStream(stream);
        setCameraUiState('active');

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            if (cancelled) return;
            setCameraUiState('revoked');
            setCameraStream(null);
            cameraStreamRef.current = null;
            triggerIntegrityRef.current({
              eventType: 'camera_revoked',
              eventLabel: 'Camera Feed Stopped / Disconnected',
              message:
                'Your webcam feed was stopped or disconnected during the quiz. Re-enable camera access to continue the assessment. This event has been logged for administrator review.',
              details: 'Active webcam track ended mid-assessment.',
              severity: 'critical',
              triggerShield: true,
              requiresCameraRetry: true,
              cooldownMs: 3000,
              cameraStatusOverride: 'revoked',
            });
          };
        }

        void recordProctoringLog({
          user,
          userName: learnerDisplayName,
          video: activeVideo,
          stage: 'quiz',
          eventType: 'camera_granted',
          eventLabel: 'Camera Proctoring Started',
          details: videoTrack?.label
            ? `Webcam active: ${videoTrack.label.slice(0, 120)}`
            : 'Webcam stream active for assessment.',
          cameraStatus: 'active',
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const errName = err instanceof DOMException ? err.name : '';
        const errMsg = err instanceof Error ? err.message : 'Camera access failed.';
        const isHardwareMissing =
          errName === 'NotFoundError' ||
          errName === 'DevicesNotFoundError' ||
          errName === 'OverconstrainedError';

        if (isHardwareMissing) {
          setCameraUiState('unavailable');
          triggerIntegrityRef.current({
            eventType: 'camera_unavailable',
            eventLabel: 'No Camera Hardware Detected',
            message:
              'No webcam hardware was detected on this device. You may continue the assessment, and this event has been logged for administrator review.',
            details: `${errName || 'Unavailable'}: ${errMsg}`,
            severity: 'warning',
            cooldownMs: 30000,
            cameraStatusOverride: 'unavailable',
          });
        } else {
          setCameraUiState('denied');
          triggerIntegrityRef.current({
            eventType: 'camera_denied',
            eventLabel: 'Camera Access Denied',
            message:
              'Camera access is required while appearing for this assessment. Please allow camera permission in your browser to unlock the questions. This attempt has been logged for administrator review.',
            details: `${errName || 'PermissionDenied'}: ${errMsg}`,
            severity: 'critical',
            triggerShield: true,
            requiresCameraRetry: true,
            cooldownMs: 3000,
            cameraStatusOverride: 'denied',
          });
        }
      });

    return () => {
      cancelled = true;
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((track) => track.stop());
        cameraStreamRef.current = null;
      }
    };
  }, [isQuizProtected, activeVideo?.id, cameraRetryNonce, user, learnerDisplayName]);

  // Attach active webcam stream to the live preview <video> element
  useEffect(() => {
    const el = proctorVideoRef.current;
    if (!el) return;
    if (cameraStream && isQuizProtected) {
      el.srcObject = cameraStream;
      void el.play().catch(() => {
        // Ignore muted inline autoplay promise rejection
      });
    } else {
      el.srcObject = null;
    }
  }, [cameraStream, isQuizProtected]);

  // Periodic camera occlusion check (detects covered lens or completely black feed during quiz)
  useEffect(() => {
    if (!isQuizProtected || cameraUiState !== 'active' || !cameraStream) {
      occlusionStrikesRef.current = 0;
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const timer = window.setInterval(() => {
      const vid = proctorVideoRef.current;
      if (!vid || vid.readyState < 2 || vid.videoWidth === 0) return;
      try {
        ctx.drawImage(vid, 0, 0, 16, 16);
        const pixels = ctx.getImageData(0, 0, 16, 16).data;
        let maxLuma = 0;
        let sum = 0;
        let sumSq = 0;
        const count = 16 * 16;
        for (let i = 0; i < pixels.length; i += 4) {
          const luma = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
          if (luma > maxLuma) maxLuma = luma;
          sum += luma;
          sumSq += luma * luma;
        }
        const mean = sum / count;
        const variance = sumSq / count - mean * mean;
        if (maxLuma < 10 && variance < 2) {
          occlusionStrikesRef.current += 1;
          if (occlusionStrikesRef.current >= 2) {
            occlusionStrikesRef.current = 0;
            triggerIntegrityRef.current({
              eventType: 'camera_occluded',
              eventLabel: 'Camera Lens Covered / Obstructed',
              message:
                'Your webcam feed appears completely dark or obstructed. Keep your camera uncovered and clearly visible while completing the assessment. This event has been logged for administrator review.',
              details: 'Camera frame brightness near zero across consecutive samples.',
              severity: 'critical',
              cooldownMs: 15000,
              cameraStatusOverride: 'active',
            });
          }
        } else {
          occlusionStrikesRef.current = 0;
        }
      } catch {
        // Ignore transient canvas read error
      }
    }, 3500);

    return () => window.clearInterval(timer);
  }, [isQuizProtected, cameraUiState, cameraStream]);

  // Anti-cheating guard for learners: disables & logs copy/cut/paste/contextmenu/print/DevTools/screenshots
  // and logs tab switches & window focus loss while displaying a detection popup modal.
  useEffect(() => {
    if (isAdmin) return;

    const handleCopy = (e: Event) => {
      e.preventDefault();
      triggerIntegrityRef.current({
        eventType: 'copy_attempt',
        eventLabel: 'Copy Attempt Detected',
        message:
          'Copying text from the training portal or quiz is prohibited. This attempt has been logged for administrator review.',
        details: `Copy attempt blocked during ${viewStage} stage.`,
        severity: 'warning',
      });
    };

    const handleCut = (e: Event) => {
      e.preventDefault();
      triggerIntegrityRef.current({
        eventType: 'cut_attempt',
        eventLabel: 'Cut Attempt Detected',
        message:
          'Cutting content from the training portal or quiz is prohibited. This attempt has been logged for administrator review.',
        details: `Cut attempt blocked during ${viewStage} stage.`,
        severity: 'warning',
      });
    };

    const handlePaste = (e: Event) => {
      e.preventDefault();
      triggerIntegrityRef.current({
        eventType: 'paste_attempt',
        eventLabel: 'Paste Attempt Detected',
        message:
          'Pasting external content during training or assessments is prohibited. This attempt has been logged for administrator review.',
        details: `Paste attempt blocked during ${viewStage} stage.`,
        severity: 'warning',
      });
    };

    const handleContextMenu = (e: Event) => {
      e.preventDefault();
      triggerIntegrityRef.current({
        eventType: 'context_menu',
        eventLabel: 'Right-Click / Context Menu Detected',
        message:
          'Right-clicking and context menus are disabled during training & assessments. This attempt has been logged for administrator review.',
        details: `Context menu blocked during ${viewStage} stage.`,
        severity: 'warning',
      });
    };

    const handleDragStart = (e: Event) => {
      e.preventDefault();
    };

    const handleBeforePrint = () => {
      triggerIntegrityRef.current({
        eventType: 'print_attempt',
        eventLabel: 'Print Attempt Detected',
        message:
          'Printing training or assessment pages is not permitted. This attempt has been logged for administrator review.',
        details: `Browser print attempt detected during ${viewStage} stage.`,
        severity: 'critical',
        triggerShield: true,
      });
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      const isPrintScreen = e.key === 'PrintScreen' || e.code === 'PrintScreen';
      const isScreenshotShortcut =
        isPrintScreen ||
        (e.metaKey && e.shiftKey && ['3', '4', '5', 's'].includes(key)) ||
        (e.ctrlKey && e.shiftKey && ['3', '4', '5', 's'].includes(key));
      const isPrintShortcut = mod && key === 'p';
      const isDevToolsShortcut =
        e.key === 'F12' || (mod && e.shiftKey && ['i', 'j', 'c'].includes(key));
      const isCopyKey = mod && key === 'c';
      const isPasteKey = mod && key === 'v';
      const isCutKey = mod && key === 'x';
      const isOtherBlockedShortcut = mod && ['a', 's', 'u'].includes(key);

      if (
        !isScreenshotShortcut &&
        !isPrintShortcut &&
        !isDevToolsShortcut &&
        !isCopyKey &&
        !isPasteKey &&
        !isCutKey &&
        !isOtherBlockedShortcut
      ) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      if (isScreenshotShortcut) {
        triggerIntegrityRef.current({
          eventType: 'screenshot_shortcut',
          eventLabel: 'Screenshot / Capture Shortcut Detected',
          message:
            'A screenshot or screen-capture shortcut was detected and blocked. This attempt has been logged for administrator review.',
          details: `Shortcut pressed (${e.code || e.key}) during ${viewStage} stage.`,
          severity: 'critical',
          triggerShield: true,
        });
      } else if (isPrintShortcut) {
        triggerIntegrityRef.current({
          eventType: 'print_attempt',
          eventLabel: 'Print Shortcut Detected',
          message:
            'Printing or saving assessments as PDF is disabled. This attempt has been logged for administrator review.',
          details: `Print shortcut blocked during ${viewStage} stage.`,
          severity: 'critical',
          triggerShield: true,
        });
      } else if (isDevToolsShortcut) {
        triggerIntegrityRef.current({
          eventType: 'devtools_shortcut',
          eventLabel: 'Developer Tools Shortcut Detected',
          message:
            'Developer console shortcuts are disabled during training & assessments. This attempt has been logged for administrator review.',
          details: `DevTools key (${e.key}) blocked during ${viewStage} stage.`,
          severity: 'critical',
          triggerShield: true,
        });
      } else if (isPasteKey) {
        triggerIntegrityRef.current({
          eventType: 'paste_attempt',
          eventLabel: 'Paste Shortcut Detected',
          message:
            'Pasting is disabled during training & assessments. This attempt has been logged for administrator review.',
          details: `Paste shortcut blocked during ${viewStage} stage.`,
          severity: 'warning',
        });
      } else if (isCutKey) {
        triggerIntegrityRef.current({
          eventType: 'cut_attempt',
          eventLabel: 'Cut Shortcut Detected',
          message:
            'Cutting content is disabled during training & assessments. This attempt has been logged for administrator review.',
          details: `Cut shortcut blocked during ${viewStage} stage.`,
          severity: 'warning',
        });
      } else {
        triggerIntegrityRef.current({
          eventType: 'copy_attempt',
          eventLabel: 'Copy / Select Shortcut Detected',
          message:
            'Copying, selecting all, or saving page content is disabled during training & assessments. This attempt has been logged for administrator review.',
          details: `Blocked shortcut (${mod ? 'Ctrl/Cmd+' : ''}${key}) during ${viewStage} stage.`,
          severity: 'warning',
        });
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden && isQuizProtected) {
        lastFocusSwitchAtRef.current = Date.now();
        triggerIntegrityRef.current({
          eventType: 'tab_switch',
          eventLabel: 'Screen / Tab Switch Detected',
          message:
            'You switched away from the quiz tab or minimized the assessment screen. Your quiz has been paused and this event has been logged for administrator review.',
          details: 'Browser visibilityState changed to hidden during active quiz.',
          severity: 'critical',
          triggerShield: true,
        });
      }
    };

    const handleWindowBlur = () => {
      if (!isQuizProtected) return;
      const now = Date.now();
      // Delay slightly so if visibilitychange also fired ('tab_switch'), we don't duplicate
      window.setTimeout(() => {
        if (document.hidden || now - lastFocusSwitchAtRef.current < 1000) return;
        lastFocusSwitchAtRef.current = Date.now();
        triggerIntegrityRef.current({
          eventType: 'window_blur',
          eventLabel: 'Screen Focus Lost (Window Switch)',
          message:
            'Focus moved outside the assessment window (e.g., switching applications or split screen). Keep only this assessment open. This event has been logged for administrator review.',
          details: 'Window lost keyboard/screen focus during active quiz.',
          severity: 'critical',
          triggerShield: true,
        });
      }, 150);
    };

    document.addEventListener('copy', handleCopy);
    document.addEventListener('cut', handleCut);
    document.addEventListener('paste', handlePaste);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('dragstart', handleDragStart);
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('copy', handleCopy);
      document.removeEventListener('cut', handleCut);
      document.removeEventListener('paste', handlePaste);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (warningTimerRef.current) {
        window.clearTimeout(warningTimerRef.current);
      }
    };
  }, [isAdmin, isQuizProtected, viewStage]);

  const preVideos = useMemo(
    () => trackVideos.filter((v) => v.onboardingStage === 'pre_onboarding'),
    [trackVideos],
  );
  const postVideos = useMemo(
    () => trackVideos.filter((v) => v.onboardingStage === 'post_onboarding'),
    [trackVideos],
  );

  const prePassed = preVideos.filter((v) => progressMap[v.id]?.passed).length;
  const postPassed = postVideos.filter((v) => progressMap[v.id]?.passed).length;
  const completedCount = prePassed + postPassed;
  const remainingCount = trackVideos.length - completedCount;
  const completionPct =
    trackVideos.length > 0 ? Math.round((completedCount / trackVideos.length) * 100) : 0;

  const trackTitle = activeCustomAudience
    ? activeCustomAudience.name
    : track === 'operations'
      ? 'Operations Training'
      : track === 'sales'
        ? 'Sales Training'
        : 'Training Program';

  const activeHasPopupContent = Boolean(
    activeVideo &&
      (activeVideo.completionPopupText.trim().length > 0 || activeVideo.pdfResources.length > 0),
  );

  const activeShowsWatchPopupButton = Boolean(
    activeVideo &&
      activeHasPopupContent &&
      (activeVideo.completionPopupTrigger === 'after_video_watch' ||
        activeVideo.completionPopupTrigger === 'both'),
  );

  const activeCertificateKind =
    activeVideo && activeVideo.certificateTrigger !== 'none'
      ? activeVideo.certificateTrigger
      : null;

  const resolvedCertAudience = useMemo(
    () =>
      resolveCertificateAudienceFromHistory({
        activeTrack: track,
        activeCustomAudience,
        videoAudiences: activeVideo?.audiences,
        teamAccess: teamAccessRecord,
        customAudiences,
        userProgress: progressMap,
        videos,
        isAdmin,
      }),
    [
      track,
      activeCustomAudience,
      activeVideo?.audiences,
      teamAccessRecord,
      customAudiences,
      progressMap,
      videos,
      isAdmin,
    ],
  );

  const activeCertificateRoleKey = resolvedCertAudience.roleKey;
  const activeCertificateRoleInfo = CERTIFICATE_ROLE_CONFIG[activeCertificateRoleKey];
  const activeCustomCertTitle = resolvedCertAudience.customCertificateTitle;

  const activeCertificateTitle = activeCustomCertTitle
    ? `${
        activeCertificateKind === 'preliminary'
          ? 'Preliminary Training Certificate'
          : 'Course Completion Certificate'
      } — ${activeCustomCertTitle}`
    : activeCertificateKind === 'preliminary'
      ? `Preliminary Training Certificate (${activeCertificateRoleInfo.roleTitle})`
      : `${(activeVideo?.certificateCourseTitle ?? '').trim() || activeCertificateRoleInfo.defaultCourseTitle} (${activeCertificateRoleInfo.roleTitle})`;

  const handlePayForCustomAudience = async (purpose: 'course' | 'certificate') => {
    if (!activeCustomAudience) return;
    setPayingAudience(true);
    setPaymentError(null);
    setPaymentSuccessNote(null);
    try {
      const receipt = await launchRazorpayCheckout({
        audience: activeCustomAudience,
        learnerName: learnerDisplayName,
        learnerEmail: userEmail,
        learnerPhone: userProfile?.phone || '',
      });
      await recordVerifiedAudiencePayment({
        user,
        audience: activeCustomAudience,
        razorpayOrderId: receipt.razorpayOrderId,
        razorpayPaymentId: receipt.razorpayPaymentId,
        verificationSignature: receipt.verificationSignature,
      });
      setLocalPaidOverride(true);
      setPaymentSuccessNote(
        purpose === 'course'
          ? `Payment confirmed (${activeCustomAudience.paymentCurrency} ${activeCustomAudience.paymentAmount}). Course access is now unlocked.`
          : `Payment confirmed (${activeCustomAudience.paymentCurrency} ${activeCustomAudience.paymentAmount}). Your certificate is now unlocked for download.`,
      );
      void pushCrmPortalSyncEvent({
        eventType: 'audience_payment_completed',
        email: userEmail,
        fullName: learnerDisplayName,
        audienceName: activeCustomAudience.name,
        paymentStatus: 'paid',
        paymentAmount: activeCustomAudience.paymentAmount,
        paymentCurrency: activeCustomAudience.paymentCurrency,
        razorpayPaymentId: receipt.razorpayPaymentId,
      });
    } catch (err) {
      setPaymentError(
        err instanceof Error ? err.message : 'Unable to complete Razorpay payment.',
      );
    } finally {
      setPayingAudience(false);
    }
  };

  const triggerMilestoneEmails = async (video: TrainingVideo) => {
    const dispatchedLabels: string[] = [];
    const resolvedForVideo = resolveCertificateAudienceFromHistory({
      activeTrack: track,
      activeCustomAudience,
      videoAudiences: video.audiences,
      teamAccess: teamAccessRecord,
      customAudiences,
      userProgress: progressMap,
      videos,
      isAdmin,
    });
    const roleKey = resolvedForVideo.roleKey;
    const roleInfo = CERTIFICATE_ROLE_CONFIG[roleKey];
    const resolvedRoleTitle = resolvedForVideo.customCertificateTitle || roleInfo.roleTitle;
    const certSlug = resolvedForVideo.audienceId || undefined;

    // 1. Check if all pre-onboarding videos in this track are now passed
    if (video.onboardingStage === 'pre_onboarding' && preVideos.length > 0) {
      const allPreNowPassed = preVideos.every(
        (v) => v.id === video.id || Boolean(progressMap[v.id]?.passed),
      );
      if (allPreNowPassed) {
        const trackLabel = activeCustomAudience ? activeCustomAudience.name : getTeamDisplayLabel(track);
        const res = await sendLearnerLifecycleEmail({
          eventType: 'onboarding_completed',
          learnerName: learnerDisplayName,
          trackLabel,
          dedupeKey: `onboarding_done_${user.uid}_${activeCustomAudience?.id ?? track}`,
        });
        if (res.ok) {
          dispatchedLabels.push('Onboarding Completion email');
        }
        void sendAdminAlertEmail({
          eventType: 'onboarding_completed',
          learnerName: learnerDisplayName,
          trackLabel,
          videoTitle: video.title,
          dedupeKey: `admin_onboarding_done_${user.uid}_${activeCustomAudience?.id ?? track}`,
        });
        void pushCrmPortalSyncEvent({
          eventType: 'onboarding_completed',
          email: userEmail,
          fullName: learnerDisplayName,
          trackLabel,
          audienceName: activeCustomAudience?.name,
        });
      }
    }

    // Helper: Step 2 of Certificate-Attached Pass for Sales Team — auto-issue contract & send SEPARATE Mail #2
    const triggerPostCertificateSalesContract = async () => {
      if (track !== 'sales' || isAdmin) return;
      try {
        const autoContract = await autoIssueSalesContractOnCertificatePass(user, video);
        if (autoContract.created && autoContract.contractRefNo) {
          const contractMailRes = await sendLearnerLifecycleEmail({
            eventType: 'sales_contract_auto_invited',
            learnerName: learnerDisplayName,
            contractRefNo: autoContract.contractRefNo,
            videoTitle: video.title,
            dedupeKey: `sales_contract_auto_${user.uid}_${autoContract.contractRefNo}`,
          });
          if (contractMailRes.ok) {
            dispatchedLabels.push('Sales Contractor Agreement signing instructions (separate email)');
          }
          void sendAdminAlertEmail({
            eventType: 'sales_contract_auto_invited',
            learnerName: learnerDisplayName,
            contractRefNo: autoContract.contractRefNo,
            videoTitle: video.title,
            dedupeKey: `admin_sales_contract_auto_${user.uid}_${autoContract.contractRefNo}`,
          });
          void pushCrmPortalSyncEvent({
            eventType: 'sales_contract_updated',
            email: userEmail,
            fullName: learnerDisplayName,
            contractStatus: 'invited',
            contractRefNo: autoContract.contractRefNo,
          });
        }
      } catch (err) {
        console.warn('Auto Sales Contract issuance skipped:', err);
      }
    };

    // 2. Preliminary Training Certificate email (Mail #1) -> followed strictly by Sales Contract Automation (Mail #2)
    if (video.certificateTrigger === 'preliminary' && !requiresPaymentBeforeCertificate) {
      const certId = buildCertificateId(user.uid, video.id, 'preliminary', roleKey, certSlug);
      const issueDate = formatCertificateDate();
      try {
        const res = await sendLearnerLifecycleEmail({
          eventType: 'preliminary_certificate',
          learnerName: learnerDisplayName,
          certificateId: certId,
          issueDate,
          roleTitle: resolvedRoleTitle,
          videoTitle: video.title,
          gbpGuideVideoUrl: portalSettings?.gbpGuideVideoUrl?.trim() || undefined,
          dedupeKey: `cert_prelim_${user.uid}_${video.id}_${certSlug ?? roleKey}`,
        });
        if (res.ok) {
          dispatchedLabels.push('Preliminary Training Certificate email');
        }
      } catch (err) {
        console.warn('Preliminary certificate email error:', err);
      }
      void sendAdminAlertEmail({
        eventType: 'certificate_issued',
        learnerName: learnerDisplayName,
        certificateType: 'preliminary',
        certificateId: certId,
        issueDate,
        roleTitle: resolvedRoleTitle,
        videoTitle: video.title,
        dedupeKey: `admin_cert_prelim_${user.uid}_${video.id}_${certSlug ?? roleKey}`,
      });
      void pushCrmPortalSyncEvent({
        eventType: 'certificate_issued',
        email: userEmail,
        fullName: learnerDisplayName,
        certificateType: 'preliminary',
        certificateId: certId,
        roleTitle: resolvedRoleTitle,
        audienceName: resolvedForVideo.audienceName,
        issueDate,
      });

      // Strictly AFTER certificate generation & Mail #1, launch Sales Contractor Agreement signing automation (Mail #2)
      await triggerPostCertificateSalesContract();
    }

    // 3. Course Completion Certificate email (Mail #1) -> plus Sales Contract safety check if none exists yet
    if (video.certificateTrigger === 'course_completion' && !requiresPaymentBeforeCertificate) {
      const certId = buildCertificateId(user.uid, video.id, 'course_completion', roleKey, certSlug);
      const issueDate = formatCertificateDate();
      const courseTitle =
        resolvedForVideo.customCertificateTitle ||
        (video.certificateCourseTitle ?? '').trim() ||
        roleInfo.defaultCourseTitle;
      try {
        const res = await sendLearnerLifecycleEmail({
          eventType: 'course_completion_certificate',
          learnerName: learnerDisplayName,
          certificateId: certId,
          issueDate,
          roleTitle: resolvedRoleTitle,
          courseTitle,
          videoTitle: video.title,
          dedupeKey: `cert_course_${user.uid}_${video.id}_${certSlug ?? roleKey}`,
        });
        if (res.ok) {
          dispatchedLabels.push('Course Completion Certificate email');
        }
      } catch (err) {
        console.warn('Course completion certificate email error:', err);
      }
      void sendAdminAlertEmail({
        eventType: 'certificate_issued',
        learnerName: learnerDisplayName,
        certificateType: 'course_completion',
        certificateId: certId,
        issueDate,
        roleTitle: resolvedRoleTitle,
        videoTitle: video.title,
        dedupeKey: `admin_cert_course_${user.uid}_${video.id}_${certSlug ?? roleKey}`,
      });
      void pushCrmPortalSyncEvent({
        eventType: 'certificate_issued',
        email: userEmail,
        fullName: learnerDisplayName,
        certificateType: 'course_completion',
        certificateId: certId,
        roleTitle: resolvedRoleTitle,
        audienceName: resolvedForVideo.audienceName,
        issueDate,
      });

      await triggerPostCertificateSalesContract();
    }

    // 4. Notify learner about their next unlocked & upcoming due modules (strictly excluding contract-locked After-Onboarding videos)
    const passedIdx = trackVideos.findIndex((v) => v.id === video.id);
    const nextSequentialVideo =
      passedIdx >= 0 && passedIdx + 1 < trackVideos.length ? trackVideos[passedIdx + 1] : null;
    const nextIsLockedByContract = Boolean(
      nextSequentialVideo &&
        requiresSalesContractForPost &&
        nextSequentialVideo.onboardingStage === 'post_onboarding' &&
        !isSalesContractSigned,
    );

    if (
      !isAdmin &&
      nextSequentialVideo &&
      !progressMap[nextSequentialVideo.id]?.passed &&
      !nextIsLockedByContract
    ) {
      const now = Date.now();
      const remainingEligible = trackVideos
        .slice(passedIdx + 1)
        .filter((v) => {
          if (progressMap[v.id]?.passed) return false;
          if (
            requiresSalesContractForPost &&
            v.onboardingStage === 'post_onboarding' &&
            !isSalesContractSigned
          ) {
            return false;
          }
          return true;
        })
        .slice(0, 15);

      if (remainingEligible.length > 0) {
        const upcomingPayload = remainingEligible.map((v, idx) => ({
          title: v.title,
          stageLabel: formatStageLabel(v.onboardingStage),
          dueText: formatDueTimestamp(now + (idx + 1) * VIDEO_COMPLETION_WINDOW_MS),
          statusText: idx === 0 ? 'Unlocked Now (24h window)' : 'Upcoming (Unlocks next)',
        }));

        const upcomingRes = await sendLearnerLifecycleEmail({
          eventType: 'upcoming_due_modules_reminder',
          learnerName: learnerDisplayName,
          trackLabel: activeCustomAudience
            ? activeCustomAudience.name
            : getTeamDisplayLabel(track),
          reason: 'next_module_unlocked',
          modules: upcomingPayload,
          dedupeKey: `upcoming_unlocked_${user.uid}_${nextSequentialVideo.id}`,
        });
        if (upcomingRes.ok) {
          dispatchedLabels.push('Upcoming Due Modules email');
        }
      }
    }

    if (dispatchedLabels.length > 0) {
      setEmailDispatchNote(
        `Automated ${dispatchedLabels.join(' & ')} sent from admin@racforge.com to ${userEmail}.`,
      );
    }
  };

  const buildActiveCertificateParams = () => {
    if (!activeVideo || !activeCertificateKind) return null;
    const issueDate = activeProgress?.completedAt
      ? formatCertificateDate(activeProgress.completedAt.toDate())
      : formatCertificateDate();
    const certificateId = buildCertificateId(
      user.uid,
      activeVideo.id,
      activeCertificateKind,
      activeCertificateRoleKey,
      resolvedCertAudience.audienceId,
    );
    return {
      certificateType: activeCertificateKind,
      roleKey: activeCertificateRoleKey,
      customCertificateTitle: activeCustomCertTitle,
      audienceName: resolvedCertAudience.audienceName,
      recipientName: learnerDisplayName,
      recipientEmail: userEmail,
      certificateId,
      issueDate,
      courseTitle:
        activeCertificateKind === 'course_completion'
          ? activeCustomCertTitle ||
            (activeVideo.certificateCourseTitle ?? '').trim() ||
            activeCertificateRoleInfo.defaultCourseTitle
          : undefined,
      moduleTitle: activeVideo.title,
    };
  };

  const handleDownloadActiveCertificate = async () => {
    if (requiresPaymentBeforeCertificate) {
      await handlePayForCustomAudience('certificate');
      return;
    }
    const certParams = buildActiveCertificateParams();
    if (!certParams) return;
    setDownloadingCert(true);
    try {
      await downloadTrainingCertificatePdf(certParams);
    } finally {
      setDownloadingCert(false);
    }
  };

  const handlePrintActiveCertificate = async () => {
    if (requiresPaymentBeforeCertificate) {
      await handlePayForCustomAudience('certificate');
      return;
    }
    const certParams = buildActiveCertificateParams();
    if (!certParams) return;
    setDownloadingCert(true);
    try {
      await openPrintableTrainingCertificatePdf(certParams);
    } finally {
      setDownloadingCert(false);
    }
  };

  const handleSelectOption = (questionIndex: number, optionIndex: number) => {
    setSelectedAnswers((prev) => ({ ...prev, [questionIndex]: optionIndex }));
    setQuizError(null);
  };

  const executeQuizSubmission = async () => {
    if (!activeVideo) return;

    if (activeVideo.questions.length > 0) {
      const unanswered = activeVideo.questions.findIndex(
        (_, idx) => selectedAnswers[idx] === undefined,
      );
      if (unanswered !== -1) {
        setQuizError(`Please select an answer for Question ${unanswered + 1} before submitting.`);
        return;
      }
    }

    setSubmittingQuiz(true);
    setQuizError(null);
    try {
      const result = await submitQuestionnaireAttempt(user, activeVideo, selectedAnswers, {
        completedTrack: track,
        completedAudienceId: activeCustomAudience?.id,
      });
      setQuizResult(result);

      if (result.passed) {
        void triggerMilestoneEmails(activeVideo);

        const shouldPopupOnPass =
          (activeVideo.completionPopupTrigger === 'after_quiz_pass' ||
            activeVideo.completionPopupTrigger === 'both') &&
          (activeVideo.completionPopupText.trim().length > 0 ||
            activeVideo.pdfResources.length > 0);

        if (shouldPopupOnPass) {
          setCompletionModalSource('quiz');
          setCompletionModalOpen(true);
        }
      }
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : 'Unable to submit questionnaire.');
    } finally {
      setSubmittingQuiz(false);
    }
  };

  const handleSubmitQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeQuizSubmission();
  };

  const handleProceedToQuestionnaire = () => {
    if (!activeVideo) return;
    if (enforceFullVideoWatch && !videoFullyWatched) {
      showForwardBlockedNotice(
        'Please watch the complete video without forwarding before starting the questionnaire.',
      );
      return;
    }
    if (activeVideo.questions.length === 0) {
      setViewStage('quiz');
      void executeQuizSubmission();
    } else {
      setViewStage('quiz');
    }
    mainStageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleAdvanceToNextVideo = () => {
    if (!nextVideo || nextVideoLockedByContract) return;
    setSelectedVideoId(nextVideo.id);
    setViewStage('watch');
    mainStageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleRetake = () => {
    setSelectedAnswers({});
    setQuizResult(null);
    setQuizError(null);
  };

  if (trackVideos.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <Play className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h2 className="text-base font-semibold text-slate-900">
          No training modules available yet
        </h2>
        <p className="text-sm text-slate-500 max-w-md mx-auto mt-1.5">
          Once training modules are published for your program, they will appear here ready to watch
          in sequence.
        </p>
      </div>
    );
  }

  // Strict learner isolation: learners NEVER see "Before Onboarding", "After Onboarding", or "#" tags.
  // Only admins who explicitly enable "Show Admin Tags" see stage labels and "#" order numbers here.
  const canShowAdminMeta = isAdmin && showAdminTags;
  const showStageDividers = canShowAdminMeta || (requiresSalesContractForPost && postVideos.length > 0);

  const sidebarSections = showStageDividers
    ? [
        {
          key: 'pre_onboarding' as const,
          heading: canShowAdminMeta ? 'Before Onboarding' : 'Initial Modules',
          items: preVideos,
          passedCount: prePassed,
        },
        {
          key: 'post_onboarding' as const,
          heading: canShowAdminMeta ? 'After Onboarding' : 'Additional Modules',
          items: postVideos,
          passedCount: postPassed,
        },
      ].filter((g) => g.items.length > 0)
    : [
        {
          key: 'all' as const,
          heading: '',
          items: trackVideos,
          passedCount: completedCount,
        },
      ];

  return (
    <div className={`space-y-6 ${!isAdmin ? 'racforge-no-print select-none' : ''}`}>
      {!isAdmin && cheatWarning && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-950">
          <span className="inline-flex items-center gap-2 font-medium">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <span>{cheatWarning}</span>
          </span>
          <button
            type="button"
            onClick={() => setCheatWarning(null)}
            className="text-amber-800 hover:text-amber-950 font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Track Summary Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{trackTitle}</h1>
          <p className="text-sm text-slate-500 mt-1">
            <span className="font-mono tabular-nums">{completedCount}</span> of{' '}
            <span className="font-mono tabular-nums">{trackVideos.length}</span> videos completed ·{' '}
            <span className="font-mono tabular-nums">{remainingCount}</span> remaining
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setShowAdminTags((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showAdminTags
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{showAdminTags ? 'Admin Tags: Shown' : 'Learner View (Tags Hidden)'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdminUnlockAll((prev) => {
                    const next = !prev;
                    if (next) setAdminTestUnwatched(false);
                    return next;
                  });
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  adminUnlockAll
                    ? 'bg-teal-50 border-teal-200 text-[#0D2C45]'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {adminUnlockAll ? 'Admin Preview: All Unlocked' : 'Admin Preview: Enforced Gating'}
              </button>
              {!adminUnlockAll && (
                <button
                  type="button"
                  onClick={handleToggleAdminTestUnwatched}
                  title="Simulates a brand-new unwatched learner locally without modifying Firestore progress"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    adminTestUnwatched
                      ? 'bg-amber-100 border-amber-300 text-amber-950'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    {adminTestUnwatched ? 'Testing as Unwatched (Exit)' : 'Test as Unwatched'}
                  </span>
                </button>
              )}
            </>
          )}
          <div className="min-w-[190px]">
            <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5">
              <span>Progress</span>
              <span className="font-mono font-medium tabular-nums">
                {completedCount}/{trackVideos.length} ({completionPct}%)
              </span>
            </div>
            <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1F6E82] transition-all duration-300"
                style={{ width: `${completionPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* 24-Hour Overdue Alert Banner */}
      {overdueVideos.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-rose-950">
                Overdue Training — {overdueVideos.length} video
                {overdueVideos.length === 1 ? '' : 's'} missed the 24-hour completion window
              </p>
              <p className="text-xs text-rose-900 mt-0.5 leading-relaxed">
                Each video must be watched and its questionnaire passed within 24 hours of access
                approval or completing the previous video. Your overdue status is visible to
                administrators until completed.
              </p>
            </div>
          </div>
          {activeVideo?.id !== overdueVideos[0].id && (
            <button
              type="button"
              onClick={() => setSelectedVideoId(overdueVideos[0].id)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-700 rounded-lg hover:bg-rose-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Open Overdue Video</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Sales-Only Contract Gate Callout */}
      {requiresSalesContractForPost && !isSalesContractSigned && postVideos.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <FileSignature className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-950">
                {salesContractStatus === 'changes_requested'
                  ? 'Sales Contract Revision Required to Unlock Remaining Videos'
                  : salesContractStatus === 'invited'
                    ? 'Sign Your Sales Contractor Agreement to Unlock Remaining Videos'
                    : 'Additional Sales Videos Require a Signed Contractor Agreement'}
              </p>
              <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                {salesContractStatus === 'changes_requested'
                  ? 'An administrator requested updates to your contract submission. Re-sign the agreement to unlock the remaining videos.'
                  : salesContractStatus === 'invited'
                    ? 'Your contract form is ready. Complete the agreement and upload your signature to unlock the next training section.'
                    : 'Once your Sales Contractor Agreement is shared, complete and sign it in the Sales Contract tab to unlock the remaining videos.'}
              </p>
            </div>
          </div>
          {onOpenSalesContract && (
            <button
              type="button"
              onClick={onOpenSalesContract}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSignature className="w-3.5 h-3.5" />
              <span>
                {salesContractStatus === 'changes_requested'
                  ? 'Update & Re-Sign Contract'
                  : salesContractStatus === 'invited'
                    ? 'Sign Sales Contract'
                    : 'Open Sales Contract'}
              </span>
            </button>
          )}
        </div>
      )}

      {paymentSuccessNote && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{paymentSuccessNote}</span>
        </div>
      )}

      {paymentError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{paymentError}</span>
        </div>
      )}

      {/* Optional Razorpay Course Access Gate (Pay Before Course) */}
      {requiresPaymentBeforeCourse && activeCustomAudience ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-2xl mx-auto text-center space-y-5">
          <div className="w-12 h-12 rounded-full bg-teal-50 border border-teal-200 text-[#1F6E82] flex items-center justify-center mx-auto">
            <CreditCard className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-bold text-slate-900">
              Complete Payment to Start {activeCustomAudience.name}
            </h2>
            <p className="text-sm text-slate-600">
              Enrollment unlocks all{' '}
              <strong className="font-mono">{trackVideos.length}</strong> training module
              {trackVideos.length === 1 ? '' : 's'} and your official{' '}
              <strong>{activeCustomAudience.certificateTitle}</strong> certificate upon completion.
            </p>
          </div>
          <div className="inline-flex items-baseline gap-2 px-5 py-3 rounded-xl bg-slate-50 border border-slate-200">
            <span className="text-xs font-medium text-slate-500 uppercase">Course Fee</span>
            <span className="text-2xl font-bold font-mono text-slate-900 tabular-nums">
              {activeCustomAudience.paymentCurrency}{' '}
              {activeCustomAudience.paymentAmount.toLocaleString()}
            </span>
          </div>
          {razorpayGatewayStatus && !razorpayGatewayStatus.configured && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3 max-w-md mx-auto">
              Online Razorpay checkout is currently being configured by the administrator. Please
              contact RAC Forge admin to activate checkout or waive your course fee.
            </p>
          )}
          <div>
            <button
              type="button"
              disabled={payingAudience}
              onClick={() => void handlePayForCustomAudience('course')}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 min-h-[44px] text-sm font-semibold text-white bg-[#0D2C45] hover:bg-[#143d5e] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <CreditCard className="w-4 h-4" />
              <span>
                {payingAudience
                  ? 'Processing Payment...'
                  : `Pay ${activeCustomAudience.paymentCurrency} ${activeCustomAudience.paymentAmount.toLocaleString()} & Start Course`}
              </span>
            </button>
          </div>
        </div>
      ) : (
      /* Main Split: Sequential Playlist + Active Single-Step Window (Video OR Questionnaire) */
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Clean Video Playlist */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Training Videos</h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {trackVideos.length} video{trackVideos.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="divide-y divide-slate-200">
            {sidebarSections.map((group) => (
              <div key={group.key}>
                {group.heading && (
                  <div className="px-5 py-2.5 bg-slate-50 flex items-center justify-between text-xs font-semibold text-[#0D2C45]">
                    <span>{group.heading}</span>
                    <span className="font-mono text-slate-500 tabular-nums">
                      {group.passedCount}/{group.items.length}
                    </span>
                  </div>
                )}
                {group.key === 'post_onboarding' &&
                  requiresSalesContractForPost &&
                  !isSalesContractSigned && (
                    <div className="px-5 py-2.5 bg-amber-50/70 border-y border-amber-200/70 flex items-center justify-between gap-2 text-xs text-amber-900">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Lock className="w-3.5 h-3.5 shrink-0 text-amber-700" />
                        <span>Sign Sales Contract to unlock</span>
                      </span>
                      {onOpenSalesContract && (
                        <button
                          type="button"
                          onClick={onOpenSalesContract}
                          className="font-semibold text-[#0D2C45] underline hover:text-[#1F6E82] whitespace-nowrap cursor-pointer"
                        >
                          Open
                        </button>
                      )}
                    </div>
                  )}
                <div className="divide-y divide-slate-100">
                  {group.items.map((video) => {
                    const globalIdx = trackVideos.findIndex((v) => v.id === video.id);
                    const unlocked = Boolean(unlockedMap[video.id]);
                    const prog = progressMap[video.id];
                    const isPassed = Boolean(prog?.passed);
                    const isSelected = video.id === activeVideo?.id;
                    const lockedByContract =
                      !unlocked &&
                      requiresSalesContractForPost &&
                      video.onboardingStage === 'post_onboarding' &&
                      !isSalesContractSigned;
                    const deadline = deadlineMap[video.id];
                    const isVideoOverdue =
                      !(isAdmin && adminUnlockAll) && Boolean(deadline?.isOverdue);
                    const isDueSoon =
                      !(isAdmin && adminUnlockAll) && deadline?.state === 'due_soon';
                    const hasCert = video.certificateTrigger !== 'none';

                    return (
                      <button
                        key={video.id}
                        type="button"
                        disabled={!unlocked}
                        onClick={() => unlocked && setSelectedVideoId(video.id)}
                        className={`w-full text-left px-5 py-4 transition-colors flex items-start gap-3 ${
                          isSelected
                            ? isVideoOverdue
                              ? 'bg-rose-50/80'
                              : 'bg-teal-50/70'
                            : isVideoOverdue
                              ? 'bg-rose-50/40 hover:bg-rose-50/70 cursor-pointer'
                              : unlocked
                                ? 'hover:bg-slate-50 cursor-pointer'
                                : 'bg-slate-50/50 opacity-60 cursor-not-allowed'
                        }`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {isPassed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          ) : isVideoOverdue ? (
                            <AlertTriangle className="w-4 h-4 text-rose-600" />
                          ) : unlocked ? (
                            <Play
                              className={`w-4 h-4 ${
                                isSelected ? 'text-[#1F6E82]' : 'text-slate-600'
                              }`}
                            />
                          ) : (
                            <Lock className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-medium text-slate-900 leading-snug">
                              <span className="font-mono text-xs text-slate-400 mr-1.5 tabular-nums">
                                {String(globalIdx + 1).padStart(2, '0')}.
                              </span>
                              {video.title}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5">
                            <span
                              className={`text-xs font-medium whitespace-nowrap ${
                                isPassed
                                  ? 'text-emerald-700'
                                  : isVideoOverdue
                                    ? 'text-rose-700 font-semibold'
                                    : isDueSoon
                                      ? 'text-amber-700 font-semibold'
                                      : unlocked
                                        ? 'text-[#1F6E82]'
                                        : lockedByContract
                                          ? 'text-amber-700'
                                          : 'text-slate-500'
                              }`}
                            >
                              {isPassed
                                ? 'Completed'
                                : isVideoOverdue
                                  ? 'Overdue'
                                  : unlocked
                                    ? deadline && deadline.dueAtMs > 0
                                      ? `Due in ${formatDeadlineDuration(deadline.remainingMs)}`
                                      : 'Ready to Watch'
                                    : lockedByContract
                                      ? 'Contract Required'
                                      : 'Locked'}
                            </span>

                            {canShowAdminMeta && (
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                #{getModuleOrderNumber(video)}
                              </span>
                            )}
                          </div>

                          {!isPassed && (prog?.watchedPercent ?? 0) > 0 && (
                            <p className="text-[11px] font-mono text-[#1F6E82] font-semibold mt-1 tabular-nums">
                              {prog?.videoFullyWatched || (prog?.watchedPercent ?? 0) >= 100
                                ? '100% watched · Ready for quiz'
                                : `${prog?.watchedPercent ?? 0}% watched (saved)`}
                            </p>
                          )}

                          {hasCert && (
                            <p className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 mt-1">
                              <Award className="w-3 h-3 text-amber-600 shrink-0" />
                              <span>
                                {video.certificateTrigger === 'preliminary'
                                  ? isPassed
                                    ? 'Preliminary Certificate Ready'
                                    : 'Issues Preliminary Certificate'
                                  : isPassed
                                    ? 'Course Certificate Ready'
                                    : 'Issues Course Certificate'}
                              </span>
                            </p>
                          )}

                          {!isPassed && isVideoOverdue && deadline && (
                            <p className="text-[11px] font-medium text-rose-700 mt-1 font-mono tabular-nums">
                              Overdue by {formatDeadlineDuration(deadline.overdueByMs)}
                            </p>
                          )}
                          {!isPassed &&
                            !isVideoOverdue &&
                            unlocked &&
                            deadline &&
                            deadline.dueAtMs > 0 && (
                              <p
                                className={`text-[11px] mt-1 font-mono tabular-nums ${
                                  isDueSoon ? 'text-amber-700 font-medium' : 'text-slate-400'
                                }`}
                              >
                                Complete by {formatDueTimestamp(deadline.dueAtMs)}
                              </p>
                            )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Right: Single-Window Sequential Experience (Watch Video -> Questionnaire -> Next Video) */}
        {!activeVideo && requiresSalesContractForPost && !isSalesContractSigned && (
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
            <FileSignature className="w-9 h-9 text-amber-600 mx-auto" />
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-slate-900">
                Sign Your Sales Contractor Agreement to Continue
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                The remaining training videos unlock immediately once you sign and submit your
                contractor agreement.
              </p>
            </div>
            {onOpenSalesContract && (
              <button
                type="button"
                onClick={onOpenSalesContract}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors cursor-pointer"
              >
                <FileSignature className="w-4 h-4" />
                <span>Go to Sales Contract</span>
              </button>
            )}
          </div>
        )}

        {activeVideo && (
          <div ref={mainStageRef} className="lg:col-span-8">
            {viewStage === 'watch' ? (
              /* ==================== STEP 1: WATCH VIDEO ==================== */
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-[#1F6E82]">
                        Step 1 of 2 · Watch Video
                      </span>
                      {canShowAdminMeta && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatStageLabel(activeVideo.onboardingStage)} · #
                            {getModuleOrderNumber(activeVideo)}
                          </span>
                        </>
                      )}
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 mt-1">{activeVideo.title}</h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isActivePassed && activeCertificateKind && (
                      <button
                        type="button"
                        disabled={downloadingCert || payingAudience}
                        onClick={() => void handleDownloadActiveCertificate()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer"
                      >
                        {requiresPaymentBeforeCertificate ? (
                          <CreditCard className="w-3.5 h-3.5 text-amber-700" />
                        ) : (
                          <Award className="w-3.5 h-3.5 text-amber-700" />
                        )}
                        <span>
                          {payingAudience
                            ? 'Processing Payment...'
                            : downloadingCert
                              ? 'Generating PDF...'
                              : requiresPaymentBeforeCertificate && activeCustomAudience
                                ? `Pay ${activeCustomAudience.paymentCurrency} ${activeCustomAudience.paymentAmount.toLocaleString()} & Download Cert`
                                : 'Download Certificate'}
                        </span>
                      </button>
                    )}
                    {isActivePassed && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Completed</span>
                      </span>
                    )}
                  </div>
                </div>

                {resumedNotice && !videoFullyWatched && (
                  <div className="px-6 py-2 bg-teal-50/70 border-b border-teal-200/70 text-xs text-[#0D2C45] flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Clock className="w-3.5 h-3.5 text-[#1F6E82] shrink-0" />
                      <span>{resumedNotice}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setResumedNotice(null)}
                      className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {/* 24-Hour Per-Video Deadline Strip */}
                {activeDeadline &&
                  !isActivePassed &&
                  !(isAdmin && adminUnlockAll) &&
                  activeDeadline.dueAtMs > 0 && (
                    <div
                      className={`px-6 py-2.5 border-b text-xs flex flex-wrap items-center justify-between gap-2 ${
                        activeDeadline.isOverdue
                          ? 'bg-rose-50 border-rose-200 text-rose-900'
                          : activeDeadline.state === 'due_soon'
                            ? 'bg-amber-50 border-amber-200 text-amber-900'
                            : 'bg-slate-50 border-slate-100 text-slate-700'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        {activeDeadline.isOverdue ? (
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                        ) : (
                          <Clock
                            className={`w-3.5 h-3.5 shrink-0 ${
                              activeDeadline.state === 'due_soon'
                                ? 'text-amber-700'
                                : 'text-[#1F6E82]'
                            }`}
                          />
                        )}
                        <span>
                          {activeDeadline.isOverdue
                            ? `Overdue by ${formatDeadlineDuration(activeDeadline.overdueByMs)} — Please finish watching and complete the questionnaire immediately`
                            : `24-Hour Completion Window: ${formatDeadlineDuration(activeDeadline.remainingMs)} remaining`}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-[11px] opacity-85">
                        Due {formatDueTimestamp(activeDeadline.dueAtMs)}
                      </span>
                    </div>
                  )}

                {/* Seamless Video Player — Strict Non-Forwardable Native Stream or Unavailable Warning */}
                <div
                  ref={playerContainerRef}
                  tabIndex={0}
                  onKeyDown={handlePlayerKeyDown}
                  className={
                    theaterFullscreen
                      ? 'fixed inset-0 z-50 bg-black flex items-center justify-center outline-none select-none'
                      : 'aspect-video w-full bg-slate-950 relative flex items-center justify-center overflow-hidden outline-none select-none'
                  }
                >
                  {streamMode === 'loading' && (
                    <div className="flex flex-col items-center gap-3 text-slate-300">
                      <div className="w-8 h-8 rounded-full border-2 border-slate-700 border-t-teal-400 animate-spin" />
                      <span className="text-xs font-medium">Preparing secure video stream...</span>
                    </div>
                  )}

                  {streamMode === 'native' && directStreamUrl && (
                    <>
                      <video
                        ref={videoElementRef}
                        key={`${activeVideo.id}-${streamRetryNonce}`}
                        src={directStreamUrl}
                        autoPlay
                        controls={!enforceFullVideoWatch}
                        controlsList="nodownload noplaybackrate"
                        disablePictureInPicture={enforceFullVideoWatch}
                        playsInline
                        preload="auto"
                        onClick={enforceFullVideoWatch ? handleTogglePlayPause : undefined}
                        onContextMenu={(e) => {
                          if (enforceFullVideoWatch) e.preventDefault();
                        }}
                        onLoadedMetadata={handleNativeLoadedMetadata}
                        onDurationChange={handleNativeLoadedMetadata}
                        onLoadedData={triggerAutoplay}
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => {
                          setIsPlaying(false);
                          flushWatchProgressCheckpoint(true);
                        }}
                        onTimeUpdate={handleNativeTimeUpdate}
                        onSeeking={handleNativeSeeking}
                        onSeeked={handleNativeSeeking}
                        onRateChange={handleNativeRateChange}
                        onVolumeChange={(e) => {
                          const mutedNow = e.currentTarget.muted || e.currentTarget.volume === 0;
                          setIsMuted(mutedNow);
                          if (!e.currentTarget.muted) {
                            setAutoplayMuted(false);
                          }
                        }}
                        onEnded={handleNativeEnded}
                        onError={(e) => {
                          const mediaErr = e.currentTarget.error;
                          // Ignore normal aborts triggered by switching modules or reloading stream
                          if (mediaErr?.code === 1) {
                            return;
                          }
                          // Auto-retry once silently on transient network stream interruption
                          if (mediaErr?.code === 2 && streamAutoRetryRef.current < 1) {
                            streamAutoRetryRef.current += 1;
                            setStreamRetryNonce((n) => n + 1);
                            return;
                          }
                          console.warn('Direct video playback error:', {
                            code: mediaErr?.code,
                            message: mediaErr?.message,
                            fileId: activeVideo.driveFileId,
                          });
                          setStreamMode('unavailable');
                          if (mediaErr?.code === 3 || mediaErr?.code === 4) {
                            setStreamUnavailableMessage(
                              `Browser could not decode this video format (Error ${mediaErr.code}). Please verify the Google Drive file is a standard H.264 MP4 video and shared as "Anyone with the link → Viewer".`,
                            );
                          } else {
                            setStreamUnavailableMessage(
                              `Direct video playback was interrupted (Error ${mediaErr?.code ?? 'network'}). Please click Retry Direct Stream or ensure the Google Drive file is shared as "Anyone with the link → Viewer".`,
                            );
                          }
                        }}
                        className={`w-full h-full object-contain bg-black ${enforceFullVideoWatch ? 'cursor-pointer' : ''}`}
                      />

                      {forwardBlockedNotice && (
                        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 max-w-[92%] px-3.5 py-2 rounded-lg bg-slate-950/95 border border-amber-400/40 text-amber-200 text-xs font-medium shadow-lg flex items-center gap-2 pointer-events-none">
                          <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span>{forwardBlockedNotice}</span>
                        </div>
                      )}

                      {autoplayMuted && (
                        <button
                          type="button"
                          onClick={() => {
                            const el = videoElementRef.current;
                            if (el) {
                              el.muted = false;
                              void el.play().catch(() => {});
                            }
                            setIsMuted(false);
                            setAutoplayMuted(false);
                          }}
                          className="absolute top-4 right-4 z-20 inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] text-xs font-semibold text-white bg-[#0D2C45]/95 border border-white/20 rounded-lg shadow-lg hover:bg-[#143d5e] transition-colors cursor-pointer"
                        >
                          <Volume2 className="w-4 h-4 text-teal-300" />
                          <span>Unmute Audio</span>
                        </button>
                      )}

                      {/* Custom Non-Forwardable Controls for Learners Before Passing */}
                      {enforceFullVideoWatch && (
                        <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/95 via-black/75 to-transparent px-3 sm:px-4 pt-7 pb-2.5 space-y-2">
                          {/* Non-Forwardable Scrubber (Rewind allowed; forward jump strictly blocked) */}
                          <div
                            role="slider"
                            aria-label="Video progress (forwarding disabled)"
                            aria-valuemin={0}
                            aria-valuemax={Math.round(videoDuration)}
                            aria-valuenow={Math.round(currentPlaybackTime)}
                            onClick={handleProgressBarClick}
                            onTouchStart={(e) => {
                              const touch = e.touches[0];
                              if (touch) {
                                seekProgressAtClientX(touch.clientX, e.currentTarget);
                              }
                            }}
                            className="group relative h-5 flex items-center cursor-pointer touch-none"
                          >
                            <div className="w-full h-1.5 bg-white/25 rounded-full overflow-hidden relative">
                              <div
                                className="absolute inset-y-0 left-0 bg-teal-400/45 rounded-full transition-all"
                                style={{
                                  width: `${
                                    videoDuration > 1
                                      ? Math.min(100, (maxWatchedTime / videoDuration) * 100)
                                      : 0
                                  }%`,
                                }}
                              />
                              <div
                                className="absolute inset-y-0 left-0 bg-teal-400 rounded-full"
                                style={{
                                  width: `${
                                    videoDuration > 1
                                      ? Math.min(100, (currentPlaybackTime / videoDuration) * 100)
                                      : 0
                                  }%`,
                                }}
                              />
                            </div>
                            <div
                              className="w-3.5 h-3.5 rounded-full bg-white shadow border border-teal-500 absolute -translate-x-1/2 pointer-events-none"
                              style={{
                                left: `${
                                  videoDuration > 1
                                    ? Math.min(100, (currentPlaybackTime / videoDuration) * 100)
                                    : 0
                                }%`,
                              }}
                            />
                          </div>

                          <div className="flex items-center justify-between gap-2 text-white">
                            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                              <button
                                type="button"
                                onClick={handleTogglePlayPause}
                                aria-label={isPlaying ? 'Pause video' : 'Play video'}
                                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg bg-white/15 hover:bg-white/25 transition-colors cursor-pointer shrink-0"
                              >
                                {isPlaying ? (
                                  <Pause className="w-4 h-4" />
                                ) : (
                                  <Play className="w-4 h-4 ml-0.5" />
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={handleRewindTenSeconds}
                                title="Rewind 10 seconds"
                                aria-label="Rewind 10 seconds"
                                className="inline-flex items-center justify-center gap-1 px-2.5 min-w-[44px] min-h-[44px] rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-medium transition-colors cursor-pointer shrink-0"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">-10s</span>
                              </button>

                              <span className="font-mono text-[11px] sm:text-xs text-slate-200 tabular-nums whitespace-nowrap">
                                {formatMediaClock(currentPlaybackTime)} /{' '}
                                {formatMediaClock(videoDuration)}
                              </span>

                              {videoFullyWatched ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold whitespace-nowrap">
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                  <span>Watched</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 text-slate-200 text-[11px] font-medium tabular-nums whitespace-nowrap">
                                  <Lock className="w-3 h-3 text-teal-300 shrink-0" />
                                  <span className="sm:hidden">
                                    {videoDuration > 1 ? `${watchedPercent}%` : 'Locked'}
                                  </span>
                                  <span className="hidden sm:inline">
                                    {videoDuration > 1
                                      ? `${watchedPercent}% watched · No Forwarding`
                                      : 'No Forwarding'}
                                  </span>
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={handleToggleMute}
                                aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
                              >
                                {isMuted ? (
                                  <VolumeX className="w-4 h-4 text-rose-300" />
                                ) : (
                                  <Volume2 className="w-4 h-4" />
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={handleToggleFullscreen}
                                aria-label={
                                  theaterFullscreen || isFullscreenActive
                                    ? 'Exit fullscreen'
                                    : 'Enter fullscreen'
                                }
                                className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
                              >
                                {theaterFullscreen || isFullscreenActive ? (
                                  <Minimize2 className="w-4 h-4" />
                                ) : (
                                  <Maximize2 className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {streamMode === 'unavailable' && (
                    isAdmin && adminUnlockAll && adminShowDrivePreview ? (
                      <iframe
                        key={`drive-admin-${activeVideo.id}`}
                        src={getDriveAutoplayPreviewUrl(activeVideo.driveFileId)}
                        title={activeVideo.title}
                        className="w-full h-full border-0 bg-black"
                        allow="autoplay; encrypted-media; fullscreen"
                        allowFullScreen
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center p-5 sm:p-8 bg-slate-950 text-center">
                        <div className="max-w-md space-y-3">
                          <div className="w-11 h-11 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center mx-auto">
                            <VideoOff className="w-5 h-5" />
                          </div>
                          <h3 className="text-sm font-semibold text-white">
                            Direct Non-Forwardable Video Stream Unavailable
                          </h3>
                          <p className="text-xs text-slate-300 leading-relaxed">
                            {streamUnavailableMessage ||
                              'This training video could not be loaded into the secure non-forwardable player.'}
                          </p>
                          {isAdmin ? (
                            <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-400/25 rounded-lg px-3 py-2 leading-relaxed">
                              Admin Tip: Open this file in Google Drive → Share → General access →
                              set to <strong>Anyone with the link (Viewer)</strong>, then click
                              Retry Direct Stream.
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-400 leading-relaxed">
                              Please click Retry below. If this persists, notify your administrator
                              so they can verify the module video sharing permissions.
                            </p>
                          )}
                          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                streamAutoRetryRef.current = 0;
                                setStreamRetryNonce((n) => n + 1);
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] text-xs font-semibold text-white bg-[#1F6E82] hover:bg-[#195a6b] rounded-lg transition-colors cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Retry Direct Stream</span>
                            </button>
                            {isAdmin && adminUnlockAll && (
                              <button
                                type="button"
                                onClick={() => setAdminShowDrivePreview(true)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/15 border border-white/15 rounded-lg transition-colors cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Open Admin Drive Preview</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  )}
                </div>

                {activeVideo.description && (
                  <div className="px-6 py-4 border-t border-slate-100 text-sm text-slate-600 leading-relaxed">
                    {activeVideo.description}
                  </div>
                )}

                {/* Optional Reference PDF Downloads (no Google Drive branding) */}
                {activeVideo.pdfResources.length > 0 && (
                  <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/50 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-[#1F6E82]" />
                        <span>Reference Materials</span>
                      </h3>
                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        {activeVideo.pdfResources.length} file
                        {activeVideo.pdfResources.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {activeVideo.pdfResources.map((pdf, idx) => {
                        const urls = resolvePdfActionUrls(pdf.url);
                        return (
                          <div
                            key={`${pdf.url}-${idx}`}
                            className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate">
                                {pdf.title}
                              </p>
                              <p className="text-[11px] text-slate-500">PDF Document</p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <a
                                href={urls.viewUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 transition-colors"
                              >
                                View
                              </a>
                              <a
                                href={urls.downloadUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                download
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#0D2C45] rounded hover:bg-[#143d5e] transition-colors"
                              >
                                <Download className="w-3 h-3" />
                                <span>Download</span>
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Sequential Next Step Action Bar: Proceeds to Questionnaire only once fully watched */}
                <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600">
                    {!canStartQuestionnaire ? (
                      <span className="inline-flex items-center gap-1.5 text-slate-700">
                        <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>
                          {streamMode === 'unavailable' ? (
                            'Direct stream is required to verify full watch without forwarding. Click Retry Direct Stream above.'
                          ) : (
                            <>
                              Watch the full video without forwarding to unlock{' '}
                              {activeVideo.questions.length > 0 ? (
                                <>
                                  the{' '}
                                  <strong className="text-slate-900">
                                    {activeVideo.questions.length}-question assessment
                                  </strong>
                                </>
                              ) : (
                                'completion'
                              )}
                              {streamMode === 'native' && videoDuration > 1 && (
                                <span className="ml-1.5 font-mono font-semibold text-[#1F6E82] tabular-nums">
                                  ({watchedPercent}% watched)
                                </span>
                              )}
                            </>
                          )}
                        </span>
                      </span>
                    ) : enforceFullVideoWatch && videoFullyWatched ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-800 font-medium">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          Video watched in full! You can now start{' '}
                          {activeVideo.questions.length > 0
                            ? `the ${activeVideo.questions.length}-question assessment to unlock the next video.`
                            : 'and complete this module.'}
                        </span>
                      </span>
                    ) : activeVideo.questions.length > 0 ? (
                      <span>
                        Finished watching? Proceed to the{' '}
                        <strong className="text-slate-900">
                          {activeVideo.questions.length}-question assessment
                        </strong>{' '}
                        to unlock the next video.
                      </span>
                    ) : (
                      <span>
                        Finished watching? Confirm completion to unlock the next video.
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                    {activeShowsWatchPopupButton && (
                      <button
                        type="button"
                        onClick={() => {
                          setCompletionModalSource('video');
                          setCompletionModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                      >
                        <MessageSquareText className="w-3.5 h-3.5 text-[#1F6E82]" />
                        <span>View Notes</span>
                      </button>
                    )}

                    {isEffectivePassed && nextVideo && !nextVideoLockedByContract && (
                      <button
                        type="button"
                        onClick={handleAdvanceToNextVideo}
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer"
                      >
                        <span>Next Video</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={submittingQuiz || !canStartQuestionnaire}
                      onClick={handleProceedToQuestionnaire}
                      title={
                        !canStartQuestionnaire
                          ? 'Watch the entire video without forwarding to activate this button'
                          : undefined
                      }
                      className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-normal sm:whitespace-nowrap text-center w-full sm:w-auto ${
                        !canStartQuestionnaire
                          ? 'bg-slate-200 text-slate-500 border border-slate-300 cursor-not-allowed'
                          : enforceFullVideoWatch && videoFullyWatched
                            ? 'text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 cursor-pointer'
                            : 'text-white bg-[#0D2C45] hover:bg-[#133b5c] disabled:opacity-60 cursor-pointer'
                      }`}
                    >
                      {!canStartQuestionnaire && <Lock className="w-3.5 h-3.5 shrink-0" />}
                      <span>
                        {submittingQuiz
                          ? 'Saving...'
                          : activeVideo.questions.length > 0
                            ? isEffectivePassed
                              ? 'Open Questionnaire'
                              : 'Finished Watching — Start Questionnaire'
                            : isEffectivePassed
                              ? 'Completed'
                              : 'Finished Watching — Complete Video'}
                      </span>
                      {canStartQuestionnaire && <ArrowRight className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              /* ==================== STEP 2: QUESTIONNAIRE (IN SAME WINDOW) ==================== */
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 mb-6 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#1F6E82] font-semibold">
                      <HelpCircle className="w-3.5 h-3.5" />
                      <span>Step 2 of 2 · Module Questionnaire</span>
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 mt-1">{activeVideo.title}</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {activeVideo.questions.length > 0
                        ? `Score at least ${activeVideo.passingScore}% across ${activeVideo.questions.length} questions to unlock the next video.`
                        : 'Confirm video completion to continue.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {activeProgress && activeProgress.attempts > 0 && (
                      <div className="text-right text-xs text-slate-500 font-mono tabular-nums">
                        <span>Best: {activeProgress.bestScore}%</span>
                        <span className="mx-1.5 text-slate-300">/</span>
                        <span>Attempts: {activeProgress.attempts}</span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setViewStage('watch')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Rewatch Video</span>
                    </button>
                  </div>
                </div>

                {/* Webcam Proctoring Strip during Active Assessment */}
                {isQuizProtected && (
                  <div
                    className={`mb-6 rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                      cameraUiState === 'active'
                        ? 'bg-slate-50 border-slate-200'
                        : cameraUiState === 'denied' || cameraUiState === 'revoked'
                          ? 'bg-rose-50 border-rose-200'
                          : 'bg-amber-50 border-amber-200'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      {cameraUiState === 'active' ? (
                        <div className="relative w-28 h-20 rounded-lg overflow-hidden bg-slate-900 border border-slate-300 shrink-0">
                          <video
                            ref={proctorVideoRef}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-cover scale-x-[-1]"
                          />
                          <span className="absolute bottom-1 left-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950/75 text-[10px] font-semibold text-emerald-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            <span>LIVE</span>
                          </span>
                        </div>
                      ) : (
                        <div
                          className={`w-12 h-12 rounded-lg border flex items-center justify-center shrink-0 ${
                            cameraUiState === 'denied' || cameraUiState === 'revoked'
                              ? 'bg-rose-100 border-rose-300 text-rose-700'
                              : 'bg-amber-100 border-amber-300 text-amber-700'
                          }`}
                        >
                          {cameraUiState === 'requesting' ? (
                            <Camera className="w-5 h-5 animate-pulse" />
                          ) : (
                            <VideoOff className="w-5 h-5" />
                          )}
                        </div>
                      )}

                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                          <Camera className="w-3.5 h-3.5 text-[#1F6E82] shrink-0" />
                          <span>
                            {cameraUiState === 'active'
                              ? 'Camera Proctoring Active'
                              : cameraUiState === 'requesting'
                                ? 'Requesting Camera Access for Assessment...'
                                : cameraUiState === 'denied'
                                  ? 'Camera Access Denied — Required to Take Quiz'
                                  : cameraUiState === 'revoked'
                                    ? 'Camera Feed Stopped — Re-enable to Continue'
                                    : 'No Camera Detected — Proctored Event Logged'}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                          {cameraUiState === 'active'
                            ? 'Keep your camera visible and stay on this tab. Screen switches, screenshot shortcuts, copy/paste, and right-clicks are logged for administrator review.'
                            : cameraUiState === 'unavailable'
                              ? 'No compatible camera was found on this device. Your assessment session and any screen-switch or copy/capture attempts remain monitored and logged.'
                              : 'Allow webcam access in your browser prompt to unlock the assessment questions.'}
                        </p>
                        <p className="sm:hidden text-[11px] font-medium text-[#0D2C45] mt-1.5">
                          Phone tip: Turn on Do Not Disturb and avoid pulling down the notification
                          shade during the quiz so alerts are not flagged as screen switches.
                        </p>
                      </div>
                    </div>

                    {(cameraUiState === 'denied' ||
                      cameraUiState === 'revoked' ||
                      cameraUiState === 'unavailable') && (
                      <button
                        type="button"
                        onClick={() => setCameraRetryNonce((n) => n + 1)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors whitespace-nowrap shrink-0 cursor-pointer w-full sm:w-auto"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>
                          {cameraUiState === 'unavailable' ? 'Recheck Camera' : 'Allow Camera Access'}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                {/* Result & Certificate Panel */}
                {(quizResult || activeProgress?.passed) && (
                  <div
                    className={`mb-6 p-4 rounded-xl border space-y-3 ${
                      isActivePassed
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                        : 'bg-amber-50 border-amber-200 text-amber-950'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold">
                          {quizResult
                            ? quizResult.passed
                              ? `Passed (${quizResult.score}% · ${quizResult.correctCount}/${quizResult.totalQuestions} correct)`
                              : `Score ${quizResult.score}% (${quizResult.correctCount}/${quizResult.totalQuestions} correct) — ${activeVideo.passingScore}% required`
                            : `Completed (Best Score: ${activeProgress?.bestScore ?? 100}%)`}
                        </p>
                        <p className="text-xs mt-0.5 opacity-90">
                          {isActivePassed
                            ? nextVideo
                              ? nextVideoLockedByContract
                                ? `Sign your Sales Contractor Agreement to unlock the next video: ${nextVideo.title}`
                                : `Next video unlocked: ${nextVideo.title}`
                              : 'You have completed all assigned videos in this track.'
                            : 'You can rewatch the video or retake the questionnaire to pass.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {quizResult && !quizResult.passed && (
                          <>
                            <button
                              type="button"
                              onClick={() => setViewStage('watch')}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer"
                            >
                              <ArrowLeft className="w-3.5 h-3.5" />
                              <span>Rewatch Video</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleRetake}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-amber-700 text-white rounded-lg hover:bg-amber-800 transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Retake Quiz</span>
                            </button>
                          </>
                        )}

                        {isActivePassed && activeHasPopupContent && (
                          <button
                            type="button"
                            onClick={() => {
                              setCompletionModalSource('quiz');
                              setCompletionModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-white border border-emerald-300 text-emerald-900 rounded-lg hover:bg-emerald-100 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <MessageSquareText className="w-3.5 h-3.5" />
                            <span>View Notes &amp; PDFs</span>
                          </button>
                        )}

                        {isActivePassed && nextVideo && !nextVideoLockedByContract && (
                          <button
                            type="button"
                            onClick={handleAdvanceToNextVideo}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <span>Continue to Next Video</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {isActivePassed && nextVideoLockedByContract && onOpenSalesContract && (
                          <button
                            type="button"
                            onClick={onOpenSalesContract}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-[#0D2C45] text-white rounded-lg hover:bg-[#143d5e] transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <FileSignature className="w-3.5 h-3.5" />
                            <span>Sign Contract to Unlock Next</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Earned Certificate Download Card */}
                    {isActivePassed && activeCertificateKind && (
                      <div className="pt-3 border-t border-emerald-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <Award className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                          <div>
                            <p className="text-xs font-bold text-slate-900">
                              Certificate Earned: {activeCertificateTitle}
                            </p>
                            <p className="text-[11px] text-emerald-900 mt-0.5">
                              Issued to <strong>{learnerDisplayName}</strong> · Certificate ID:{' '}
                              <span className="font-mono">
                                {buildCertificateId(
                                  user.uid,
                                  activeVideo.id,
                                  activeCertificateKind,
                                  activeCertificateRoleKey,
                                  resolvedCertAudience.audienceId,
                                )}
                              </span>
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                          {requiresPaymentBeforeCertificate && activeCustomAudience ? (
                            <button
                              type="button"
                              disabled={payingAudience}
                              onClick={() => void handlePayForCustomAudience('certificate')}
                              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-60 transition-colors whitespace-normal sm:whitespace-nowrap text-center cursor-pointer flex-1 sm:flex-none"
                            >
                              <CreditCard className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {payingAudience
                                  ? 'Processing Payment...'
                                  : `Pay ${activeCustomAudience.paymentCurrency} ${activeCustomAudience.paymentAmount.toLocaleString()} & Unlock Certificate`}
                              </span>
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={downloadingCert}
                                onClick={() => void handlePrintActiveCertificate()}
                                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold text-[#0D2C45] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer flex-1 sm:flex-none"
                              >
                                <span>Print A4</span>
                              </button>
                              <button
                                type="button"
                                disabled={downloadingCert}
                                onClick={() => void handleDownloadActiveCertificate()}
                                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-60 transition-colors whitespace-normal sm:whitespace-nowrap text-center cursor-pointer flex-1 sm:flex-none"
                              >
                                <Download className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {downloadingCert ? 'Preparing PDF...' : 'Download Certificate (PDF)'}
                                </span>
                              </button>
                            </>
                          )}
                          {track === 'sales' &&
                            !isAdmin &&
                            !isSalesContractSigned &&
                            onOpenSalesContract && (
                              <button
                                type="button"
                                onClick={onOpenSalesContract}
                                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold text-white bg-[#1F6E82] rounded-lg hover:bg-[#175768] transition-colors whitespace-normal sm:whitespace-nowrap text-center cursor-pointer w-full sm:w-auto"
                              >
                                <FileSignature className="w-3.5 h-3.5 shrink-0" />
                                <span>Sign Sales Contractor Agreement</span>
                              </button>
                            )}
                        </div>
                      </div>
                    )}

                    {emailDispatchNote && (
                      <p className="text-[11px] text-emerald-800 pt-1">{emailDispatchNote}</p>
                    )}
                  </div>
                )}

                {quizError && (
                  <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                    {quizError}
                  </div>
                )}

                {/* Render Questions Form (hidden after fresh pass unless user wants to review/retake) */}
                {(!quizResult || !quizResult.passed) && activeVideo.questions.length > 0 && (
                  <div className="relative">
                    <form
                      onSubmit={handleSubmitQuiz}
                      className={`space-y-6 ${
                        isQuizProtected &&
                        (quizPrivacyShield ||
                          cameraUiState === 'denied' ||
                          cameraUiState === 'revoked')
                          ? 'blur-md pointer-events-none select-none opacity-25'
                          : ''
                      }`}
                    >
                      {activeVideo.questions.map((q, qIdx) => (
                        <fieldset key={qIdx} className="space-y-2.5">
                          <legend className="text-sm font-medium text-slate-900">
                            <span className="font-mono text-xs text-slate-500 mr-2 tabular-nums">
                              Q{qIdx + 1}.
                            </span>
                            {q.question}
                          </legend>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                            {q.options.map((opt, oIdx) => {
                              const checked = selectedAnswers[qIdx] === oIdx;
                              return (
                                <label
                                  key={oIdx}
                                  className={`flex items-start gap-2.5 p-3 rounded-lg border text-sm transition-colors cursor-pointer ${
                                    checked
                                      ? 'bg-teal-50 border-[#1F6E82] text-slate-900'
                                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name={`question-${activeVideo.id}-${qIdx}`}
                                    value={oIdx}
                                    checked={checked}
                                    onChange={() => handleSelectOption(qIdx, oIdx)}
                                    className="mt-0.5 accent-[#0D2C45] shrink-0"
                                  />
                                  <span className="leading-snug">{opt}</span>
                                </label>
                              );
                            })}
                          </div>
                        </fieldset>
                      ))}

                      <div className="pt-2 flex items-center justify-between gap-3 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => setViewStage('watch')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Back to Video</span>
                        </button>

                        <button
                          type="submit"
                          disabled={
                            submittingQuiz ||
                            (isQuizProtected &&
                              (cameraUiState === 'denied' || cameraUiState === 'revoked'))
                          }
                          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#133b5c] disabled:opacity-60 transition-colors cursor-pointer"
                        >
                          <span>{submittingQuiz ? 'Submitting...' : 'Submit Answers'}</span>
                        </button>
                      </div>
                    </form>

                    {isQuizProtected &&
                      (cameraUiState === 'denied' || cameraUiState === 'revoked') && (
                        <div className="absolute inset-0 z-20 bg-white/95 border border-rose-200 rounded-xl flex flex-col items-center justify-center p-6 text-center space-y-3">
                          <div className="w-11 h-11 rounded-full bg-rose-50 border border-rose-200 flex items-center justify-center">
                            <VideoOff className="w-5 h-5 text-rose-700" />
                          </div>
                          <div className="space-y-1 max-w-sm">
                            <h3 className="text-sm font-bold text-slate-900">
                              {cameraUiState === 'revoked'
                                ? 'Camera Disconnected — Assessment Locked'
                                : 'Camera Access Required for Quiz'}
                            </h3>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              Enable webcam access in your browser to view and submit this
                              assessment. Camera denials and interruptions are logged for
                              administrator review.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setQuizPrivacyShield(false);
                              setCameraRetryNonce((n) => n + 1);
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#133b5c] transition-colors cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>Allow Camera Access</span>
                          </button>
                        </div>
                      )}

                    {quizPrivacyShield &&
                      isQuizProtected &&
                      cameraUiState !== 'denied' &&
                      cameraUiState !== 'revoked' && (
                        <div className="absolute inset-0 z-20 bg-white/95 border border-slate-200 rounded-xl flex flex-col items-center justify-center p-6 text-center space-y-3">
                          <div className="w-11 h-11 rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center">
                            <ShieldAlert className="w-5 h-5 text-amber-700" />
                          </div>
                          <div className="space-y-1 max-w-sm">
                            <h3 className="text-sm font-bold text-slate-900">
                              Assessment Paused for Integrity Protection
                            </h3>
                            <p className="text-xs text-slate-600 leading-relaxed">
                              Questions are hidden when the assessment window loses focus, switches
                              tabs, or detects a capture shortcut. Keep this window active while
                              answering.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setQuizPrivacyShield(false)}
                            className="px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#133b5c] transition-colors cursor-pointer"
                          >
                            Resume Assessment
                          </button>
                        </div>
                      )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Post-Watch / Post-Quiz Completion Popup Modal */}
      {completionModalOpen && activeVideo && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => setCompletionModalOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-xl w-full max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#1F6E82]">
                  {completionModalSource === 'quiz'
                    ? 'Module Completed'
                    : 'Post-Video Notes & Downloads'}
                </p>
                <h2 className="text-base font-bold text-slate-900 mt-0.5">
                  {activeVideo.completionPopupTitle.trim() || activeVideo.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCompletionModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-900 cursor-pointer"
                aria-label="Close popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {activeVideo.completionPopupText.trim() && (
                <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                  {activeVideo.completionPopupText}
                </div>
              )}

              {activeVideo.pdfResources.length > 0 && (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-[#1F6E82]" />
                    <span>Reference Materials</span>
                  </p>
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                    {activeVideo.pdfResources.map((pdf, idx) => {
                      const urls = resolvePdfActionUrls(pdf.url);
                      return (
                        <div
                          key={`${pdf.url}-${idx}`}
                          className="px-4 py-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {pdf.title}
                            </p>
                            <p className="text-[11px] text-slate-500">PDF Document</p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <a
                              href={urls.viewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100"
                            >
                              View
                            </a>
                            <a
                              href={urls.downloadUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              download
                              className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-[#0D2C45] rounded hover:bg-[#143d5e]"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download</span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCompletionModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
              {isActivePassed && nextVideo && !nextVideoLockedByContract && (
                <button
                  type="button"
                  onClick={() => {
                    setCompletionModalOpen(false);
                    handleAdvanceToNextVideo();
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                >
                  <span>Continue to Next Video</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Integrity / Proctoring Event Detection Popup Modal for Learner */}
      {!isAdmin && detectionPopup && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="proctor-alert-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full overflow-hidden shadow-xl">
            <div
              className={`px-6 py-4 border-b flex items-center justify-between gap-3 ${
                detectionPopup.severity === 'critical'
                  ? 'bg-rose-50 border-rose-200'
                  : 'bg-amber-50 border-amber-200'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldAlert
                  className={`w-5 h-5 shrink-0 ${
                    detectionPopup.severity === 'critical' ? 'text-rose-700' : 'text-amber-700'
                  }`}
                />
                <h2
                  id="proctor-alert-title"
                  className={`text-sm font-bold truncate ${
                    detectionPopup.severity === 'critical' ? 'text-rose-950' : 'text-amber-950'
                  }`}
                >
                  {detectionPopup.eventLabel}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetectionPopup(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Close notice"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-3">
              <p className="text-sm text-slate-700 leading-relaxed">{detectionPopup.message}</p>
              <p className="text-xs font-medium text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                Recorded event: <span className="font-semibold text-slate-900">{detectionPopup.eventLabel}</span>
              </p>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
              {detectionPopup.requiresCameraRetry && (
                <button
                  type="button"
                  onClick={() => {
                    setDetectionPopup(null);
                    setQuizPrivacyShield(false);
                    setCameraRetryNonce((n) => n + 1);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1F6E82] rounded-lg hover:bg-[#175565] transition-colors cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Allow Camera Access</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetectionPopup(null)}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#133b5c] transition-colors cursor-pointer"
              >
                I Understand — Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
