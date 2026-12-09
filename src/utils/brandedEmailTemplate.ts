export const RACFORGE_LOGO_URL =
  'https://anticrucified.github.io/MyWebP_Images/images/logo.webp';

export const TRAINING_PORTAL_URL = 'https://training.racforge.com';
export const TRAINING_MAIL_SENDER = 'admin@racforge.com';
export const DEFAULT_COURSE_CERTIFICATE_TITLE =
  'RAC Forge Regulatory Affairs and Compliance Course';

export interface SocialLinksConfig {
  website?: string;
  linkedin?: string;
  youtube?: string;
  instagram?: string;
  x?: string;
}

export interface BrandedEmailOptions {
  /** Dynamic inner HTML generated for the specific event/notification */
  bodyHtml: string;
  /** Optional portal badge shown in the top-right of the header */
  portalLabel?: 'CRM PORTAL' | 'TRAINING ACADEMY' | 'RAC FORGE';
  /** Optional custom sender sign-off block above the footer */
  signOffName?: string;
  signOffDesignation?: string;
  /** Optional override for social URLs */
  socials?: SocialLinksConfig;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function wrapBrandedEmail({
  bodyHtml,
  portalLabel = 'RAC FORGE',
  signOffName = 'RAC Forge Operations Desk',
  signOffDesignation = 'Global Medical Device Regulatory & Compliance',
  socials = {
    website: 'https://racforge.com',
    linkedin: 'https://www.linkedin.com/company/racforge',
    youtube: 'https://www.youtube.com/@racforge',
    instagram: 'https://www.instagram.com/racforge',
    x: 'https://x.com/racforge',
  },
}: BrandedEmailOptions): string {
  const socialItems: { label: string; url: string }[] = [
    ...(socials.website ? [{ label: 'Website', url: socials.website }] : []),
    ...(socials.linkedin ? [{ label: 'LinkedIn', url: socials.linkedin }] : []),
    ...(socials.youtube ? [{ label: 'YouTube', url: socials.youtube }] : []),
    ...(socials.instagram ? [{ label: 'Instagram', url: socials.instagram }] : []),
    ...(socials.x ? [{ label: 'X (Twitter)', url: socials.x }] : []),
  ];

  const socialLinksHtml = socialItems
    .map(
      (item, idx) =>
        `<a href="${item.url}" target="_blank" style="color:#93c5fd;text-decoration:none;font-weight:600;font-size:12px;">${item.label}</a>${
          idx < socialItems.length - 1
            ? `<span style="color:#475569;padding:0 8px;">|</span>`
            : ''
        }`,
    )
    .join('');

  const safeSignOffName = escapeHtml(signOffName);
  const safeSignOffDesignation = escapeHtml(signOffDesignation);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>RAC Forge Pvt. Ltd.</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f1f5f9;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;width:100%;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">

          <!-- ==================== HEADER ==================== -->
          <tr>
            <td style="background-color:#0f172a;padding:20px 24px;border-bottom:3px solid #2563eb;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="vertical-align:middle;padding-right:12px;">
                          <img
                            src="${RACFORGE_LOGO_URL}"
                            alt="RAC Forge Pvt. Ltd."
                            width="44"
                            height="44"
                            style="display:block;width:44px;height:44px;border-radius:8px;object-fit:contain;border:0;background-color:#ffffff;padding:2px;"
                          />
                        </td>
                        <td style="vertical-align:middle;">
                          <div style="font-size:17px;font-weight:700;color:#ffffff;letter-spacing:0.3px;line-height:1.2;">
                            RAC Forge Pvt. Ltd.
                          </div>
                          <div style="font-size:11px;color:#94a3b8;margin-top:3px;letter-spacing:0.4px;">
                            Global Medical Device Regulatory &amp; Compliance
                          </div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;background-color:#1e3a8a;color:#bfdbfe;border:1px solid #3b82f6;font-size:10px;font-weight:700;letter-spacing:0.8px;padding:4px 10px;border-radius:999px;">
                      ${portalLabel}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- ==================== DYNAMIC MIDDLE BODY ==================== -->
          <tr>
            <td style="padding:28px 24px 16px 24px;font-size:14px;line-height:1.65;color:#1e293b;">
              ${bodyHtml}
            </td>
          </tr>

          <!-- ==================== SIGN-OFF BLOCK ==================== -->
          <tr>
            <td style="padding:8px 24px 24px 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #e2e8f0;padding-top:16px;">
                <tr>
                  <td style="font-size:13px;line-height:1.5;color:#334155;">
                    <div style="font-weight:700;color:#0f172a;">${safeSignOffName}</div>
                    <div style="font-size:12px;color:#64748b;margin-top:2px;">${safeSignOffDesignation}</div>
                    <div style="font-size:12px;color:#64748b;margin-top:4px;">
                      Support &amp; Training Desk:
                      <a href="mailto:${TRAINING_MAIL_SENDER}" style="color:#2563eb;text-decoration:none;font-weight:600;">${TRAINING_MAIL_SENDER}</a>
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- ==================== FOOTER ==================== -->
          <tr>
            <td style="background-color:#0f172a;padding:18px 24px;text-align:center;">
              <div style="margin-bottom:8px;">
                ${socialLinksHtml}
              </div>
              <div style="font-size:11px;color:#94a3b8;line-height:1.5;">
                &copy; ${new Date().getFullYear()} RAC Forge Pvt. Ltd. &middot; All Rights Reserved.<br />
                Automated notification dispatched via RAC Forge Training Academy (${TRAINING_PORTAL_URL}).
              </div>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildPortalInvitationEmail(params: {
  recipientEmail: string;
}): { subject: string; html: string } {
  const safeEmail = escapeHtml(params.recipientEmail.trim().toLowerCase());
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Invitation &amp; Trainee Journey: Independent Business Development Manager (BDM)</h1>
    <p style="margin:0 0 14px;">Hello,</p>
    <p style="margin:0 0 14px;">
      Thank you for applying for the <strong>Independent Business Development Manager (BDM)</strong> role at <strong>RAC Forge Pvt. Ltd.</strong> Before starting, please carefully review the nature of work, your step-by-step onboarding journey, and the mandatory guidelines below.
    </p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;color:#78350f;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#b45309;margin-bottom:6px;">Nature of Work — 100% Commission-Based Engagement</div>
          <div style="font-size:13px;line-height:1.6;">
            This is a <strong>completely commission-based independent business development role</strong> with no fixed salary or retainer &mdash; your earnings are generated strictly from verified sales you close for <strong>RAC Forge Pvt. Ltd.</strong> If you agree with these terms and are confident in working and succeeding in a performance-driven setting, please proceed with the training journey below.
          </div>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#64748b;margin-bottom:4px;">Pre-Approved Login Email</div>
          <div style="font-size:14px;font-weight:700;color:#0f172a;font-family:Courier,monospace;margin-bottom:12px;">${safeEmail}</div>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#64748b;margin-bottom:4px;">Training Portal URL</div>
          <div><a href="${safePortal}" style="color:#2563eb;font-weight:700;text-decoration:underline;">${safePortal}</a></div>
        </td>
      </tr>
    </table>

    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0D2C45;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Visit training.racforge.com &amp; Sign In with Google</a>
    </div>

    <h2 style="margin:20px 0 10px;font-size:15px;color:#0f172a;">Your Precise Trainee Journey at RAC Forge Pvt. Ltd.</h2>
    <ol style="margin:0 0 18px;padding-left:20px;color:#334155;font-size:13px;line-height:1.65;">
      <li style="margin-bottom:8px;">
        <strong>Visit Portal &amp; Sign In with Google:</strong> Go to <a href="${safePortal}" style="color:#2563eb;text-decoration:underline;font-weight:600;">${safePortal}</a> and click <strong>&ldquo;Sign in with Google&rdquo;</strong> using <strong>${safeEmail}</strong> (already pre-approved for the Sales BDM track). On first login, enter your legal identity and payout particulars.
      </li>
      <li style="margin-bottom:8px;">
        <strong>Complete Training Modules &amp; Questionnaires:</strong> Watch each assigned <strong>Before-Onboarding</strong> training video in order and pass its proctored questionnaire to unlock the next module.
      </li>
      <li style="margin-bottom:8px;">
        <strong>Earn Preliminary Certificate &amp; Create Your Google Business Profile:</strong> Upon passing the preliminary onboarding assessment, you will receive your <strong>Preliminary Training Certificate</strong>. Once received, you must <strong>create a Google Business Profile</strong> (you may choose any Google Business Profile name as per your wish).
      </li>
      <li style="margin-bottom:8px;">
        <strong>Complete Onboarding, Sign Contractor Agreement &amp; Receive CRM + Email Access:</strong> After completing your onboarding videos and receiving approval on your Sales Contractor Agreement, you will be granted access to the <strong>RAC Forge CRM</strong>, provided with your <strong>official RAC Forge email credentials</strong>, and proceed into After-Onboarding modules toward your <strong>Course Completion Certificate</strong>.
      </li>
    </ol>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;color:#0c4a6e;">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#0369a1;margin-bottom:8px;">Mandatory Trainee &amp; BDM Guidelines</div>
          <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.65;color:#1e293b;">
            <li style="margin-bottom:6px;">
              <strong>Be Punctual With All Modules:</strong> Complete every unlocked and newly added module (both <strong>Before Onboarding</strong> and <strong>After Onboarding</strong>) on time within the active <strong>24-hour completion window</strong>.
            </li>
            <li style="margin-bottom:6px;">
              <strong>Google Business Profile After Preliminary Certificate:</strong> As soon as your Preliminary Certificate is issued, create your Google Business Profile using a business profile name of your choice.
            </li>
            <li style="margin-bottom:6px;">
              <strong>Mandatory Meeting Attendance:</strong> You are required to join <strong>all meetings</strong> for which you receive an invitation.
            </li>
            <li>
              <strong>Whitelist RAC Forge Emails in Gmail (Required):</strong> Apply a Gmail filter right away so no email from <strong>RAC Forge Pvt. Ltd.</strong> ever lands in your Spam folder:
              <div style="margin-top:6px;padding:10px 12px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;color:#334155;">
                <strong>Gmail Filter Steps:</strong> Open Gmail on desktop &rarr; click <strong>Settings (gear icon)</strong> &rarr; <strong>See all settings</strong> &rarr; <strong>Filters and Blocked Addresses</strong> &rarr; <strong>Create a new filter</strong> &rarr; enter <strong><span style="font-family:Courier,monospace;">@racforge.com</span></strong> in the <em>From</em> field &rarr; click <strong>Create filter</strong> &rarr; check <strong>&ldquo;Never send it to Spam&rdquo;</strong> &rarr; click <strong>Create filter</strong>. (You may also search Google for <em>&ldquo;Gmail create filter never send it to spam&rdquo;</em> if your view differs.)
              </div>
            </li>
          </ul>
        </td>
      </tr>
    </table>
  `;

  return {
    subject: 'Invitation & Trainee Journey — Independent Business Development Manager (RAC Forge Pvt. Ltd.)',
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Talent & Training Administration',
    }),
  };
}

export function buildSignupRequestReceivedEmail(params: {
  recipientEmail: string;
  displayName?: string;
}): { subject: string; html: string } {
  const safeEmail = escapeHtml(params.recipientEmail.trim().toLowerCase());
  const rawName = (params.displayName ?? '').trim() || params.recipientEmail.split('@')[0] || 'Applicant';
  const safeName = escapeHtml(rawName);
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Signup Request Received — Pending Admin Approval</h1>
    <p style="margin:0 0 14px;">Hello ${safeName},</p>
    <p style="margin:0 0 14px;">
      Thank you for registering on the <strong>RAC Forge Training Academy Portal</strong>. Your access request has been logged and routed to our administration team for verification and approval.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;color:#78350f;">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:6px;">Please Check Your Email Regularly</div>
          <div style="font-size:13px;line-height:1.6;">
            Once an administrator approves your account (<strong>${safeEmail}</strong>), you will automatically receive an approval &amp; welcome email from <strong>${TRAINING_MAIL_SENDER}</strong>. Please monitor your inbox (and spam/promotions folder) so you can start your modules promptly within the 24-hour completion window.
          </div>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 12px;font-size:13px;color:#475569;">
      You can also keep <a href="${safePortal}" style="color:#2563eb;text-decoration:underline;font-weight:600;">${safePortal}</a> open — your screen unlocks automatically the moment your access is approved.
    </p>
  `;

  return {
    subject: 'RAC Forge Training Portal — Your Signup Request Is Pending Approval',
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Training Administration',
    }),
  };
}

