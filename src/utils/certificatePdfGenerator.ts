import { jsPDF } from 'jspdf';
import type {
  CustomAudienceRecord,
  TeamAccessRecord,
  TrackSegment,
  TrainingVideo,
  UserVideoProgress,
} from '../types';
import {
  DEFAULT_COURSE_CERTIFICATE_TITLE,
  RACFORGE_LOGO_URL,
} from './brandedEmailTemplate';
import {
  AUTHORIZED_SIGNATORY_NAME,
  AUTHORIZED_SIGNATORY_TITLE,
  COMPANY_LEGAL_NAME,
  loadAuthorizedSignatureForPdf,
  loadOfficialStampForPdf,
  loadRacForgeLogoForPdf,
} from './officialAssets';

export type CertificateKind = 'preliminary' | 'course_completion';
export type CertificateRoleKey = 'sales' | 'operations';

export interface CertificateRoleCopy {
  roleKey: CertificateRoleKey;
  roleTitle: string;
  shortCode: string;
  preliminaryHeading: string;
  completionHeading: string;
  defaultCourseTitle: string;
}

export const CERTIFICATE_ROLE_CONFIG: Record<CertificateRoleKey, CertificateRoleCopy> = {
  sales: {
    roleKey: 'sales',
    roleTitle: 'Independent Business Development Manager',
    shortCode: 'IBDM',
    preliminaryHeading: 'PRELIMINARY CERTIFICATE — INDEPENDENT BUSINESS DEVELOPMENT MANAGER ROLE',
    completionHeading:
      'COURSE COMPLETION CERTIFICATE — INDEPENDENT BUSINESS DEVELOPMENT MANAGER ROLE',
    defaultCourseTitle: 'Independent Business Development Manager Onboarding & Compliance Course',
  },
  operations: {
    roleKey: 'operations',
    roleTitle: 'Regulatory Affairs and Compliance Expert',
    shortCode: 'RACE',
    preliminaryHeading: 'PRELIMINARY CERTIFICATE — REGULATORY AFFAIRS AND COMPLIANCE EXPERT ROLE',
    completionHeading:
      'COURSE COMPLETION CERTIFICATE — REGULATORY AFFAIRS AND COMPLIANCE EXPERT ROLE',
    defaultCourseTitle: DEFAULT_COURSE_CERTIFICATE_TITLE,
  },
};

export function resolveCertificateRoleKey(
  track?: TrackSegment,
  audiences?: TrackSegment[],
): CertificateRoleKey {
  if (track === 'sales') return 'sales';
  if (track === 'operations') return 'operations';
  if (audiences?.includes('sales') && !audiences.includes('operations')) {
    return 'sales';
  }
  return 'operations';
}

export interface ResolvedCertificateAudience {
  roleKey: CertificateRoleKey;
  customCertificateTitle?: string;
  audienceId?: string;
  audienceName?: string;
}

/**
 * Resolves the certificate title/role for any learner email based on their audience memberships.
 * When an email belongs to multiple audiences, selects the most recently completed training audience.
 */
