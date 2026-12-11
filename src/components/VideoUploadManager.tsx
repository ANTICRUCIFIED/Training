import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Film,
  FolderOpen,
  MessageSquareText,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { ensureDriveAccessToken, getCachedDriveAccessToken } from '../firebase';
import {
  autoShareDriveFileSilently,
  collectAuthorizedEmailsForVideo,
} from '../services/driveFileService';
import { sendNewModuleAssignedEmail } from '../services/mailNotificationService';
import { openGoogleDriveVideoPicker } from '../utils/googlePicker';
import { CertificatePreviewModal } from './CertificatePreviewModal';
import {
  createTrainingVideo,
  deleteTrainingVideo,
  findOrderClashes,
  getVideoOrderForCustomAudience,
  getVideoOrderForTrack,
  isValidEmail,
  normalizeEmail,
  shiftConflictingVideosDown,
  sortTrainingVideosForCustomAudience,
  sortTrainingVideosForTrack,
  updateTrainingVideo,
  videoBelongsToCustomAudience,
  videoUsesCustomTrack,
  type OrderClash,
  type SaveVideoInput,
} from '../services/firestoreService';
import {
  BLUEPRINT_LIMITS,
  type CertificateTrigger,
  type CompletionPopupTrigger,
  type CustomAudienceRecord,
  type OnboardingStage,
  type PdfResource,
  type QuizQuestion,
  type SalesContractRecord,
  type Segment,
  type TeamAccessRecord,
  type TrackOrdersMap,
  type TrackSegment,
  type TrainingVideo,
} from '../types';
import { DEFAULT_COURSE_CERTIFICATE_TITLE } from '../utils/brandedEmailTemplate';
import { extractDriveFileId, getDrivePreviewUrl, resolvePdfActionUrls } from '../utils/drive';
import {
  applyIndexMode,
  downloadQuestionnaireTemplate,
  parseQuestionnaireExcel,
  type IndexMode,
  type ParsedExcelResult,
} from '../utils/excelParser';

interface VideoUploadManagerProps {
  videos: TrainingVideo[];
  teamAccessList: TeamAccessRecord[];
  salesContracts?: SalesContractRecord[];
  customAudiences?: CustomAudienceRecord[];
  adminUid: string;
}

export function formatSegmentLabel(segment: Segment, customEmails?: string[]): string {
  switch (segment) {
    case 'operations':
      return 'Operations';
    case 'sales':
      return 'Sales';
    case 'both':
      return 'Ops & Sales';
    case 'custom':
      return 'Custom Window';
    case 'custom_list':
      return `Custom (${customEmails?.length ?? 0} selected)`;
  }
}

export function formatStageLabel(stage: OnboardingStage): string {
  return stage === 'post_onboarding' ? 'After Onboarding' : 'Before Onboarding';
}

export function formatVideoAudiencesSummary(
  video: TrainingVideo,
  customAudiences: CustomAudienceRecord[] = [],
): string {
  const parts: string[] = [];
  if (video.audiences.includes('operations')) {
    parts.push(`Ops (#${getVideoOrderForTrack(video, 'operations')})`);
  }
  if (video.audiences.includes('sales')) {
    parts.push(`Sales (#${getVideoOrderForTrack(video, 'sales')})`);
  }
  if (video.audiences.includes('custom')) {
    parts.push(`Custom Window (#${getVideoOrderForTrack(video, 'custom')})`);
  }
  const audIds = video.customAudienceIds ?? [];
  for (const audId of audIds) {
    const aud = customAudiences.find((a) => a.id === audId);
    parts.push(
      `${aud ? aud.name : audId} (#${getVideoOrderForCustomAudience(video, audId)})`,
    );
  }
  if (video.customEmails.length > 0) {
    const emailLabel = `${video.customEmails.length} email${video.customEmails.length === 1 ? '' : 's'}`;
    if (video.audiences.includes('custom')) {
      parts.push(`+${emailLabel}`);
    } else {
      parts.push(`Specific ${emailLabel} (#${getVideoOrderForTrack(video, 'custom')})`);
    }
  }
  return parts.length > 0 ? parts.join(' · ') : formatSegmentLabel(video.segment, video.customEmails);
}

function getNextOrderForTrack(
  videos: TrainingVideo[],
  onboardingStage: OnboardingStage,
  track: TrackSegment,
  excludeVideoId?: string | null,
): number {
  let maxOrd = 0;
  for (const v of videos) {
    if (excludeVideoId && v.id === excludeVideoId) continue;
    if (v.onboardingStage !== onboardingStage) continue;
    const inTrack = track === 'custom' ? videoUsesCustomTrack(v) : v.audiences.includes(track);
    if (!inTrack) continue;
    const ord = getVideoOrderForTrack(v, track);
    if (ord > maxOrd) maxOrd = ord;
  }
  return maxOrd + 1;
}

function getNextOrderForCustomAudience(
  videos: TrainingVideo[],
  onboardingStage: OnboardingStage,
  audienceId: string,
  excludeVideoId?: string | null,
): number {
  let maxOrd = 0;
  for (const v of videos) {
    if (excludeVideoId && v.id === excludeVideoId) continue;
    if (v.onboardingStage !== onboardingStage) continue;
    if (!videoBelongsToCustomAudience(v, audienceId)) continue;
    const ord = getVideoOrderForCustomAudience(v, audienceId);
    if (ord > maxOrd) maxOrd = ord;
  }
  return maxOrd + 1;
}