export function buildTraineeWelcomeEmail(params: {
  toEmail: string;
  toName?: string;
  teamLabel: string;
  isSalesTeam: boolean;
}): { subject: string; html: string } {
  const safeEmail = escapeHtml(params.toEmail.trim().toLowerCase());
  const rawName = (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Trainee';
  const safeName = escapeHtml(rawName);
  const safeTeamLabel = escapeHtml(params.teamLabel);
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const salesNatureNotice = params.isSalesTeam
    ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;color:#78350f;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#b45309;margin-bottom:6px;">Nature of Work — 100% Commission-Based BDM Role</div>
          <div style="font-size:13px;line-height:1.6;">
            Please ensure you understand and agree that the <strong>Independent Business Development Manager (BDM)</strong> role is <strong>completely commission-based</strong>, with earnings generated strictly from verified sales you close.
          </div>
        </td>
      </tr>
    </table>`
    : '';

  const salesJourneyAndRules = params.isSalesTeam
    ? `
    <ol style="margin:0 0 18px;padding-left:20px;color:#334155;font-size:13px;line-height:1.65;">
      <li style="margin-bottom:8px;"><strong>Visit &amp; Sign In with Google:</strong> Open <a href="${safePortal}" style="color:#2563eb;text-decoration:underline;">${safePortal}</a>, click <strong>Sign in with Google</strong> using <strong>${safeEmail}</strong>, and submit your first-login profile details.</li>
      <li style="margin-bottom:8px;"><strong>Complete Modules &amp; Questionnaires:</strong> Watch each training module in sequence and pass its proctored questionnaire within <strong>24 hours</strong> of unlock.</li>
      <li style="margin-bottom:8px;"><strong>Preliminary Certificate &amp; Google Business Profile:</strong> Once you earn your <strong>Preliminary Training Certificate</strong>, create a <strong>Google Business Profile</strong> (you can choose the business profile name as per your wish).</li>
      <li style="margin-bottom:8px;"><strong>Contractor Agreement, CRM &amp; Email Credentials:</strong> After completing the onboarding videos and getting your Sales Contractor Agreement approved, you will receive access to the <strong>RAC Forge CRM</strong> along with your <strong>official RAC Forge email credentials</strong>, followed by After-Onboarding modules.</li>
    </ol>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;">
      <tr>
        <td style="padding:15px 18px;color:#1e293b;font-size:13px;line-height:1.6;">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#0369a1;margin-bottom:6px;">Key Guidelines</div>
          <ul style="margin:0;padding-left:18px;">
            <li style="margin-bottom:5px;">Stay punctual in completing all newly added modules (both Before and After Onboarding).</li>
            <li style="margin-bottom:5px;">Join every meeting to which you are invited.</li>
            <li>Set a Gmail filter (<em>Settings &rarr; See all settings &rarr; Filters and Blocked Addresses &rarr; Create a new filter &rarr; From: <span style="font-family:Courier,monospace;">@racforge.com</span> &rarr; Never send it to Spam</em>) so no email from <strong>RAC Forge Pvt. Ltd.</strong> lands in Spam. (Search Google for Gmail filter steps if needed.)</li>
          </ul>
        </td>
      </tr>
    </table>`
    : `
    <ol style="margin:0;padding-left:20px;color:#334155;">
      <li style="margin-bottom:6px;"><strong>Sign in with Google:</strong> Visit <a href="${safePortal}" style="color:#2563eb;text-decoration:underline;">${safePortal}</a> using <strong>${safeEmail}</strong>.</li>
      <li style="margin-bottom:6px;"><strong>Submit Your First-Login Profile:</strong> Enter your full legal name, reachable phone number, country, and contact email.</li>
      <li style="margin-bottom:6px;"><strong>Complete Assigned Modules &amp; Assessments:</strong> Watch each assigned training video in sequence and pass its knowledge questionnaire to unlock the next module.</li>
      <li><strong>24-Hour Per-Video Window:</strong> Complete each unlocked video and its questionnaire within <strong>24 hours</strong> of access approval or finishing the previous module to stay in good standing.</li>
    </ol>`;

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Your Training Portal Access Is Approved</h1>
    <p style="margin:0 0 14px;">Hello ${safeName},</p>
    <p style="margin:0 0 14px;">
      Welcome to <strong>RAC Forge Pvt. Ltd.</strong>! Your access to the <strong>RAC Forge Training Academy</strong> has been approved for the <strong>${safeTeamLabel}</strong> track.
    </p>
    ${salesNatureNotice}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#64748b;margin-bottom:4px;">Approved Login Email</div>
          <div style="font-size:15px;font-weight:700;color:#0f172a;font-family:Courier,monospace;margin-bottom:12px;">${safeEmail}</div>
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#64748b;margin-bottom:4px;">Training Portal Link</div>
          <div><a href="${safePortal}" style="color:#2563eb;font-weight:700;text-decoration:underline;">${safePortal}</a></div>
        </td>
      </tr>
    </table>
    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0f172a;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Visit training.racforge.com &amp; Sign In with Google</a>
    </div>
    <h2 style="margin:18px 0 8px;font-size:15px;color:#0f172a;">Your Onboarding Journey</h2>
    ${salesJourneyAndRules}
  `;

  return {
    subject: `Welcome to RAC Forge Training Portal — ${params.teamLabel} Access Approved`,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Training Administration',
    }),
  };
}