export function resolveCertificateAudienceFromHistory(params: {
  activeTrack?: TrackSegment;
  activeCustomAudience?: CustomAudienceRecord | null;
  videoAudiences?: TrackSegment[];
  teamAccess?: TeamAccessRecord | null;
  customAudiences?: CustomAudienceRecord[];
  userProgress?: Record<string, UserVideoProgress>;
  videos?: TrainingVideo[];
  isAdmin?: boolean;
}): ResolvedCertificateAudience {
  const {
    activeTrack,
    activeCustomAudience,
    videoAudiences,
    teamAccess,
    customAudiences = [],
    userProgress = {},
    videos = [],
    isAdmin = false,
  } = params;

  const audienceById = new Map<string, CustomAudienceRecord>();
  customAudiences.forEach((a) => audienceById.set(a.id, a));

  const memberAudienceIds = new Set<string>(teamAccess?.customAudienceIds ?? []);
  const canUseAudience = (audId: string): boolean =>
    Boolean(audId && audienceById.has(audId) && (isAdmin || memberAudienceIds.has(audId)));

  // 1. If the learner just completed inside a specific Named Custom Audience window, use it directly
  if (activeCustomAudience) {
    return {
      roleKey: 'operations',
      customCertificateTitle: activeCustomAudience.certificateTitle || activeCustomAudience.name,
      audienceId: activeCustomAudience.id,
      audienceName: activeCustomAudience.name,
    };
  }

  // 2. If the learner belongs to multiple audiences (or is viewing a shared track), resolve by most recently completed training
  const passedRecords = Object.values(userProgress)
    .filter((p) => p.passed)
    .sort((a, b) => {
      const aMs = a.completedAt?.toMillis?.() ?? a.lastAccessedAt?.toMillis?.() ?? 0;
      const bMs = b.completedAt?.toMillis?.() ?? b.lastAccessedAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });

  const videoById = new Map<string, TrainingVideo>();
  videos.forEach((v) => videoById.set(v.id, v));

  for (const rec of passedRecords) {
    if (rec.completedAudienceId && canUseAudience(rec.completedAudienceId)) {
      const aud = audienceById.get(rec.completedAudienceId)!;
      return {
        roleKey: 'operations',
        customCertificateTitle: aud.certificateTitle || aud.name,
        audienceId: aud.id,
        audienceName: aud.name,
      };
    }
    if (rec.completedTrack === 'sales' && (isAdmin || teamAccess?.salesAccess || activeTrack === 'sales')) {
      return { roleKey: 'sales', audienceName: 'Sales Team (BDM)' };
    }
    if (
      rec.completedTrack === 'operations' &&
      (isAdmin || teamAccess?.operationsAccess || activeTrack === 'operations')
    ) {
      return { roleKey: 'operations', audienceName: 'Operations Team' };
    }
    const vid = videoById.get(rec.videoId);
    if (vid?.customAudienceIds && vid.customAudienceIds.length > 0) {
      const matchedAudId = vid.customAudienceIds.find((id) => canUseAudience(id));
      if (matchedAudId) {
        const aud = audienceById.get(matchedAudId)!;
        return {
          roleKey: 'operations',
          customCertificateTitle: aud.certificateTitle || aud.name,
          audienceId: aud.id,
          audienceName: aud.name,
        };
      }
    }
  }

  // 3. Fallback: active track or user's first custom audience membership
  if (activeTrack === 'sales') {
    return { roleKey: 'sales', audienceName: 'Sales Team (BDM)' };
  }
  if (activeTrack === 'operations') {
    return { roleKey: 'operations', audienceName: 'Operations Team' };
  }
  for (const audId of memberAudienceIds) {
    const aud = audienceById.get(audId);
    if (aud) {
      return {
        roleKey: 'operations',
        customCertificateTitle: aud.certificateTitle || aud.name,
        audienceId: aud.id,
        audienceName: aud.name,
      };
    }
  }

  const fallbackRole = resolveCertificateRoleKey(activeTrack, videoAudiences);
  return {
    roleKey: fallbackRole,
    audienceName: fallbackRole === 'sales' ? 'Sales Team (BDM)' : 'Operations Team',
  };
}

