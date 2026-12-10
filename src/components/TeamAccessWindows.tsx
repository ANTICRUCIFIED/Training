import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Mail,
  Plus,
  Search,
  Send,
  Shield,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { BOOTSTRAP_ADMIN_EMAILS, getCachedDriveAccessToken } from '../firebase';
import {
  autoShareDriveTrackSilently,
  collectVideosForTrack,
} from '../services/driveFileService';
import {
  addAdminEmail,
  approveSalesAccessRequest,
  grantTeamAccessEmails,
  isValidEmail,
  normalizeEmail,
  rejectSalesAccessRequest,
  removeAdminEmail,
  revokeTeamAccessEmail,
} from '../services/firestoreService';
import type {
  AccessRequestRecord,
  AdminUserRecord,
  TeamAccessRecord,
  TrackSegment,
  TrainingVideo,
} from '../types';
import {
  pushCrmPortalSyncEvent,
  sendAccessRequestDeclinedEmail,
  sendAccessRevokedEmail,
  sendAdminRoleUpdatedEmail,
  sendPortalInvitationEmail,
  sendTraineeApprovalWelcomeEmail,
} from '../services/mailNotificationService';
import { formatDeadlineDuration } from '../utils/trainingDeadlines';

export interface OverdueDefaulterSummary {
  overdueCount: number;
  maxOverdueByMs: number;
}

interface TeamAccessWindowsProps {
  videos: TrainingVideo[];
  teamAccessList: TeamAccessRecord[];
  adminsList: AdminUserRecord[];
  accessRequests: AccessRequestRecord[];
  adminUid: string;
  overdueDefaultersByEmail?: Record<string, OverdueDefaulterSummary>;
}

interface AccessWindowPanelProps {
  team: TrackSegment;
  title: string;
  subtitle: string;
  members: TeamAccessRecord[];
  trackVideos: TrainingVideo[];
  adminUid: string;
  overdueDefaultersByEmail?: Record<string, OverdueDefaulterSummary>;
}

