import { Timestamp } from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import type { ContractCountryType, SalesContractRecord } from '../types';
import { RACFORGE_LOGO_URL } from './brandedEmailTemplate';
import { getContractClausesForCountry } from './contractTerms';
import {
  AUTHORIZED_SIGNATORY_NAME,
  COMPANY_LEGAL_NAME,
  loadAuthorizedSignatureForPdf,
  loadOfficialStampForPdf,
  loadRacForgeLogoForPdf,
} from './officialAssets';

export const RAC_FORGE_WEBSITE_URL = 'https://www.racforge.com';
export const RAC_FORGE_PORTAL_URL = 'https://training.racforge.com';

function createSampleProfilePhotoDataUrl(initials: string): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 240;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(0, 0, 240, 240);

  ctx.fillStyle = '#0D2C45';
  ctx.beginPath();
  ctx.arc(120, 92, 42, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(120, 215, 76, 62, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials, 120, 94);

  return canvas.toDataURL('image/jpeg', 0.85);
}

function createSampleSignatureDataUrl(name: string): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 480, 160);

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(32, 124);
  ctx.lineTo(448, 124);
  ctx.stroke();

  ctx.fillStyle = '#0D2C45';
  ctx.font = 'italic 44px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 240, 74);

  ctx.strokeStyle = '#1F6E82';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(95, 108);
  ctx.quadraticCurveTo(235, 92, 385, 106);
  ctx.stroke();

  return canvas.toDataURL('image/jpeg', 0.88);
}

export function createSampleSalesContract(countryType: ContractCountryType): SalesContractRecord {
  const isIndia = countryType === 'india';
  const clauses = getContractClausesForCountry(countryType);
  const now = Timestamp.fromDate(new Date());

  return {
    email: isIndia ? 'arjun.mehta.sample@gmail.com' : 'elena.brooks.sample@gmail.com',
    uid: 'sample-preview-uid',
    status: 'approved',
    contractRefNo: isIndia ? 'RAC-SC-2026-IND01' : 'RAC-SC-2026-INT01',
    invitedBy: 'racforge@gmail.com',
    invitedNote: 'Sample preview of a signed and approved Sales Contractor Agreement.',
    trainingDeadline: 'Within 7 days of onboarding',
    fullName: isIndia ? 'Arjun Mehta' : 'Elena Brooks',
    phone: isIndia ? '+91 98100 12345' : '+44 7700 900123',
    countryType,
    countryName: isIndia ? 'India' : 'United Kingdom',
    address: isIndia
      ? '402, Sector 45, Gurugram, Haryana 122003, India'
      : '24 Bishopsgate, London EC2N 4BQ, United Kingdom',
    nationalIdNumber: isIndia ? 'ABCDE1234F' : 'UK-987654321',
    nationalIdDocumentDataUrl: createSampleProfilePhotoDataUrl(isIndia ? 'ID-IN' : 'ID-UK'),
    referenceEmail: 'mentor.partner@racforge.com',
    bankAccountNumber: isIndia ? '50100234567890' : '',
    bankIfscCode: isIndia ? 'HDFC0001234' : '',
    paypalPaymentLink: isIndia ? '' : 'https://paypal.me/elenabrooks',
    paymentMethod: isIndia
      ? 'India Bank Transfer — A/C 50100234567890 · IFSC HDFC0001234'
      : 'PayPal — https://paypal.me/elenabrooks',
    gbpBusinessName: isIndia
      ? 'Arjun Mehta Sales Advisory — in partnership with RAC Forge Pvt. Ltd.'
      : 'Elena Brooks Commercial Desk — in partnership with RAC Forge Pvt. Ltd.',
    gbpProfileUrl: isIndia
      ? 'https://maps.app.goo.gl/racforgeIndiaSample'
      : 'https://maps.app.goo.gl/racforgeUkSample',
    gbpRegisteredPhone: isIndia ? '+91 98100 12345' : '+44 7700 900123',
    profilePhotoDataUrl: createSampleProfilePhotoDataUrl(isIndia ? 'AM' : 'EB'),
    signatureDataUrl: createSampleSignatureDataUrl(isIndia ? 'Arjun Mehta' : 'Elena Brooks'),
    acceptedClauses: clauses.map((c) => c.id),
    submittedAt: now,
    reviewedBy: 'racforge@gmail.com',
    reviewedAt: now,
    reviewNote: 'Verified identity, GBP partnership declaration, and signature. CRM access enabled.',
    createdAt: now,
    updatedAt: now,
  };
}

