import { jsPDF } from 'jspdf';
import { RAC_FORGE_LOGO_PATH } from '../components/BrandMark';
import {
  DEFAULT_COURSE_CERTIFICATE_TITLE,
  RACFORGE_LOGO_URL,
} from './brandedEmailTemplate';

export type CertificateKind = 'preliminary' | 'course_completion';

export interface CertificatePdfParams {
  certificateType: CertificateKind;
  recipientName: string;
  recipientEmail: string;
  certificateId: string;
  issueDate: string;
  courseTitle?: string;
  moduleTitle?: string;
}

interface LoadedLogo {
  dataUrl: string;
  width: number;
  height: number;
}

let cachedCertLogoPromise: Promise<LoadedLogo | null> | null = null;

function loadImageAsDataUrl(src: string): Promise<LoadedLogo | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const maxDim = 240;
        const scale = Math.min(
          1,
          maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1),
        );
        const w = Math.max(1, Math.round((img.naturalWidth || 120) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || 120) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve({
          dataUrl: canvas.toDataURL('image/png'),
          width: w,
          height: h,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function loadCertificateLogo(): Promise<LoadedLogo | null> {
  if (!cachedCertLogoPromise) {
    cachedCertLogoPromise = (async () => {
      const local = await loadImageAsDataUrl(RAC_FORGE_LOGO_PATH);
      if (local) return local;
      return loadImageAsDataUrl(RACFORGE_LOGO_URL);
    })();
  }
  return cachedCertLogoPromise;
}

export function buildCertificateId(
  uid: string,
  videoId: string,
  certificateType: CertificateKind,
): string {
  const prefix = certificateType === 'preliminary' ? 'RACF-PRE' : 'RACF-COMP';
  const combined = `${uid}_${videoId}_${certificateType}`;
  let hash = 2166136261;
  for (let i = 0; i < combined.length; i += 1) {
    hash ^= combined.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const code = (hash >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(0, 7);
  const year = new Date().getFullYear();
  return `${prefix}-${year}-${code}`;
}

export function formatCertificateDate(date: Date = new Date()): string {
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export async function downloadTrainingCertificatePdf(
  params: CertificatePdfParams,
): Promise<void> {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const pageW = 297;
  const pageH = 210;
  const centerX = pageW / 2;
  const isPreliminary = params.certificateType === 'preliminary';

  // Color palette — deep institutional navy + brushed gold (course completion) / executive teal (preliminary)
  const navy: [number, number, number] = [13, 44, 69]; // #0D2C45
  const slateInk: [number, number, number] = [30, 41, 59];
  const mutedInk: [number, number, number] = [100, 116, 139];
  const accent: [number, number, number] = isPreliminary ? [31, 110, 130] : [181, 148, 73];
  const lightTint: [number, number, number] = isPreliminary ? [240, 250, 250] : [252, 249, 240];

  // Crisp parchment-white background
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, pageW, pageH, 'F');

  // Subtle corner framing bands
  doc.setFillColor(...lightTint);
  doc.rect(10, 10, pageW - 20, pageH - 20, 'F');

  // Inner white sanctuary
  doc.setFillColor(255, 255, 255);
  doc.rect(16, 16, pageW - 32, pageH - 32, 'F');

  // Outer Navy structural border
  doc.setDrawColor(...navy);
  doc.setLineWidth(1.6);
  doc.rect(10, 10, pageW - 20, pageH - 20);

  // Secondary Accent inner border
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.7);
  doc.rect(14.5, 14.5, pageW - 29, pageH - 29);

  // Architectural corner brackets
  const bracket = 9;
  doc.setDrawColor(...navy);
  doc.setLineWidth(1.2);
  // Top-left
  doc.line(18, 18 + bracket, 18, 18);
  doc.line(18, 18, 18 + bracket, 18);
  // Top-right
  doc.line(pageW - 18 - bracket, 18, pageW - 18, 18);
  doc.line(pageW - 18, 18, pageW - 18, 18 + bracket);
  // Bottom-left
  doc.line(18, pageH - 18 - bracket, 18, pageH - 18);
  doc.line(18, pageH - 18, 18 + bracket, pageH - 18);
  // Bottom-right
  doc.line(pageW - 18 - bracket, pageH - 18, pageW - 18, pageH - 18);
  doc.line(pageW - 18, pageH - 18, pageW - 18, pageH - 18 - bracket);

  // Top Header: RAC Forge Logo + Organization Name
  const logo = await loadCertificateLogo();
  if (logo) {
    const logoH = 17;
    const logoW = Math.min(26, (logo.width / Math.max(1, logo.height)) * logoH);
    doc.addImage(logo.dataUrl, 'PNG', centerX - logoW / 2, 22, logoW, logoH);
  } else {
    doc.setFillColor(...navy);
    doc.roundedRect(centerX - 8, 22, 16, 16, 2, 2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('RF', centerX, 32, { align: 'center' });
  }

  doc.setTextColor(...navy);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('RAC FORGE PVT. LTD.', centerX, 46, { align: 'center', charSpace: 1.4 });

  doc.setTextColor(...mutedInk);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('GLOBAL MEDICAL DEVICE REGULATORY & COMPLIANCE · TRAINING ACADEMY', centerX, 51.5, {
    align: 'center',
    charSpace: 0.7,
  });

  // Decorative rule
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.6);
  doc.line(centerX - 58, 56, centerX + 58, 56);

  // Certificate Title
  doc.setTextColor(...navy);
  doc.setFont('times', 'bold');
  doc.setFontSize(27);
  const mainTitle = isPreliminary
    ? 'PRELIMINARY TRAINING CERTIFICATE'
    : 'CERTIFICATE OF COMPLETION';
  doc.text(mainTitle, centerX, 71, { align: 'center' });

  // Sub-eyebrow
  doc.setTextColor(...accent);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  const subtitleText = isPreliminary
    ? 'PRE-ONBOARDING QUALIFICATION & ASSESSMENT CLEARANCE'
    : ((params.courseTitle ?? '').trim() || DEFAULT_COURSE_CERTIFICATE_TITLE).toUpperCase();
  doc.text(subtitleText, centerX, 79, { align: 'center', maxWidth: 230 });

  // Presentation line
  doc.setTextColor(...mutedInk);
  doc.setFont('times', 'italic');
  doc.setFontSize(12);
  doc.text('This certificate is proudly presented to', centerX, 92, { align: 'center' });

  // Recipient Legal Name
  const safeRecipient = (params.recipientName || params.recipientEmail || 'Learner').trim();
  doc.setTextColor(...navy);
  doc.setFont('times', 'bold');
  doc.setFontSize(safeRecipient.length > 32 ? 24 : 30);
  doc.text(safeRecipient, centerX, 107, { align: 'center', maxWidth: 235 });

  // Name underline
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.5);
  doc.line(centerX - 74, 112, centerX + 74, 112);

  // Formal citation paragraph
  doc.setTextColor(...slateInk);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  const resolvedCourse =
    (params.courseTitle ?? '').trim() || DEFAULT_COURSE_CERTIFICATE_TITLE;
  const citation = isPreliminary
    ? `for successfully completing all required Preliminary Training modules and passing the mandatory competency assessments prior to onboarding with RAC Forge Pvt. Ltd.`
    : `for successfully completing the ${resolvedCourse}, fulfilling all sequential curriculum modules, and passing all regulatory and compliance assessments conducted by RAC Forge Pvt. Ltd.`;

  const wrappedCitation = doc.splitTextToSize(citation, 210);
  doc.text(wrappedCitation, centerX, 122, { align: 'center', lineHeightFactor: 1.45 });

  // Optional final milestone reference
  if (params.moduleTitle) {
    doc.setTextColor(...mutedInk);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Completed Milestone: ${params.moduleTitle}`, centerX, 139, {
      align: 'center',
      maxWidth: 210,
    });
  }

  // Official Gold / Teal Seal Emblem (Center Bottom)
  const sealY = 166;
  doc.setDrawColor(...accent);
  doc.setFillColor(...lightTint);
  doc.setLineWidth(0.9);
  doc.circle(centerX, sealY, 13.5, 'FD');
  doc.setLineWidth(0.4);
  doc.circle(centerX, sealY, 10.8, 'S');
  doc.setTextColor(...navy);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.text('OFFICIAL', centerX, sealY - 2.5, { align: 'center' });
  doc.text('VERIFIED', centerX, sealY + 1.5, { align: 'center' });
  doc.setFontSize(5.8);
  doc.setTextColor(...accent);
  doc.text('RAC FORGE', centerX, sealY + 5.5, { align: 'center' });

  // Left Footer Block: Issue Date & Certificate ID
  const leftBlockX = 56;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.4);
  doc.line(leftBlockX - 28, 171, leftBlockX + 28, 171);

  doc.setTextColor(...navy);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(params.issueDate, leftBlockX, 167, { align: 'center' });

  doc.setTextColor(...mutedInk);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text('DATE OF ISSUE', leftBlockX, 176, { align: 'center' });
  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...slateInk);
  doc.text(`ID: ${params.certificateId}`, leftBlockX, 181.5, { align: 'center' });

  // Right Footer Block: Authorized Signatory
  const rightBlockX = pageW - 56;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.4);
  doc.line(rightBlockX - 30, 171, rightBlockX + 30, 171);

  doc.setTextColor(...navy);
  doc.setFont('times', 'italic');
  doc.setFontSize(14);
  doc.text('RAC Forge Pvt. Ltd.', rightBlockX, 166.5, { align: 'center' });

  doc.setTextColor(...mutedInk);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('AUTHORIZED SIGNATORY', rightBlockX, 176, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Training & Regulatory Compliance Desk', rightBlockX, 181, { align: 'center' });

  // Bottom Verification Strip
  doc.setTextColor(...mutedInk);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.text(
    `Issued electronically to ${params.recipientEmail} · RAC Forge Pvt. Ltd. (https://training.racforge.com) · admin@racforge.com`,
    centerX,
    191,
    { align: 'center' },
  );

  const safeFileNamePart = safeRecipient
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40) || 'Trainee';
  const filePrefix = isPreliminary
    ? 'RACForge_Preliminary_Certificate'
    : 'RACForge_Course_Completion_Certificate';

  doc.save(`${filePrefix}_${safeFileNamePart}.pdf`);
}