export function buildOnboardingCompletedEmail(params: {
  learnerName: string;
  trackLabel: string;
}): { subject: string; html: string } {
  const safeName = escapeHtml(params.learnerName.trim() || 'Learner');
  const safeTrack = escapeHtml(params.trackLabel.trim() || 'Training Program');
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Onboarding Training Videos Completed</h1>
    <p style="margin:0 0 14px;">Congratulations ${safeName},</p>
    <p style="margin:0 0 14px;">
      You have successfully completed all required <strong>onboarding training videos and assessments</strong> for the <strong>${safeTrack}</strong> track at <strong>RAC Forge Pvt. Ltd.</strong>
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;color:#065f46;">
          <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;margin-bottom:4px;">Onboarding Milestone Recorded</div>
          <div style="font-size:13px;line-height:1.6;">
            Your onboarding completion has been logged in our training records. Please check the Training Portal for your next stage modules, contractor agreement steps (if applicable), and downloadable certificates.
          </div>
        </td>
      </tr>
    </table>
    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0f172a;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Return to Training Portal</a>
    </div>
  `;

  return {
    subject: `Congratulations ${params.learnerName.trim() || ''} — Onboarding Training Completed`,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Training Academy',
    }),
  };
}

export function buildCertificateIssuedEmail(params: {
  certificateType: 'preliminary' | 'course_completion';
  learnerName: string;
  certificateId: string;
  issueDate: string;
  roleTitle?: string;
  courseTitle?: string;
  videoTitle?: string;
}): { subject: string; html: string } {
  const isPreliminary = params.certificateType === 'preliminary';
  const safeName = escapeHtml(params.learnerName.trim() || 'Learner');
  const safeCertId = escapeHtml(params.certificateId.trim());
  const safeDate = escapeHtml(params.issueDate.trim());
  const resolvedRoleTitle =
    (params.roleTitle ?? '').trim() || 'Regulatory Affairs and Compliance Expert';
  const safeRoleTitle = escapeHtml(resolvedRoleTitle);
  const resolvedCourseTitle = isPreliminary
    ? `Preliminary Training Program — ${resolvedRoleTitle}`
    : (params.courseTitle ?? '').trim() || DEFAULT_COURSE_CERTIFICATE_TITLE;
  const safeCourseTitle = escapeHtml(resolvedCourseTitle);
  const safeVideoTitle = escapeHtml((params.videoTitle ?? '').trim());
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const certificateHeading = isPreliminary
    ? 'PRELIMINARY TRAINING CERTIFICATE'
    : 'COURSE COMPLETION CERTIFICATE';

  const citationCopy = isPreliminary
    ? `has successfully completed all required Preliminary Training modules and passed the mandatory assessments for the <strong>${safeRoleTitle}</strong> role prior to onboarding with <strong>RAC Forge Private Limited</strong>.`
    : `has successfully completed the <strong>${safeCourseTitle}</strong> for the <strong>${safeRoleTitle}</strong> role and passed all required regulatory and compliance assessments conducted by <strong>RAC Forge Private Limited</strong>.`;

  const accentBorder = isPreliminary ? '#1F6E82' : '#B59449';
  const accentBg = isPreliminary ? '#f0fdfa' : '#fffbeb';
  const accentText = isPreliminary ? '#0D2C45' : '#78350f';

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">
      ${isPreliminary ? `Preliminary Certificate Awarded (${safeRoleTitle})` : `Course Completion Certificate Awarded (${safeRoleTitle})`}
    </h1>
    <p style="margin:0 0 14px;">Congratulations ${safeName},</p>
    <p style="margin:0 0 18px;">
      We are pleased to formally recognize your achievement at <strong>RAC Forge Private Limited</strong>. Below is your official digital certificate summary. You can download or print your full-page A4 landscape PDF copy directly inside the Training Portal at any time.
    </p>

    <!-- Styled Certificate Plaque -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;background-color:#0f172a;padding:6px;border-radius:10px;">
      <tr>
        <td style="background-color:#ffffff;border:2px solid ${accentBorder};border-radius:6px;padding:24px 20px;text-align:center;">
          <img
            src="${RACFORGE_LOGO_URL}"
            alt="RAC Forge Private Limited"
            width="42"
            height="42"
            style="display:block;margin:0 auto 10px;width:42px;height:42px;object-fit:contain;"
          />
          <div style="font-size:11px;font-weight:700;letter-spacing:2px;color:${accentBorder};text-transform:uppercase;">
            RAC FORGE PRIVATE LIMITED &middot; TRAINING ACADEMY
          </div>
          <div style="font-size:19px;font-weight:700;letter-spacing:1.2px;color:#0f172a;margin-top:8px;">
            ${certificateHeading}
          </div>
          <div style="font-size:11px;font-weight:700;letter-spacing:0.9px;color:${accentBorder};text-transform:uppercase;margin-top:6px;">
            FOR THE ${safeRoleTitle.toUpperCase()} ROLE
          </div>
          <div style="font-size:12px;color:#64748b;margin-top:12px;text-transform:uppercase;letter-spacing:0.8px;">
            This certifies that
          </div>
          <div style="font-size:24px;font-weight:700;color:#0D2C45;margin:8px 0;font-family:Georgia,'Times New Roman',serif;">
            ${safeName}
          </div>
          <div style="font-size:13px;line-height:1.6;color:#334155;max-width:480px;margin:0 auto 16px;">
            ${citationCopy}
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #e2e8f0;padding-top:12px;margin-top:8px;">
            <tr>
              <td align="left" style="font-size:11px;color:#475569;">
                <span style="color:#64748b;">Certificate ID:</span><br />
                <strong style="font-family:Courier,monospace;color:#0f172a;">${safeCertId}</strong>
              </td>
              <td align="center" style="font-size:11px;color:#475569;">
                <span style="color:#64748b;">Authorized Signatory:</span><br />
                <strong style="color:#0D2C45;">Atul Sharma Sankhyayan</strong>
              </td>
              <td align="right" style="font-size:11px;color:#475569;">
                <span style="color:#64748b;">Date of Issue:</span><br />
                <strong style="color:#0f172a;">${safeDate}</strong>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    ${
      safeVideoTitle
        ? `<div style="margin:12px 0 18px;padding:10px 14px;background-color:${accentBg};border:1px solid ${accentBorder};border-radius:8px;font-size:12px;color:${accentText};">
            <strong>Final Milestone Module:</strong> ${safeVideoTitle}
          </div>`
        : ''
    }

    <div style="margin:20px 0 8px;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0D2C45;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Download Official Full-Page A4 PDF Certificate</a>
    </div>
  `;

  const subject = isPreliminary
    ? `Preliminary Certificate (${resolvedRoleTitle}) Awarded — ${params.learnerName.trim() || 'RAC Forge Trainee'}`
    : `Course Completion Certificate (${resolvedRoleTitle}) — ${params.learnerName.trim() || 'RAC Forge Graduate'}`;

  return {
    subject,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'Atul Sharma Sankhyayan',
      signOffDesignation: 'Authorized Signatory · RAC Forge Private Limited',
    }),
  };
}

