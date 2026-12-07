import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSignature,
  FileText,
  HelpCircle,
  Lock,
  MessageSquareText,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  getVideoOrderForTrack,
  normalizeEmail,
  recordVideoOpen,
  recordWatchHeartbeat,
  sortTrainingVideosForTrack,
  submitQuestionnaireAttempt,
  videoBelongsToTrack,
  type QuizSubmissionResult,
} from '../services/firestoreService';
import type {
  OnboardingStage,
  SalesContractStatus,
  TrackSegment,
  TrainingVideo,
  UserVideoProgress,
} from '../types';
import {
  getDriveExternalUrl,
  getDrivePreviewUrl,
  resolvePdfActionUrls,
} from '../utils/drive';
import { formatStageLabel, formatVideoAudiencesSummary } from './VideoUploadManager';

interface TrainingTrackViewProps {
  track: TrackSegment;
  videos: TrainingVideo[];
  progressMap: Record<string, UserVideoProgress>;
  user: User;
  isAdmin: boolean;
  salesContractStatus?: SalesContractStatus | 'none';
  onOpenSalesContract?: () => void;
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s`;
}

export const TrainingTrackView: React.FC<TrainingTrackViewProps> = ({
  track,
  videos,
  progressMap,
  user,
  isAdmin,
  salesContractStatus = 'none',
  onOpenSalesContract,
}) => {
  const userEmail = normalizeEmail(user.email ?? '');

  const trackVideos = useMemo(() => {
    const filtered = videos.filter((v) => videoBelongsToTrack(v, track, userEmail, isAdmin));
    return sortTrainingVideosForTrack(filtered, track);
  }, [videos, track, isAdmin, userEmail]);

  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [adminUnlockAll, setAdminUnlockAll] = useState<boolean>(false);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});
  const [submittingQuiz, setSubmittingQuiz] = useState<boolean>(false);
  const [quizResult, setQuizResult] = useState<QuizSubmissionResult | null>(null);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [completionModalOpen, setCompletionModalOpen] = useState<boolean>(false);
  const [completionModalSource, setCompletionModalSource] = useState<'quiz' | 'video'>('quiz');

  // Sales Team ONLY: After-Onboarding modules require the Sales Contractor Agreement to be signed
  const requiresSalesContractForPost = track === 'sales' && !(isAdmin && adminUnlockAll);
  const isSalesContractSigned =
    salesContractStatus === 'submitted' || salesContractStatus === 'approved';

  // Determine unlocked status per module sequentially (Before Onboarding -> After Onboarding)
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

  useEffect(() => {
    setSelectedAnswers({});
    setQuizResult(null);
    setQuizError(null);
    setCompletionModalOpen(false);
  }, [selectedVideoId]);

  // Record video_open once per video selection and send watch heartbeats every 15s
  const openedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeVideo || !unlockedMap[activeVideo.id]) return;

    if (openedRef.current !== activeVideo.id) {
      openedRef.current = activeVideo.id;
      void recordVideoOpen(user, activeVideo);
    }

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void recordWatchHeartbeat(user, activeVideo, 15);
      }
    }, 15000);

    return () => {
      window.clearInterval(interval);
    };
  }, [activeVideo, unlockedMap, user]);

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

  const currentStageLabel =
    trackVideos.length === 0
      ? 'No Modules'
      : completedCount === trackVideos.length
        ? 'All Stages Completed'
        : prePassed < preVideos.length
          ? 'Stage 1: Before Onboarding'
          : 'Stage 2: After Onboarding';

  const trackTitle =
    track === 'operations'
      ? 'Operations Training Window'
      : track === 'sales'
        ? 'Sales Training Window'
        : 'Custom Audience Training Window';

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

  const isActivePassed = Boolean(quizResult ? quizResult.passed : activeProgress?.passed);

  const handleSelectOption = (questionIndex: number, optionIndex: number) => {
    setSelectedAnswers((prev) => ({ ...prev, [questionIndex]: optionIndex }));
    setQuizError(null);
  };

  const handleSubmitQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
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
      const result = await submitQuestionnaireAttempt(user, activeVideo, selectedAnswers);
      setQuizResult(result);

      const shouldPopupOnPass =
        result.passed &&
        (activeVideo.completionPopupTrigger === 'after_quiz_pass' ||
          activeVideo.completionPopupTrigger === 'both') &&
        (activeVideo.completionPopupText.trim().length > 0 ||
          activeVideo.pdfResources.length > 0);

      if (shouldPopupOnPass) {
        setCompletionModalSource('quiz');
        setCompletionModalOpen(true);
      }
    } catch (err) {
      setQuizError(err instanceof Error ? err.message : 'Unable to submit questionnaire.');
    } finally {
      setSubmittingQuiz(false);
    }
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
          No training modules assigned to{' '}
          {track === 'operations'
            ? 'Operations'
            : track === 'sales'
              ? 'Sales'
              : 'Custom Audience'}{' '}
          yet
        </h2>
        <p className="text-sm text-slate-500 max-w-md mx-auto mt-1.5">
          Once an administrator publishes training modules for this window, they will appear here
          organized by Before Onboarding and After Onboarding stages.
        </p>
      </div>
    );
  }

  const stageGroups: Array<{
    key: OnboardingStage;
    heading: string;
    items: TrainingVideo[];
    passedCount: number;
  }> = [
    {
      key: 'pre_onboarding' as const,
      heading: 'Before Onboarding',
      items: preVideos,
      passedCount: prePassed,
    },
    {
      key: 'post_onboarding' as const,
      heading: 'After Onboarding',
      items: postVideos,
      passedCount: postPassed,
    },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="space-y-6">
      {/* Track Summary Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{trackTitle}</h1>
          <p className="text-sm text-slate-500 mt-1">
            {currentStageLabel} · Level {completedCount} of {trackVideos.length} completed ·{' '}
            {remainingCount} remaining
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          {isAdmin && (
            <button
              type="button"
              onClick={() => setAdminUnlockAll((prev) => !prev)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                adminUnlockAll
                  ? 'bg-teal-50 border-teal-200 text-[#0D2C45]'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {adminUnlockAll ? 'Admin Preview: All Unlocked' : 'Admin Preview: Enforced Gating'}
            </button>
          )}
          <div className="min-w-[190px]">
            <div className="flex items-center justify-between text-xs text-slate-600 mb-1.5">
              <span>Track Progress</span>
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

      {/* Sales-Only After-Onboarding Contract Gate Callout */}
      {requiresSalesContractForPost && !isSalesContractSigned && postVideos.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <FileSignature className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-950">
                {salesContractStatus === 'changes_requested'
                  ? 'Sales Contract Revision Required to Unlock After-Onboarding Videos'
                  : salesContractStatus === 'invited'
                    ? 'Sign Your Sales Contractor Agreement to Unlock After-Onboarding Videos'
                    : 'After-Onboarding Sales Videos Require a Signed Contractor Agreement'}
              </p>
              <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                {salesContractStatus === 'changes_requested'
                  ? 'An administrator requested updates to your contract submission. Re-sign the agreement to unlock Stage 2 modules.'
                  : salesContractStatus === 'invited'
                    ? 'Your contract form is ready. Complete the 3-step agreement and upload your signature to unlock After-Onboarding training.'
                    : 'Once the primary administrator shares your Sales Contractor Agreement, complete and sign it in the Sales Contract tab to unlock Stage 2 modules.'}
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

      {/* Main Split: Sequential Playlist + Active Player & Quiz */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Module Sequence Grouped by Onboarding Stage */}
        <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Curriculum Sequence</h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {trackVideos.length} levels
            </span>
          </div>

          <div className="divide-y divide-slate-200">
            {stageGroups.map((group) => (
              <div key={group.key}>
                <div className="px-5 py-2.5 bg-slate-50 flex items-center justify-between text-xs font-semibold text-[#0D2C45]">
                  <span>{group.heading}</span>
                  <span className="font-mono text-slate-500 tabular-nums">
                    {group.passedCount}/{group.items.length} passed
                  </span>
                </div>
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
                    const trackOrderNum = getVideoOrderForTrack(video, track);
                    const unlocked = Boolean(unlockedMap[video.id]);
                    const prog = progressMap[video.id];
                    const isPassed = Boolean(prog?.passed);
                    const isSelected = video.id === activeVideo?.id;
                    const lockedByContract =
                      !unlocked &&
                      requiresSalesContractForPost &&
                      video.onboardingStage === 'post_onboarding' &&
                      !isSalesContractSigned;

                    return (
                      <button
                        key={video.id}
                        type="button"
                        disabled={!unlocked}
                        onClick={() => unlocked && setSelectedVideoId(video.id)}
                        className={`w-full text-left px-5 py-4 transition-colors flex items-start gap-3.5 ${
                          isSelected
                            ? 'bg-teal-50/70'
                            : unlocked
                              ? 'hover:bg-slate-50 cursor-pointer'
                              : 'bg-slate-50/50 opacity-60 cursor-not-allowed'
                        }`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {isPassed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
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
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs text-slate-500 tabular-nums">
                              Level {String(globalIdx + 1).padStart(2, '0')} · #{trackOrderNum}
                            </span>
                            <span
                              className={`text-xs font-medium whitespace-nowrap ${
                                isPassed
                                  ? 'text-emerald-700'
                                  : unlocked
                                    ? 'text-[#1F6E82]'
                                    : lockedByContract
                                      ? 'text-amber-700'
                                      : 'text-slate-500'
                              }`}
                            >
                              {isPassed
                                ? `Passed · ${prog?.bestScore ?? 100}%`
                                : unlocked
                                  ? 'Unlocked'
                                  : lockedByContract
                                    ? 'Contract Required'
                                    : 'Locked'}
                            </span>
                          </div>
                          <p className="text-sm font-medium text-slate-900 mt-1 truncate">
                            {video.title}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {video.questions.length} questions · Pass {video.passingScore}%
                            {video.pdfResources.length > 0
                              ? ` · ${video.pdfResources.length} PDF${video.pdfResources.length === 1 ? '' : 's'}`
                              : ''}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Right: Video Player, Optional PDFs & Questionnaire */}
        {!activeVideo && requiresSalesContractForPost && !isSalesContractSigned && (
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
            <FileSignature className="w-9 h-9 text-amber-600 mx-auto" />
            <div className="space-y-1.5">
              <h2 className="text-base font-bold text-slate-900">
                Sign Your Sales Contractor Agreement to Begin After-Onboarding Training
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                All currently published videos in the Sales Window belong to the After-Onboarding
                stage and unlock immediately once you sign and submit your contractor agreement.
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
          <div className="lg:col-span-8 space-y-6">
            {/* Video Player Surface */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono tabular-nums">
                      Level {String(activeVideoIndex + 1).padStart(2, '0')} · Order #
                      {getVideoOrderForTrack(activeVideo, track)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-[#0D2C45]">
                      {formatStageLabel(activeVideo.onboardingStage)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-xs">
                      {formatVideoAudiencesSummary(activeVideo)}
                    </span>
                    {activeProgress && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Clock className="w-3 h-3" />
                          {formatDuration(activeProgress.watchSeconds)} watched
                        </span>
                      </>
                    )}
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 mt-1">{activeVideo.title}</h2>
                </div>

                <a
                  href={getDriveExternalUrl(activeVideo.driveFileId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Open in Drive</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              {/* Embedded Google Drive Player */}
              <div className="aspect-video w-full bg-slate-950">
                <iframe
                  key={activeVideo.id}
                  src={getDrivePreviewUrl(activeVideo.driveFileId)}
                  title={activeVideo.title}
                  className="w-full h-full border-0"
                  allow="autoplay; encrypted-media; fullscreen"
                  allowFullScreen
                />
              </div>

              {activeVideo.description && (
                <div className="px-6 py-4 border-t border-slate-100 text-sm text-slate-600 leading-relaxed">
                  {activeVideo.description}
                </div>
              )}

              {/* Post-Watch Popup Action Bar (when configured for after_video_watch or both) */}
              {activeShowsWatchPopupButton && (
                <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-600 flex items-center gap-1.5">
                    <MessageSquareText className="w-4 h-4 text-[#1F6E82]" />
                    <span>
                      Finished watching this video? Open the trainer&apos;s post-video notes and
                      downloads.
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCompletionModalSource('video');
                      setCompletionModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1F6E82] rounded-lg hover:bg-[#175768] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <span>I&apos;ve Finished Watching — View Notes</span>
                  </button>
                </div>
              )}

              {/* Optional Reference PDF Downloads */}
              {activeVideo.pdfResources.length > 0 && (
                <div className="px-6 py-4 border-t border-slate-200 bg-slate-50/50 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-[#1F6E82]" />
                      <span>Downloadable Reference PDFs</span>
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
                            <p className="text-[11px] text-slate-500">
                              {urls.isDriveLink ? 'Google Drive PDF' : 'PDF Document'}
                            </p>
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
            </div>

            {/* Questionnaire Assessment Panel */}
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-6 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-[#1F6E82]" />
                    <span>Module Questionnaire</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {activeVideo.questions.length > 0
                      ? `Score at least ${activeVideo.passingScore}% across ${activeVideo.questions.length} questions to unlock the next level.`
                      : 'No questions configured for this video. Confirm completion to continue.'}
                  </p>
                </div>

                {activeProgress && activeProgress.attempts > 0 && (
                  <div className="text-right text-xs text-slate-600 font-mono tabular-nums">
                    <span>Best: {activeProgress.bestScore}%</span>
                    <span className="mx-2 text-slate-300">/</span>
                    <span>Attempts: {activeProgress.attempts}</span>
                  </div>
                )}
              </div>

              {(quizResult || activeProgress?.passed) && (
                <div
                  className={`mb-6 p-4 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    isActivePassed
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold">
                      {quizResult
                        ? quizResult.passed
                          ? `Passed (${quizResult.score}% · ${quizResult.correctCount}/${quizResult.totalQuestions} correct)`
                          : `Score ${quizResult.score}% (${quizResult.correctCount}/${quizResult.totalQuestions} correct) — ${activeVideo.passingScore}% required`
                        : `Module Completed (Best Score: ${activeProgress?.bestScore ?? 100}%)`}
                    </p>
                    <p className="text-xs mt-0.5 opacity-90">
                      {isActivePassed
                        ? nextVideo
                          ? nextVideoLockedByContract
                            ? `Sign your Sales Contractor Agreement to unlock After-Onboarding: ${nextVideo.title}`
                            : `Next level unlocked: ${nextVideo.title}`
                          : 'You have completed all modules currently in this track.'
                        : 'Review the video and adjust your answers to pass.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {quizResult && !quizResult.passed && (
                      <button
                        type="button"
                        onClick={handleRetake}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-amber-300 text-amber-900 rounded-lg hover:bg-amber-100 transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Retake</span>
                      </button>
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
                        onClick={() => setSelectedVideoId(nextVideo.id)}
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
              )}

              {quizError && (
                <div className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
                  {quizError}
                </div>
              )}

              <form onSubmit={handleSubmitQuiz} className="space-y-6">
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

                <div className="pt-2 flex items-center justify-end gap-3">
                  <button
                    type="submit"
                    disabled={submittingQuiz}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#133b5c] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <span>
                      {submittingQuiz
                        ? 'Submitting...'
                        : activeVideo.questions.length === 0
                          ? 'Mark Completed & Unlock Next'
                          : 'Submit Questionnaire'}
                    </span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>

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
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#1F6E82]">
                    {completionModalSource === 'quiz'
                      ? 'Assessment Cleared'
                      : 'Post-Video Notes & Resources'}
                  </p>
                  <h2 className="text-base font-bold text-slate-900 mt-0.5">
                    {activeVideo.completionPopupTitle.trim() || activeVideo.title}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCompletionModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-900 cursor-pointer"
                aria-label="Close popup"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {activeVideo.completionPopupText.trim().length > 0 && (
                <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                  {activeVideo.completionPopupText}
                </div>
              )}

              {activeVideo.pdfResources.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-[#1F6E82]" />
                    <span>Downloadable PDF Resources</span>
                  </h3>
                  <div className="space-y-2">
                    {activeVideo.pdfResources.map((pdf, idx) => {
                      const urls = resolvePdfActionUrls(pdf.url);
                      return (
                        <div
                          key={`${pdf.url}-modal-${idx}`}
                          className="border border-slate-200 rounded-lg px-4 py-3 flex items-center justify-between gap-3 bg-slate-50/70"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {pdf.title}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              {urls.isDriveLink ? 'Google Drive PDF' : 'PDF Download'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <a
                              href={urls.viewUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
                            >
                              View
                            </a>
                            <a
                              href={urls.downloadUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              download
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Download PDF</span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setCompletionModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Close
              </button>
              {isActivePassed && nextVideo && !nextVideoLockedByContract && (
                <button
                  type="button"
                  onClick={() => {
                    setCompletionModalOpen(false);
                    setSelectedVideoId(nextVideo.id);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer"
                >
                  <span>Continue to Next Video</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              {isActivePassed && nextVideoLockedByContract && onOpenSalesContract && (
                <button
                  type="button"
                  onClick={() => {
                    setCompletionModalOpen(false);
                    onOpenSalesContract();
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors cursor-pointer"
                >
                  <FileSignature className="w-3.5 h-3.5" />
                  <span>Sign Sales Contract</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