export function getCertificateDisplayDetails(params: {
  certificateType: CertificateKind;
  roleKey: CertificateRoleKey;
  courseTitle?: string;
  customCertificateTitle?: string;
}): {
  mainTitle: string;
  roleBanner: string;
  resolvedCourse: string;
  citation: string;
  fileSlug: string;
} {
  const roleInfo = CERTIFICATE_ROLE_CONFIG[params.roleKey] ?? CERTIFICATE_ROLE_CONFIG.operations;
  const isPreliminary = params.certificateType === 'preliminary';
  const customTitle = (params.customCertificateTitle ?? '').trim();
  const resolvedCourse =
    (params.courseTitle ?? '').trim() || customTitle || roleInfo.defaultCourseTitle;

  if (customTitle) {
    const customSlug =
      customTitle
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 24) || 'Custom';
    if (isPreliminary) {
      return {
        mainTitle: 'PRELIMINARY TRAINING CERTIFICATE',
        roleBanner: customTitle.toUpperCase(),
        resolvedCourse,
        citation: `for successfully completing all required Preliminary Training modules and passing the mandatory competency assessments for ${customTitle} with ${COMPANY_LEGAL_NAME}.`,
        fileSlug: `Preliminary_${customSlug}`,
      };
    }
    return {
      mainTitle: 'COURSE COMPLETION CERTIFICATE',
      roleBanner: customTitle.toUpperCase(),
      resolvedCourse,
      citation: `for successfully completing the ${resolvedCourse} program, fulfilling all sequential curriculum modules, and passing all required assessments conducted by ${COMPANY_LEGAL_NAME}.`,
      fileSlug: `Course_Completion_${customSlug}`,
    };
  }

  if (isPreliminary) {
    return {
      mainTitle: 'PRELIMINARY TRAINING CERTIFICATE',
      roleBanner: `FOR THE ${roleInfo.roleTitle.toUpperCase()} ROLE`,
      resolvedCourse,
      citation: `for successfully completing all required Preliminary Training modules and passing the mandatory competency assessments for the ${roleInfo.roleTitle} role prior to onboarding with ${COMPANY_LEGAL_NAME}.`,
      fileSlug: `Preliminary_${roleInfo.shortCode}`,
    };
  }

  return {
    mainTitle: 'COURSE COMPLETION CERTIFICATE',
    roleBanner: `FOR THE ${roleInfo.roleTitle.toUpperCase()} ROLE`,
    resolvedCourse,
    citation: `for successfully completing the ${resolvedCourse} for the ${roleInfo.roleTitle} role, fulfilling all sequential curriculum modules, and passing all required assessments conducted by ${COMPANY_LEGAL_NAME}.`,
    fileSlug: `Course_Completion_${roleInfo.shortCode}`,
  };
}

export interface CertificatePdfParams {
  certificateType: CertificateKind;
  roleKey?: CertificateRoleKey;
  customCertificateTitle?: string;
  audienceName?: string;
  recipientName: string;
  recipientEmail: string;
  certificateId: string;
  issueDate: string;
  courseTitle?: string;
  moduleTitle?: string;
}