export function buildFirstLoginProfileConfirmedEmail(params: {
  recipientEmail: string;
  legalName: string;
  phone: string;
  country: string;
  nationalIdNumber: string;
  address: string;
  preferredPaymentMethod?: string;
}): { subject: string; html: string } {
  const safeName = escapeHtml(params.legalName.trim() || 'Team Member');
  const safeEmail = escapeHtml(params.recipientEmail.trim().toLowerCase());
  const safePhone = escapeHtml(params.phone.trim());
  const safeCountry = escapeHtml(params.country.trim());
  const safeNationalId = escapeHtml(params.nationalIdNumber.trim());
  const safeAddress = escapeHtml(params.address.trim());
  const safePayment = escapeHtml((params.preferredPaymentMethod ?? 'PayPal').trim() || 'PayPal');
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Identity &amp; Agreement Profile Saved</h1>
    <p style="margin:0 0 14px;">Hello ${safeName},</p>
    <p style="margin:0 0 14px;">
      Your verified first-login onboarding profile has been saved in the <strong>RAC Forge Training Academy Portal</strong> and linked to your contractor &amp; certificate records.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;font-size:13px;line-height:1.65;color:#1e293b;">
          <div><strong>Legal Name:</strong> ${safeName}</div>
          <div><strong>Verified Gmail:</strong> <span style="font-family:Courier,monospace;">${safeEmail}</span></div>
          <div><strong>Phone:</strong> <span style="font-family:Courier,monospace;">${safePhone}</span></div>
          <div><strong>Country:</strong> ${safeCountry}</div>
          <div><strong>National ID No.:</strong> <span style="font-family:Courier,monospace;">${safeNationalId}</span></div>
          <div><strong>Address:</strong> ${safeAddress}</div>
          <div><strong>Preferred Payout Method:</strong> ${safePayment}</div>
        </td>
      </tr>
    </table>
    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0D2C45;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Continue Training Modules</a>
    </div>
  `;

  return {
    subject: 'RAC Forge Training Portal — Identity & Agreement Profile Verified',
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Training Administration',
    }),
  };
}

export function buildAccessRequestDeclinedEmail(params: {
  toEmail: string;
  toName?: string;
  remark?: string;
}): { subject: string; html: string } {
  const safeName = escapeHtml(
    (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Applicant',
  );
  const safeEmail = escapeHtml(params.toEmail.trim().toLowerCase());
  const safeRemark = escapeHtml(
    (params.remark ?? '').trim() ||
      'Your application did not meet our current Sales Team BDM intake criteria.',
  );
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Sales BDM Access Request Update</h1>
    <p style="margin:0 0 14px;">Hello ${safeName},</p>
    <p style="margin:0 0 14px;">
      Thank you for your interest in the <strong>Independent Business Development Manager (BDM)</strong> training track at <strong>RAC Forge Pvt. Ltd.</strong> At this time, your request for <strong>${safeEmail}</strong> was declined by an administrator.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#fff1f2;border:1px solid #fecdd3;border-radius:8px;">
      <tr>
        <td style="padding:14px 16px;color:#881337;font-size:13px;line-height:1.6;">
          <strong>Administrator Remark:</strong> ${safeRemark}
        </td>
      </tr>
    </table>
    <p style="margin:0 0 16px;font-size:13px;color:#475569;">
      If you would like to update your details and resubmit your request, sign back in at <a href="${safePortal}" style="color:#2563eb;text-decoration:underline;">${safePortal}</a>.
    </p>
  `;

  return {
    subject: 'RAC Forge Training Portal — Update on Your Sales BDM Access Request',
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Training Administration',
    }),
  };
}

