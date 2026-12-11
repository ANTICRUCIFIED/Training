import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  Briefcase,
  CheckCircle2,
  Clock,
  DatabaseBackup,
  FileSignature,
  FileText,
  Film,
  Layers,
  LogOut,
  Menu,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { AnalyticsDashboard } from './components/AnalyticsDashboard';
import { BackupRecoveryManager } from './components/BackupRecoveryManager';
import { BrandMark } from './components/BrandMark';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirstLoginProfileGate } from './components/FirstLoginProfileGate';
import {
  LegalPage,
  PrivacyPolicyContent,
  TermsOfServiceContent,
} from './components/LegalPages';
import { LoginView } from './components/LoginView';
import { SalesContractForm } from './components/SalesContractForm';
import { SalesContractManager } from './components/SalesContractManager';
import { TeamAccessWindows } from './components/TeamAccessWindows';
import { TrainingTrackView } from './components/TrainingTrackView';
import { VideoUploadManager } from './components/VideoUploadManager';
import { auth, googleSignIn, logout } from './firebase';
import {
  LEGAL_POLICY_VERSION,
  ensureSalesAccessRequest,
  normalizeEmail,
  recordLegalAcceptance,
  recordLoginLog,
  resolveUserAccess,
  sortTrainingVideos,
  sortTrainingVideosForTrack,
  subscribeAccessRequests,
  subscribeAdminsList,
  subscribeAllAudiencePayments,
  subscribeAllCustomAudiences,
  subscribeAllProgress,
  subscribeAllSalesContracts,
  subscribeAllUserProfiles,
  subscribeBackupSnapshots,
  subscribeCustomAudiencesByIds,
  subscribeEngagementEvents,
  subscribeLoginLogs,
  subscribeMyAccessRequest,
  subscribeMyAudiencePayments,
  subscribeMySalesContract,
  subscribeMyTeamAccess,
  subscribePortalSettings,
  subscribeProctoringLogs,
  subscribeTeamAccessList,
  subscribeTrainingVideos,
  subscribeUserProgress,
  syncSignedInUserProfile,
  updateMySalesAccessRequest,
  videoBelongsToCustomAudience,
} from './services/firestoreService';
import {
  sendAdminAlertEmail,
  sendLearnerLifecycleEmail,
} from './services/mailNotificationService';
import type {
  AccessRequestRecord,
  AdminUserRecord,
  AudiencePaymentRecord,
  AuthAccessState,
  BackupSnapshotRecord,
  CustomAudienceRecord,
  EngagementEvent,
  LoginLogRecord,
  PortalSettingsRecord,
  ProctoringLogRecord,
  SalesContractRecord,
  TeamAccessRecord,
  TrainingVideo,
  UserProfileRecord,
  UserVideoProgress,
} from './types';
import {
  buildFullPortalBackupJson,
  cacheAutoBackupMetadata,
  pickLocalAutoBackupFile,
  writeBackupToLocalFile,
  type LocalFileHandle,
} from './utils/portalBackupExport';
import {
  computeSequentialVideoDeadlines,
  resolveLearnerClockAnchorMs,
} from './utils/trainingDeadlines';

type AppTab =
  | 'operations'
  | 'sales'
  | 'custom'
  | `custom_audience:${string}`
  | 'sales-contract'
  | 'admin-videos'
  | 'admin-access'
  | 'admin-contracts'
  | 'admin-analytics'
  | 'admin-backups';

const LS_READ_TERMS = 'racforge_read_terms_v1';
const LS_READ_PRIVACY = 'racforge_read_privacy_v1';
const LS_ACCEPTED_LEGAL = 'racforge_legal_accepted_version';

function readStorageFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

function readAcceptedVersion(): boolean {
  try {
    return window.localStorage.getItem(LS_ACCEPTED_LEGAL) === LEGAL_POLICY_VERSION;
  } catch {
    return false;
  }
}