export function buildCertificateId(
  uid: string,
  videoId: string,
  certificateType: CertificateKind,
  roleKey: CertificateRoleKey = 'operations',
  customAudienceSlug?: string,
): string {
  const stagePrefix = certificateType === 'preliminary' ? 'PRE' : 'COMP';
  const rolePrefix = customAudienceSlug
    ? customAudienceSlug
        .replace(/[^a-zA-Z0-9]/g, '')
        .toUpperCase()
        .slice(0, 4) || 'CUST'
    : roleKey === 'sales'
      ? 'IBDM'
      : 'RACE';
  const combined = `${uid}_${videoId}_${certificateType}_${roleKey}_${customAudienceSlug || ''}`;
  let hash = 2166136261;
  for (let i = 0; i < combined.length; i += 1) {
    hash ^= combined.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const code = (hash >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(0, 7);
  const year = new Date().getFullYear();
  return `RACF-${stagePrefix}-${rolePrefix}-${year}-${code}`;
}

export function formatCertificateDate(date: Date = new Date()): string {
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

async function buildCertificatePdfDoc(params: CertificatePdfParams): Promise<{
  doc: jsPDF;
  fileSlug: string;
  safeRecipient: string;
}> {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageW = 297;
  const pageH = 210;
  const centerX = pageW / 2;
  const isPreliminary = params.certificateType === 'preliminary';
  const roleKey: CertificateRoleKey = params.roleKey ?? 'operations';
  const details = getCertificateDisplayDetails({
    certificateType: params.certificateType,
    roleKey,
    courseTitle: params.courseTitle,
    customCertificateTitle: params.customCertificateTitle,
  });

  // Color palette — deep institutional navy + executive teal (preliminary) / brushed gold (completion)
  const navy: [number, number, number] = [13, 44, 69]; // #0D2C45
  const slateInk: [number, number, number] = [30, 41, 59];
  const mutedInk: [number, number, number] = [100, 116, 139];
  const accent: [number, number, number] = isPreliminary ? [31, 110, 130] : [181, 148, 73];
  const outerFill: [number, number, number] = isPreliminary ? [232, 246, 248] : [250, 244, 230];
  const lightBand: [number, number, number] = isPreliminary ? [242, 250, 251] : [253, 249, 240];

  // Full-bleed edge-to-edge A4 Landscape design (297mm x 210mm) covering the entire page
  doc.setFillColor(...outerFill);
  doc.rect(0, 0, pageW, pageH, 'F');

  // Outer institutional frame near sheet perimeter (3.5mm inset)
  doc.setDrawColor(...navy);
  doc.setLineWidth(1.8);
  doc.rect(3.5, 3.5, pageW - 7, pageH - 7);

  // Full-bleed inner white sanctuary covering 283mm x 196mm
  doc.setFillColor(255, 255, 255);
  doc.rect(7, 7, pageW - 14, pageH - 14, 'F');

  // Secondary Accent frame around white sanctuary
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.75);
  doc.rect(7, 7, pageW - 14, pageH - 14);

  // Architectural inner hairline + corner brackets
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.rect(10.5, 10.5, pageW - 21, pageH - 21);

  const bracket = 10;
  doc.setDrawColor(...navy);
  doc.setLineWidth(1.2);
  // Top-left
  doc.line(10.5, 10.5 + bracket, 10.5, 10.5);
  doc.line(10.5, 10.5, 10.5 + bracket, 10.5);
  // Top-right
  doc.line(pageW - 10.5 - bracket, 10.5, pageW - 10.5, 10.5);
  doc.line(pageW - 10.5, 10.5, pageW - 10.5, 10.5 + bracket);
  // Bottom-left
  doc.line(10.5, pageH - 10.5 - bracket, 10.5, pageH - 10.5);
  doc.line(10.5, pageH - 10.5, 10.5 + bracket, pageH - 10.5);
  // Bottom-right
  doc.line(pageW - 10.5 - bracket, pageH - 10.5, pageW - 10.5, pageH - 10.5);
  doc.line(pageW - 10.5, pageH - 10.5, pageW - 10.5, pageH - 10.5 - bracket);

  // Load branding assets in parallel
  const [logo, stamp, signature] = await Promise.all([
    loadRacForgeLogoForPdf(RACFORGE_LOGO_URL),
    loadOfficialStampForPdf(),
    loadAuthorizedSignatureForPdf(),
  ]);

  // Top Header: RAC Forge Logo + Legal Company Title
  if (logo) {
    const logoH = 16;
    const logoW = Math.min(25, (logo.width / Math.max(1, logo.height)) * logoH);
    doc.addImage(logo.dataUrl, 'PNG', centerX - logoW / 2, 13.5, logoW, logoH);
  } else {
    doc.setFillColor(...navy);
    doc.roundedRect(centerX - 8, 13.5, 16, 16, 2, 2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('RF', centerX, 23.5, { align: 'center' });
  }

  doc.setTextColor(...navy);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('RAC FORGE PRIVATE LIMITED', centerX, 36.5, {
    align: 'center',
    charSpace: 1.4,
  });

  doc.setTextColor(...mutedInk);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.text(
    'GLOBAL MEDICAL DEVICE REGULATORY & COMPLIANCE · TRAINING ACADEMY',
    centerX,
    41.8,
    {
      align: 'center',
      charSpace: 0.7,
    },
  );

  // Certificate Main Title
  doc.setTextColor(...navy);
  doc.setFont('times', 'bold');
  doc.setFontSize(28);
  doc.text(details.mainTitle, centerX, 56, { align: 'center' });

  // Structured Role Banner Strip (explicitly states the full Role title — no "BDM" shorthand)
  const bannerW = 236;
  const bannerH = 9.5;
  doc.setFillColor(...lightBand);
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.55);
  doc.rect(centerX - bannerW / 2, 60.5, bannerW, bannerH, 'FD');

  doc.setTextColor(...accent);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(details.roleBanner, centerX, 66.7, {
    align: 'center',
    charSpace: 0.8,
  });

  if (!isPreliminary) {
    doc.setTextColor(...slateInk);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.text(details.resolvedCourse.toUpperCase(), centerX, 76.5, {
      align: 'center',
      maxWidth: 245,
    });
  }

  // Presentation & Recipient Name
  doc.setTextColor(...mutedInk);
  doc.setFont('times', 'italic');
  doc.setFontSize(12.5);
  doc.text('This certificate is proudly presented to', centerX, isPreliminary ? 83 : 86, {
    align: 'center',
  });

  const safeRecipient = (params.recipientName || params.recipientEmail || 'Learner').trim();
  doc.setTextColor(...navy);
  doc.setFont('times', 'bold');
  doc.setFontSize(safeRecipient.length > 32 ? 25 : 32);
  doc.text(safeRecipient, centerX, isPreliminary ? 98 : 100.5, {
    align: 'center',
    maxWidth: 250,
  });

  // Name underline
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.6);
  const nameLineY = isPreliminary ? 103 : 105.5;
  doc.line(centerX - 88, nameLineY, centerX + 88, nameLineY);

  // Formal citation paragraph
  doc.setTextColor(...slateInk);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  const wrappedCitation = doc.splitTextToSize(details.citation, 232);
  doc.text(wrappedCitation, centerX, nameLineY + 9.5, {
    align: 'center',
    lineHeightFactor: 1.45,
  });

  if (params.moduleTitle) {
    doc.setTextColor(...mutedInk);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.text(`Completed Milestone: ${params.moduleTitle}`, centerX, 134.5, {
      align: 'center',
      maxWidth: 230,
    });
  }

  // Footer Row: Left (Date & ID) | Center (Official Verified Stamp) | Right (Atul Sharma Sankhyayan Signature)
  const footerBaselineY = 171;

  // Left Footer Block: Issue Date & Certificate ID
  const leftBlockX = 56;
  doc.setTextColor(...navy);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(params.issueDate, leftBlockX, footerBaselineY - 4.5, { align: 'center' });

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.45);
  doc.line(leftBlockX - 32, footerBaselineY, leftBlockX + 32, footerBaselineY);

  doc.setTextColor(...mutedInk);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.text('DATE OF ISSUE', leftBlockX, footerBaselineY + 5, { align: 'center' });

  doc.setFont('courier', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...slateInk);
  doc.text(`ID: ${params.certificateId}`, leftBlockX, footerBaselineY + 10.5, { align: 'center' });

  // Center Official Verified Stamp
  const stampCenterY = 165.5;
  if (stamp) {
    const stampSize = 31;
    doc.addImage(
      stamp.dataUrl,
      'PNG',
      centerX - stampSize / 2,
      stampCenterY - stampSize / 2,
      stampSize,
      stampSize,
    );
  } else {
    doc.setDrawColor(...accent);
    doc.setFillColor(...lightBand);
    doc.setLineWidth(0.9);
    doc.circle(centerX, stampCenterY, 14, 'FD');
    doc.setTextColor(...navy);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.text('OFFICIALLY VERIFIED', centerX, stampCenterY, { align: 'center' });
    doc.text('RAC FORGE PVT. LTD.', centerX, stampCenterY + 4, { align: 'center' });
  }

  // Right Footer Block: Handwritten Signature + Atul Sharma Sankhyayan + RAC Forge Private Limited
  const rightBlockX = pageW - 58;
  if (signature) {
    const sigMaxW = 42;
    const sigMaxH = 16;
    const ratio = signature.width / Math.max(1, signature.height);
    let drawW = sigMaxW;
    let drawH = drawW / ratio;
    if (drawH > sigMaxH) {
      drawH = sigMaxH;
      drawW = drawH * ratio;
    }
    doc.addImage(
      signature.dataUrl,
      'PNG',
      rightBlockX - drawW / 2,
      footerBaselineY - drawH - 2,
      drawW,
      drawH,
    );
  } else {
    doc.setTextColor(...navy);
    doc.setFont('times', 'italic');
    doc.setFontSize(14);
    doc.text(AUTHORIZED_SIGNATORY_NAME, rightBlockX, footerBaselineY - 4.5, {
      align: 'center',
    });
  }

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.45);
  doc.line(rightBlockX - 36, footerBaselineY, rightBlockX + 36, footerBaselineY);

  doc.setTextColor(...navy);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(AUTHORIZED_SIGNATORY_NAME, rightBlockX, footerBaselineY + 5, {
    align: 'center',
  });

  doc.setTextColor(...mutedInk);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.text(AUTHORIZED_SIGNATORY_TITLE.toUpperCase(), rightBlockX, footerBaselineY + 9.8, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...slateInk);
  doc.text(COMPANY_LEGAL_NAME, rightBlockX, footerBaselineY + 14.3, {
    align: 'center',
  });

  // Bottom Verification Bar
  doc.setTextColor(...mutedInk);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.text(
    `Issued electronically to ${params.recipientEmail} · ${COMPANY_LEGAL_NAME} (https://training.racforge.com) · admin@racforge.com`,
    centerX,
    196.5,
    { align: 'center' },
  );

  return { doc, fileSlug: details.fileSlug, safeRecipient };
}