export function buildAccessRevokedEmail(params: {
  toEmail: string;
  toName?: string;
  teamLabel: string;
}): { subject: string; html: string } {
  const safeName = escapeHtml(
    (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Team Member',
  );
  const safeTeam = escapeHtml(params.teamLabel);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Training Access Window Updated</h1>
    <p style="margin:0 0 14px;">Hello ${safeName},</p>
    <p style="margin:0 0 14px;">
      Please note that your access to the <strong>${safeTeam}</strong> window on the RAC Forge Training Portal has been revoked by an administrator.
    </p>
    <p style="margin:0;font-size:13px;color:#475569;">
      If you believe this was done in error, please reply to <a href="mailto:${TRAINING_MAIL_SENDER}" style="color:#2563eb;">${TRAINING_MAIL_SENDER}</a>.
    </p>
  `;

  return {
    subject: `RAC Forge Training Portal — ${params.teamLabel} Access Updated`,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Training Administration',
    }),
  };
}

export function buildNewModuleAssignedEmail(params: {
  videoTitle: string;
  stageLabel: string;
  passingScore: number;
}): { subject: string; html: string } {
  const safeTitle = escapeHtml(params.videoTitle.trim());
  const safeStage = escapeHtml(params.stageLabel.trim());
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">New Training Module Published</h1>
    <p style="margin:0 0 14px;">Hello,</p>
    <p style="margin:0 0 14px;">
      A new training module has been added to your track on the <strong>RAC Forge Training Academy Portal</strong>:
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;font-size:13px;line-height:1.6;">
          <div style="font-size:15px;font-weight:700;color:#0f172a;margin-bottom:4px;">${safeTitle}</div>
          <div style="color:#475569;">Stage: <strong>${safeStage}</strong> &middot; Passing Score: <strong>${params.passingScore}%</strong></div>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 16px;font-size:13px;color:#475569;">
      Remember to complete unlocked modules and their assessment within your 24-hour completion window.
    </p>
    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0D2C45;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Open Training Module</a>
    </div>
  `;

  return {
    subject: `New RAC Forge Training Module: ${params.videoTitle.trim()}`,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Training Administration',
    }),
  };
}