function formatTimestampForPdf(ts: SalesContractRecord['submittedAt']): string {
  if (!ts) return '—';
  try {
    return ts.toDate().toLocaleString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

async function buildSignedContractPdfDoc(
  contract: SalesContractRecord,
  options?: { isSample?: boolean },
): Promise<jsPDF> {
  const [logo, officialStamp, authorizedSig] = await Promise.all([
    loadRacForgeLogoForPdf(RACFORGE_LOGO_URL),
    loadOfficialStampForPdf(),
    loadAuthorizedSignatureForPdf(),
  ]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 16;
  const contentWidth = pageWidth - marginX * 2;

  // Official Letterhead Top Accent Bar
  doc.setFillColor(13, 44, 69); // #0D2C45
  doc.rect(0, 0, pageWidth, 3.2, 'F');
  doc.setFillColor(31, 110, 130); // #1F6E82
  doc.rect(0, 3.2, pageWidth, 1.0, 'F');

  // Letterhead Left: RAC Forge Logo + Company Identity + Clickable Links
  const headerTopY = 8.5;
  let textStartX = marginX;

  if (logo) {
    try {
      const boxSize = 19;
      const ratio = logo.width / logo.height;
      const drawW = ratio >= 1 ? boxSize : boxSize * ratio;
      const drawH = ratio >= 1 ? boxSize / ratio : boxSize;
      const offsetX = marginX + (boxSize - drawW) / 2;
      const offsetY = headerTopY + (boxSize - drawH) / 2;

      doc.setDrawColor(226, 232, 240);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(marginX, headerTopY, boxSize, boxSize, 2, 2, 'FD');
      doc.addImage(logo.dataUrl, 'PNG', offsetX, offsetY, drawW, drawH);
      textStartX = marginX + boxSize + 4.5;
    } catch {
      textStartX = marginX;
    }
  }

  doc.setTextColor(13, 44, 69);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.text('RAC FORGE PRIVATE LIMITED', textStartX, headerTopY + 5.2);

  doc.setTextColor(31, 110, 130);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('INDEPENDENT SALES CONTRACTOR AGREEMENT', textStartX, headerTopY + 10.8);

  // Clickable RAC Forge Links on Letterhead
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(31, 110, 130);
  const websiteLabel = 'www.racforge.com';
  const portalLabel = 'training.racforge.com';
  const linkY = headerTopY + 16.4;
  doc.textWithLink(websiteLabel, textStartX, linkY, { url: RAC_FORGE_WEBSITE_URL });
  const websiteWidth = doc.getTextWidth(websiteLabel);
  doc.setDrawColor(31, 110, 130);
  doc.setLineWidth(0.2);
  doc.line(textStartX, linkY + 0.7, textStartX + websiteWidth, linkY + 0.7);

  doc.setTextColor(148, 163, 184);
  doc.text('  |  ', textStartX + websiteWidth, linkY);
  const sepWidth = doc.getTextWidth('  |  ');

  const portalX = textStartX + websiteWidth + sepWidth;
  doc.setTextColor(31, 110, 130);
  doc.textWithLink(portalLabel, portalX, linkY, { url: RAC_FORGE_PORTAL_URL });
  const portalWidth = doc.getTextWidth(portalLabel);
  doc.line(portalX, linkY + 0.7, portalX + portalWidth, linkY + 0.7);

  // Letterhead Right: Ref No, Status, Jurisdiction
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(13, 44, 69);
  doc.text(
    `REF: ${contract.contractRefNo || 'PENDING-REF'}`,
    pageWidth - marginX,
    headerTopY + 5.2,
    { align: 'right' },
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  if (contract.status === 'approved') {
    doc.setTextColor(21, 128, 61);
  } else {
    doc.setTextColor(180, 83, 9);
  }
  doc.text(
    `STATUS: ${contract.status === 'approved' ? 'APPROVED & EXECUTED' : contract.status.toUpperCase()}`,
    pageWidth - marginX,
    headerTopY + 10.8,
    { align: 'right' },
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    contract.countryType === 'india'
      ? 'JURISDICTION: INDIA (DOMESTIC)'
      : `JURISDICTION: INTERNATIONAL (${(contract.countryName || 'FOREIGN').toUpperCase()})`,
    pageWidth - marginX,
    headerTopY + 16.4,
    { align: 'right' },
  );

  // Letterhead Bottom Double Rule
  doc.setDrawColor(13, 44, 69);
  doc.setLineWidth(0.5);
  doc.line(marginX, 31.5, pageWidth - marginX, 31.5);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.2);
  doc.line(marginX, 32.7, pageWidth - marginX, 32.7);

  let y = 39;

  if (options?.isSample) {
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(245, 158, 11);
    doc.roundedRect(marginX, y - 4, contentWidth, 7.5, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(146, 64, 14);
    doc.text(
      'SAMPLE PREVIEW DOCUMENT — ILLUSTRATIVE DATA ONLY (NOT A LEGALLY EXECUTED CONTRACT)',
      pageWidth / 2,
      y + 0.8,
      { align: 'center' },
    );
    y += 9;
  }

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 19) {
      doc.addPage();
      doc.setFillColor(13, 44, 69);
      doc.rect(0, 0, pageWidth, 2.0, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(13, 44, 69);
      doc.text(
        'RAC FORGE PRIVATE LIMITED — INDEPENDENT SALES CONTRACTOR AGREEMENT',
        marginX,
        9.5,
      );
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(`Ref: ${contract.contractRefNo || '—'}`, pageWidth - marginX, 9.5, {
        align: 'right',
      });
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.line(marginX, 12, pageWidth - marginX, 12);
      y = 18;
    }
  };

  // Section 1: Contractor Identity & Basic Details (with Profile Photo on Right)
  doc.setTextColor(13, 44, 69);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('1. CONTRACTOR PARTICULARS & IDENTIFICATION', marginX, y);
  y += 2.8;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 4.8;

  const photoSize = 28;
  const photoX = pageWidth - marginX - photoSize;
  const photoY = y;
  const detailsWidth = contentWidth - photoSize - 6;

  if (contract.profilePhotoDataUrl) {
    try {
      const imgType = contract.profilePhotoDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      doc.setDrawColor(203, 213, 225);
      doc.rect(photoX - 0.5, photoY - 0.5, photoSize + 1, photoSize + 1);
      doc.addImage(contract.profilePhotoDataUrl, imgType, photoX, photoY, photoSize, photoSize);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text('Verified Profile Photo', photoX + photoSize / 2, photoY + photoSize + 4, {
        align: 'center',
      });
    } catch {
      // Skip if image decoding fails
    }
  }

  const payoutLine =
    contract.countryType === 'india' && contract.bankAccountNumber
      ? `Bank A/C: ${contract.bankAccountNumber} | IFSC: ${contract.bankIfscCode || '—'}`
      : contract.paypalPaymentLink
        ? `PayPal: ${contract.paypalPaymentLink}`
        : contract.paymentMethod || '—';

  const infoRows: Array<[string, string]> = [
    ['Full Legal Name', contract.fullName || '—'],
    ['Verified Email (Gmail)', contract.email],
    ...(contract.referenceEmail ? [['Reference Email ID', contract.referenceEmail] as [string, string]] : []),
    ['Phone Number', contract.phone || '—'],
    ['National ID Number', contract.nationalIdNumber || '—'],
    [
      'National ID Proof',
      (contract.nationalIdDocumentDataUrl ?? '').length >= 30
        ? 'Uploaded & Verified (On File)'
        : '—',
    ],
    [
      'Country & Regime',
      `${contract.countryName || '—'} (${
        contract.countryType === 'india'
          ? 'India Domestic Agreement'
          : 'International Cross-Border Agreement'
      })`,
    ],
    ['Address (As Per ID)', contract.address || '—'],
    ['Verified Payout Details', payoutLine],
    [
      'Google Business Profile',
      contract.gbpBusinessName || 'In partnership with RAC Forge Private Limited',
    ],
    ['GBP Profile Link', contract.gbpProfileUrl || '—'],
    ['GBP Registered Mobile', contract.gbpRegisteredPhone || contract.phone || '—'],
    ['Training Deadline', contract.trainingDeadline || 'As per portal onboarding schedule'],
    ['Company Website', RAC_FORGE_WEBSITE_URL],
  ];

  doc.setFontSize(8.6);
  infoRows.forEach(([label, value]) => {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text(`${label}:`, marginX, y + 3.4);

    if (value === RAC_FORGE_WEBSITE_URL) {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(31, 110, 130);
      doc.textWithLink(value, marginX + 42, y + 3.4, { url: RAC_FORGE_WEBSITE_URL });
      y += 5.5;
      return;
    }

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const wrapped = doc.splitTextToSize(value, detailsWidth - 42);
    doc.text(wrapped, marginX + 42, y + 3.4);
    y += Math.max(5.3, wrapped.length * 4.1 + 1.4);
  });

  y = Math.max(y + 4, photoY + photoSize + 10);

  // Section 2: Agreed Terms & Conditions Questionnaire
  ensureSpace(18);
  doc.setTextColor(13, 44, 69);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('2. TERMS, CONDITIONS & MANDATORY DECLARATIONS', marginX, y);
  y += 2.8;
  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 4.8;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  const introText = doc.splitTextToSize(
    `This Independent Sales Contractor Agreement is entered into between ${COMPANY_LEGAL_NAME} (${RAC_FORGE_WEBSITE_URL}) ("Company") and ${contract.fullName} ("Contractor"). Each clause below was individually read and affirmed by the Contractor prior to digital signature submission.`,
    contentWidth,
  );
  doc.text(introText, marginX, y);
  y += introText.length * 3.8 + 4;

  const clauses = getContractClausesForCountry(contract.countryType);
  const acceptedSet = new Set(contract.acceptedClauses);

  clauses.forEach((clause) => {
    const bodyLines = doc.splitTextToSize(clause.summary, contentWidth - 4);
    const blockHeight = 6.5 + bodyLines.length * 3.7 + 5.5;
    ensureSpace(blockHeight);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(15, 23, 42);
    doc.text(`${clause.number}. ${clause.title}`, marginX, y);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    if (acceptedSet.has(clause.id)) {
      doc.setTextColor(21, 128, 61);
      doc.text('[AGREED & CONFIRMED]', pageWidth - marginX, y, { align: 'right' });
    } else {
      doc.setTextColor(180, 83, 9);
      doc.text('[PENDING]', pageWidth - marginX, y, { align: 'right' });
    }
    y += 4.1;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.1);
    doc.setTextColor(51, 65, 85);
    doc.text(bodyLines, marginX + 2, y);
    y += bodyLines.length * 3.7 + 3.8;
  });

  // Section 3: Digital Execution, Atul Sharma Sankhyayan Signature & Officially Verified Seal
  ensureSpace(72);
  y += 2;
  doc.setTextColor(13, 44, 69);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('3. DIGITAL EXECUTION & AUTHORIZED COMPANY SIGNATORY', marginX, y);
  y += 2.8;
  doc.setDrawColor(203, 213, 225);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 5.8;

  const boxWidth = (contentWidth - 8) / 2;
  const boxHeight = 58;
  const leftX = marginX;
  const rightX = marginX + boxWidth + 8;

  // Left Box: Contractor Signature
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.rect(leftX, y, boxWidth, boxHeight, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.3);
  doc.setTextColor(13, 44, 69);
  doc.text('CONTRACTOR SIGNATURE', leftX + 4, y + 6);

  if (contract.signatureDataUrl) {
    try {
      const sigType = contract.signatureDataUrl.includes('image/png') ? 'PNG' : 'JPEG';
      doc.setFillColor(255, 255, 255);
      doc.rect(leftX + 4, y + 9, boxWidth - 8, 20, 'F');
      doc.addImage(contract.signatureDataUrl, sigType, leftX + 6, y + 10, boxWidth - 12, 18);
    } catch {
      // Ignore image failure
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(15, 23, 42);
  doc.text(`Signed By: ${contract.fullName || contract.email}`, leftX + 4, y + 35);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`Email: ${contract.email}`, leftX + 4, y + 39.8);
  doc.text(`National ID: ${contract.nationalIdNumber || '—'}`, leftX + 4, y + 44.5);
  doc.text(`Submitted: ${formatTimestampForPdf(contract.submittedAt)}`, leftX + 4, y + 49.2);

  // Right Box: For RAC Forge Private Limited (Atul Sharma Sankhyayan + Official Verified Seal)
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.rect(rightX, y, boxWidth, boxHeight, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.3);
  doc.setTextColor(13, 44, 69);
  doc.text('FOR RAC FORGE PRIVATE LIMITED', rightX + 4, y + 6);

  // Signature box on left-top inside Right Execution Card
  const sigBoxW = boxWidth - 31;
  doc.setFillColor(255, 255, 255);
  doc.rect(rightX + 4, y + 9, sigBoxW, 18, 'F');
  if (authorizedSig) {
    try {
      const sigMaxW = sigBoxW - 4;
      const sigMaxH = 15.5;
      const ratio = authorizedSig.width / Math.max(1, authorizedSig.height);
      let drawW = sigMaxW;
      let drawH = drawW / ratio;
      if (drawH > sigMaxH) {
        drawH = sigMaxH;
        drawW = drawH * ratio;
      }
      const sigX = rightX + 4 + (sigBoxW - drawW) / 2;
      const sigY = y + 9 + (18 - drawH) / 2;
      doc.addImage(authorizedSig.dataUrl, 'PNG', sigX, sigY, drawW, drawH);
    } catch {
      // Fallback text
    }
  } else {
    doc.setFont('times', 'italic');
    doc.setFontSize(12);
    doc.setTextColor(13, 44, 69);
    doc.text(AUTHORIZED_SIGNATORY_NAME, rightX + 4 + sigBoxW / 2, y + 19, { align: 'center' });
  }

  // Official Verified Stamp on right edge inside Right Execution Card
  if (officialStamp) {
    try {
      const stampDim = 22.5;
      doc.addImage(
        officialStamp.dataUrl,
        'PNG',
        rightX + boxWidth - stampDim - 3.5,
        y + 7.5,
        stampDim,
        stampDim,
      );
    } catch {
      // Skip stamp if decode fails
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(13, 44, 69);
  doc.text(AUTHORIZED_SIGNATORY_NAME, rightX + 4, y + 32.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(51, 65, 85);
  doc.text(`Authorized Signatory · ${COMPANY_LEGAL_NAME}`, rightX + 4, y + 37);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  if (contract.status === 'approved') {
    doc.setTextColor(21, 128, 61);
    doc.text('STATUS: APPROVED & EXECUTED', rightX + 4, y + 42);
  } else {
    doc.setTextColor(180, 83, 9);
    doc.text(`STATUS: ${contract.status.toUpperCase()}`, rightX + 4, y + 42);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Approved: ${formatTimestampForPdf(contract.reviewedAt)} · Ref: ${contract.contractRefNo || '—'}`,
    rightX + 4,
    y + 46.8,
  );
  if (contract.reviewNote) {
    const noteLines = doc.splitTextToSize(`Note: ${contract.reviewNote}`, boxWidth - 8);
    doc.text(noteLines.slice(0, 2), rightX + 4, y + 51.3);
  }

  // Footers with RAC Forge Link & Page Numbers on all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 13, pageWidth - marginX, pageHeight - 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(100, 116, 139);
    const footerPrefix = `${COMPANY_LEGAL_NAME} · `;
    doc.text(footerPrefix, marginX, pageHeight - 8.5);
    const prefixW = doc.getTextWidth(footerPrefix);

    doc.setTextColor(31, 110, 130);
    doc.textWithLink('www.racforge.com', marginX + prefixW, pageHeight - 8.5, {
      url: RAC_FORGE_WEBSITE_URL,
    });
    const linkW = doc.getTextWidth('www.racforge.com');

    doc.setTextColor(100, 116, 139);
    doc.text(
      ` · Ref: ${contract.contractRefNo || contract.email}`,
      marginX + prefixW + linkW,
      pageHeight - 8.5,
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - marginX, pageHeight - 8.5, {
      align: 'right',
    });
  }

  return doc;
}

export async function buildSignedContractPdfBlobUrl(
  contract: SalesContractRecord,
  options?: { isSample?: boolean },
): Promise<string> {
  const doc = await buildSignedContractPdfDoc(contract, options);
  const blob = doc.output('blob');
  return URL.createObjectURL(blob);
}

export async function downloadSignedContractPdf(
  contract: SalesContractRecord,
  options?: { isSample?: boolean },
): Promise<void> {
  const doc = await buildSignedContractPdfDoc(contract, options);
  const safeName = (contract.fullName || contract.email)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  const prefix = options?.isSample ? 'SAMPLE_' : '';
  doc.save(`${prefix}RAC_Forge_Sales_Contract_${safeName || 'signed'}.pdf`);
}