export async function downloadTrainingCertificatePdf(
  params: CertificatePdfParams,
): Promise<void> {
  const { doc, fileSlug, safeRecipient } = await buildCertificatePdfDoc(params);
  const safeFileNamePart =
    safeRecipient
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 40) || 'Trainee';

  doc.save(`RACForge_${fileSlug}_${safeFileNamePart}.pdf`);
}

export async function openPrintableTrainingCertificatePdf(
  params: CertificatePdfParams,
): Promise<void> {
  const { doc, fileSlug, safeRecipient } = await buildCertificatePdfDoc(params);
  const safeName =
    safeRecipient
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 40) || 'Trainee';

  const triggerDownloadFallback = () => {
    doc.save(`RACForge_${fileSlug}_${safeName}.pdf`);
  };

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    triggerDownloadFallback();
    return;
  }

  // Mobile browsers (iOS Safari / Android Chrome) often cannot print embedded PDF iframes reliably;
  // direct A4 landscape PDF download lets mobile learners open/print natively from Files/Share.
  const isMobileBrowser = /Android|iPhone|iPad|iPod|Mobile/i.test(
    window.navigator?.userAgent || '',
  );
  if (isMobileBrowser) {
    triggerDownloadFallback();
    return;
  }

  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.setAttribute('aria-hidden', 'true');

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      iframe.remove();
    } catch {
      // ignore DOM removal error
    }
    URL.revokeObjectURL(blobUrl);
  };

  iframe.onload = () => {
    try {
      const win = iframe.contentWindow;
      if (!win) {
        cleanup();
        triggerDownloadFallback();
        return;
      }
      win.focus();
      win.print();
      window.setTimeout(cleanup, 60000);
    } catch {
      cleanup();
      triggerDownloadFallback();
    }
  };

  iframe.onerror = () => {
    cleanup();
    triggerDownloadFallback();
  };

  iframe.src = blobUrl;
  document.body.appendChild(iframe);
}