export function buildSalesContractInvitedEmail(params: {
  toEmail: string;
  toName?: string;
  contractRefNo: string;
  trainingDeadline?: string;
  invitedNote?: string;
}): { subject: string; html: string } {
  const safeName = escapeHtml(
    (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Candidate',
  );
  const safeEmail = escapeHtml(params.toEmail.trim().toLowerCase());
  const safeRef = escapeHtml(params.contractRefNo.trim());
  const safeDeadline = escapeHtml((params.trainingDeadline ?? '').trim());
  const safeNote = escapeHtml((params.invitedNote ?? '').trim());
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Sales Contractor Agreement Ready for Digital Signing</h1>
    <p style="margin:0 0 14px;">Hello ${safeName},</p>
    <p style="margin:0 0 14px;">
      An official <strong>Independent Business Development Manager (BDM) Contractor Agreement</strong> with <strong>RAC Forge Pvt. Ltd.</strong> has been issued to <strong>${safeEmail}</strong>.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;font-size:13px;line-height:1.65;">
          <div><strong>Contract Reference:</strong> <span style="font-family:Courier,monospace;">${safeRef || 'Assigned on Portal'}</span></div>
          ${safeDeadline ? `<div><strong>Training Deadline:</strong> ${safeDeadline}</div>` : ''}
          ${safeNote ? `<div><strong>Administrator Note:</strong> ${safeNote}</div>` : ''}
        </td>
      </tr>
    </table>
    <p style="margin:0 0 16px;font-size:13px;color:#475569;">
      Signing and submitting this agreement unlocks your After-Onboarding training modules and enables CRM login clearance once verified.
    </p>
    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#1F6E82;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Review &amp; Sign Agreement</a>
    </div>
  `;

  return {
    subject: `Action Required: Sign Your RAC Forge Sales Contractor Agreement (${params.contractRefNo})`,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'Atul Sharma Sankhyayan',
      signOffDesignation: 'Authorized Signatory · RAC Forge Private Limited',
    }),
  };
}

export function buildSalesContractSubmittedLearnerEmail(params: {
  learnerName: string;
  recipientEmail: string;
  contractRefNo: string;
  countryName: string;
}): { subject: string; html: string } {
  const safeName = escapeHtml(params.learnerName.trim() || 'Contractor');
  const safeRef = escapeHtml(params.contractRefNo.trim() || 'Pending');
  const safeCountry = escapeHtml(params.countryName.trim() || 'India');
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Signed Agreement Submitted — Under Admin Review</h1>
    <p style="margin:0 0 14px;">Hello ${safeName},</p>
    <p style="margin:0 0 14px;">
      We have received your signed <strong>Sales Contractor Agreement</strong> (Ref: <span style="font-family:Courier,monospace;">${safeRef}</span>, Jurisdiction: <strong>${safeCountry}</strong>).
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;">
      <tr>
        <td style="padding:14px 16px;color:#065f46;font-size:13px;line-height:1.6;">
          <strong>Next Steps:</strong> Your After-Onboarding training modules are now unlocked. Once our authorized signatory approves your agreement, your countersigned PDF and RAC Forge CRM login will be activated automatically.
        </td>
      </tr>
    </table>
    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0D2C45;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Continue to Training Portal</a>
    </div>
  `;

  return {
    subject: `Sales Contractor Agreement Received (${params.contractRefNo}) — RAC Forge Pvt. Ltd.`,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Contract Administration',
    }),
  };
}