function formatDateTime(ts: AccessRequestRecord['createdAt']): string {
  if (!ts) return 'Just now';
  return ts.toDate().toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const AccessWindowPanel: React.FC<AccessWindowPanelProps> = ({
  team,
  title,
  subtitle,
  members,
  trackVideos,
  adminUid,
  overdueDefaultersByEmail,
}) => {
  const [emailInput, setEmailInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resendingEmail, setResendingEmail] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null,
  );

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.email.toLowerCase().includes(q) ||
        (m.displayName && m.displayName.toLowerCase().includes(q)),
    );
  }, [members, searchQuery]);

  const teamLabel =
    team === 'operations' ? 'Operations' : team === 'sales' ? 'Sales' : 'Custom Audience';

  const panelDefaulterCount = useMemo(() => {
    if (!overdueDefaultersByEmail) return 0;
    return members.filter((m) => Boolean(overdueDefaultersByEmail[normalizeEmail(m.email)])).length;
  }, [members, overdueDefaultersByEmail]);

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawList = emailInput
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (rawList.length === 0) {
      setFeedback({ type: 'error', text: 'Enter one or more valid email addresses.' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const existingMemberEmails = new Set(members.map((m) => normalizeEmail(m.email)));
      const { added, invalid } = await grantTeamAccessEmails(rawList, team, adminUid);
      setEmailInput('');

      const newlyApprovedEmails = added.filter((email) => !existingMemberEmails.has(email));
      let sentCount = 0;
      let firstMailError = '';

      if (newlyApprovedEmails.length > 0) {
        const mailResults = await Promise.all(
          newlyApprovedEmails.map((email) =>
            sendTraineeApprovalWelcomeEmail({
              toEmail: email,
              team,
            }),
          ),
        );
        for (const res of mailResults) {
          if (res.ok) {
            sentCount += 1;
          } else if (!firstMailError && res.error) {
            firstMailError = res.error;
          }
        }
      }

      const mailAllFailed = newlyApprovedEmails.length > 0 && sentCount === 0;
      const mailSuffix =
        newlyApprovedEmails.length === 0
          ? ''
          : sentCount === newlyApprovedEmails.length
            ? ` Welcome email sent from admin@racforge.com to ${sentCount} trainee(s).`
            : sentCount > 0
              ? ` Welcome email sent to ${sentCount}/${newlyApprovedEmails.length} trainee(s) (${firstMailError}).`
              : ` Welcome email failed (${firstMailError || 'Mail relay unavailable'}) — use Resend on the member row to retry.`;

      if (invalid.length > 0 && added.length > 0) {
        setFeedback({
          type: mailAllFailed ? 'error' : 'success',
          text: `Granted access to ${added.length} email(s).${mailSuffix} Skipped invalid: ${invalid.join(', ')}`,
        });
      } else if (invalid.length > 0) {
        setFeedback({
          type: 'error',
          text: `Invalid email format: ${invalid.join(', ')}`,
        });
      } else {
        setFeedback({
          type: mailAllFailed ? 'error' : 'success',
          text: `Granted ${teamLabel} access to ${added.length} member(s).${mailSuffix}`,
        });
      }

      if (newlyApprovedEmails.length > 0) {
        if (trackVideos.length > 0) {
          void autoShareDriveTrackSilently({
            videos: trackVideos,
            emails: newlyApprovedEmails,
            accessToken: getCachedDriveAccessToken(),
          });
        }
        void Promise.allSettled(
          newlyApprovedEmails.map((email) =>
            pushCrmPortalSyncEvent({
              eventType: 'team_access_updated',
              email,
              operationsAccess: team === 'operations' ? true : undefined,
              salesAccess: team === 'sales' ? true : undefined,
              customAccess: team === 'custom' ? true : undefined,
            }),
          ),
        );
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to update team access.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendWelcome = async (member: TeamAccessRecord) => {
    setResendingEmail(member.email);
    setFeedback(null);
    try {
      const res =
        team === 'sales'
          ? await sendPortalInvitationEmail({ toEmail: member.email })
          : await sendTraineeApprovalWelcomeEmail({
              toEmail: member.email,
              toName: member.displayName,
              team,
            });
      if (res.ok) {
        setFeedback({
          type: 'success',
          text: `Resent branded ${team === 'sales' ? 'BDM invitation & trainee journey' : `${teamLabel} welcome`} email from admin@racforge.com to ${member.email}.`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: `Could not resend email to ${member.email} (${res.error || 'Mail relay unavailable'}).`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to resend email.',
      });
    } finally {
      setResendingEmail(null);
    }
  };

  const handleRevoke = async (email: string) => {
    setFeedback(null);
    try {
      const targetMember = members.find(
        (m) => normalizeEmail(m.email) === normalizeEmail(email),
      );
      await revokeTeamAccessEmail(email, team, adminUid);
      const mailRes = await sendAccessRevokedEmail({
        toEmail: email,
        toName: targetMember?.displayName,
        team,
      });
      setFeedback({
        type: mailRes.ok ? 'success' : 'error',
        text: mailRes.ok
          ? `Revoked ${teamLabel} access for ${email} and emailed notification from admin@racforge.com.`
          : `Revoked ${teamLabel} access for ${email}, but notification email failed (${mailRes.error || 'Mail relay unavailable'}).`,
      });
      void pushCrmPortalSyncEvent({
        eventType: 'team_access_updated',
        email: normalizeEmail(email),
        operationsAccess: team === 'operations' ? false : undefined,
        salesAccess: team === 'sales' ? false : undefined,
        customAccess: team === 'custom' ? false : undefined,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to revoke access.',
      });
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
      <div className="flex items-start justify-between gap-4 pb-4 mb-5 border-b border-slate-100">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
        <div className="text-right shrink-0 flex flex-col items-end gap-1">
          <span className="font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap block">
            {members.length} authorized
          </span>
          {panelDefaulterCount > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-rose-700 tabular-nums whitespace-nowrap mt-0.5">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span>
                {panelDefaulterCount} defaulter{panelDefaulterCount === 1 ? '' : 's'}
              </span>
            </span>
          )}
        </div>
      </div>

      <form onSubmit={handleGrant} className="space-y-3 mb-5">
        <label className="block text-xs font-medium text-slate-700">
          Add Email IDs (single or comma/newline separated)
        </label>
        <textarea
          rows={2}
          value={emailInput}
          onChange={(e) => setEmailInput(e.target.value)}
          placeholder="e.g. alex@company.com, jordan@company.com"
          className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white transition-colors"
        />
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">Matched on Google Sign-In</span>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#133b5c] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{submitting ? 'Saving...' : `Grant ${teamLabel}`}</span>
          </button>
        </div>
      </form>

      {feedback && (
        <div
          className={`mb-4 p-3 rounded-lg text-xs border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Search Bar */}
      <div className="relative mb-3">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Filter authorized emails..."
          className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
        />
      </div>

      {/* Authorized Emails List */}
      <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-72 overflow-y-auto">
        {filteredMembers.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            {members.length === 0
              ? 'No email IDs added to this window yet.'
              : 'No matching email addresses found.'}
          </div>
        ) : (
          filteredMembers.map((member) => {
            const otherWindows: string[] = [];
            if (team !== 'operations' && member.operationsAccess) otherWindows.push('Operations');
            if (team !== 'sales' && member.salesAccess) otherWindows.push('Sales');
            if (team !== 'custom' && member.customAccess) otherWindows.push('Custom');

            const defaulterInfo = overdueDefaultersByEmail?.[normalizeEmail(member.email)];

            return (
              <div
                key={member.email}
                className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                  defaulterInfo ? 'bg-rose-50/40 hover:bg-rose-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <p className="text-sm text-slate-900 font-medium truncate">{member.email}</p>
                    {defaulterInfo && (
                      <span
                        title={`${defaulterInfo.overdueCount} video(s) past 24-hour completion window`}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700 shrink-0"
                      >
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Defaulter</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    {member.displayName && member.displayName !== member.email
                      ? `${member.displayName} · `
                      : ''}
                    {teamLabel}
                    {otherWindows.length > 0 ? ` · Also in ${otherWindows.join(', ')}` : ''}
                    {defaulterInfo && (
                      <span className="text-rose-700 font-medium font-mono tabular-nums">
                        {' '}
                        · {defaulterInfo.overdueCount} overdue (&gt;24h ·{' '}
                        {formatDeadlineDuration(defaulterInfo.maxOverdueByMs)} late)
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={resendingEmail === member.email}
                    onClick={() => void handleResendWelcome(member)}
                    title={`Resend branded ${team === 'sales' ? 'BDM invitation & trainee journey' : `${teamLabel} welcome`} email from admin@racforge.com`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1F6E82] hover:bg-teal-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{resendingEmail === member.email ? 'Sending...' : 'Resend'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRevoke(member.email)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Revoke</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};

export const TeamAccessWindows: React.FC<TeamAccessWindowsProps> = ({
  videos,
  teamAccessList,
  adminsList,
  accessRequests,
  adminUid,
  overdueDefaultersByEmail,
}) => {
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminSuccess, setAdminSuccess] = useState<string | null>(null);
  const [addingAdmin, setAddingAdmin] = useState(false);

  // Approval queue state
  const [requestFilter, setRequestFilter] = useState<'pending' | 'all'>('pending');
  const [processingEmail, setProcessingEmail] = useState<string | null>(null);
  const [approvalFeedback, setApprovalFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Portal email invitation state (fully automated BDM commission invite — no manual note required)
  const [inviteEmailsInput, setInviteEmailsInput] = useState('');
  const [sendingInvites, setSendingInvites] = useState(false);
  const [inviteFeedback, setInviteFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const operationsVideos = useMemo(() => collectVideosForTrack(videos, 'operations'), [videos]);
  const salesVideos = useMemo(() => collectVideosForTrack(videos, 'sales'), [videos]);
  const customVideos = useMemo(() => collectVideosForTrack(videos, 'custom'), [videos]);

  const pendingRequests = useMemo(
    () => accessRequests.filter((r) => r.status === 'pending'),
    [accessRequests],
  );

  const visibleRequests = useMemo(
    () => (requestFilter === 'pending' ? pendingRequests : accessRequests),
    [requestFilter, pendingRequests, accessRequests],
  );

  const operationsMembers = useMemo(
    () => teamAccessList.filter((r) => r.operationsAccess),
    [teamAccessList],
  );
  const salesMembers = useMemo(
    () => teamAccessList.filter((r) => r.salesAccess),
    [teamAccessList],
  );
  const customMembers = useMemo(
    () => teamAccessList.filter((r) => r.customAccess),
    [teamAccessList],
  );

  const handleApproveRequest = async (reqRecord: AccessRequestRecord) => {
    setProcessingEmail(reqRecord.email);
    setApprovalFeedback(null);
    try {
      await approveSalesAccessRequest(reqRecord, adminUid, 'Approved for Sales Team (BDM)');
      const mailRes = await sendTraineeApprovalWelcomeEmail({
        toEmail: reqRecord.email,
        toName: reqRecord.displayName,
        team: 'sales',
      });
      setApprovalFeedback({
        type: 'success',
        text: mailRes.ok
          ? `Approved ${reqRecord.email}, granted Sales Team Window access, and sent welcome email from admin@racforge.com.`
          : `Approved ${reqRecord.email} and granted Sales Team Window access. (Welcome email pending: ${mailRes.error ?? 'Relay unavailable'})`,
      });

      if (salesVideos.length > 0) {
        void autoShareDriveTrackSilently({
          videos: salesVideos,
          emails: [normalizeEmail(reqRecord.email)],
          accessToken: getCachedDriveAccessToken(),
        });
      }
      void pushCrmPortalSyncEvent({
        eventType: 'team_access_updated',
        email: normalizeEmail(reqRecord.email),
        fullName: reqRecord.displayName,
        salesAccess: true,
      });
    } catch (err) {
      setApprovalFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to approve access request.',
      });
    } finally {
      setProcessingEmail(null);
    }
  };

  const handleRejectRequest = async (email: string) => {
    setProcessingEmail(email);
    setApprovalFeedback(null);
    try {
      const targetReq = accessRequests.find(
        (r) => normalizeEmail(r.email) === normalizeEmail(email),
      );
      await rejectSalesAccessRequest(email, adminUid, 'Declined by administrator');
      const mailRes = await sendAccessRequestDeclinedEmail({
        toEmail: email,
        toName: targetReq?.displayName,
        remark: 'Declined by administrator',
      });
      setApprovalFeedback({
        type: mailRes.ok ? 'success' : 'error',
        text: mailRes.ok
          ? `Declined Sales access request for ${email} and sent notification email from admin@racforge.com.`
          : `Declined Sales access request for ${email}, but decline email failed (${mailRes.error || 'Mail relay unavailable'}).`,
      });
    } catch (err) {
      setApprovalFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to decline access request.',
      });
    } finally {
      setProcessingEmail(null);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminSuccess(null);
    setAddingAdmin(true);
    try {
      const cleaned = normalizeEmail(newAdminEmail);
      await addAdminEmail(cleaned, adminUid);
      setNewAdminEmail('');
      const mailRes = await sendAdminRoleUpdatedEmail({
        toEmail: cleaned,
        action: 'granted',
      });
      if (mailRes.ok) {
        setAdminSuccess(
          `Added ${cleaned} as Co-Administrator and sent confirmation email from admin@racforge.com.`,
        );
      } else {
        setAdminError(
          `Added ${cleaned} as Co-Administrator, but email notification failed (${mailRes.error || 'Mail relay unavailable'}).`,
        );
      }
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Could not add administrator.');
    } finally {
      setAddingAdmin(false);
    }
  };

  const handleRemoveAdmin = async (email: string) => {
    setAdminError(null);
    setAdminSuccess(null);
    try {
      const cleaned = normalizeEmail(email);
      await removeAdminEmail(cleaned);
      const mailRes = await sendAdminRoleUpdatedEmail({
        toEmail: cleaned,
        action: 'revoked',
      });
      if (mailRes.ok) {
        setAdminSuccess(
          `Removed Co-Administrator access for ${cleaned} and emailed notification from admin@racforge.com.`,
        );
      } else {
        setAdminError(
          `Removed Co-Administrator access for ${cleaned}, but notification email failed (${mailRes.error || 'Mail relay unavailable'}).`,
        );
      }
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Could not remove administrator.');
    }
  };

  const handleSendPortalInvites = async (e: React.FormEvent) => {
    e.preventDefault();
    const tokens = inviteEmailsInput
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (tokens.length === 0) {
      setInviteFeedback({
        type: 'error',
        text: 'Enter one or more email addresses to invite.',
      });
      return;
    }

    const validEmails: string[] = [];
    const invalidEmails: string[] = [];
    const seen = new Set<string>();
    for (const token of tokens) {
      const norm = normalizeEmail(token);
      if (isValidEmail(norm)) {
        if (!seen.has(norm)) {
          seen.add(norm);
          validEmails.push(norm);
        }
      } else {
        invalidEmails.push(token);
      }
    }

    if (validEmails.length === 0) {
      setInviteFeedback({
        type: 'error',
        text: `No valid email addresses found: ${invalidEmails.join(', ')}`,
      });
      return;
    }

    setSendingInvites(true);
    setInviteFeedback(null);
    try {
      const existingSalesSet = new Set(salesMembers.map((m) => normalizeEmail(m.email)));

      // Step 1: Dispatch invitation email(s) FIRST so failed emails never pre-approve candidates silently
      const mailOutcomes = await Promise.all(
        validEmails.map(async (email) => ({
          email,
          res: await sendPortalInvitationEmail({ toEmail: email }),
        })),
      );

      const deliveredEmails: string[] = [];
      const failedEmails: string[] = [];
      let firstError = '';
      for (const item of mailOutcomes) {
        if (item.res.ok) {
          deliveredEmails.push(item.email);
        } else {
          failedEmails.push(item.email);
          if (!firstError && item.res.error) {
            firstError = item.res.error;
          }
        }
      }

      // Step 2: Only pre-approve candidates whose invitation email was actually delivered
      let newlyPreApproved: string[] = [];
      if (deliveredEmails.length > 0) {
        const { added: preApprovedEmails } = await grantTeamAccessEmails(
          deliveredEmails,
          'sales',
          adminUid,
        );
        newlyPreApproved = preApprovedEmails.filter(
          (email) => !existingSalesSet.has(normalizeEmail(email)),
        );
      }

      // Keep only unsent/failed emails in the input box so the admin can retry cleanly
      setInviteEmailsInput(failedEmails.join(', '));

      const invalidSuffix =
        invalidEmails.length > 0 ? ` Skipped invalid: ${invalidEmails.join(', ')}.` : '';
      const preApproveSummary =
        deliveredEmails.length === 0
          ? ' No candidates were pre-approved because the invitation email was not sent.'
          : newlyPreApproved.length > 0
            ? ` Pre-approved ${newlyPreApproved.length} candidate(s) in the Sales Training Window.`
            : ' Sales Training Window access confirmed for all invited recipients.';

      if (deliveredEmails.length === validEmails.length) {
        setInviteFeedback({
          type: 'success',
          text: `Sent branded RAC Forge Training Portal invitation from admin@racforge.com to ${deliveredEmails.length} recipient(s).${preApproveSummary}${invalidSuffix}`,
        });
      } else if (deliveredEmails.length > 0) {
        setInviteFeedback({
          type: 'error',
          text: `Sent invitation to ${deliveredEmails.length}/${validEmails.length} recipient(s). Failed for: ${failedEmails.join(', ')} (${firstError || 'Mail relay error'}).${preApproveSummary}${invalidSuffix}`,
        });
      } else {
        setInviteFeedback({
          type: 'error',
          text: `Could not send invitation email (${firstError || 'Mail relay unavailable'}).${preApproveSummary}${invalidSuffix}`,
        });
      }

      if (newlyPreApproved.length > 0) {
        if (salesVideos.length > 0) {
          void autoShareDriveTrackSilently({
            videos: salesVideos,
            emails: newlyPreApproved,
            accessToken: getCachedDriveAccessToken(),
          });
        }
        void Promise.allSettled(
          newlyPreApproved.map((email) =>
            pushCrmPortalSyncEvent({
              eventType: 'team_access_updated',
              email,
              salesAccess: true,
            }),
          ),
        );
      }
    } catch (err) {
      setInviteFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to invite or pre-approve candidates.',
      });
    } finally {
      setSendingInvites(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-bold text-slate-900">
          Team Access Windows &amp; Sales BDM Approvals
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Invite new candidates via branded email, approve incoming Sales Team (BDM) signup
          requests, or manage allowlisted emails directly across Operations, Sales, and Custom
          Audience windows. Added members automatically unlock their assigned training videos.
        </p>
      </div>

      {/* Automated Independent BDM Portal Invitation */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 mb-5 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Mail className="w-4 h-4 text-[#1F6E82]" />
              <span>Automated Independent BDM Training Invitation</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Enter candidate email address(es) below — no manual message needed. The portal
              automatically emails an official invitation from{' '}
              <span className="font-mono text-slate-700">admin@racforge.com</span> briefing them on
              the 100% commission-based BDM role, the step-by-step trainee journey (portal login,
              modules, Preliminary Certificate &amp; Google Business Profile, CRM + official email
              credentials), and mandatory guidelines.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 whitespace-nowrap shrink-0">
            admin@racforge.com
          </span>
        </div>

        <form onSubmit={(e) => void handleSendPortalInvites(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Candidate Email Address(es) — single, comma, or newline separated *
            </label>
            <textarea
              rows={2}
              value={inviteEmailsInput}
              onChange={(e) => setInviteEmailsInput(e.target.value)}
              placeholder="e.g. candidate1@gmail.com, candidate2@gmail.com"
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white transition-colors"
            />
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed space-y-1.5">
            <p className="font-semibold text-slate-800">
              Automated Email Summary (Sent Automatically with Branded Layout):
            </p>
            <ul className="list-disc pl-4 space-y-1">
              <li>
                <strong>Nature of Work:</strong> Briefs the candidate that Independent BDM is a 100%
                commission-based engagement with no fixed salary — proceed only if they agree.
              </li>
              <li>
                <strong>Trainee Journey:</strong> Visit <span className="font-mono">https://training.racforge.com</span> &rarr; click <em>Sign in with Google</em> &rarr; complete modules &amp; questionnaires &rarr; create a Google Business Profile (name of their choice) upon earning the Preliminary Certificate &rarr; receive RAC Forge CRM access and official email credentials after completing onboarding videos &amp; contract approval.
              </li>
              <li>
                <strong>Mandatory Guidelines:</strong> Be punctual with all Before &amp; After Onboarding modules (24h window), attend all invited meetings, and set a Gmail filter (<span className="font-mono">@racforge.com</span> &rarr; Never send to Spam) so RAC Forge emails never land in Spam.
              </li>
            </ul>
          </div>

          {inviteFeedback && (
            <div
              className={`p-3 rounded-lg text-xs border ${
                inviteFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {inviteFeedback.text}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              Invited emails are automatically pre-approved in the Sales Training Window — no manual
              signup approval needed.
            </span>
            <button
              type="submit"
              disabled={sendingInvites}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1F6E82] rounded-lg hover:bg-[#175768] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {sendingInvites ? 'Sending Invitations...' : 'Send Automated BDM Invitation'}
              </span>
            </button>
          </div>
        </form>
      </section>

      {/* Pending Sales BDM Signup Approval Queue */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-600" />
              <span>Sales Team (BDM) Signup Approval Queue</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Unlisted Google sign-ins automatically request Sales Team access here. Approving adds
              them directly to the Sales Team Window. Operations Team remains admin-added only.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setRequestFilter('pending')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                requestFilter === 'pending'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pending{' '}
              <span className="font-mono tabular-nums ml-1 text-amber-700 font-semibold">
                {pendingRequests.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setRequestFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                requestFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Requests{' '}
              <span className="font-mono tabular-nums ml-1 text-slate-500">
                {accessRequests.length}
              </span>
            </button>
          </div>
        </div>

        {approvalFeedback && (
          <div
            className={`mx-6 mt-4 p-3 rounded-lg text-xs border ${
              approvalFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {approvalFeedback.text}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                <th className="py-3 px-5">Applicant</th>
                <th className="py-3 px-4">Requested Window</th>
                <th className="py-3 px-4">Applicant Details / Note</th>
                <th className="py-3 px-4">Requested On</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {visibleRequests.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                    {requestFilter === 'pending'
                      ? 'No pending Sales BDM signup requests at the moment.'
                      : 'No access requests recorded yet.'}
                  </td>
                </tr>
              ) : (
                visibleRequests.map((req) => {
                  const busy = processingEmail === req.email;
                  const reqDefaulter =
                    req.status === 'approved'
                      ? overdueDefaultersByEmail?.[normalizeEmail(req.email)]
                      : undefined;
                  return (
                    <tr
                      key={req.email}
                      className={
                        reqDefaulter ? 'bg-rose-50/35 hover:bg-rose-50/70' : 'hover:bg-slate-50'
                      }
                    >
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold text-slate-900">
                            {req.displayName || req.email}
                          </p>
                          {reqDefaulter && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>Defaulter</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">{req.email}</p>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium text-[#1F6E82] whitespace-nowrap">
                        Sales Team (BDM)
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 max-w-xs">
                        {req.note ? req.note : <span className="text-slate-400">—</span>}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatDateTime(req.createdAt)}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        {req.status === 'pending' ? (
                          <span className="font-semibold text-amber-700">Pending Approval</span>
                        ) : req.status === 'approved' ? (
                          <div>
                            <span className="font-semibold text-emerald-700 block">Approved</span>
                            {reqDefaulter && (
                              <span className="text-[11px] font-mono text-rose-700 font-semibold tabular-nums">
                                {reqDefaulter.overdueCount} overdue (&gt;24h)
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="font-semibold text-rose-700">Declined</span>
                        )}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {req.status !== 'approved' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleApproveRequest(req)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{busy ? 'Saving...' : 'Approve Sales Access'}</span>
                            </button>
                          )}
                          {req.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRejectRequest(req.email)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Decline</span>
                            </button>
                          )}
                          {req.status === 'approved' && (
                            <span className="text-xs text-slate-400 font-mono tabular-nums">
                              {formatDateTime(req.reviewedAt)}
                            </span>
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

      {/* Three Dedicated Access Windows */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <AccessWindowPanel
          team="operations"
          title="Operations Team Window"
          subtitle="Admin-added only · Operations and shared Ops & Sales modules"
          members={operationsMembers}
          trackVideos={operationsVideos}
          adminUid={adminUid}
          overdueDefaultersByEmail={overdueDefaultersByEmail}
        />

        <AccessWindowPanel
          team="sales"
          title="Sales Team Window"
          subtitle="Approved BDMs & admin-added Sales members"
          members={salesMembers}
          trackVideos={salesVideos}
          adminUid={adminUid}
          overdueDefaultersByEmail={overdueDefaultersByEmail}
        />

        <AccessWindowPanel
          team="custom"
          title="Custom Audience Window"
          subtitle="Outside Sales/Ops — custom cohorts & invited learners"
          members={customMembers}
          trackVideos={customVideos}
          adminUid={adminUid}
          overdueDefaultersByEmail={overdueDefaultersByEmail}
        />
      </div>

      {/* Platform Administrators */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 mb-5 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Shield className="w-4 h-4 text-slate-700" />
              <span>Platform Administrators</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Administrators can upload training videos, import questionnaires, approve Sales BDM
              signups, manage team windows, and view all individual reports and activity logs.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {adminsList.filter(
              (a) => !(BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(a.email),
            ).length + BOOTSTRAP_ADMIN_EMAILS.length}{' '}
            admins
          </span>
        </div>

        <form onSubmit={handleAddAdmin} className="flex flex-col sm:flex-row gap-3 mb-5">
          <input
            type="email"
            required
            value={newAdminEmail}
            onChange={(e) => setNewAdminEmail(e.target.value)}
            placeholder="Add co-admin email address..."
            className="flex-1 px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
          />
          <button
            type="submit"
            disabled={addingAdmin}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#133b5c] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>{addingAdmin ? 'Adding...' : 'Add Administrator'}</span>
          </button>
        </form>

        {adminError && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
            {adminError}
          </div>
        )}

        {adminSuccess && (
          <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
            {adminSuccess}
          </div>
        )}

        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
          {BOOTSTRAP_ADMIN_EMAILS.map((primaryEmail) => (
            <div
              key={primaryEmail}
              className="px-4 py-2.5 flex items-center justify-between gap-4"
            >
              <div>
                <p className="text-sm font-medium text-slate-900">{primaryEmail}</p>
                <p className="text-xs text-slate-500">Primary Administrator</p>
              </div>
              <span className="text-xs text-slate-400">Protected</span>
            </div>
          ))}
          {adminsList
            .filter((a) => !(BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(a.email))
            .map((admin) => (
              <div
                key={admin.email}
                className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-50"
              >
                <div>
                  <p className="text-sm font-medium text-slate-900">{admin.email}</p>
                  <p className="text-xs text-slate-500">Co-Administrator</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRemoveAdmin(admin.email)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>
            ))}
        </div>
      </section>

    </div>
  );
};