function TrainingWorkspace() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [readTerms, setReadTerms] = useState<boolean>(() => readStorageFlag(LS_READ_TERMS));
  const [readPrivacy, setReadPrivacy] = useState<boolean>(() => readStorageFlag(LS_READ_PRIVACY));
  const [agreedOnHome, setAgreedOnHome] = useState<boolean>(() => readAcceptedVersion());
  const [previouslyAccepted, setPreviouslyAccepted] = useState<boolean>(() =>
    readAcceptedVersion(),
  );
  const [hasAcceptedLegalInDb, setHasAcceptedLegalInDb] = useState<boolean>(false);
  const [postLoginModalDoc, setPostLoginModalDoc] = useState<'terms' | 'privacy' | null>(null);
  const [savingAcceptance, setSavingAcceptance] = useState<boolean>(false);

  const [access, setAccess] = useState<AuthAccessState | null>(null);
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('operations');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/',
  );

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateTo = useCallback((path: '/' | '/privacy' | '/terms') => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
      setCurrentPath(path);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const handleMarkRead = useCallback((docType: 'terms' | 'privacy') => {
    try {
      if (docType === 'terms') {
        window.localStorage.setItem(LS_READ_TERMS, 'true');
        setReadTerms(true);
      } else {
        window.localStorage.setItem(LS_READ_PRIVACY, 'true');
        setReadPrivacy(true);
      }
    } catch {
      if (docType === 'terms') setReadTerms(true);
      else setReadPrivacy(true);
    }
  }, []);

  // Shared Firestore state
  const [videos, setVideos] = useState<TrainingVideo[]>([]);
  const [userProgress, setUserProgress] = useState<Record<string, UserVideoProgress>>({});
  const [teamAccessList, setTeamAccessList] = useState<TeamAccessRecord[]>([]);
  const [adminsList, setAdminsList] = useState<AdminUserRecord[]>([]);
  const [accessRequests, setAccessRequests] = useState<AccessRequestRecord[]>([]);
  const [allProgress, setAllProgress] = useState<UserVideoProgress[]>([]);
  const [engagementEvents, setEngagementEvents] = useState<EngagementEvent[]>([]);
  const [loginLogs, setLoginLogs] = useState<LoginLogRecord[]>([]);
  const [mySalesContract, setMySalesContract] = useState<SalesContractRecord | null>(null);
  const [allSalesContracts, setAllSalesContracts] = useState<SalesContractRecord[]>([]);
  const [myUserProfile, setMyUserProfile] = useState<UserProfileRecord | null>(null);
  const [hasCompletedOnboardingProfile, setHasCompletedOnboardingProfile] =
    useState<boolean>(false);
  const [allUserProfiles, setAllUserProfiles] = useState<UserProfileRecord[]>([]);
  const [backupSnapshots, setBackupSnapshots] = useState<BackupSnapshotRecord[]>([]);
  const [proctoringLogs, setProctoringLogs] = useState<ProctoringLogRecord[]>([]);
  const [customAudiences, setCustomAudiences] = useState<CustomAudienceRecord[]>([]);
  const [myAudiencePayments, setMyAudiencePayments] = useState<
    Record<string, AudiencePaymentRecord>
  >({});
  const [allAudiencePayments, setAllAudiencePayments] = useState<AudiencePaymentRecord[]>([]);
  const [portalSettings, setPortalSettings] = useState<PortalSettingsRecord>({
    gbpGuideVideoUrl: '',
    updatedBy: '',
    updatedAt: null,
  });

  // Optional live local disk mirror (auto-updates automatically whenever any Firestore data changes)
  const localBackupHandleRef = useRef<LocalFileHandle | null>(null);
  const [localBackupFileName, setLocalBackupFileName] = useState<string | null>(null);
  const [lastLocalSyncAt, setLastLocalSyncAt] = useState<Date | null>(null);
  const [localSyncCount, setLocalSyncCount] = useState<number>(0);
  const [localSyncError, setLocalSyncError] = useState<string | null>(null);

  // Unlisted Sales BDM applicant request state & learner access metadata (for 24h deadlines)
  const [myTeamAccess, setMyTeamAccess] = useState<TeamAccessRecord | null>(null);
  const [myAccessRequest, setMyAccessRequest] = useState<AccessRequestRecord | null>(null);
  const [deadlineClockMs, setDeadlineClockMs] = useState<number>(() => Date.now());
  const [applicantName, setApplicantName] = useState('');
  const [applicantNote, setApplicantNote] = useState('');
  const [savingApplicantInfo, setSavingApplicantInfo] = useState(false);
  const [applicantFeedback, setApplicantFeedback] = useState<string | null>(null);

  const loadAccess = useCallback(
    async (currentUser: User, recordAcceptanceNow: boolean) => {
      setAccessLoading(true);
      setAccessError(null);
      try {
        const {
          hasAcceptedLegal,
          hasCompletedOnboardingProfile: completedProfile,
          profile,
        } = await syncSignedInUserProfile(currentUser, recordAcceptanceNow);
        setHasAcceptedLegalInDb(hasAcceptedLegal);
        setHasCompletedOnboardingProfile(completedProfile);
        setMyUserProfile(profile);
        if (hasAcceptedLegal) {
          try {
            window.localStorage.setItem(LS_ACCEPTED_LEGAL, LEGAL_POLICY_VERSION);
            window.localStorage.setItem(LS_READ_TERMS, 'true');
            window.localStorage.setItem(LS_READ_PRIVACY, 'true');
          } catch {
            // ignore storage errors
          }
          setPreviouslyAccepted(true);
        }
        const resolved = await resolveUserAccess(currentUser);
        setAccess(resolved);

        const userHasAccess =
          resolved.isAdmin ||
          resolved.operationsAccess ||
          resolved.salesAccess ||
          resolved.customAccess ||
          (resolved.customAudienceIds?.length ?? 0) > 0 ||
          resolved.hasDirectCustomVideos ||
          resolved.hasSalesContractInvite;

        let reqRecord: AccessRequestRecord | null = null;
        if (!userHasAccess) {
          try {
            reqRecord = await ensureSalesAccessRequest(currentUser);
            setMyAccessRequest(reqRecord);
            setApplicantName(reqRecord?.displayName || currentUser.displayName || '');
            setApplicantNote(reqRecord?.note || '');
            if (reqRecord && reqRecord.status === 'pending') {
              void sendLearnerLifecycleEmail({
                eventType: 'signup_request_received',
                learnerName: reqRecord.displayName || currentUser.displayName || '',
                dedupeKey: `signup_received_${currentUser.uid}`,
              });
              void sendAdminAlertEmail({
                eventType: 'signup_request_submitted',
                learnerName: reqRecord.displayName || currentUser.displayName || '',
                note: reqRecord.note || '',
                dedupeKey: `admin_signup_${currentUser.uid}`,
              });
            }
          } catch (reqErr) {
            console.error('Failed to initiate Sales access request:', reqErr);
            setApplicantName(currentUser.displayName || '');
          }
        }

        // Log sign-in once per browser session state (pending vs granted) for this user
        const sessionKey = `racforge_login_logged_${currentUser.uid}_${
          userHasAccess ? 'granted' : 'pending'
        }`;
        let alreadyLogged = false;
        try {
          alreadyLogged = window.sessionStorage.getItem(sessionKey) === 'true';
        } catch {
          alreadyLogged = false;
        }
        if (!alreadyLogged) {
          try {
            window.sessionStorage.setItem(sessionKey, 'true');
          } catch {
            // ignore
          }
          recordLoginLog(currentUser, resolved, reqRecord?.status ?? null).catch((logErr) => {
            console.warn('Login log write skipped:', logErr);
          });
        }
      } catch (err) {
        console.error('Failed to verify team permissions:', err);
        setAccessError(
          err instanceof Error
            ? err.message
            : 'Unable to verify your permissions right now. Please try again.',
        );
      } finally {
        setAccessLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (currentUser) {
        const clientAgreed = readAcceptedVersion() || (readTerms && readPrivacy && agreedOnHome);
        void loadAccess(currentUser, clientAgreed);
      } else {
        setAccess(null);
        setHasAcceptedLegalInDb(false);
        setMyTeamAccess(null);
        setMyAccessRequest(null);
        setVideos([]);
        setUserProgress({});
        setTeamAccessList([]);
        setAdminsList([]);
        setAccessRequests([]);
        setAllProgress([]);
        setEngagementEvents([]);
        setLoginLogs([]);
        setMySalesContract(null);
        setAllSalesContracts([]);
        setMyUserProfile(null);
        setHasCompletedOnboardingProfile(false);
        setAllUserProfiles([]);
        setBackupSnapshots([]);
        setProctoringLogs([]);
        setCustomAudiences([]);
        setMyAudiencePayments({});
        setAllAudiencePayments([]);
        localBackupHandleRef.current = null;
        setLocalBackupFileName(null);
        setLastLocalSyncAt(null);
        setLocalSyncCount(0);
        setLocalSyncError(null);
      }
    });
    return () => unsub();
  }, [loadAccess, readTerms, readPrivacy, agreedOnHome]);

  // Real-time listeners for waiting Sales BDM applicants so admin approval or contract invite unlocks them instantly
  useEffect(() => {
    if (!user || !user.email || !access || !hasAcceptedLegalInDb) return;
    const hasAccess =
      access.isAdmin ||
      access.operationsAccess ||
      access.salesAccess ||
      access.customAccess ||
      (access.customAudienceIds?.length ?? 0) > 0 ||
      access.hasDirectCustomVideos ||
      access.hasSalesContractInvite;
    if (hasAccess) return;

    const unsubReq = subscribeMyAccessRequest(user.email, (req) => {
      setMyAccessRequest(req);
      if (req) {
        setApplicantName((prev) => prev || req.displayName || user.displayName || '');
        setApplicantNote((prev) => prev || req.note || '');
      }
    });

    const unsubMyAccess = subscribeMyTeamAccess(user.email, (teamRec) => {
      if (
        teamRec &&
        (teamRec.salesAccess ||
          teamRec.operationsAccess ||
          teamRec.customAccess ||
          (teamRec.customAudienceIds?.length ?? 0) > 0)
      ) {
        void loadAccess(user, true);
      }
    });

    const unsubContractInvite = subscribeMySalesContract(user.email, (contractRec) => {
      if (contractRec) {
        void loadAccess(user, true);
      }
    });

    return () => {
      unsubReq();
      unsubMyAccess();
      unsubContractInvite();
    };
  }, [user, access, hasAcceptedLegalInDb, loadAccess]);

  // Attach Firestore listeners only when auth, legal acceptance, and access are resolved
  useEffect(() => {
    if (!user || !access || !hasAcceptedLegalInDb) return;
    if (
      !access.isAdmin &&
      !access.operationsAccess &&
      !access.salesAccess &&
      !access.customAccess &&
      (access.customAudienceIds?.length ?? 0) === 0 &&
      !access.hasDirectCustomVideos &&
      !access.hasSalesContractInvite
    ) {
      return;
    }

    const unsubVideos = subscribeTrainingVideos(access, user.email ?? '', setVideos);
    const unsubProgress = subscribeUserProgress(user.uid, setUserProgress);
    const unsubPortalSettings = subscribePortalSettings(setPortalSettings);
    const unsubMyPayments = subscribeMyAudiencePayments(user.uid, setMyAudiencePayments);

    let unsubMyContract = () => {};
    let unsubMyTeamAccess = () => {};
    let unsubMyAccessReq = () => {};
    let unsubCustomAudiences = () => {};
    let unsubAllPayments = () => {};
    let unsubTeam = () => {};
    let unsubAdmins = () => {};
    let unsubRequests = () => {};
    let unsubAllProgress = () => {};
    let unsubEvents = () => {};
    let unsubLogins = () => {};
    let unsubAllContracts = () => {};
    let unsubUserProfiles = () => {};
    let unsubBackups = () => {};
    let unsubProctoringLogs = () => {};

    if (!access.isAdmin && user.email) {
      unsubMyTeamAccess = subscribeMyTeamAccess(user.email, setMyTeamAccess);
      unsubMyAccessReq = subscribeMyAccessRequest(user.email, setMyAccessRequest);
    }

    if (access.salesAccess || access.hasSalesContractInvite) {
      unsubMyContract = subscribeMySalesContract(user.email ?? '', setMySalesContract);
    }

    if (access.isAdmin) {
      unsubCustomAudiences = subscribeAllCustomAudiences(setCustomAudiences);
      unsubAllPayments = subscribeAllAudiencePayments(setAllAudiencePayments);
      unsubTeam = subscribeTeamAccessList(setTeamAccessList);
      unsubAdmins = subscribeAdminsList(setAdminsList);
      unsubRequests = subscribeAccessRequests(setAccessRequests);
      unsubAllProgress = subscribeAllProgress(setAllProgress);
      unsubEvents = subscribeEngagementEvents(setEngagementEvents);
      unsubLogins = subscribeLoginLogs(setLoginLogs);
      unsubAllContracts = subscribeAllSalesContracts(setAllSalesContracts);
      unsubUserProfiles = subscribeAllUserProfiles(setAllUserProfiles);
      unsubBackups = subscribeBackupSnapshots(setBackupSnapshots);
      unsubProctoringLogs = subscribeProctoringLogs(setProctoringLogs);
    } else if ((access.customAudienceIds?.length ?? 0) > 0) {
      unsubCustomAudiences = subscribeCustomAudiencesByIds(
        access.customAudienceIds ?? [],
        setCustomAudiences,
      );
    } else {
      setCustomAudiences([]);
    }

    return () => {
      unsubVideos();
      unsubProgress();
      unsubPortalSettings();
      unsubMyPayments();
      unsubMyContract();
      unsubMyTeamAccess();
      unsubMyAccessReq();
      unsubCustomAudiences();
      unsubAllPayments();
      unsubTeam();
      unsubAdmins();
      unsubRequests();
      unsubAllProgress();
      unsubEvents();
      unsubLogins();
      unsubAllContracts();
      unsubUserProfiles();
      unsubBackups();
      unsubProctoringLogs();
    };
  }, [user, access, hasAcceptedLegalInDb]);

  // Keep admin 24-hour overdue defaulter flags fresh every minute
  useEffect(() => {
    if (!access?.isAdmin) return;
    const interval = window.setInterval(() => setDeadlineClockMs(Date.now()), 60000);
    return () => window.clearInterval(interval);
  }, [access?.isAdmin]);

  // Map of learners currently exceeding the 24-hour per-video completion SLA (for Admin views & sidebar)
  const overdueDefaultersByEmail = useMemo(() => {
    if (!access?.isAdmin) return {};
    const sortedVideos = sortTrainingVideos(videos);
    if (sortedVideos.length === 0) return {};

    const teamByEmail = new Map<string, TeamAccessRecord>();
    teamAccessList.forEach((m) => {
      const email = normalizeEmail(m.email);
      if (email) teamByEmail.set(email, m);
    });

    const profileByEmail = new Map<string, UserProfileRecord>();
    allUserProfiles.forEach((u) => {
      const email = normalizeEmail(u.email);
      if (email) profileByEmail.set(email, u);
    });

    const reqByEmail = new Map<string, AccessRequestRecord>();
    accessRequests.forEach((r) => {
      const email = normalizeEmail(r.email);
      if (email) reqByEmail.set(email, r);
    });

    const contractByEmail = new Map<string, SalesContractRecord>();
    allSalesContracts.forEach((c) => {
      const email = normalizeEmail(c.email);
      if (email) contractByEmail.set(email, c);
    });

    const logsByEmail = new Map<string, LoginLogRecord[]>();
    loginLogs.forEach((log) => {
      const email = normalizeEmail(log.userEmail);
      if (!email) return;
      const list = logsByEmail.get(email) ?? [];
      list.push(log);
      logsByEmail.set(email, list);
    });

    const progressByKey = new Map<string, UserVideoProgress>();
    allProgress.forEach((p) => {
      const email = normalizeEmail(p.userEmail);
      if (!email) return;
      const key = `${email}::${p.videoId}`;
      const existing = progressByKey.get(key);
      if (
        !existing ||
        (p.passed && !existing.passed) ||
        p.bestScore > existing.bestScore ||
        (p.lastAccessedAt?.toMillis() ?? 0) > (existing.lastAccessedAt?.toMillis() ?? 0)
      ) {
        progressByKey.set(key, p);
      }
    });

    const emails = new Set<string>();
    teamAccessList.forEach((m) => {
      if (
        m.operationsAccess ||
        m.salesAccess ||
        m.customAccess ||
        (m.customAudienceIds?.length ?? 0) > 0
      ) {
        const email = normalizeEmail(m.email);
        if (email) emails.add(email);
      }
    });
    sortedVideos.forEach((v) => {
      v.customEmails.forEach((raw) => {
        const email = normalizeEmail(raw);
        if (email) emails.add(email);
      });
    });
    allProgress.forEach((p) => {
      const email = normalizeEmail(p.userEmail);
      if (email) emails.add(email);
    });

    const result: Record<string, { overdueCount: number; maxOverdueByMs: number }> = {};

    emails.forEach((email) => {
      const teamRec = teamByEmail.get(email) ?? null;
      const memberAudIds = teamRec?.customAudienceIds ?? [];
      const memberVideos = sortedVideos.filter((v) => {
        if (teamRec?.operationsAccess && v.audiences.includes('operations')) return true;
        if (teamRec?.salesAccess && v.audiences.includes('sales')) return true;
        if (teamRec?.customAccess && v.audiences.includes('custom')) return true;
        if (memberAudIds.some((audId) => videoBelongsToCustomAudience(v, audId))) return true;
        if (v.customEmails.length > 0 && v.customEmails.includes(email)) return true;
        return progressByKey.has(`${email}::${v.id}`);
      });

      if (memberVideos.length === 0) return;

      const progressByVideoId: Record<string, UserVideoProgress | undefined> = {};
      memberVideos.forEach((v) => {
        progressByVideoId[v.id] = progressByKey.get(`${email}::${v.id}`);
      });

      const anchorMs = resolveLearnerClockAnchorMs({
        teamAccess: teamRec,
        accessRequest: reqByEmail.get(email) ?? null,
        userProfile: profileByEmail.get(email) ?? null,
        loginLogs: logsByEmail.get(email) ?? [],
      });

      const enforceSalesContractGate = Boolean(teamRec?.salesAccess && !teamRec?.operationsAccess);
      const deadlines = computeSequentialVideoDeadlines({
        orderedVideos: memberVideos,
        progressByVideoId,
        anchorMs,
        nowMs: deadlineClockMs,
        enforceSalesContractGate,
        salesContract: contractByEmail.get(email) ?? null,
      });

      let overdueCount = 0;
      let maxOverdueByMs = 0;
      memberVideos.forEach((v) => {
        const dl = deadlines[v.id];
        if (dl?.isOverdue) {
          overdueCount += 1;
          if (dl.overdueByMs > maxOverdueByMs) {
            maxOverdueByMs = dl.overdueByMs;
          }
        }
      });

      if (overdueCount > 0) {
        result[email] = { overdueCount, maxOverdueByMs };
      }
    });

    return result;
  }, [
    access?.isAdmin,
    videos,
    teamAccessList,
    allUserProfiles,
    accessRequests,
    allSalesContracts,
    loginLogs,
    allProgress,
    deadlineClockMs,
  ]);

  const overdueDefaulterCount = Object.keys(overdueDefaultersByEmail).length;

  // Continuous zero-click local backup sync whenever ANY Learner or Admin collection changes
  useEffect(() => {
    if (!access?.isAdmin || !hasAcceptedLegalInDb) return;
    const backupPayload = {
      videos,
      users: allUserProfiles,
      teamAccess: teamAccessList,
      admins: adminsList,
      progress: allProgress,
      salesContracts: allSalesContracts,
      accessRequests,
      loginLogs,
      engagementEvents,
      backupSnapshots,
    };

    const timer = window.setTimeout(() => {
      cacheAutoBackupMetadata(backupPayload);
      const handle = localBackupHandleRef.current;
      if (!handle) return;
      const jsonContent = buildFullPortalBackupJson(backupPayload);
      writeBackupToLocalFile(handle, jsonContent)
        .then(() => {
          setLastLocalSyncAt(new Date());
          setLocalSyncCount((c) => c + 1);
          setLocalSyncError(null);
        })
        .catch((err) => {
          setLocalSyncError(
            err instanceof Error
              ? `Local file sync paused: ${err.message}`
              : 'Local file sync paused. Re-link your backup file to resume.',
          );
        });
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [
    access?.isAdmin,
    hasAcceptedLegalInDb,
    videos,
    allUserProfiles,
    teamAccessList,
    adminsList,
    allProgress,
    allSalesContracts,
    accessRequests,
    loginLogs,
    engagementEvents,
    backupSnapshots,
  ]);

  const handleLinkLocalBackupFile = useCallback(async () => {
    const handle = await pickLocalAutoBackupFile();
    const jsonContent = buildFullPortalBackupJson({
      videos,
      users: allUserProfiles,
      teamAccess: teamAccessList,
      admins: adminsList,
      progress: allProgress,
      salesContracts: allSalesContracts,
      accessRequests,
      loginLogs,
      engagementEvents,
      backupSnapshots,
    });
    await writeBackupToLocalFile(handle, jsonContent);
    localBackupHandleRef.current = handle;
    setLocalBackupFileName(handle.name);
    setLastLocalSyncAt(new Date());
    setLocalSyncCount(1);
    setLocalSyncError(null);
  }, [
    videos,
    allUserProfiles,
    teamAccessList,
    adminsList,
    allProgress,
    allSalesContracts,
    accessRequests,
    loginLogs,
    engagementEvents,
    backupSnapshots,
  ]);

  const handleDisconnectLocalBackupFile = useCallback(() => {
    localBackupHandleRef.current = null;
    setLocalBackupFileName(null);
    setLastLocalSyncAt(null);
    setLocalSyncCount(0);
    setLocalSyncError(null);
  }, []);

  // Available navigation tabs based on RBAC
  const navItems = useMemo(() => {
    if (!access) return [];
    const items: Array<{
      id: AppTab;
      label: string;
      section: 'Training Windows' | 'Admin Portal';
      icon: React.ComponentType<{ className?: string }>;
    }> = [];

    if (access.isAdmin || access.operationsAccess) {
      items.push({
        id: 'operations',
        label: 'Operations Window',
        section: 'Training Windows',
        icon: Wrench,
      });
    }
    if (access.isAdmin || access.salesAccess) {
      items.push({
        id: 'sales',
        label: 'Sales Window',
        section: 'Training Windows',
        icon: Briefcase,
      });
    }
    if (access.isAdmin || access.customAccess || access.hasDirectCustomVideos) {
      items.push({
        id: 'custom',
        label: 'Custom Audience',
        section: 'Training Windows',
        icon: UserPlus,
      });
    }
    const visibleCustomAudiences = access.isAdmin
      ? customAudiences
      : customAudiences.filter((aud) => (access.customAudienceIds ?? []).includes(aud.id));
    for (const aud of visibleCustomAudiences) {
      items.push({
        id: `custom_audience:${aud.id}`,
        label: aud.name,
        section: 'Training Windows',
        icon: Layers,
      });
    }
    if ((!access.isAdmin && access.salesAccess) || access.hasSalesContractInvite) {
      items.push({
        id: 'sales-contract',
        label: 'Sales Contract',
        section: 'Training Windows',
        icon: FileSignature,
      });
    }

    if (access.isAdmin) {
      items.push(
        {
          id: 'admin-videos',
          label: 'Upload & Videos',
          section: 'Admin Portal',
          icon: Film,
        },
        {
          id: 'admin-access',
          label: 'Team Access Windows',
          section: 'Admin Portal',
          icon: Users,
        },
        {
          id: 'admin-contracts',
          label: 'Sales Contracts',
          section: 'Admin Portal',
          icon: FileSignature,
        },
        {
          id: 'admin-analytics',
          label: 'Engagement Analytics',
          section: 'Admin Portal',
          icon: BarChart3,
        },
        {
          id: 'admin-backups',
          label: 'Auto Backups',
          section: 'Admin Portal',
          icon: DatabaseBackup,
        },
      );
    }

    return items;
  }, [access, customAudiences]);

  // Keep activeTab valid for user's resolved role
  useEffect(() => {
    if (!access || navItems.length === 0) return;
    if (navItems.some((i) => i.id === activeTab)) return;
    if (access.isAdmin) {
      setActiveTab('admin-videos');
    } else {
      setActiveTab(navItems[0].id);
    }
  }, [access, navItems, activeTab]);

  const handleGoogleSignIn = async () => {
    if (!previouslyAccepted && !(readTerms && readPrivacy && agreedOnHome)) {
      return;
    }
    setSigningIn(true);
    setAuthError(null);
    try {
      try {
        window.localStorage.setItem(LS_ACCEPTED_LEGAL, LEGAL_POLICY_VERSION);
      } catch {
        // ignore
      }
      setPreviouslyAccepted(true);
      await googleSignIn();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      const lower = rawMsg.toLowerCase();
      if (
        lower.includes('popup-blocked') ||
        lower.includes('disallowed_useragent') ||
        lower.includes('webview')
      ) {
        setAuthError(
          'Google Sign-In popup was blocked by your browser. If you opened this link from WhatsApp, Gmail, or another app, please open https://training.racforge.com directly in Chrome or Safari and try again.',
        );
      } else if (lower.includes('popup-closed-by-user')) {
        setAuthError('Sign-in window was closed before completing login. Please tap Sign in with Google again.');
      } else {
        setAuthError(rawMsg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleConfirmFirstTimeLegal = async () => {
    if (!user || !readTerms || !readPrivacy || !agreedOnHome) return;
    setSavingAcceptance(true);
    try {
      await recordLegalAcceptance(user);
      try {
        window.localStorage.setItem(LS_ACCEPTED_LEGAL, LEGAL_POLICY_VERSION);
      } catch {
        // ignore
      }
      setPreviouslyAccepted(true);
      setHasAcceptedLegalInDb(true);
    } finally {
      setSavingAcceptance(false);
    }
  };

  const handleSignOut = async () => {
    if (user) {
      try {
        window.sessionStorage.removeItem(`racforge_login_logged_${user.uid}_pending`);
        window.sessionStorage.removeItem(`racforge_login_logged_${user.uid}_granted`);
      } catch {
        // ignore
      }
    }
    await logout();
  };

  const handleSaveApplicantDetails = async (e: React.FormEvent, resubmit = false) => {
    e.preventDefault();
    if (!user) return;
    setSavingApplicantInfo(true);
    setApplicantFeedback(null);
    try {
      if (!myAccessRequest) {
        const created = await ensureSalesAccessRequest(user, applicantNote);
        setMyAccessRequest(created);
        if (created && created.status === 'pending') {
          void sendLearnerLifecycleEmail({
            eventType: 'signup_request_received',
            learnerName: applicantName || user.displayName || '',
            dedupeKey: `signup_received_${user.uid}`,
          });
          void sendAdminAlertEmail({
            eventType: 'signup_request_submitted',
            learnerName: applicantName || user.displayName || '',
            note: applicantNote || '',
            dedupeKey: `admin_signup_${user.uid}`,
          });
        }
      } else {
        await updateMySalesAccessRequest(user, applicantName, applicantNote, resubmit);
        if (resubmit) {
          void sendLearnerLifecycleEmail({
            eventType: 'signup_request_received',
            learnerName: applicantName || user.displayName || '',
          });
          void sendAdminAlertEmail({
            eventType: 'signup_request_submitted',
            learnerName: applicantName || user.displayName || '',
            note: applicantNote || 'Applicant updated and resubmitted request.',
          });
        }
      }
      setApplicantFeedback(
        resubmit
          ? 'Your Sales Team (BDM) access request has been resubmitted. Please check your email regularly for approval updates.'
          : 'Your details have been saved for the administrator. Please check your email regularly for approval updates.',
      );
    } catch (err) {
      setApplicantFeedback(
        err instanceof Error ? err.message : 'Unable to update your access request.',
      );
    } finally {
      setSavingApplicantInfo(false);
    }
  };

  const normalizedPath = currentPath.replace(/\/+$/, '') || '/';

  if (normalizedPath === '/privacy' || normalizedPath === '/privacy.html') {
    return <LegalPage page="privacy" onNavigate={navigateTo} />;
  }

  if (normalizedPath === '/terms' || normalizedPath === '/terms.html') {
    return <LegalPage page="terms" onNavigate={navigateTo} />;
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm text-slate-500">Initializing RAC Forge Training Portal...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginView
        onSignIn={() => void handleGoogleSignIn()}
        signingIn={signingIn}
        authError={authError}
        onNavigate={navigateTo}
        readTerms={readTerms}
        readPrivacy={readPrivacy}
        agreed={agreedOnHome}
        previouslyAccepted={previouslyAccepted}
        onMarkRead={handleMarkRead}
        onToggleAgreed={setAgreedOnHome}
      />
    );
  }

  if (accessError && !access) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between">
          <BrandMark />
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
            <ShieldAlert className="w-8 h-8 text-rose-600 mx-auto" />
            <h1 className="text-lg font-bold text-slate-900">Could Not Verify Access</h1>
            <p className="text-xs text-slate-600 leading-relaxed">{accessError}</p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() =>
                  void loadAccess(user, readAcceptedVersion() || (readTerms && readPrivacy && agreedOnHome))
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Sign out
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (accessLoading || !access) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm text-slate-500">Verifying team permissions...</div>
      </div>
    );
  }

  // First-time per-account Firestore legal acceptance gate (e.g. shared browser)
  if (!hasAcceptedLegalInDb) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between">
          <BrandMark />
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8 space-y-5">
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                First-Time Agreement Required
              </h1>
              <p className="text-sm font-bold text-slate-900 mt-2 leading-snug">
                Please read the Terms of Service and Privacy Policy and agree before accessing the
                portal for the first time ({user.email}).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  handleMarkRead('terms');
                  setPostLoginModalDoc('terms');
                }}
                className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border text-left cursor-pointer ${
                  readTerms
                    ? 'bg-emerald-50/70 border-emerald-300 text-slate-900'
                    : 'bg-slate-50 border-slate-200 text-slate-900 hover:border-blue-400'
                }`}
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold">
                  <FileText className="w-4 h-4" />
                  <span>Read Terms of Service</span>
                </span>
                <span className="text-xs font-medium">
                  {readTerms ? 'Read' : 'Required'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  handleMarkRead('privacy');
                  setPostLoginModalDoc('privacy');
                }}
                className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border text-left cursor-pointer ${
                  readPrivacy
                    ? 'bg-emerald-50/70 border-emerald-300 text-slate-900'
                    : 'bg-slate-50 border-slate-200 text-slate-900 hover:border-blue-400'
                }`}
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Read Privacy Policy</span>
                </span>
                <span className="text-xs font-medium">
                  {readPrivacy ? 'Read' : 'Required'}
                </span>
              </button>
            </div>

            <label
              className={`flex items-start gap-2.5 text-sm ${
                readTerms && readPrivacy ? 'cursor-pointer' : 'cursor-not-allowed opacity-70'
              }`}
            >
              <input
                type="checkbox"
                checked={agreedOnHome}
                disabled={!readTerms || !readPrivacy}
                onChange={(e) => setAgreedOnHome(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-blue-600 shrink-0"
              />
              <span className="font-semibold text-slate-900">
                I have read and agree to the Terms of Service and Privacy Policy.
              </span>
            </label>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                Decline &amp; Sign Out
              </button>
              <button
                type="button"
                disabled={!readTerms || !readPrivacy || !agreedOnHome || savingAcceptance}
                onClick={() => void handleConfirmFirstTimeLegal()}
                className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed cursor-pointer"
              >
                {savingAcceptance ? 'Saving...' : 'Agree & Continue'}
              </button>
            </div>
          </div>
        </main>

        {postLoginModalDoc && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">
                  {postLoginModalDoc === 'terms' ? 'Terms of Service' : 'Privacy Policy'}
                </span>
                <button
                  type="button"
                  onClick={() => setPostLoginModalDoc(null)}
                  className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-6 overflow-y-auto space-y-6">
                {postLoginModalDoc === 'terms' ? (
                  <TermsOfServiceContent />
                ) : (
                  <PrivacyPolicyContent />
                )}
              </div>
              <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end">
                <button
                  type="button"
                  onClick={() => setPostLoginModalDoc(null)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  I Have Read This Document
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  const hasAnyAccess =
    access.isAdmin ||
    access.operationsAccess ||
    access.salesAccess ||
    access.customAccess ||
    (access.customAudienceIds?.length ?? 0) > 0 ||
    access.hasDirectCustomVideos ||
    access.hasSalesContractInvite;

  if (!hasAnyAccess) {
    const isRejected = myAccessRequest?.status === 'rejected';
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between">
          <BrandMark />
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6">
            <div className="text-center">
              {isRejected ? (
                <ShieldAlert className="w-9 h-9 text-rose-600 mx-auto mb-3" />
              ) : (
                <Clock className="w-9 h-9 text-amber-600 mx-auto mb-3" />
              )}
              <h1 className="text-lg font-bold text-slate-900">
                {isRejected
                  ? 'Sales Team (BDM) Access Request Declined'
                  : 'Sales Team (BDM) Access Request Initiated'}
              </h1>
              <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                Signed in as <span className="font-semibold text-slate-900">{user.email}</span>.{' '}
                {isRejected
                  ? 'Your previous request for Sales Team training access was declined by an administrator.'
                  : 'Because your email is not yet on an active team list, a Sales Team (BDM) signup request has been automatically sent to the administrator for approval.'}
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Operations Team access is assigned directly by administrators only. A confirmation
                email has been sent from <span className="font-mono text-slate-700">admin@racforge.com</span>{' '}
                — please check your email regularly for approval updates, or leave this page open
                to unlock automatically.
              </p>
            </div>

            {myAccessRequest?.reviewNote && isRejected && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
                <span className="font-semibold">Administrator remark:</span>{' '}
                {myAccessRequest.reviewNote}
              </div>
            )}

            <form
              onSubmit={(e) => void handleSaveApplicantDetails(e, isRejected)}
              className="space-y-3 border-t border-slate-100 pt-5"
            >
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Full Name (for Admin Verification)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={applicantName}
                  onChange={(e) => setApplicantName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  BDM Details / Note (Optional — e.g. Phone, City/Territory, Reporting Manager)
                </label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={applicantNote}
                  onChange={(e) => setApplicantNote(e.target.value)}
                  placeholder="e.g. Sales BDM — Delhi NCR, Phone: +91-..., Reporting to ..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                />
              </div>

              {applicantFeedback && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{applicantFeedback}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="submit"
                  disabled={savingApplicantInfo}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {savingApplicantInfo
                    ? 'Saving...'
                    : isRejected
                      ? 'Resubmit Sales Request'
                      : 'Update Request Details'}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadAccess(user, true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Check Approval</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Switch Account
                  </button>
                </div>
              </div>
            </form>
          </div>
        </main>
      </div>
    );
  }

  const currentNav = navItems.find((i) => i.id === activeTab);
  const roleParts: string[] = [];
  if (access.isAdmin) {
    roleParts.push('Administrator');
  } else {
    if (access.operationsAccess) roleParts.push('Operations');
    if (access.salesAccess) roleParts.push('Sales');
    if (access.hasSalesContractInvite && !access.salesAccess) roleParts.push('Sales Contractor');
    if (access.customAccess || access.hasDirectCustomVideos) roleParts.push('Custom Audience');
    if (customAudiences.length > 0) {
      customAudiences.forEach((aud) => roleParts.push(aud.name));
    }
  }
  const roleSummary = roleParts.join(' · ') || 'Member';

  // First-login mandatory Legal Name, Phone, Country & Email onboarding gate
  // Runs once after admin approves access or immediately for pre-approved logins
  if (!access.isAdmin && !hasCompletedOnboardingProfile) {
    return (
      <FirstLoginProfileGate
        user={user}
        existingProfile={myUserProfile}
        roleSummary={roleSummary}
        onCompleted={(savedProfile) => {
          setMyUserProfile(savedProfile);
          setHasCompletedOnboardingProfile(true);
        }}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  const trainingNav = navItems.filter((i) => i.section === 'Training Windows');
  const adminNav = navItems.filter((i) => i.section === 'Admin Portal');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-white border-r border-slate-200 shrink-0">
        <div className="h-16 px-5 flex items-center border-b border-slate-200">
          <BrandMark size="sm" />
        </div>

        <nav className="flex-1 p-4 space-y-6 overflow-y-auto">
          {trainingNav.length > 0 && (
            <div>
              <p className="px-3 text-xs font-medium text-slate-400 mb-2">Training Windows</p>
              <div className="space-y-1">
                {trainingNav.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const needsContractAction =
                    item.id === 'sales-contract' &&
                    (mySalesContract?.status === 'invited' ||
                      mySalesContract?.status === 'changes_requested');
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {needsContractAction && (
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            active ? 'text-amber-300' : 'text-amber-700'
                          }`}
                        >
                          Sign
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {adminNav.length > 0 && (
            <div>
              <p className="px-3 text-xs font-medium text-slate-400 mb-2">Admin Portal</p>
              <div className="space-y-1">
                {adminNav.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const pendingCount =
                    item.id === 'admin-access'
                      ? accessRequests.filter((r) => r.status === 'pending').length
                      : item.id === 'admin-contracts'
                        ? allSalesContracts.filter((c) => c.status === 'submitted').length
                        : 0;
                  const defaulterBadgeCount =
                    item.id === 'admin-analytics' ? overdueDefaulterCount : 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2.5 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {pendingCount > 0 && (
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                            active ? 'text-amber-300' : 'text-amber-700'
                          }`}
                        >
                          {pendingCount}
                        </span>
                      )}
                      {defaulterBadgeCount > 0 && (
                        <span
                          title={`${defaulterBadgeCount} learner(s) overdue (>24h)`}
                          className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                            active ? 'text-rose-300' : 'text-rose-700'
                          }`}
                        >
                          {defaulterBadgeCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2.5">
          <div>
            <p className="text-xs font-medium text-slate-900 truncate">
              {user.displayName || user.email}
            </p>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {user.email} · {roleSummary}
            </p>
          </div>
          <div className="flex items-center gap-3 pt-1 text-xs text-slate-500">
            <a
              href="/privacy"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/privacy');
              }}
              className="hover:text-[#0D2C45] underline"
            >
              Privacy Policy
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/terms"
              onClick={(e) => {
                e.preventDefault();
                navigateTo('/terms');
              }}
              className="hover:text-[#0D2C45] underline"
            >
              Terms
            </a>
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 shrink-0">
              <BrandMark size="sm" />
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-6 overflow-y-auto">
              {trainingNav.length > 0 && (
                <div>
                  <p className="px-3 text-xs font-medium text-slate-400 mb-2">Training Windows</p>
                  <div className="space-y-1">
                    {trainingNav.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      const needsContractAction =
                        item.id === 'sales-contract' &&
                        (mySalesContract?.status === 'invited' ||
                          mySalesContract?.status === 'changes_requested');
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setActiveTab(item.id);
                            setMobileNavOpen(false);
                          }}
                          className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                            active
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {needsContractAction && (
                            <span
                              className={`text-xs font-semibold shrink-0 ${
                                active ? 'text-amber-300' : 'text-amber-700'
                              }`}
                            >
                              Sign
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {adminNav.length > 0 && (
                <div>
                  <p className="px-3 text-xs font-medium text-slate-400 mb-2">Admin Portal</p>
                  <div className="space-y-1">
                    {adminNav.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      const pendingCount =
                        item.id === 'admin-access'
                          ? accessRequests.filter((r) => r.status === 'pending').length
                          : item.id === 'admin-contracts'
                            ? allSalesContracts.filter((c) => c.status === 'submitted').length
                            : 0;
                      const defaulterBadgeCount =
                        item.id === 'admin-analytics' ? overdueDefaulterCount : 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            setActiveTab(item.id);
                            setMobileNavOpen(false);
                          }}
                          className={`w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                            active
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {pendingCount > 0 && (
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                                active ? 'text-amber-300' : 'text-amber-700'
                              }`}
                            >
                              {pendingCount}
                            </span>
                          )}
                          {defaulterBadgeCount > 0 && (
                            <span
                              className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                                active ? 'text-rose-300' : 'text-rose-700'
                              }`}
                            >
                              {defaulterBadgeCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </nav>

            <div className="p-4 border-t border-slate-200 space-y-2.5 shrink-0 bg-slate-50/70">
              <div>
                <p className="text-xs font-medium text-slate-900 truncate">
                  {user.displayName || user.email}
                </p>
                <p className="text-xs text-slate-500 truncate mt-0.5">
                  {user.email} · {roleSummary}
                </p>
              </div>
              <div className="flex items-center gap-3 pt-1 text-xs text-slate-500">
                <a
                  href="/privacy"
                  onClick={(e) => {
                    e.preventDefault();
                    setMobileNavOpen(false);
                    navigateTo('/privacy');
                  }}
                  className="hover:text-[#0D2C45] underline"
                >
                  Privacy Policy
                </a>
                <span aria-hidden="true">·</span>
                <a
                  href="/terms"
                  onClick={(e) => {
                    e.preventDefault();
                    setMobileNavOpen(false);
                    navigateTo('/terms');
                  }}
                  className="hover:text-[#0D2C45] underline"
                >
                  Terms
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 h-16 px-4 sm:px-6 flex items-center justify-between gap-3 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center -ml-2 text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="hidden sm:inline">{currentNav?.section ?? 'Workspace'}</span>
              <span className="hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-slate-900 truncate">
                {currentNav?.label ?? 'Training'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-4 shrink-0">
            <span className="hidden md:inline text-xs text-slate-500 whitespace-nowrap">
              {roleSummary}
            </span>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="min-h-[44px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'operations' && (
            <TrainingTrackView
              track="operations"
              videos={videos}
              progressMap={userProgress}
              user={user}
              isAdmin={access.isAdmin}
              teamAccessRecord={myTeamAccess}
              accessRequestRecord={myAccessRequest}
              userProfile={myUserProfile}
              customAudiences={customAudiences}
              portalSettings={portalSettings}
            />
          )}

          {activeTab === 'sales' && (
            <TrainingTrackView
              track="sales"
              videos={videos}
              progressMap={userProgress}
              user={user}
              isAdmin={access.isAdmin}
              salesContractStatus={mySalesContract?.status ?? 'none'}
              salesContract={mySalesContract}
              teamAccessRecord={myTeamAccess}
              accessRequestRecord={myAccessRequest}
              userProfile={myUserProfile}
              customAudiences={customAudiences}
              portalSettings={portalSettings}
              onOpenSalesContract={() =>
                setActiveTab(
                  access.isAdmin && !access.hasSalesContractInvite
                    ? 'admin-contracts'
                    : 'sales-contract',
                )
              }
            />
          )}

          {activeTab === 'custom' && (
            <TrainingTrackView
              track="custom"
              videos={videos}
              progressMap={userProgress}
              user={user}
              isAdmin={access.isAdmin}
              teamAccessRecord={myTeamAccess}
              accessRequestRecord={myAccessRequest}
              userProfile={myUserProfile}
              customAudiences={customAudiences}
              portalSettings={portalSettings}
            />
          )}

          {activeTab.startsWith('custom_audience:') && (() => {
            const targetAudId = activeTab.slice('custom_audience:'.length);
            const activeAud = customAudiences.find((a) => a.id === targetAudId) ?? null;
            if (!activeAud) return null;
            return (
              <TrainingTrackView
                key={activeAud.id}
                track="custom"
                activeCustomAudience={activeAud}
                customAudiences={customAudiences}
                audiencePayment={myAudiencePayments[activeAud.id] ?? null}
                portalSettings={portalSettings}
                videos={videos}
                progressMap={userProgress}
                user={user}
                isAdmin={access.isAdmin}
                teamAccessRecord={myTeamAccess}
                accessRequestRecord={myAccessRequest}
                userProfile={myUserProfile}
              />
            );
          })()}

          {activeTab === 'sales-contract' && (
            <SalesContractForm
              user={user}
              contract={mySalesContract}
              userProfile={myUserProfile}
              salesPostOnboardingVideos={sortTrainingVideosForTrack(
                videos.filter(
                  (v) =>
                    v.audiences.includes('sales') &&
                    v.onboardingStage === 'post_onboarding' &&
                    !userProgress[v.id]?.passed,
                ),
                'sales',
              )}
              onGoToSalesTrack={access.salesAccess ? () => setActiveTab('sales') : undefined}
            />
          )}

          {activeTab === 'admin-videos' && access.isAdmin && (
            <VideoUploadManager
              videos={videos}
              teamAccessList={teamAccessList}
              salesContracts={allSalesContracts}
              customAudiences={customAudiences}
              adminUid={user.uid}
            />
          )}

          {activeTab === 'admin-access' && access.isAdmin && (
            <TeamAccessWindows
              videos={videos}
              teamAccessList={teamAccessList}
              adminsList={adminsList}
              accessRequests={accessRequests}
              adminUid={user.uid}
              adminEmail={user.email ?? ''}
              customAudiences={customAudiences}
              allAudiencePayments={allAudiencePayments}
              portalSettings={portalSettings}
              allUserProfiles={allUserProfiles}
              overdueDefaultersByEmail={overdueDefaultersByEmail}
            />
          )}

          {activeTab === 'admin-contracts' && access.isAdmin && (
            <SalesContractManager
              contracts={allSalesContracts}
              userProfiles={allUserProfiles}
              teamAccessList={teamAccessList}
              adminsList={adminsList}
              customAudiences={customAudiences}
              adminEmail={user.email ?? ''}
              adminUid={user.uid}
              isBootstrapAdmin={access.isBootstrapAdmin}
            />
          )}

          {activeTab === 'admin-analytics' && access.isAdmin && (
            <AnalyticsDashboard
              videos={videos}
              allProgress={allProgress}
              engagementEvents={engagementEvents}
              loginLogs={loginLogs}
              proctoringLogs={proctoringLogs}
              teamAccessList={teamAccessList}
              userProfiles={allUserProfiles}
              accessRequests={accessRequests}
              salesContracts={allSalesContracts}
              customAudiences={customAudiences}
              allAudiencePayments={allAudiencePayments}
            />
          )}

          {activeTab === 'admin-backups' && access.isAdmin && (
            <BackupRecoveryManager
              backupSnapshots={backupSnapshots}
              videos={videos}
              users={allUserProfiles}
              teamAccessList={teamAccessList}
              adminsList={adminsList}
              allProgress={allProgress}
              salesContracts={allSalesContracts}
              accessRequests={accessRequests}
              loginLogs={loginLogs}
              engagementEvents={engagementEvents}
              adminUid={user.uid}
              localFileName={localBackupFileName}
              lastLocalSyncAt={lastLocalSyncAt}
              localSyncCount={localSyncCount}
              localSyncError={localSyncError}
              onLinkLocalFile={handleLinkLocalBackupFile}
              onDisconnectLocalFile={handleDisconnectLocalBackupFile}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <TrainingWorkspace />
    </ErrorBoundary>
  );
}