export function buildSalesContractApprovedEmail(params: {
  toEmail: string;
  toName?: string;
  contractRefNo: string;
  remark?: string;
}): { subject: string; html: string } {
  const safeName = escapeHtml(
    (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Partner',
  );
  const safeRef = escapeHtml(params.contractRefNo.trim());
  const safeRemark = escapeHtml((params.remark ?? '').trim());
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Sales Contractor Agreement Approved — CRM Unlocked</h1>
    <p style="margin:0 0 14px;">Congratulations ${safeName},</p>
    <p style="margin:0 0 14px;">
      Your <strong>Sales Contractor Agreement</strong> (<span style="font-family:Courier,monospace;">${safeRef}</span>) has been reviewed and officially approved by <strong>RAC Forge Pvt. Ltd.</strong>
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;color:#065f46;font-size:13px;line-height:1.65;">
          <div><strong>Countersigned PDF:</strong> Available for immediate download inside the Sales Contract tab.</div>
          <div><strong>RAC Forge CRM Access:</strong> Your email is now <strong>cleared for CRM login</strong>.</div>
          ${safeRemark ? `<div style="margin-top:6px;"><strong>Signatory Remark:</strong> ${safeRemark}</div>` : ''}
        </td>
      </tr>
    </table>
    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0D2C45;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Download Signed Agreement PDF</a>
    </div>
  `;

  return {
    subject: `Approved: Sales Contractor Agreement (${params.contractRefNo}) & CRM Access Unlocked`,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'Atul Sharma Sankhyayan',
      signOffDesignation: 'Authorized Signatory · RAC Forge Private Limited',
    }),
  };
}

export function buildSalesContractChangesRequestedEmail(params: {
  toEmail: string;
  toName?: string;
  contractRefNo: string;
  remark: string;
}): { subject: string; html: string } {
  const safeName = escapeHtml(
    (params.toName ?? '').trim() || params.toEmail.split('@')[0] || 'Contractor',
  );
  const safeRef = escapeHtml(params.contractRefNo.trim());
  const safeRemark = escapeHtml(params.remark.trim());
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">Action Required: Updates Requested on Your Sales Contract</h1>
    <p style="margin:0 0 14px;">Hello ${safeName},</p>
    <p style="margin:0 0 14px;">
      An administrator has reviewed your submitted Sales Contractor Agreement (<span style="font-family:Courier,monospace;">${safeRef}</span>) and requested revisions before final approval.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;color:#78350f;font-size:13px;line-height:1.6;">
          <strong>Administrator Remark:</strong> ${safeRemark}
        </td>
      </tr>
    </table>
    <div style="margin:20px 0;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0D2C45;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:8px;">Update &amp; Re-Submit Agreement</a>
    </div>
  `;

  return {
    subject: `Updates Requested: Sales Contractor Agreement (${params.contractRefNo})`,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Contract Administration',
    }),
  };
}