export const VideoUploadManager: React.FC<VideoUploadManagerProps> = ({
  videos,
  teamAccessList,
  salesContracts = [],
  customAudiences = [],
  adminUid,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [driveUrl, setDriveUrl] = useState('');
  const [onboardingStage, setOnboardingStage] = useState<OnboardingStage>('pre_onboarding');
  const [passingScore, setPassingScore] = useState<number>(70);

  // Per-window audience toggles & independent order numbers
  const [includeOps, setIncludeOps] = useState<boolean>(true);
  const [includeSales, setIncludeSales] = useState<boolean>(false);
  const [includeCustomWindow, setIncludeCustomWindow] = useState<boolean>(false);
  const [includeSpecificEmails, setIncludeSpecificEmails] = useState<boolean>(false);
  const [selectedCustomAudienceIds, setSelectedCustomAudienceIds] = useState<string[]>([]);
  const [customAudienceOrders, setCustomAudienceOrders] = useState<Record<string, number>>({});

  const [opsOrder, setOpsOrder] = useState<number>(() =>
    getNextOrderForTrack(videos, 'pre_onboarding', 'operations'),
  );
  const [salesOrder, setSalesOrder] = useState<number>(() =>
    getNextOrderForTrack(videos, 'pre_onboarding', 'sales'),
  );
  const [customOrder, setCustomOrder] = useState<number>(() =>
    getNextOrderForTrack(videos, 'pre_onboarding', 'custom'),
  );
  const [customEmailsText, setCustomEmailsText] = useState('');

  // Optional PDF downloads
  const [pdfResources, setPdfResources] = useState<PdfResource[]>([]);
  const [newPdfTitle, setNewPdfTitle] = useState('');
  const [newPdfUrl, setNewPdfUrl] = useState('');
  const [pdfError, setPdfError] = useState<string | null>(null);

  // Optional Post-Watch / Post-Quiz Completion Popup
  const [completionPopupTitle, setCompletionPopupTitle] = useState('');
  const [completionPopupText, setCompletionPopupText] = useState('');
  const [completionPopupTrigger, setCompletionPopupTrigger] =
    useState<CompletionPopupTrigger>('after_quiz_pass');

  // Automated Certificate Issuance Milestone
  const [certificateTrigger, setCertificateTrigger] = useState<CertificateTrigger>('none');
  const [certificateCourseTitle, setCertificateCourseTitle] = useState('');

  // Questionnaire state
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [rawExcelRows, setRawExcelRows] = useState<ParsedExcelResult['rawRows'] | null>(null);
  const [indexMode, setIndexMode] = useState<IndexMode>('one-based');
  const [excelWarnings, setExcelWarnings] = useState<string[]>([]);
  const [excelFileName, setExcelFileName] = useState<string | null>(null);

  // Order clash popup modal state
  const [clashModal, setClashModal] = useState<{
    payload: SaveVideoInput;
    clashes: OrderClash[];
  } | null>(null);

  const [showPreviewEmbed, setShowPreviewEmbed] = useState(false);
  const [certPreviewOpen, setCertPreviewOpen] = useState(false);
  const [pickingDriveVideo, setPickingDriveVideo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formMessage, setFormMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

  // Library filters
  const [segmentFilter, setSegmentFilter] = useState<
    'all' | 'operations' | 'sales' | 'both' | 'custom' | `custom_audience:${string}`
  >('all');
  const [stageFilter, setStageFilter] = useState<'all' | OnboardingStage>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const extractedDriveId = useMemo(() => extractDriveFileId(driveUrl), [driveUrl]);

  const parsedCustomEmails = useMemo(() => {
    const rawTokens = customEmailsText
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const valid: string[] = [];
    const invalid: string[] = [];
    const seen = new Set<string>();
    for (const token of rawTokens) {
      const email = normalizeEmail(token);
      if (isValidEmail(email)) {
        if (!seen.has(email)) {
          seen.add(email);
          valid.push(email);
        }
      } else {
        invalid.push(token);
      }
    }
    return { valid, invalid };
  }, [customEmailsText]);

  const usesCustomTrack = includeCustomWindow || includeSpecificEmails;

  // Live per-window clash detection while typing
  const liveClashes = useMemo(() => {
    const audiences: TrackSegment[] = [];
    const trackOrders: TrackOrdersMap = {};
    if (includeOps) {
      audiences.push('operations');
      trackOrders.operations = opsOrder;
    }
    if (includeSales) {
      audiences.push('sales');
      trackOrders.sales = salesOrder;
    }
    if (includeCustomWindow) {
      audiences.push('custom');
    }
    if (usesCustomTrack) {
      trackOrders.custom = customOrder;
    }

    return findOrderClashes(
      videos,
      {
        onboardingStage,
        audiences,
        customEmails: includeSpecificEmails
          ? parsedCustomEmails.valid.length > 0
            ? parsedCustomEmails.valid
            : ['placeholder@racforge.com']
          : [],
        trackOrders,
        customAudienceIds: selectedCustomAudienceIds,
        customAudienceOrders,
      },
      editingId,
      customAudiences,
    );
  }, [
    videos,
    onboardingStage,
    includeOps,
    includeSales,
    includeCustomWindow,
    includeSpecificEmails,
    usesCustomTrack,
    opsOrder,
    salesOrder,
    customOrder,
    parsedCustomEmails.valid,
    selectedCustomAudienceIds,
    customAudienceOrders,
    editingId,
    customAudiences,
  ]);

  const opsClashes = useMemo(
    () => liveClashes.filter((c) => c.track === 'operations' && !c.customAudienceId),
    [liveClashes],
  );
  const salesClashes = useMemo(
    () => liveClashes.filter((c) => c.track === 'sales' && !c.customAudienceId),
    [liveClashes],
  );
  const customClashes = useMemo(
    () => liveClashes.filter((c) => c.track === 'custom' && !c.customAudienceId),
    [liveClashes],
  );

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = videos.filter((v) => {
      if (segmentFilter === 'operations' && !v.audiences.includes('operations')) return false;
      if (segmentFilter === 'sales' && !v.audiences.includes('sales')) return false;
      if (
        segmentFilter === 'both' &&
        !(v.audiences.includes('operations') && v.audiences.includes('sales'))
      ) {
        return false;
      }
      if (segmentFilter === 'custom' && !videoUsesCustomTrack(v)) return false;
      if (segmentFilter.startsWith('custom_audience:')) {
        const audId = segmentFilter.slice('custom_audience:'.length);
        if (!videoBelongsToCustomAudience(v, audId)) return false;
      }
      if (stageFilter !== 'all' && v.onboardingStage !== stageFilter) return false;
      if (q && !v.title.toLowerCase().includes(q)) return false;
      return true;
    });

    if (segmentFilter.startsWith('custom_audience:')) {
      const audId = segmentFilter.slice('custom_audience:'.length);
      return sortTrainingVideosForCustomAudience(list, audId);
    }
    if (segmentFilter === 'operations' || segmentFilter === 'sales' || segmentFilter === 'custom') {
      return sortTrainingVideosForTrack(list, segmentFilter);
    }
    return list;
  }, [videos, segmentFilter, stageFilter, searchQuery]);

  const resetForm = (nextVideos: TrainingVideo[] = videos) => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setDriveUrl('');
    setOnboardingStage('pre_onboarding');
    setPassingScore(70);

    setIncludeOps(true);
    setIncludeSales(false);
    setIncludeCustomWindow(false);
    setIncludeSpecificEmails(false);
    setSelectedCustomAudienceIds([]);
    setCustomAudienceOrders({});
    setOpsOrder(getNextOrderForTrack(nextVideos, 'pre_onboarding', 'operations'));
    setSalesOrder(getNextOrderForTrack(nextVideos, 'pre_onboarding', 'sales'));
    setCustomOrder(getNextOrderForTrack(nextVideos, 'pre_onboarding', 'custom'));
    setCustomEmailsText('');

    setPdfResources([]);
    setNewPdfTitle('');
    setNewPdfUrl('');
    setPdfError(null);

    setCompletionPopupTitle('');
    setCompletionPopupText('');
    setCompletionPopupTrigger('after_quiz_pass');
    setCertificateTrigger('none');
    setCertificateCourseTitle('');

    setQuestions([]);
    setRawExcelRows(null);
    setIndexMode('one-based');
    setExcelWarnings([]);
    setExcelFileName(null);
    setShowPreviewEmbed(false);
    setClashModal(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleLoadEdit = (video: TrainingVideo) => {
    setEditingId(video.id);
    setTitle(video.title);
    setDescription(video.description);
    setDriveUrl(video.driveUrl);
    setOnboardingStage(video.onboardingStage);
    setPassingScore(video.passingScore);

    const hasOps = video.audiences.includes('operations');
    const hasSales = video.audiences.includes('sales');
    const hasCustomWin = video.audiences.includes('custom');
    const hasEmails = video.customEmails.length > 0;

    setIncludeOps(hasOps);
    setIncludeSales(hasSales);
    setIncludeCustomWindow(hasCustomWin);
    setIncludeSpecificEmails(hasEmails);
    const loadedAudIds = video.customAudienceIds ?? [];
    setSelectedCustomAudienceIds(loadedAudIds);
    const loadedAudOrders: Record<string, number> = {};
    for (const audId of loadedAudIds) {
      loadedAudOrders[audId] = getVideoOrderForCustomAudience(video, audId);
    }
    setCustomAudienceOrders(loadedAudOrders);

    setOpsOrder(
      hasOps
        ? getVideoOrderForTrack(video, 'operations')
        : getNextOrderForTrack(videos, video.onboardingStage, 'operations', video.id),
    );
    setSalesOrder(
      hasSales
        ? getVideoOrderForTrack(video, 'sales')
        : getNextOrderForTrack(videos, video.onboardingStage, 'sales', video.id),
    );
    setCustomOrder(
      hasCustomWin || hasEmails
        ? getVideoOrderForTrack(video, 'custom')
        : getNextOrderForTrack(videos, video.onboardingStage, 'custom', video.id),
    );
    setCustomEmailsText(video.customEmails.join(', '));

    setPdfResources(video.pdfResources ?? []);
    setNewPdfTitle('');
    setNewPdfUrl('');
    setPdfError(null);

    setCompletionPopupTitle(video.completionPopupTitle ?? '');
    setCompletionPopupText(video.completionPopupText ?? '');
    setCompletionPopupTrigger(video.completionPopupTrigger ?? 'after_quiz_pass');
    setCertificateTrigger(video.certificateTrigger ?? 'none');
    setCertificateCourseTitle(video.certificateCourseTitle ?? '');

    setQuestions(video.questions);
    setRawExcelRows(null);
    setExcelWarnings([]);
    setExcelFileName(null);
    setClashModal(null);
    setFormMessage(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleOps = () => {
    setIncludeOps((prev) => {
      const next = !prev;
      if (next && !editingId) {
        setOpsOrder(getNextOrderForTrack(videos, onboardingStage, 'operations', editingId));
      }
      return next;
    });
  };

  const handleToggleSales = () => {
    setIncludeSales((prev) => {
      const next = !prev;
      if (next && !editingId) {
        setSalesOrder(getNextOrderForTrack(videos, onboardingStage, 'sales', editingId));
      }
      return next;
    });
  };

  const handleToggleCustomWindow = () => {
    setIncludeCustomWindow((prev) => {
      const next = !prev;
      if (next && !includeSpecificEmails && !editingId) {
        setCustomOrder(getNextOrderForTrack(videos, onboardingStage, 'custom', editingId));
      }
      return next;
    });
  };

  const handleToggleSpecificEmails = () => {
    setIncludeSpecificEmails((prev) => {
      const next = !prev;
      if (next && !includeCustomWindow && !editingId) {
        setCustomOrder(getNextOrderForTrack(videos, onboardingStage, 'custom', editingId));
      }
      return next;
    });
  };

  const handleToggleNamedAudience = (audienceId: string) => {
    setSelectedCustomAudienceIds((prev) => {
      const exists = prev.includes(audienceId);
      if (exists) {
        return prev.filter((id) => id !== audienceId);
      }
      setCustomAudienceOrders((prevOrders) => ({
        ...prevOrders,
        [audienceId]:
          prevOrders[audienceId] ??
          getNextOrderForCustomAudience(videos, onboardingStage, audienceId, editingId),
      }));
      return [...prev, audienceId];
    });
  };

  const handleStageChange = (nextStage: OnboardingStage) => {
    setOnboardingStage(nextStage);
    if (!editingId) {
      setOpsOrder(getNextOrderForTrack(videos, nextStage, 'operations'));
      setSalesOrder(getNextOrderForTrack(videos, nextStage, 'sales'));
      setCustomOrder(getNextOrderForTrack(videos, nextStage, 'custom'));
      const refreshedOrders: Record<string, number> = {};
      for (const audId of selectedCustomAudienceIds) {
        refreshedOrders[audId] = getNextOrderForCustomAudience(videos, nextStage, audId);
      }
      setCustomAudienceOrders(refreshedOrders);
    }
  };

  const handleQuickAddCustomEmail = (email: string) => {
    const existing = new Set(parsedCustomEmails.valid);
    if (existing.has(email)) return;
    setCustomEmailsText((prev) => (prev.trim() ? `${prev.trim()}, ${email}` : email));
  };

  const handleAddPdfResource = () => {
    setPdfError(null);
    const trimmedTitle = newPdfTitle.trim();
    const trimmedUrl = newPdfUrl.trim();
    if (!trimmedTitle) {
      setPdfError('Enter a title for the PDF download (e.g., SOP Checklist).');
      return;
    }
    if (!trimmedUrl.startsWith('https://') || trimmedUrl.length < 10) {
      setPdfError('Enter a valid HTTPS link (e.g., Google Drive PDF sharing link or https://...pdf).');
      return;
    }
    if (pdfResources.length >= BLUEPRINT_LIMITS.MAX_PDF_RESOURCES) {
      setPdfError(`Maximum ${BLUEPRINT_LIMITS.MAX_PDF_RESOURCES} PDF downloads allowed per module.`);
      return;
    }
    setPdfResources((prev) => [
      ...prev,
      {
        title: trimmedTitle.slice(0, BLUEPRINT_LIMITS.PDF_TITLE_MAX),
        url: trimmedUrl.slice(0, BLUEPRINT_LIMITS.PDF_URL_MAX),
      },
    ]);
    setNewPdfTitle('');
    setNewPdfUrl('');
  };

  const handleRemovePdfResource = (idx: number) => {
    setPdfResources((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormMessage(null);
    try {
      const parsed = await parseQuestionnaireExcel(file);
      setRawExcelRows(parsed.rawRows);
      setIndexMode(parsed.detectedMode);
      setQuestions(parsed.questions);
      setExcelWarnings(parsed.warnings);
      setExcelFileName(file.name);
    } catch (err) {
      setFormMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to parse uploaded Excel file.',
      });
    }
  };

  const handleToggleIndexMode = (mode: IndexMode) => {
    setIndexMode(mode);
    if (rawExcelRows) {
      const res = applyIndexMode(rawExcelRows, mode);
      setQuestions(res.questions);
      setExcelWarnings(res.warnings);
    }
  };

  const handleRemoveQuestion = (idx: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleAddManualQuestion = () => {
    if (questions.length >= BLUEPRINT_LIMITS.MAX_QUESTIONS) return;
    setQuestions((prev) => [
      ...prev,
      {
        question: 'New question',
        options: ['Option 1', 'Option 2', 'Option 3', 'Option 4'],
        correctIndex: 0,
      },
    ]);
  };

  const handlePickDriveVideo = async () => {
    setPickingDriveVideo(true);
    setFormMessage(null);
    try {
      const token = await ensureDriveAccessToken();
      const picked = await openGoogleDriveVideoPicker(token);
      if (picked) {
        setDriveUrl(picked.url);
        if (!title.trim() && picked.name) {
          setTitle(picked.name.replace(/\.[^/.]+$/, '').slice(0, BLUEPRINT_LIMITS.TITLE_MAX));
        }
        setFormMessage({
          type: 'success',
          text: `Selected "${picked.name}" from Google Drive and authorized per-file access for portal playback.`,
        });
      }
    } catch (err) {
      setFormMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to open Google Drive Picker.',
      });
    } finally {
      setPickingDriveVideo(false);
    }
  };

  const executeSave = async (
    payload: SaveVideoInput,
    shiftClashes?: OrderClash[],
  ) => {
    setSaving(true);
    setFormMessage(null);
    try {
      if (shiftClashes && shiftClashes.length > 0) {
        await shiftConflictingVideosDown(videos, payload.onboardingStage, shiftClashes, editingId);
      }

      const wasNewVideo = !editingId;
      if (editingId) {
        await updateTrainingVideo(editingId, payload);
        setFormMessage({
          type: 'success',
          text: `Updated module "${payload.title}"${shiftClashes && shiftClashes.length > 0 ? ' and shifted conflicting video orders down by +1' : ''}.`,
        });
      } else {
        await createTrainingVideo(payload, adminUid);
        setFormMessage({
          type: 'success',
          text: `Published "${payload.title}" (${formatStageLabel(payload.onboardingStage)})${shiftClashes && shiftClashes.length > 0 ? ' and shifted conflicting video orders down by +1' : ''}.`,
        });
      }
      const targetEmails = collectAuthorizedEmailsForVideo(
        {
          audiences: payload.audiences,
          customEmails: payload.customEmails,
          customAudienceIds: payload.customAudienceIds,
        },
        teamAccessList,
      );

      // For After-Onboarding videos, only email Sales BDMs who have signed their Sales Contractor Agreement.
      // Unsigned Sales BDMs automatically receive their After-Onboarding unlocked modules email right after signing.
      let emailNotificationTargets = targetEmails;
      let heldBackUnsignedSalesCount = 0;
      if (wasNewVideo && payload.onboardingStage === 'post_onboarding') {
        const signedSalesContractEmails = new Set(
          salesContracts
            .filter((c) => c.status === 'submitted' || c.status === 'approved')
            .map((c) => normalizeEmail(c.email)),
        );
        const memberByEmail = new Map<string, TeamAccessRecord>();
        for (const member of teamAccessList) {
          const norm = normalizeEmail(member.email);
          if (norm) memberByEmail.set(norm, member);
        }
        const customEmailSet = new Set(payload.customEmails.map((e) => normalizeEmail(e)));
        const payloadNamedAudIds = payload.customAudienceIds ?? [];

        emailNotificationTargets = targetEmails.filter((email) => {
          const norm = normalizeEmail(email);
          if (customEmailSet.has(norm)) return true;
          const member = memberByEmail.get(norm);
          const eligibleViaOps = Boolean(
            payload.audiences.includes('operations') && member?.operationsAccess,
          );
          const eligibleViaCustom = Boolean(
            payload.audiences.includes('custom') && member?.customAccess,
          );
          const eligibleViaNamedAudience = Boolean(
            payloadNamedAudIds.length > 0 &&
              (member?.customAudienceIds ?? []).some((id) => payloadNamedAudIds.includes(id)),
          );
          if (eligibleViaOps || eligibleViaCustom || eligibleViaNamedAudience) return true;

          const eligibleViaSales = Boolean(
            payload.audiences.includes('sales') && member?.salesAccess,
          );
          if (eligibleViaSales) {
            if (signedSalesContractEmails.has(norm)) return true;
            heldBackUnsignedSalesCount += 1;
            return false;
          }
          return true;
        });

        if (heldBackUnsignedSalesCount > 0) {
          setFormMessage({
            type: 'success',
            text: `Published "${payload.title}" (${formatStageLabel(payload.onboardingStage)}). Notified ${emailNotificationTargets.length} eligible learner(s); ${heldBackUnsignedSalesCount} unsigned Sales BDM(s) will be notified automatically after signing their contract.`,
          });
        }
      }

      resetForm();

      if (targetEmails.length > 0) {
        void autoShareDriveFileSilently({
          fileId: payload.driveFileId,
          emails: targetEmails,
          accessToken: getCachedDriveAccessToken(),
        });
        if (wasNewVideo && emailNotificationTargets.length > 0) {
          void Promise.allSettled(
            emailNotificationTargets.map((email) =>
              sendNewModuleAssignedEmail({
                toEmail: email,
                videoTitle: payload.title,
                stageLabel: formatStageLabel(payload.onboardingStage),
                passingScore: payload.passingScore,
              }),
            ),
          );
        }
      }
    } catch (err) {
      setFormMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save training video.',
      });
    } finally {
      setSaving(false);
      setClashModal(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMessage(null);

    if (!title.trim()) {
      setFormMessage({ type: 'error', text: 'Please enter a video name.' });
      return;
    }

    if (!extractedDriveId) {
      setFormMessage({
        type: 'error',
        text: 'Enter a valid Google Drive file link (e.g., https://drive.google.com/file/d/FILE_ID/view).',
      });
      return;
    }

    if (
      !includeOps &&
      !includeSales &&
      !includeCustomWindow &&
      !includeSpecificEmails &&
      selectedCustomAudienceIds.length === 0
    ) {
      setFormMessage({
        type: 'error',
        text: 'Select at least one audience window (Operations, Sales, Custom Audience Window, a Named Custom Audience, or Specific Email IDs).',
      });
      return;
    }

    if (includeSpecificEmails) {
      if (parsedCustomEmails.valid.length === 0) {
        setFormMessage({
          type: 'error',
          text: 'Enter at least one valid email address in Specific Email IDs (or uncheck Specific Email IDs).',
        });
        return;
      }
      if (parsedCustomEmails.invalid.length > 0) {
        setFormMessage({
          type: 'error',
          text: `Invalid email address(es): ${parsedCustomEmails.invalid.join(', ')}`,
        });
        return;
      }
    }

    const audiences: TrackSegment[] = [];
    const trackOrders: TrackOrdersMap = {};
    if (includeOps) {
      audiences.push('operations');
      trackOrders.operations = Math.max(0, Math.min(10000, Math.trunc(Number(opsOrder) || 1)));
    }
    if (includeSales) {
      audiences.push('sales');
      trackOrders.sales = Math.max(0, Math.min(10000, Math.trunc(Number(salesOrder) || 1)));
    }
    if (includeCustomWindow) {
      audiences.push('custom');
    }
    if (usesCustomTrack) {
      trackOrders.custom = Math.max(0, Math.min(10000, Math.trunc(Number(customOrder) || 1)));
    }

    const sanitizedCustomAudienceOrders: Record<string, number> = {};
    for (const audId of selectedCustomAudienceIds) {
      sanitizedCustomAudienceOrders[audId] = Math.max(
        0,
        Math.min(10000, Math.trunc(Number(customAudienceOrders[audId]) || 1)),
      );
    }

    const payload: SaveVideoInput = {
      title: title.trim(),
      description: description.trim(),
      driveUrl: driveUrl.trim(),
      driveFileId: extractedDriveId,
      audiences,
      trackOrders,
      customAudienceIds: selectedCustomAudienceIds,
      customAudienceOrders: sanitizedCustomAudienceOrders,
      onboardingStage,
      customEmails: includeSpecificEmails ? parsedCustomEmails.valid : [],
      pdfResources,
      completionPopupTitle: completionPopupTitle.trim(),
      completionPopupText: completionPopupText.trim(),
      completionPopupTrigger,
      certificateTrigger,
      certificateCourseTitle:
        certificateTrigger === 'course_completion' ? certificateCourseTitle.trim() : '',
      passingScore,
      questions,
    };

    const clashes = findOrderClashes(videos, payload, editingId, customAudiences);
    if (clashes.length > 0) {
      setClashModal({ payload, clashes });
      return;
    }

    await executeSave(payload);
  };

  const handleDelete = async (video: TrainingVideo) => {
    try {
      await deleteTrainingVideo(video.id);
      if (editingId === video.id) resetForm();
    } catch (err) {
      setFormMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete video.',
      });
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {editingId ? 'Edit Training Module' : 'Upload Training Video & Questionnaire'}
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Assign any combination of Operations, Sales, Custom Window, or Specific Email IDs with
            independent per-window order numbers, optional PDF downloads, and completion popups.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setCertPreviewOpen(true)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#0D2C45] bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-[#1F6E82]" />
            <span>Preview Certificates</span>
          </button>

          <button
            type="button"
            onClick={downloadQuestionnaireTemplate}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Sample .xlsx Template</span>
          </button>
        </div>
      </div>

      {/* Upload / Edit Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-6"
      >
        {formMessage && (
          <div
            className={`p-3.5 rounded-lg border text-xs ${
              formMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {formMessage.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 7 cols: Video Details & Multi-Window Ordering */}
          <div className="lg:col-span-7 space-y-5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Video Name *
              </label>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.TITLE_MAX}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Compliance Induction & Quality Protocols"
                className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
              />
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-medium text-slate-700">
                  Google Drive Video Link *
                </label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={pickingDriveVideo}
                    onClick={() => void handlePickDriveVideo()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#0D2C45] bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[#1F6E82]" />
                    <span>{pickingDriveVideo ? 'Opening Picker...' : 'Pick from Google Drive'}</span>
                  </button>
                  {extractedDriveId && (
                    <button
                      type="button"
                      onClick={() => setShowPreviewEmbed((p) => !p)}
                      className="text-xs font-medium text-[#1F6E82] hover:underline cursor-pointer"
                    >
                      {showPreviewEmbed ? 'Hide Embed Preview' : 'Preview Drive Video'}
                    </button>
                  )}
                </div>
              </div>
              <input
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.DRIVE_URL_MAX}
                value={driveUrl}
                onChange={(e) => setDriveUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view"
                className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white font-mono text-xs"
              />
              <p className="text-xs text-slate-500 mt-1">
                {driveUrl.trim()
                  ? extractedDriveId
                    ? `Detected Drive File ID: ${extractedDriveId} · Drive Viewer access and email notifications are managed automatically for assigned team members.`
                    : 'Waiting for a valid Google Drive /file/d/{id} or ?id={id} link'
                  : 'Click "Pick from Google Drive" to select a video with per-file access, or paste any Google Drive sharing link.'}
              </p>
            </div>

            {showPreviewEmbed && extractedDriveId && (
              <div className="aspect-video w-full bg-slate-950 rounded-lg overflow-hidden border border-slate-200">
                <iframe
                  src={getDrivePreviewUrl(extractedDriveId)}
                  title="Google Drive preview"
                  className="w-full h-full border-0"
                  allow="autoplay; encrypted-media"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Module Summary (Optional)
              </label>
              <textarea
                rows={2}
                maxLength={BLUEPRINT_LIMITS.DESCRIPTION_MAX}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Key takeaways or instructions displayed under the video player..."
                className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
              />
            </div>

            {/* Stage + Passing Score */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-8">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Onboarding Stage *
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { id: 'pre_onboarding', label: 'Before Onboarding' },
                      { id: 'post_onboarding', label: 'After Onboarding' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleStageChange(opt.id)}
                      className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        onboardingStage === opt.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Pass Score (%)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={passingScore}
                  onChange={(e) => setPassingScore(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                />
              </div>
            </div>

            {/* Per-Window Audience & Independent Order Numbers */}
            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#1F6E82]" />
                    <span>Audience Windows &amp; Per-Window Video Order *</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enable one or more windows and choose an independent order number for each
                    window within {formatStageLabel(onboardingStage)}.
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                {/* 1. Operations Window */}
                <div
                  className={`p-3 rounded-lg border transition-colors ${
                    includeOps ? 'bg-white border-[#1F6E82]/50' : 'bg-white/60 border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeOps}
                        onChange={handleToggleOps}
                        className="w-4 h-4 accent-[#0D2C45] rounded cursor-pointer"
                      />
                      <div>
                        <span className="text-xs font-semibold text-slate-900 block">
                          Operations Window
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Visible to authorized Operations team members
                        </span>
                      </div>
                    </label>

                    <div className="flex items-center gap-2">
                      <label className="text-xs text-slate-600 whitespace-nowrap">
                        Ops Order #
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        disabled={!includeOps}
                        value={opsOrder}
                        onChange={(e) => setOpsOrder(Number(e.target.value))}
                        className="w-20 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white disabled:opacity-40"
                      />
                    </div>
                  </div>
                  {includeOps && opsClashes.length > 0 && (
                    <p className="mt-2 text-xs text-amber-800 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>
                        Order #{opsOrder} clashes in Operations with:{' '}
                        <strong>
                          {opsClashes.map((c) => `"${c.existingVideoTitle}"`).join(', ')}
                        </strong>
                      </span>
                    </p>
                  )}
                </div>

                {/* 2. Sales Window */}
                <div
                  className={`p-3 rounded-lg border transition-colors ${
                    includeSales ? 'bg-white border-[#1F6E82]/50' : 'bg-white/60 border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeSales}
                        onChange={handleToggleSales}
                        className="w-4 h-4 accent-[#0D2C45] rounded cursor-pointer"
                      />
                      <div>
                        <span className="text-xs font-semibold text-slate-900 block">
                          Sales Window
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Visible to approved Sales / BDM team members
                        </span>
                      </div>
                    </label>

                    <div className="flex items-center gap-2">
                      <label className="text-xs text-slate-600 whitespace-nowrap">
                        Sales Order #
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        disabled={!includeSales}
                        value={salesOrder}
                        onChange={(e) => setSalesOrder(Number(e.target.value))}
                        className="w-20 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white disabled:opacity-40"
                      />
                    </div>
                  </div>
                  {includeSales && salesClashes.length > 0 && (
                    <p className="mt-2 text-xs text-amber-800 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>
                        Order #{salesOrder} clashes in Sales with:{' '}
                        <strong>
                          {salesClashes.map((c) => `"${c.existingVideoTitle}"`).join(', ')}
                        </strong>
                      </span>
                    </p>
                  )}
                </div>

                {/* 3. Custom Audience Window + Specific Email IDs */}
                <div
                  className={`p-3 rounded-lg border transition-colors space-y-3 ${
                    usesCustomTrack
                      ? 'bg-white border-[#1F6E82]/50'
                      : 'bg-white/60 border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-2">
                      <label className="flex items-center gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={includeCustomWindow}
                          onChange={handleToggleCustomWindow}
                          className="w-4 h-4 accent-[#0D2C45] rounded cursor-pointer"
                        />
                        <div>
                          <span className="text-xs font-semibold text-slate-900 block">
                            Custom Audience Window (All Custom Members)
                          </span>
                          <span className="text-[11px] text-slate-500">
                            Visible to everyone granted Custom Audience access
                          </span>
                        </div>
                      </label>

                      <label className="flex items-center gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={includeSpecificEmails}
                          onChange={handleToggleSpecificEmails}
                          className="w-4 h-4 accent-[#0D2C45] rounded cursor-pointer"
                        />
                        <div>
                          <span className="text-xs font-semibold text-slate-900 block">
                            Specific Email ID(s)
                          </span>
                          <span className="text-[11px] text-slate-500">
                            Assign standalone to particular email(s) or combine with windows above
                          </span>
                        </div>
                      </label>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="text-xs text-slate-600 whitespace-nowrap">
                        Custom Order #
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10000}
                        disabled={!usesCustomTrack}
                        value={customOrder}
                        onChange={(e) => setCustomOrder(Number(e.target.value))}
                        className="w-20 px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white disabled:opacity-40"
                      />
                    </div>
                  </div>

                  {usesCustomTrack && customClashes.length > 0 && (
                    <p className="text-xs text-amber-800 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>
                        Order #{customOrder} clashes in Custom Audience with:{' '}
                        <strong>
                          {customClashes.map((c) => `"${c.existingVideoTitle}"`).join(', ')}
                        </strong>
                      </span>
                    </p>
                  )}

                  {includeSpecificEmails && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <label className="block text-xs text-slate-600">
                        Enter specific email ID(s) (up to {BLUEPRINT_LIMITS.MAX_CUSTOM_EMAILS},
                        comma or newline separated):
                      </label>
                      <textarea
                        rows={2}
                        value={customEmailsText}
                        onChange={(e) => setCustomEmailsText(e.target.value)}
                        placeholder="e.g. qa.lead@racforge.com, partner@client.com"
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                      />
                      <div className="text-xs text-slate-500 font-mono tabular-nums">
                        {parsedCustomEmails.valid.length} valid email(s)
                        {parsedCustomEmails.invalid.length > 0
                          ? ` · ${parsedCustomEmails.invalid.length} invalid`
                          : ''}
                      </div>
                      {teamAccessList.length > 0 && (
                        <div>
                          <p className="text-[11px] text-slate-500 mb-1.5">
                            Quick-add from authorized users:
                          </p>
                          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                            {teamAccessList.slice(0, 14).map((member) => {
                              const selected = parsedCustomEmails.valid.includes(member.email);
                              return (
                                <button
                                  key={member.email}
                                  type="button"
                                  onClick={() => handleQuickAddCustomEmail(member.email)}
                                  className={`px-2 py-1 text-xs rounded border transition-colors cursor-pointer ${
                                    selected
                                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                      : 'bg-white border-slate-200 text-slate-700 hover:border-[#1F6E82]'
                                  }`}
                                >
                                  {selected ? '✓ ' : '+ '}
                                  {member.email}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 4. Named Custom Audiences */}
                {customAudiences.length > 0 && (
                  <div className="p-3 rounded-lg border border-slate-200 bg-white space-y-2.5">
                    <div>
                      <span className="text-xs font-semibold text-slate-900 block">
                        Named Custom Audiences ({customAudiences.length})
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Assign this module to any custom audience with its own order number and
                        custom certificate title
                      </span>
                    </div>
                    <div className="space-y-2">
                      {customAudiences.map((aud) => {
                        const checked = selectedCustomAudienceIds.includes(aud.id);
                        const audOrder =
                          customAudienceOrders[aud.id] ??
                          getNextOrderForCustomAudience(videos, onboardingStage, aud.id, editingId);
                        const audClashes = liveClashes.filter(
                          (c) => c.customAudienceId === aud.id,
                        );
                        return (
                          <div
                            key={aud.id}
                            className={`p-2.5 rounded-lg border transition-colors ${
                              checked
                                ? 'bg-teal-50/30 border-[#1F6E82]/50'
                                : 'bg-slate-50/70 border-slate-200'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="flex items-center gap-2 cursor-pointer select-none min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => handleToggleNamedAudience(aud.id)}
                                  className="w-4 h-4 accent-[#0D2C45] rounded cursor-pointer shrink-0"
                                />
                                <div className="min-w-0">
                                  <span className="text-xs font-semibold text-slate-900 block truncate">
                                    {aud.name}
                                  </span>
                                  <span className="text-[11px] text-slate-500 block truncate">
                                    Cert: {aud.certificateTitle}
                                  </span>
                                </div>
                              </label>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <label className="text-[11px] text-slate-600 whitespace-nowrap">
                                  Order #
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={10000}
                                  disabled={!checked}
                                  value={audOrder}
                                  onChange={(e) =>
                                    setCustomAudienceOrders((prev) => ({
                                      ...prev,
                                      [aud.id]: Number(e.target.value),
                                    }))
                                  }
                                  className="w-16 px-2 py-1 text-xs bg-white border border-slate-200 rounded-md font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#1F6E82] disabled:opacity-40"
                                />
                              </div>
                            </div>
                            {checked && audClashes.length > 0 && (
                              <p className="mt-1.5 text-[11px] text-amber-800 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                                <span>
                                  Order #{audOrder} clashes with:{' '}
                                  <strong>
                                    {audClashes.map((c) => `"${c.existingVideoTitle}"`).join(', ')}
                                  </strong>
                                </span>
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right 5 cols: Questionnaire + Optional PDFs + Completion Popup */}
          <div className="lg:col-span-5 space-y-5">
            {/* Excel Questionnaire Uploader */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                    <span>Questionnaire Excel Upload</span>
                  </h2>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    {questions.length} loaded
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed mb-3">
                  Column 1: Question text · Columns 2–5: Four answer options · Column 6: Correct
                  answer index.
                </p>

                <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 bg-white rounded-lg p-4 text-center hover:border-[#1F6E82] transition-colors cursor-pointer">
                  <Upload className="w-4 h-4 text-slate-500 mb-1.5" />
                  <span className="text-xs font-medium text-slate-900">
                    {excelFileName ? `Uploaded: ${excelFileName}` : 'Choose .xlsx, .xls, or .csv'}
                  </span>
                  <span className="text-[11px] text-slate-500 mt-0.5">
                    Up to {BLUEPRINT_LIMITS.MAX_QUESTIONS} questions per video
                  </span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleExcelUpload}
                    className="hidden"
                  />
                </label>

                {rawExcelRows && (
                  <div className="mt-3 pt-3 border-t border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-600">Column 6 Index Format:</span>
                    <div className="flex items-center gap-1 p-0.5 bg-slate-200 rounded-md">
                      <button
                        type="button"
                        onClick={() => handleToggleIndexMode('one-based')}
                        className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                          indexMode === 'one-based'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600'
                        }`}
                      >
                        1–4
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleIndexMode('zero-based')}
                        className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                          indexMode === 'zero-based'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600'
                        }`}
                      >
                        0–3
                      </button>
                    </div>
                  </div>
                )}

                {excelWarnings.length > 0 && (
                  <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
                    {excelWarnings.map((w, i) => (
                      <p key={i}>{w}</p>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={handleAddManualQuestion}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Question Row</span>
                </button>
                {questions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuestions([]);
                      setRawExcelRows(null);
                      setExcelFileName(null);
                    }}
                    className="text-xs text-red-700 hover:underline cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>
            </div>

            {/* Optional PDF Downloads Builder */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#1F6E82]" />
                  <span>Optional PDF Downloads</span>
                </h2>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {pdfResources.length}/{BLUEPRINT_LIMITS.MAX_PDF_RESOURCES}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Attach reference PDFs (Google Drive PDF links auto-convert to direct download).
              </p>

              <div className="space-y-2">
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.PDF_TITLE_MAX}
                  value={newPdfTitle}
                  onChange={(e) => {
                    setNewPdfTitle(e.target.value);
                    setPdfError(null);
                  }}
                  placeholder="PDF Title (e.g., SOP Checklist PDF)"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
                />
                <div className="flex gap-2">
                  <input
                    type="url"
                    maxLength={BLUEPRINT_LIMITS.PDF_URL_MAX}
                    value={newPdfUrl}
                    onChange={(e) => {
                      setNewPdfUrl(e.target.value);
                      setPdfError(null);
                    }}
                    placeholder="https://drive.google.com/file/d/.../view"
                    className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
                  />
                  <button
                    type="button"
                    onClick={handleAddPdfResource}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add PDF</span>
                  </button>
                </div>
                {pdfError && <p className="text-xs text-red-700">{pdfError}</p>}
              </div>

              {pdfResources.length > 0 && (
                <div className="border border-slate-200 bg-white rounded-lg divide-y divide-slate-100">
                  {pdfResources.map((pdf, idx) => {
                    const resolved = resolvePdfActionUrls(pdf.url);
                    return (
                      <div
                        key={`${pdf.url}-${idx}`}
                        className="px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-900 truncate">{pdf.title}</p>
                          <p className="text-[11px] text-slate-500 truncate font-mono">
                            {resolved.isDriveLink ? 'Google Drive Direct PDF · ' : ''}
                            {pdf.url}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemovePdfResource(idx)}
                          className="p-1 text-slate-400 hover:text-red-700 cursor-pointer shrink-0"
                          title="Remove PDF"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Optional Post-Watch / Post-Quiz Popup Configuration */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <MessageSquareText className="w-4 h-4 text-[#1F6E82]" />
                  <span>Optional Completion Popup Message</span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Display instructions, next steps, or downloadable PDFs in a popup after the quiz
                  is passed or after watching the video.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  When to Show Popup
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-lg">
                  {(
                    [
                      { id: 'after_quiz_pass', label: 'After Quiz Pass' },
                      { id: 'after_video_watch', label: 'After Video' },
                      { id: 'both', label: 'Both' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCompletionPopupTrigger(opt.id)}
                      className={`py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        completionPopupTrigger === opt.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.POPUP_TITLE_MAX}
                value={completionPopupTitle}
                onChange={(e) => setCompletionPopupTitle(e.target.value)}
                placeholder="Popup Heading (e.g., Module Cleared — Important Next Steps)"
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
              />

              <textarea
                rows={3}
                maxLength={BLUEPRINT_LIMITS.POPUP_TEXT_MAX}
                value={completionPopupText}
                onChange={(e) => setCompletionPopupText(e.target.value)}
                placeholder="Optional text to show in the popup after clearing the quiz or finishing the video..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
              />
            </div>

            {/* Automated Certificate Issuance on Module Pass */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Award className="w-4 h-4 text-[#1F6E82]" />
                    <span>Certificate Issuance Milestone</span>
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Automatically email a branded certificate from admin@racforge.com and unlock the
                    downloadable PDF certificate when a learner passes this module.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCertPreviewOpen(true)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-[#0D2C45] bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-[#1F6E82]" />
                  <span>Preview Certificate Design</span>
                </button>
              </div>

              <div className="space-y-2">
                {(
                  [
                    {
                      id: 'none',
                      label: 'No Certificate',
                      detail: 'Standard training module without certificate issuance.',
                    },
                    {
                      id: 'preliminary',
                      label: 'Preliminary Training Certificate',
                      detail: 'Assign to the final video before onboarding.',
                    },
                    {
                      id: 'course_completion',
                      label: 'Course Completion Certificate',
                      detail:
                        'Assign to the final video of After-Onboarding or Custom Audience courses.',
                    },
                  ] as const
                ).map((opt) => {
                  const selected = certificateTrigger === opt.id;
                  return (
                    <label
                      key={opt.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                        selected
                          ? 'bg-white border-[#1F6E82] text-slate-900'
                          : 'bg-white/60 border-slate-200 text-slate-700 hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="certificate-trigger"
                        value={opt.id}
                        checked={selected}
                        onChange={() => setCertificateTrigger(opt.id)}
                        className="mt-0.5 accent-[#0D2C45] shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900">{opt.label}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">{opt.detail}</p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {certificateTrigger === 'course_completion' && (
                <div className="pt-1">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Course Title on Certificate (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.CERT_COURSE_TITLE_MAX}
                    value={certificateCourseTitle}
                    onChange={(e) => setCertificateCourseTitle(e.target.value)}
                    placeholder={DEFAULT_COURSE_CERTIFICATE_TITLE}
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    Defaults to &ldquo;{DEFAULT_COURSE_CERTIFICATE_TITLE}&rdquo; if left blank.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Parsed / Editable Questions Preview */}
        {questions.length > 0 && (
          <div className="border-t border-slate-200 pt-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Questionnaire Preview ({questions.length})
            </h3>
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-80 overflow-y-auto">
              {questions.map((q, idx) => (
                <div key={idx} className="p-4 flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0 space-y-2">
                    <input
                      type="text"
                      value={q.question}
                      maxLength={BLUEPRINT_LIMITS.QUESTION_MAX}
                      onChange={(e) => {
                        const val = e.target.value;
                        setQuestions((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, question: val } : item)),
                        );
                      }}
                      className="w-full text-sm font-medium text-slate-900 bg-transparent border-b border-transparent focus:border-[#1F6E82] focus:outline-none pb-0.5"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {q.options.map((opt, oIdx) => {
                        const isCorrect = q.correctIndex === oIdx;
                        return (
                          <div
                            key={oIdx}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border text-xs ${
                              isCorrect
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                            }`}
                          >
                            <button
                              type="button"
                              title="Mark as correct option"
                              onClick={() =>
                                setQuestions((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, correctIndex: oIdx } : item,
                                  ),
                                )
                              }
                              className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 cursor-pointer ${
                                isCorrect
                                  ? 'bg-emerald-600 border-emerald-600 text-white'
                                  : 'border-slate-300 bg-white'
                              }`}
                            >
                              {isCorrect && <Check className="w-2.5 h-2.5" />}
                            </button>
                            <input
                              type="text"
                              value={opt}
                              maxLength={BLUEPRINT_LIMITS.OPTION_MAX}
                              onChange={(e) => {
                                const val = e.target.value;
                                setQuestions((prev) =>
                                  prev.map((item, i) => {
                                    if (i !== idx) return item;
                                    const nextOpts: [string, string, string, string] = [
                                      ...item.options,
                                    ];
                                    nextOpts[oIdx] = val;
                                    return { ...item, options: nextOpts };
                                  }),
                                );
                              }}
                              className="w-full bg-transparent focus:outline-none truncate"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveQuestion(idx)}
                    className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer shrink-0"
                    title="Remove question"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
          {editingId && (
            <button
              type="button"
              onClick={() => resetForm()}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
            >
              Cancel Edit
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1F6E82] rounded-lg hover:bg-[#175768] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Film className="w-4 h-4" />
            <span>
              {saving
                ? 'Saving Module...'
                : editingId
                  ? 'Save Module Changes'
                  : 'Publish Training Module'}
            </span>
          </button>
        </div>
      </form>

      {/* Published Video Library Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Published Video Library</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Each window follows its own independent order numbers: Before Onboarding first,
                then After Onboarding.
              </p>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search modules..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All Audiences' },
                  { id: 'operations', label: 'Operations' },
                  { id: 'sales', label: 'Sales' },
                  { id: 'both', label: 'Ops & Sales' },
                  { id: 'custom', label: 'Custom Audience' },
                  ...customAudiences.map((aud) => ({
                    id: `custom_audience:${aud.id}` as const,
                    label: aud.name,
                  })),
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSegmentFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    segmentFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All Stages' },
                  { id: 'pre_onboarding', label: 'Before Onboarding' },
                  { id: 'post_onboarding', label: 'After Onboarding' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStageFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    stageFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Video Name &amp; Extras</th>
                <th className="py-3 px-4">Onboarding Stage</th>
                <th className="py-3 px-4">Windows &amp; Per-Window Orders</th>
                <th className="py-3 px-4 text-right">Questions</th>
                <th className="py-3 px-4 text-right">Pass %</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredVideos.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                    No training videos match the current filter.
                  </td>
                </tr>
              ) : (
                filteredVideos.map((video) => {
                  const extras: string[] = [];
                  if (video.pdfResources.length > 0) {
                    extras.push(
                      `${video.pdfResources.length} PDF${video.pdfResources.length === 1 ? '' : 's'}`,
                    );
                  }
                  if (video.completionPopupText.trim().length > 0) {
                    extras.push('Completion Popup');
                  }
                  if (video.certificateTrigger === 'preliminary') {
                    extras.push('Issues Preliminary Certificate');
                  } else if (video.certificateTrigger === 'course_completion') {
                    extras.push('Issues Course Completion Certificate');
                  }

                  return (
                    <tr key={video.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{video.title}</p>
                        <p className="text-xs text-slate-500 font-mono truncate max-w-sm">
                          Drive ID: {video.driveFileId}
                          {extras.length > 0 ? ` · ${extras.join(' · ')}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-700 whitespace-nowrap">
                        {formatStageLabel(video.onboardingStage)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        <p className="font-mono tabular-nums">
                          {formatVideoAudiencesSummary(video, customAudiences)}
                        </p>
                        {video.customEmails.length > 0 && (
                          <p className="text-slate-400 truncate max-w-xs mt-0.5">
                            {video.customEmails.join(', ')}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {video.questions.length}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {video.passingScore}%
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleLoadEdit(video)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(video)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Order Clash Detection Popup Modal */}
      {clashModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !saving && setClashModal(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-lg w-full overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-amber-50/70">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Video Order Clash Detected
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    A video already exists at the selected order number in{' '}
                    <strong>{formatStageLabel(clashModal.payload.onboardingStage)}</strong>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setClashModal(null)}
                className="p-1 text-slate-400 hover:text-slate-900 cursor-pointer"
                aria-label="Close popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {clashModal.clashes.map((clash, idx) => (
                  <div
                    key={`${clash.track}-${clash.existingVideoId}-${idx}`}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900">{clash.trackLabel}</p>
                      <p className="text-slate-600 truncate mt-0.5">
                        Existing video: <strong>{clash.existingVideoTitle}</strong>
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-amber-800 whitespace-nowrap tabular-nums">
                      Order #{clash.orderNumber}
                    </span>
                  </div>
                ))}
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                Choose how to resolve this conflict. Shifting existing videos down moves the
                clashing video(s) and all subsequent videos in those window(s) down by{' '}
                <strong className="font-mono">+1</strong> so your new module takes the exact slot
                you chose.
              </p>

              <div className="flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void executeSave(clashModal.payload, clashModal.clashes)}
                  className="w-full py-2.5 px-4 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {saving
                    ? 'Shifting & Saving...'
                    : 'Shift Existing Videos Down (+1) & Save'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setClashModal(null)}
                    className="py-2 px-3 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    Change Order Numbers
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void executeSave(clashModal.payload)}
                    className="py-2 px-3 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg transition-colors cursor-pointer"
                  >
                    Keep Duplicate Order Anyway
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <CertificatePreviewModal
        isOpen={certPreviewOpen}
        initialType={
          certificateTrigger === 'course_completion' ? 'course_completion' : 'preliminary'
        }
        initialRole={includeOps && !includeSales ? 'operations' : 'sales'}
        initialCourseTitle={certificateCourseTitle}
        onClose={() => setCertPreviewOpen(false)}
      />
    </div>
  );
};
