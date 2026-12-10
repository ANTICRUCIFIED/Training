import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Eye,
  FileSignature,
  FileSpreadsheet,
  FileText,
  KeyRound,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  approveSalesContract,
  deleteSalesContract,
  normalizeEmail,
  requestSalesContractChanges,
  shareSalesContracts,
  syncAllCrmGateStatuses,
} from '../services/firestoreService';
import {
  pushCrmPortalSyncEvent,
  sendSalesContractApprovedEmail,
  sendSalesContractChangesRequestedEmail,
  sendSalesContractInvitedEmail,
} from '../services/mailNotificationService';
import {
  BLUEPRINT_LIMITS,
  type AdminUserRecord,
  type ContractCountryType,
  type SalesContractRecord,
  type SalesContractStatus,
  type TeamAccessRecord,
  type UserProfileRecord,
} from '../types';
import {
  DATE_FILTER_OPTIONS,
  contractMatchesDateFilter,
  exportContractsToExcel,
  type ContractDateFilterMode,
  type ContractDateFilterState,
} from '../utils/contractExcelExport';
import {
  buildSignedContractPdfBlobUrl,
  createSampleSalesContract,
  downloadSignedContractPdf,
} from '../utils/contractPdf';
import {
  buildCrmIntegrationPrompt,
  getContractClausesForCountry,
} from '../utils/contractTerms';
import {
  ATUL_SIGNATURE_PATH,
  AUTHORIZED_SIGNATORY_NAME,
  AUTHORIZED_SIGNATORY_TITLE,
  COMPANY_LEGAL_NAME,
  RAC_FORGE_STAMP_PATH,
} from '../utils/officialAssets';

interface SalesContractManagerProps {
  contracts: SalesContractRecord[];
  userProfiles: UserProfileRecord[];
  teamAccessList: TeamAccessRecord[];
  adminsList: AdminUserRecord[];
  adminEmail: string;
  adminUid: string;
  isBootstrapAdmin: boolean;
}

type StatusFilter = 'all' | SalesContractStatus;