export type AdminAlertEventType =
  | 'signup_request_submitted'
  | 'first_login_profile_completed'
  | 'sales_contract_submitted'
  | 'onboarding_completed'
  | 'certificate_issued'
  | 'proctoring_alert';

export function buildAdminAlertEmail(params: {
  eventType: AdminAlertEventType;
  learnerEmail: string;
  learnerName: string;
  detailLines: Array<{ label: string; value: string }>;
  headline: string;
  summary: string;
  subject: string;
}): { subject: string; html: string } {
  const safeHeadline = escapeHtml(params.headline);
  const safeSummary = escapeHtml(params.summary);
  const safeLearnerName = escapeHtml(params.learnerName);
  const safeLearnerEmail = escapeHtml(params.learnerEmail);
  const safePortal = escapeHtml(TRAINING_PORTAL_URL);

  const rowsHtml = params.detailLines
    .filter((item) => item.value.trim().length > 0)
    .map(
      (item) =>
        `<div style="margin-bottom:4px;"><strong>${escapeHtml(item.label)}:</strong> ${escapeHtml(item.value)}</div>`,
    )
    .join('');

  const bodyHtml = `
    <h1 style="margin:0 0 10px;font-size:19px;line-height:1.3;color:#0f172a;">${safeHeadline}</h1>
    <p style="margin:0 0 14px;">${safeSummary}</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <tr>
        <td style="padding:16px 18px;font-size:13px;line-height:1.6;color:#1e293b;">
          <div style="margin-bottom:4px;"><strong>User Name:</strong> ${safeLearnerName}</div>
          <div style="margin-bottom:8px;"><strong>Google Account:</strong> <span style="font-family:Courier,monospace;">${safeLearnerEmail}</span></div>
          ${rowsHtml}
        </td>
      </tr>
    </table>
    <div style="margin:20px 0 8px;">
      <a href="${safePortal}" style="display:inline-block;background-color:#0D2C45;color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;padding:11px 20px;border-radius:8px;">Open Admin Portal</a>
    </div>
  `;

  return {
    subject: params.subject,
    html: wrapBrandedEmail({
      bodyHtml,
      portalLabel: 'TRAINING ACADEMY',
      signOffName: 'RAC Forge Automated Alerts',
      signOffDesignation: 'Training Portal Event Monitor',
    }),
  };
}