function formatDate(ts: SalesContractRecord['submittedAt']): string {
  if (!ts) return '—';
  try {
    return ts.toDate().toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function statusLabel(status: SalesContractStatus): string {
  switch (status) {
    case 'invited':
      return 'Invited (Not Signed)';
    case 'submitted':
      return 'Pending Admin Review';
    case 'approved':
      return 'Approved & Executed';
    case 'changes_requested':
      return 'Changes Requested';
  }
}

function statusColorClass(status: SalesContractStatus): string {
  switch (status) {
    case 'approved':
      return 'text-emerald-700 font-semibold';
    case 'submitted':
      return 'text-amber-700 font-semibold';
    case 'changes_requested':
      return 'text-rose-700 font-semibold';
    case 'invited':
      return 'text-slate-600 font-medium';
  }
}

export const SalesContractManager: React.FC<SalesContractManagerProps> = ({
  contracts,
  userProfiles,
  teamAccessList,
  adminsList,
  adminEmail,
  adminUid,
  isBootstrapAdmin,
}) => {
  // Share Contract panel state
  const [selectedListEmails, setSelectedListEmails] = useState<string[]>([]);
  const [customEmailsInput, setCustomEmailsInput] = useState('');
  const [listSearch, setListSearch] = useState('');
  const [trainingDeadline, setTrainingDeadline] = useState('');
  const [invitedNote, setInvitedNote] = useState('');
  const [alsoGrantSalesAccess, setAlsoGrantSalesAccess] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // CRM Gate sync & prompt state
  const [showCrmGuide, setShowCrmGuide] = useState(false);
  const [syncingGate, setSyncingGate] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'link' | 'prompt' | null>(null);

  // Contracts table, Date Filter & Review modal state
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [tableSearch, setTableSearch] = useState('');
  const [dateFilter, setDateFilter] = useState<ContractDateFilterState>({
    mode: 'all',
    beforeDate: '',
    fromDate: '',
    toDate: '',
  });
  const [reviewContract, setReviewContract] = useState<SalesContractRecord | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [processingReview, setProcessingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Sample Signed PDF preview modal state
  const [samplePreviewOpen, setSamplePreviewOpen] = useState(false);
  const [sampleCountryType, setSampleCountryType] = useState<ContractCountryType>('india');
  const [samplePdfUrl, setSamplePdfUrl] = useState<string | null>(null);
  const [loadingSamplePdf, setLoadingSamplePdf] = useState(false);

  useEffect(() => {
    if (!samplePreviewOpen) {
      setSamplePdfUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setLoadingSamplePdf(true);

    const sampleRecord = createSampleSalesContract(sampleCountryType);
    buildSignedContractPdfBlobUrl(sampleRecord, { isSample: true })
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setSamplePdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      })
      .finally(() => {
        if (!cancelled) setLoadingSamplePdf(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [samplePreviewOpen, sampleCountryType]);

  // Only Sales Team members in the list (Operations team is excluded per policy)
  const salesMembers = useMemo(
    () => teamAccessList.filter((m) => m.salesAccess),
    [teamAccessList],
  );

  const filteredSalesMembers = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    if (!q) return salesMembers;
    return salesMembers.filter(
      (m) =>
        m.email.toLowerCase().includes(q) ||
        (m.displayName ?? '').toLowerCase().includes(q),
    );
  }, [salesMembers, listSearch]);

  const contractByEmail = useMemo(() => {
    const map = new Map<string, SalesContractRecord>();
    contracts.forEach((c) => map.set(normalizeEmail(c.email), c));
    return map;
  }, [contracts]);

  const operationsOrAdminEmails = useMemo(() => {
    const set = new Set<string>(['sankhyayan@gmail.com', 'racforge@gmail.com']);
    adminsList.forEach((a) => set.add(normalizeEmail(a.email)));
    teamAccessList.forEach((m) => {
      if (m.operationsAccess) set.add(normalizeEmail(m.email));
    });
    return set;
  }, [adminsList, teamAccessList]);

  const profileByEmail = useMemo(() => {
    const map = new Map<string, UserProfileRecord>();
    userProfiles.forEach((p) => {
      if (p.email) map.set(normalizeEmail(p.email), p);
    });
    return map;
  }, [userProfiles]);

  const counts = useMemo(
    () => ({
      all: contracts.length,
      submitted: contracts.filter((c) => c.status === 'submitted').length,
      approved: contracts.filter((c) => c.status === 'approved').length,
      invited: contracts.filter((c) => c.status === 'invited').length,
      changes_requested: contracts.filter((c) => c.status === 'changes_requested').length,
    }),
    [contracts],
  );

  const selectedDateOption = useMemo(
    () => DATE_FILTER_OPTIONS.find((o) => o.value === dateFilter.mode) ?? DATE_FILTER_OPTIONS[0],
    [dateFilter.mode],
  );

  const hasActiveDateFilter =
    dateFilter.mode !== 'all' &&
    Boolean(
      selectedDateOption.kind === 'before'
        ? dateFilter.beforeDate
        : dateFilter.fromDate || dateFilter.toDate,
    );

  const filteredContracts = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return contracts.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!contractMatchesDateFilter(c, dateFilter)) return false;
      if (q) {
        const prof = profileByEmail.get(normalizeEmail(c.email));
        const haystack = [
          c.email,
          c.fullName,
          c.phone,
          c.nationalIdNumber,
          c.contractRefNo,
          c.countryName,
          prof?.legalName ?? '',
          prof?.phone ?? '',
          prof?.nationalIdNumber ?? '',
          prof?.country ?? '',
          prof?.contactEmail ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [contracts, statusFilter, tableSearch, dateFilter, profileByEmail]);

  const handleExportExcel = () => {
    exportContractsToExcel({
      contracts: filteredContracts,
      userProfiles,
      teamAccessList,
      dateFilter,
      statusFilterLabel: statusFilter === 'all' ? 'All Statuses' : statusLabel(statusFilter),
    });
  };

  const allFilteredSelected =
    filteredSalesMembers.length > 0 &&
    filteredSalesMembers.every((m) => selectedListEmails.includes(m.email));

  const handleToggleSelectAll = () => {
    if (allFilteredSelected) {
      const visibleSet = new Set(filteredSalesMembers.map((m) => m.email));
      setSelectedListEmails((prev) => prev.filter((e) => !visibleSet.has(e)));
    } else {
      const merged = new Set(selectedListEmails);
      filteredSalesMembers.forEach((m) => merged.add(m.email));
      setSelectedListEmails(Array.from(merged));
    }
  };

  const handleToggleOneMember = (email: string) => {
    setSelectedListEmails((prev) =>
      prev.includes(email) ? prev.filter((e) => e !== email) : [...prev, email],
    );
  };

  const handleShareContracts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBootstrapAdmin) return;
    setShareFeedback(null);

    const typedTokens = customEmailsInput
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const combined = Array.from(new Set([...selectedListEmails, ...typedTokens]));
    if (combined.length === 0) {
      setShareFeedback({
        type: 'error',
        text: 'Select at least one Sales Team member or enter an email address to share the contract form.',
      });
      return;
    }

    setSharing(true);
    try {
      const res = await shareSalesContracts(combined, adminEmail, adminUid, {
        invitedNote,
        trainingDeadline,
        alsoGrantSalesAccess,
      });

      const invitedRecipients = Array.from(new Set([...res.sent, ...res.updated]));
      let mailSentCount = 0;
      let firstMailError = '';
      if (invitedRecipients.length > 0) {
        const mailResults = await Promise.allSettled(
          invitedRecipients.map((recipientEmail) => {
            const existing = contractByEmail.get(normalizeEmail(recipientEmail));
            const prof = profileByEmail.get(normalizeEmail(recipientEmail));
            return sendSalesContractInvitedEmail({
              toEmail: recipientEmail,
              toName: existing?.fullName || prof?.legalName,
              contractRefNo: existing?.contractRefNo || 'RACF-SA-PENDING',
              trainingDeadline:
                trainingDeadline.trim() || existing?.trainingDeadline || undefined,
              invitedNote: invitedNote.trim() || existing?.invitedNote || undefined,
            });
          }),
        );
        for (const r of mailResults) {
          if (r.status === 'fulfilled' && r.value.ok) {
            mailSentCount += 1;
          } else if (!firstMailError) {
            firstMailError =
              r.status === 'fulfilled'
                ? r.value.error || 'Mail relay unavailable'
                : r.reason instanceof Error
                  ? r.reason.message
                  : 'Mail dispatch failed';
          }
        }

        void Promise.allSettled(
          invitedRecipients.map((recipientEmail) => {
            const existing = contractByEmail.get(normalizeEmail(recipientEmail));
            const prof = profileByEmail.get(normalizeEmail(recipientEmail));
            return pushCrmPortalSyncEvent({
              eventType: 'sales_contract_updated',
              email: normalizeEmail(recipientEmail),
              fullName: existing?.fullName || prof?.legalName,
              salesAccess: alsoGrantSalesAccess ? true : undefined,
              contractStatus: existing?.status ?? 'invited',
              contractRefNo: existing?.contractRefNo ?? '',
            });
          }),
        );
      }

      const summaryParts: string[] = [];
      if (res.sent.length > 0) summaryParts.push(`Sent new contract to ${res.sent.length} email(s)`);
      if (res.updated.length > 0) summaryParts.push(`Updated ${res.updated.length} pending invite(s)`);
      if (invitedRecipients.length > 0) {
        if (mailSentCount === invitedRecipients.length) {
          summaryParts.push(`Branded contract email sent from admin@racforge.com (${mailSentCount})`);
        } else if (mailSentCount > 0) {
          summaryParts.push(
            `Contract email sent to ${mailSentCount}/${invitedRecipients.length} (${firstMailError})`,
          );
        } else {
          summaryParts.push(`Contract email failed (${firstMailError || 'Mail relay unavailable'})`);
        }
      }
      if (res.skippedAlreadySigned.length > 0) {
        summaryParts.push(`${res.skippedAlreadySigned.length} already signed/approved (kept intact)`);
      }
      if (res.invalid.length > 0) summaryParts.push(`Invalid: ${res.invalid.join(', ')}`);

      const mailCompletelyFailed = invitedRecipients.length > 0 && mailSentCount === 0;
      setShareFeedback({
        type:
          mailCompletelyFailed ||
          (res.invalid.length > 0 && res.sent.length === 0 && res.updated.length === 0)
            ? 'error'
            : 'success',
        text: summaryParts.join(' · ') || 'No changes made.',
      });
      setSelectedListEmails([]);
      setCustomEmailsInput('');
    } catch (err) {
      setShareFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to share contract invites.',
      });
    } finally {
      setSharing(false);
    }
  };

  const handleCopyText = async (key: 'link' | 'prompt', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2200);
    } catch {
      // Fallback ignored
    }
  };

  const handleSyncCrmGate = async () => {
    setSyncingGate(true);
    setSyncMessage(null);
    try {
      const count = await syncAllCrmGateStatuses(teamAccessList, adminsList, contracts);

      const teamMap = new Map<string, TeamAccessRecord>();
      teamAccessList.forEach((m) => {
        const em = normalizeEmail(m.email);
        if (em) teamMap.set(em, m);
      });

      const allSyncEmails = new Set<string>();
      teamMap.forEach((_, em) => allSyncEmails.add(em));
      profileByEmail.forEach((_, em) => allSyncEmails.add(em));
      contractByEmail.forEach((_, em) => allSyncEmails.add(em));

      const webhookResults = await Promise.allSettled(
        Array.from(allSyncEmails).map((em) => {
          const teamRec = teamMap.get(em);
          const prof = profileByEmail.get(em);
          const ctr = contractByEmail.get(em);
          return pushCrmPortalSyncEvent({
            eventType: 'full_sync',
            email: em,
            fullName: ctr?.fullName || prof?.legalName,
            phone: ctr?.phone || prof?.phone,
            country: ctr?.countryName || prof?.country,
            address: ctr?.address || prof?.address,
            nationalIdNumber: ctr?.nationalIdNumber || prof?.nationalIdNumber,
            preferredPaymentMethod: ctr?.paymentMethod || prof?.preferredPaymentMethod,
            operationsAccess: teamRec?.operationsAccess,
            salesAccess: teamRec?.salesAccess,
            customAccess: teamRec?.customAccess,
            contractStatus: ctr?.status,
            contractRefNo: ctr?.contractRefNo,
          });
        }),
      );

      const syncedWebhookCount = webhookResults.filter(
        (r) => r.status === 'fulfilled' && r.value.synced,
      ).length;

      setSyncMessage(
        syncedWebhookCount > 0
          ? `Synced ${count} CRM login gate record(s) AND pushed ${syncedWebhookCount} full learner/KYC/contract profile(s) to the CRM webhook.`
          : `Synced ${count} zero-PII CRM gate record(s) (Admins & Operations marked exempt; Approved Sales unlocked; unsigned Sales blocked). Configure RACFORGE_CRM_WEBHOOK_URL in Training Portal environment secrets to also push full profile/certificate/contract records automatically.`,
      );
    } catch (err) {
      setSyncMessage(
        err instanceof Error ? err.message : 'Unable to sync CRM contract checks.',
      );
    } finally {
      setSyncingGate(false);
    }
  };

  const openReviewModal = (contract: SalesContractRecord) => {
    setReviewContract(contract);
    setReviewNote(contract.reviewNote || '');
    setReviewError(null);
  };

  const handleApproveContract = async () => {
    if (!reviewContract || !isBootstrapAdmin) return;
    setProcessingReview(true);
    setReviewError(null);
    try {
      await approveSalesContract(reviewContract, adminEmail, reviewNote);
      const mailRes = await sendSalesContractApprovedEmail({
        toEmail: reviewContract.email,
        toName: reviewContract.fullName,
        contractRefNo: reviewContract.contractRefNo,
        remark: reviewNote,
      });
      void pushCrmPortalSyncEvent({
        eventType: 'sales_contract_updated',
        email: normalizeEmail(reviewContract.email),
        fullName: reviewContract.fullName,
        phone: reviewContract.phone,
        country: reviewContract.countryName,
        address: reviewContract.address,
        nationalIdNumber: reviewContract.nationalIdNumber,
        preferredPaymentMethod: reviewContract.paymentMethod,
        contractStatus: 'approved',
        contractRefNo: reviewContract.contractRefNo,
      });
      setShareFeedback({
        type: mailRes.ok ? 'success' : 'error',
        text: mailRes.ok
          ? `Approved contract for ${reviewContract.email}, unlocked CRM access, and sent approval email from admin@racforge.com.`
          : `Approved contract for ${reviewContract.email} and unlocked CRM access, but approval email failed (${mailRes.error || 'Mail relay unavailable'}).`,
      });
      setReviewContract(null);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Unable to approve contract.');
    } finally {
      setProcessingReview(false);
    }
  };

  const handleRequestChanges = async () => {
    if (!reviewContract || !isBootstrapAdmin) return;
    if (!reviewNote.trim()) {
      setReviewError('Please enter a short remark explaining what changes are needed.');
      return;
    }
    setProcessingReview(true);
    setReviewError(null);
    try {
      const isExempt = operationsOrAdminEmails.has(normalizeEmail(reviewContract.email));
      await requestSalesContractChanges(reviewContract.email, adminEmail, reviewNote, isExempt);
      const mailRes = await sendSalesContractChangesRequestedEmail({
        toEmail: reviewContract.email,
        toName: reviewContract.fullName,
        contractRefNo: reviewContract.contractRefNo,
        remark: reviewNote.trim(),
      });
      void pushCrmPortalSyncEvent({
        eventType: 'sales_contract_updated',
        email: normalizeEmail(reviewContract.email),
        contractStatus: 'changes_requested',
        contractRefNo: reviewContract.contractRefNo,
      });
      setShareFeedback({
        type: mailRes.ok ? 'success' : 'error',
        text: mailRes.ok
          ? `Requested contract revisions from ${reviewContract.email} and sent notification email from admin@racforge.com.`
          : `Requested contract revisions from ${reviewContract.email}, but notification email failed (${mailRes.error || 'Mail relay unavailable'}).`,
      });
      setReviewContract(null);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Unable to request changes.');
    } finally {
      setProcessingReview(false);
    }
  };

  const handleDeleteContract = async (contract: SalesContractRecord) => {
    if (!isBootstrapAdmin) return;
    const isExempt = operationsOrAdminEmails.has(normalizeEmail(contract.email));
    try {
      await deleteSalesContract(contract.email, isExempt);
      if (reviewContract?.email === contract.email) setReviewContract(null);
    } catch (err) {
      setShareFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to delete contract record.',
      });
    }
  };

  const portalSigningUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://training.racforge.com';

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Sales Team Contracts &amp; CRM Login Gate
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Share Sales Contractor Agreements, review uploaded details and signatures, approve for
            PDF download &amp; CRM login, and gate After-Onboarding Sales videos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setSamplePreviewOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#0D2C45] bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#1F6E82]" />
            <span>Preview Sample PDF</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyText('link', portalSigningUrl)}
            title="Copies the portal URL so you can paste and send it to invited Sales contractors via WhatsApp or email"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            {copiedKey === 'link' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <ClipboardCopy className="w-3.5 h-3.5" />
            )}
            <span>{copiedKey === 'link' ? 'Portal Link Copied' : 'Copy Signing Portal Link'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCrmGuide((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors whitespace-nowrap cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>{showCrmGuide ? 'Hide CRM Gate Setup' : 'CRM Login Gate Setup'}</span>
          </button>
        </div>
      </div>

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Pending Admin Review</p>
          <p className="font-mono text-2xl font-bold text-amber-700 mt-1.5 tabular-nums">
            {counts.submitted}
          </p>
          <p className="text-xs text-slate-500 mt-1">Signed &amp; awaiting approval</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Approved &amp; Active (CRM Ready)</p>
          <p className="font-mono text-2xl font-bold text-emerald-700 mt-1.5 tabular-nums">
            {counts.approved}
          </p>
          <p className="text-xs text-slate-500 mt-1">Signed PDF &amp; CRM login unlocked</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Invited / Unsigned</p>
          <p className="font-mono text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">
            {counts.invited}
          </p>
          <p className="text-xs text-slate-500 mt-1">After-Onboarding videos locked</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Changes Requested</p>
          <p className="font-mono text-2xl font-bold text-rose-700 mt-1.5 tabular-nums">
            {counts.changes_requested}
          </p>
          <p className="text-xs text-slate-500 mt-1">Awaiting contractor re-submission</p>
        </div>
      </div>

      {/* CRM Cross-Project Login Gate Setup Panel */}
      {showCrmGuide && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#1F6E82]" />
                <span>Cross-Project CRM Login Gate &amp; Full Portal Sync Setup</span>
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed max-w-3xl">
                Connects your separate CRM Firebase project with this Training Portal via both a
                zero-PII <span className="font-mono">crmContractChecks</span> login gate (Operations
                &amp; Admins exempt; approved Sales BDM unlocked) and real-time learner KYC,
                certificate, and contract webhooks. Copy the setup prompt below into your CRM AI
                Studio chat.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={syncingGate}
                onClick={() => void handleSyncCrmGate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingGate ? 'animate-spin' : ''}`} />
                <span>
                  {syncingGate ? 'Syncing...' : 'Sync Operations & Admin Exemptions'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyText('prompt', buildCrmIntegrationPrompt())}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1F6E82] hover:bg-[#175768] rounded-lg transition-colors cursor-pointer"
              >
                {copiedKey === 'prompt' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <ClipboardCopy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copiedKey === 'prompt' ? 'CRM Prompt Copied!' : 'Copy CRM Integration Prompt'}
                </span>
              </button>
            </div>
          </div>

          {syncMessage && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900">
              {syncMessage}
            </div>
          )}

          <pre className="p-4 bg-slate-950 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto max-h-56 overflow-y-auto whitespace-pre-wrap leading-relaxed">
            {buildCrmIntegrationPrompt()}
          </pre>
        </section>
      )}

      {/* Share Contract Form Panel (Bootstrap Admins: racforge@gmail.com & sankhyayan@gmail.com) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Send className="w-4 h-4 text-[#1F6E82]" />
              <span>Share Sales Contract Form for Signing</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select members from the Sales Team list (with Select All) and/or enter any custom
              email IDs. Applies to Sales Team only — Operations Team is never required to sign.
            </p>
          </div>
          <span className="text-xs text-slate-500">
            Authorized Signatories: <span className="font-mono">racforge@gmail.com</span> ·{' '}
            <span className="font-mono">sankhyayan@gmail.com</span>
          </span>
        </div>

        {!isBootstrapAdmin ? (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-center gap-2.5">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              Only primary signatory accounts (<strong>racforge@gmail.com</strong> and{' '}
              <strong>sankhyayan@gmail.com</strong>) can issue or approve Sales Contracts.
            </span>
          </div>
        ) : (
          <form onSubmit={handleShareContracts} className="space-y-5">
            {shareFeedback && (
              <div
                className={`p-3.5 rounded-lg border text-xs ${
                  shareFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-800'
                }`}
              >
                {shareFeedback.text}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left 6 cols: Select from Sales Team List with Select All */}
              <div className="lg:col-span-6 border border-slate-200 rounded-xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#1F6E82]" />
                    <span className="text-xs font-semibold text-slate-900">
                      Sales Team Directory ({salesMembers.length})
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#0D2C45] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      disabled={filteredSalesMembers.length === 0}
                      onChange={handleToggleSelectAll}
                      className="w-4 h-4 accent-[#0D2C45] rounded cursor-pointer"
                    />
                    <span>Select All ({filteredSalesMembers.length})</span>
                  </label>
                </div>

                <div className="p-3 border-b border-slate-100">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={listSearch}
                      onChange={(e) => setListSearch(e.target.value)}
                      placeholder="Filter Sales members..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>
                </div>

                <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto flex-1">
                  {filteredSalesMembers.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500">
                      No Sales Team members found. You can still type any email ID on the right.
                    </p>
                  ) : (
                    filteredSalesMembers.map((member) => {
                      const checked = selectedListEmails.includes(member.email);
                      const existingContract = contractByEmail.get(normalizeEmail(member.email));
                      return (
                        <label
                          key={member.email}
                          className={`px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50 transition-colors ${
                            checked ? 'bg-teal-50/50' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleOneMember(member.email)}
                              className="w-4 h-4 accent-[#0D2C45] rounded cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-slate-900 truncate">
                                {member.displayName || member.email}
                              </p>
                              {member.displayName && (
                                <p className="text-[11px] text-slate-500 truncate">
                                  {member.email}
                                </p>
                              )}
                            </div>
                          </div>
                          {existingContract && (
                            <span
                              className={`text-[11px] whitespace-nowrap shrink-0 ${statusColorClass(
                                existingContract.status,
                              )}`}
                            >
                              {existingContract.status === 'approved'
                                ? 'Approved'
                                : existingContract.status === 'submitted'
                                  ? 'Pending Review'
                                  : existingContract.status === 'changes_requested'
                                    ? 'Needs Update'
                                    : 'Invited'}
                            </span>
                          )}
                        </label>
                      );
                    })
                  )}
                </div>

                <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 text-xs text-slate-600 font-mono tabular-nums">
                  {selectedListEmails.length} selected from Sales list
                </div>
              </div>

              {/* Right 6 cols: Any Custom Email IDs + Deadline & Note */}
              <div className="lg:col-span-6 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Or Enter Any Email ID(s) (Comma or Newline Separated)
                  </label>
                  <textarea
                    rows={3}
                    value={customEmailsInput}
                    onChange={(e) => setCustomEmailsInput(e.target.value)}
                    placeholder="e.g., new.bdm@gmail.com, international.partner@gmail.com"
                    className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Training Module Deadline (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={BLUEPRINT_LIMITS.CONTRACT_DEADLINE_MAX}
                      value={trainingDeadline}
                      onChange={(e) => setTrainingDeadline(e.target.value)}
                      placeholder="e.g., Within 7 days of signing"
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Optional Note for Contractor
                    </label>
                    <input
                      type="text"
                      maxLength={BLUEPRINT_LIMITS.CONTRACT_NOTE_MAX}
                      value={invitedNote}
                      onChange={(e) => setInvitedNote(e.target.value)}
                      placeholder="e.g., Complete before starting client outreach"
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={alsoGrantSalesAccess}
                    onChange={(e) => setAlsoGrantSalesAccess(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#0D2C45] rounded cursor-pointer"
                  />
                  <span>
                    Also ensure invited email(s) have <strong>Sales Training Window</strong> access
                    so they can complete Before-Onboarding videos immediately.
                  </span>
                </label>

                <div className="pt-1 flex justify-end">
                  <button
                    type="submit"
                    disabled={sharing}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#1F6E82] rounded-lg hover:bg-[#175768] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {sharing
                        ? 'Sharing Contract...'
                        : 'Share Sales Contract for Signing'}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </form>
        )}
      </section>

      {/* Issued & Submitted Contracts Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col gap-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Sales Contractor Agreements ({filteredContracts.length})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Review submitted details and uploaded signatures, filter by signed/approved dates,
                and export matching records with first-login legal details to Excel.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder="Search email, name, phone, country..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white w-full sm:w-60"
                />
              </div>
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span className="tabular-nums">
                  Download Excel ({filteredContracts.length})
                </span>
              </button>
            </div>
          </div>

          {/* Status Filter Tabs + Signed/Approved Date Filter Bar */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
              {(
                [
                  { id: 'all', label: `All (${counts.all})` },
                  { id: 'submitted', label: `Pending Review (${counts.submitted})` },
                  { id: 'approved', label: `Approved (${counts.approved})` },
                  { id: 'invited', label: `Invited (${counts.invited})` },
                  { id: 'changes_requested', label: `Changes (${counts.changes_requested})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <Calendar className="w-3.5 h-3.5 text-[#1F6E82] shrink-0" />
                <select
                  aria-label="Date filter mode"
                  value={dateFilter.mode}
                  onChange={(e) =>
                    setDateFilter((prev) => ({
                      ...prev,
                      mode: e.target.value as ContractDateFilterMode,
                    }))
                  }
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white cursor-pointer"
                >
                  {DATE_FILTER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {selectedDateOption.kind === 'before' && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <span className="whitespace-nowrap">On / Before:</span>
                  <input
                    type="date"
                    value={dateFilter.beforeDate}
                    onChange={(e) =>
                      setDateFilter((prev) => ({ ...prev, beforeDate: e.target.value }))
                    }
                    className="px-2.5 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                  />
                </label>
              )}

              {selectedDateOption.kind === 'range' && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <label className="inline-flex items-center gap-1.5">
                    <span>From:</span>
                    <input
                      type="date"
                      value={dateFilter.fromDate}
                      onChange={(e) =>
                        setDateFilter((prev) => ({ ...prev, fromDate: e.target.value }))
                      }
                      className="px-2.5 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <span>To:</span>
                    <input
                      type="date"
                      value={dateFilter.toDate}
                      onChange={(e) =>
                        setDateFilter((prev) => ({ ...prev, toDate: e.target.value }))
                      }
                      className="px-2.5 py-1 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </label>
                </div>
              )}

              {(dateFilter.mode !== 'all' || hasActiveDateFilter) && (
                <button
                  type="button"
                  onClick={() =>
                    setDateFilter({
                      mode: 'all',
                      beforeDate: '',
                      fromDate: '',
                      toDate: '',
                    })
                  }
                  className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  Clear Dates
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-3 px-4">Contractor &amp; Legal Name</th>
                <th className="py-3 px-4">Phone &amp; Country</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Ref No.</th>
                <th className="py-3 px-4">Signed / Approved</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredContracts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No Sales contracts match the current status and date filters.
                  </td>
                </tr>
              ) : (
                filteredContracts.map((c) => {
                  const prof = profileByEmail.get(normalizeEmail(c.email));
                  const displayLegalName = c.fullName || prof?.legalName || 'Not yet filled';
                  const displayPhone = c.phone || prof?.phone || '—';
                  const displayCountry = c.fullName
                    ? `${c.countryName} (${c.countryType === 'india' ? 'India' : 'Intl'})`
                    : prof?.country || '—';

                  return (
                    <tr key={c.email} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {c.profilePhotoDataUrl ? (
                            <img
                              src={c.profilePhotoDataUrl}
                              alt={displayLegalName}
                              referrerPolicy="no-referrer"
                              className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 shrink-0">
                              <FileSignature className="w-3.5 h-3.5" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">
                              {displayLegalName}
                            </p>
                            <p className="text-slate-500 truncate">
                              {prof?.contactEmail && prof.contactEmail !== c.email
                                ? `${c.email} · ${prof.contactEmail}`
                                : c.email}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        <p className="font-mono text-slate-900 tabular-nums">{displayPhone}</p>
                        <p className="text-slate-500">{displayCountry}</p>
                      </td>
                      <td className={`py-3 px-4 whitespace-nowrap ${statusColorClass(c.status)}`}>
                        {statusLabel(c.status)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {c.contractRefNo || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        <p>Signed: {formatDate(c.submittedAt)}</p>
                        {c.status === 'approved' && (
                          <p className="text-emerald-700">Approved: {formatDate(c.reviewedAt)}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {c.status !== 'invited' && (
                          <button
                            type="button"
                            onClick={() => openReviewModal(c)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                              c.status === 'submitted'
                                ? 'bg-[#0D2C45] text-white hover:bg-[#143d5e]'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            }`}
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{c.status === 'submitted' ? 'Review & Approve' : 'Inspect'}</span>
                          </button>
                        )}
                        {c.status === 'approved' && (
                          <button
                            type="button"
                            onClick={() => void downloadSignedContractPdf(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 transition-colors cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF</span>
                          </button>
                        )}
                        {isBootstrapAdmin && c.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteContract(c)}
                            className="p-1.5 text-slate-400 hover:text-red-700 cursor-pointer"
                            title="Delete contract invite"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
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

      {/* Admin Contract Inspection & Approval Modal */}
      {reviewContract && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          onClick={() => !processingReview && setReviewContract(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#1F6E82]">
                  Sales Contractor Agreement Review · {reviewContract.contractRefNo}
                </p>
                <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                  {reviewContract.fullName || reviewContract.email}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {reviewContract.email} ·{' '}
                  <span className={statusColorClass(reviewContract.status)}>
                    {statusLabel(reviewContract.status)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                disabled={processingReview}
                onClick={() => setReviewContract(null)}
                className="p-1 text-slate-400 hover:text-slate-900 cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              {reviewError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{reviewError}</span>
                </div>
              )}

              {/* Contractor Profile & Details */}
              <div className="flex flex-col sm:flex-row items-start justify-between gap-6 pb-5 border-b border-slate-100">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-xs flex-1">
                  <div>
                    <p className="text-slate-500">Phone Number</p>
                    <p className="font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                      {reviewContract.phone || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">National ID Number</p>
                    <p className="font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                      {reviewContract.nationalIdNumber || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Country &amp; Regime</p>
                    <p className="font-semibold text-slate-900 mt-0.5">
                      {reviewContract.countryName} (
                      {reviewContract.countryType === 'india' ? 'India Domestic' : 'International'})
                    </p>
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-slate-500">Complete Address (As Per National ID Proof)</p>
                    <p className="font-medium text-slate-900 mt-0.5">{reviewContract.address}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Mutually Agreed Payment Method</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {reviewContract.paymentMethod}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Google Business Profile Title</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {reviewContract.gbpBusinessName || 'In partnership with RAC Forge Pvt. Ltd.'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Submitted On</p>
                    <p className="font-mono text-slate-700 tabular-nums mt-0.5">
                      {formatDate(reviewContract.submittedAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Training Deadline</p>
                    <p className="font-medium text-slate-700 mt-0.5">
                      {reviewContract.trainingDeadline || 'Standard portal schedule'}
                    </p>
                  </div>
                </div>

                {reviewContract.profilePhotoDataUrl && (
                  <div className="shrink-0 text-center">
                    <img
                      src={reviewContract.profilePhotoDataUrl}
                      alt={reviewContract.fullName}
                      referrerPolicy="no-referrer"
                      className="w-28 h-28 object-cover rounded-lg border border-slate-200"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">Uploaded Photo</p>
                  </div>
                )}
              </div>

              {/* Confirmed Clauses */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-900">
                  Confirmed Terms &amp; Conditions ({reviewContract.acceptedClauses.length} clauses)
                </h3>
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-52 overflow-y-auto">
                  {getContractClausesForCountry(reviewContract.countryType).map((c) => {
                    const agreed = reviewContract.acceptedClauses.includes(c.id);
                    return (
                      <div
                        key={c.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <span className="text-slate-800 font-medium">
                          {c.number}. {c.title}
                        </span>
                        <span
                          className={`whitespace-nowrap shrink-0 font-semibold ${
                            agreed ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {agreed ? 'Agreed' : 'Missing'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Signatures & Company Seal */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 mb-2">
                    Contractor Uploaded Signature Image
                  </h3>
                  {reviewContract.signatureDataUrl ? (
                    <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg inline-block">
                      <img
                        src={reviewContract.signatureDataUrl}
                        alt="Uploaded signature"
                        referrerPolicy="no-referrer"
                        className="max-h-24 object-contain bg-white border border-slate-200 rounded p-2"
                      />
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">No signature uploaded yet.</p>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-900 mb-2">
                    Authorized Signatory &amp; Official Seal ({COMPANY_LEGAL_NAME})
                  </h3>
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between gap-3">
                    <div>
                      <img
                        src={ATUL_SIGNATURE_PATH}
                        alt={`${AUTHORIZED_SIGNATORY_NAME} signature`}
                        className="h-12 object-contain"
                      />
                      <p className="text-xs font-semibold text-slate-900 mt-1">
                        {AUTHORIZED_SIGNATORY_NAME}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        {AUTHORIZED_SIGNATORY_TITLE} · {COMPANY_LEGAL_NAME}
                      </p>
                    </div>
                    <img
                      src={RAC_FORGE_STAMP_PATH}
                      alt="Officially Verified RAC Forge Private Limited seal"
                      className="w-16 h-16 object-contain mix-blend-multiply shrink-0"
                    />
                  </div>
                </div>
              </div>

              {/* Admin Remark Input */}
              {isBootstrapAdmin && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Administrator Remark (Optional for Approval, Required for Requesting Changes)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={BLUEPRINT_LIMITS.CONTRACT_NOTE_MAX}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                    placeholder="e.g., Verified details and signature — approved for CRM access."
                    className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                  />
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div>
                {reviewContract.status === 'approved' && (
                  <button
                    type="button"
                    onClick={() => void downloadSignedContractPdf(reviewContract)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Signed PDF</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={processingReview}
                  onClick={() => setReviewContract(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Close
                </button>

                {isBootstrapAdmin && (
                  <>
                    <button
                      type="button"
                      disabled={processingReview}
                      onClick={() => void handleRequestChanges()}
                      className="px-3.5 py-2 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      {reviewContract.status === 'approved'
                        ? 'Revoke & Request Re-Sign'
                        : 'Request Changes'}
                    </button>

                    {reviewContract.status !== 'approved' && (
                      <button
                        type="button"
                        disabled={processingReview}
                        onClick={() => void handleApproveContract()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {processingReview
                            ? 'Approving...'
                            : 'Approve Contract & Unlock CRM'}
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sample Signed Contract PDF Preview Modal */}
      {samplePreviewOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setSamplePreviewOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#1F6E82]">
                  RAC Forge Letterhead · Executed Agreement Format
                </p>
                <h2 className="text-base font-bold text-slate-900 mt-0.5">
                  Sample Signed Sales Contractor Agreement PDF
                </h2>
              </div>

              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setSampleCountryType('india')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      sampleCountryType === 'india'
                        ? 'bg-[#0D2C45] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    India Sample
                  </button>
                  <button
                    type="button"
                    onClick={() => setSampleCountryType('international')}
                    className={`px-3 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                      sampleCountryType === 'international'
                        ? 'bg-[#0D2C45] text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    International Sample
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSamplePreviewOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
                  aria-label="Close sample preview"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 bg-slate-200/70 relative overflow-hidden">
              {loadingSamplePdf || !samplePdfUrl ? (
                <div className="h-full flex items-center justify-center text-sm text-slate-600">
                  Rendering RAC Forge letterhead PDF preview...
                </div>
              ) : (
                <iframe
                  title="Sample Signed Sales Contractor Agreement PDF"
                  src={samplePdfUrl}
                  className="w-full h-full border-0"
                />
              )}
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Includes RAC Forge logo letterhead, clickable www.racforge.com &amp;
                training.racforge.com links, National ID details, profile photo, all 10 clauses,
                contractor signature, and Atul Sharma Sankhyayan signature with Official Verified
                RAC Forge Private Limited seal.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSamplePreviewOpen(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void downloadSignedContractPdf(
                      createSampleSalesContract(sampleCountryType),
                      { isSample: true },
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Sample PDF</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
