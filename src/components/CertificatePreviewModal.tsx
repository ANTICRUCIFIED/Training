import React, { useState } from 'react';
import { Award, Download, Eye, Printer, X } from 'lucide-react';
import { RAC_FORGE_LOGO_PATH } from './BrandMark';
import {
  buildCertificateId,
  CERTIFICATE_ROLE_CONFIG,
  downloadTrainingCertificatePdf,
  formatCertificateDate,
  getCertificateDisplayDetails,
  openPrintableTrainingCertificatePdf,
  type CertificateKind,
  type CertificateRoleKey,
} from '../utils/certificatePdfGenerator';
import {
  ATUL_SIGNATURE_PATH,
  AUTHORIZED_SIGNATORY_NAME,
  AUTHORIZED_SIGNATORY_TITLE,
  COMPANY_LEGAL_NAME,
  RAC_FORGE_STAMP_PATH,
} from '../utils/officialAssets';

interface CertificatePreviewModalProps {
  isOpen: boolean;
  initialType?: CertificateKind;
  initialRole?: CertificateRoleKey;
  initialCourseTitle?: string;
  initialCustomCertificateTitle?: string;
  onClose: () => void;
}

export const CertificatePreviewModal: React.FC<CertificatePreviewModalProps> = ({
  isOpen,
  initialType = 'preliminary',
  initialRole = 'sales',
  initialCourseTitle = '',
  initialCustomCertificateTitle = '',
  onClose,
}) => {
  const [certType, setCertType] = useState<CertificateKind>(initialType);
  const [roleKey, setRoleKey] = useState<CertificateRoleKey>(initialRole);
  const [customTitle, setCustomTitle] = useState(initialCustomCertificateTitle);
  const [sampleName, setSampleName] = useState('Aarav Sharma');
  const [courseTitle, setCourseTitle] = useState(
    initialCourseTitle.trim() || CERTIFICATE_ROLE_CONFIG[initialRole].defaultCourseTitle,
  );
  const [downloading, setDownloading] = useState(false);

  React.useEffect(() => {
    if (isOpen) {
      setCertType(initialType);
      setRoleKey(initialRole);
      setCustomTitle(initialCustomCertificateTitle);
      setCourseTitle(
        initialCourseTitle.trim() ||
          initialCustomCertificateTitle.trim() ||
          CERTIFICATE_ROLE_CONFIG[initialRole].defaultCourseTitle,
      );
    }
  }, [isOpen, initialType, initialRole, initialCourseTitle, initialCustomCertificateTitle]);

  if (!isOpen) return null;

  const isPreliminary = certType === 'preliminary';
  const issueDate = formatCertificateDate();
  const sampleId = buildCertificateId(
    'sample-uid',
    'sample-video',
    certType,
    roleKey,
    customTitle.trim() || undefined,
  );
  const displayName = sampleName.trim() || 'Aarav Sharma';
  const roleInfo = CERTIFICATE_ROLE_CONFIG[roleKey];
  const details = getCertificateDisplayDetails({
    certificateType: certType,
    roleKey,
    courseTitle: isPreliminary ? undefined : courseTitle,
    customCertificateTitle: customTitle.trim() || undefined,
  });

  const handleRoleSwitch = (nextRole: CertificateRoleKey) => {
    setRoleKey(nextRole);
    const prevDefault = CERTIFICATE_ROLE_CONFIG[roleKey].defaultCourseTitle;
    if (!courseTitle.trim() || courseTitle.trim() === prevDefault) {
      setCourseTitle(CERTIFICATE_ROLE_CONFIG[nextRole].defaultCourseTitle);
    }
  };

  const sampleParams = {
    certificateType: certType,
    roleKey,
    customCertificateTitle: customTitle.trim() || undefined,
    recipientName: displayName,
    recipientEmail: 'candidate@racforge.com',
    certificateId: sampleId,
    issueDate,
    courseTitle: isPreliminary ? undefined : details.resolvedCourse,
    moduleTitle: isPreliminary
      ? `Pre-Onboarding Final Assessment (${customTitle.trim() || roleInfo.roleTitle})`
      : `Final Assessment (${customTitle.trim() || roleInfo.roleTitle})`,
  };

  const handleDownloadSamplePdf = async () => {
    setDownloading(true);
    try {
      await downloadTrainingCertificatePdf(sampleParams);
    } finally {
      setDownloading(false);
    }
  };

  const handlePrintSample = async () => {
    setDownloading(true);
    try {
      await openPrintableTrainingCertificatePdf(sampleParams);
    } finally {
      setDownloading(false);
    }
  };

  const accentColor = isPreliminary ? '#1F6E82' : '#B59449';
  const outerTint = isPreliminary ? '#e8f6f8' : '#faf4e6';
  const bandTint = isPreliminary ? '#f2fafb' : '#fdf9f0';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/65 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full max-h-[94vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <Award className="w-5 h-5 text-[#1F6E82]" />
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Certificate Design Preview &amp; Full-Page A4 Landscape Approval
              </h2>
              <p className="text-xs text-slate-500">
                Preview all 4 role-specific certificates with Atul Sharma Sankhyayan&apos;s
                signature and the Officially Verified RAC Forge Private Limited seal.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-900 cursor-pointer"
            aria-label="Close certificate preview"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 4-Certificate Selector Strip */}
        <div className="px-6 py-3 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              Type:
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCertType('preliminary')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  isPreliminary
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Preliminary Certificate
              </button>
              <button
                type="button"
                onClick={() => setCertType('course_completion')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  !isPreliminary
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Course Completion Certificate
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
              Role:
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => handleRoleSwitch('sales')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  roleKey === 'sales'
                    ? 'bg-[#0D2C45] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Independent Business Development Manager
              </button>
              <button
                type="button"
                onClick={() => handleRoleSwitch('operations')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  roleKey === 'operations'
                    ? 'bg-[#0D2C45] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Regulatory Affairs and Compliance Expert
              </button>
            </div>
          </div>
        </div>

        {/* Sample Parameters */}
        <div className="px-6 py-3 bg-white border-b border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Sample Learner Name
            </label>
            <input
              type="text"
              value={sampleName}
              onChange={(e) => setSampleName(e.target.value)}
              placeholder="Aarav Sharma"
              className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              {isPreliminary ? 'Certificate Track Role' : 'Course Title on Certificate'}
            </label>
            {isPreliminary ? (
              <div className="px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700 font-medium">
                {details.roleBanner}
              </div>
            ) : (
              <input
                type="text"
                value={courseTitle}
                onChange={(e) => setCourseTitle(e.target.value)}
                placeholder={roleInfo.defaultCourseTitle}
                className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
              />
            )}
          </div>
        </div>

        {/* Visual Full-Bleed Landscape A4 Certificate Canvas (297:210) */}
        <div className="p-5 overflow-y-auto bg-slate-100 flex-1 flex items-center justify-center">
          <div
            className="w-full max-w-[840px] aspect-[297/210] shadow-lg p-2.5 sm:p-3 relative select-none"
            style={{
              backgroundColor: outerTint,
              border: '3px solid #0D2C45',
            }}
          >
            {/* Inner white sanctuary */}
            <div
              className="w-full h-full bg-white px-6 py-4 sm:px-10 sm:py-6 flex flex-col items-center justify-between relative"
              style={{
                border: `1.5px solid ${accentColor}`,
              }}
            >
              {/* Subtle inner frame + corner brackets */}
              <div className="absolute inset-1.5 border border-slate-200/80 pointer-events-none" />
              <span className="absolute top-1.5 left-1.5 w-4 h-4 border-t-2 border-l-2 border-[#0D2C45]" />
              <span className="absolute top-1.5 right-1.5 w-4 h-4 border-t-2 border-r-2 border-[#0D2C45]" />
              <span className="absolute bottom-1.5 left-1.5 w-4 h-4 border-b-2 border-l-2 border-[#0D2C45]" />
              <span className="absolute bottom-1.5 right-1.5 w-4 h-4 border-b-2 border-r-2 border-[#0D2C45]" />

              {/* Top Brand */}
              <div className="text-center space-y-0.5 relative z-10">
                <img
                  src={RAC_FORGE_LOGO_PATH}
                  alt={COMPANY_LEGAL_NAME}
                  className="h-8 sm:h-10 w-auto mx-auto object-contain"
                />
                <p className="text-[11px] sm:text-xs font-bold tracking-[0.18em] text-[#0D2C45]">
                  RAC FORGE PRIVATE LIMITED
                </p>
                <p className="text-[8px] sm:text-[9px] tracking-[0.12em] text-slate-500 uppercase">
                  Global Medical Device Regulatory &amp; Compliance · Training Academy
                </p>
              </div>

              {/* Certificate Headline, Role Strip & Recipient */}
              <div className="text-center space-y-1.5 max-w-2xl w-full relative z-10">
                <h3 className="font-serif text-lg sm:text-3xl font-bold text-[#0D2C45] tracking-wide">
                  {details.mainTitle}
                </h3>

                <div
                  className="mx-auto px-4 py-1 border text-[9px] sm:text-[11px] font-bold tracking-[0.09em] uppercase"
                  style={{
                    backgroundColor: bandTint,
                    borderColor: accentColor,
                    color: accentColor,
                  }}
                >
                  {details.roleBanner}
                </div>

                {!isPreliminary && (
                  <p className="text-[10px] sm:text-xs font-bold text-slate-800 tracking-wide uppercase pt-0.5">
                    {details.resolvedCourse}
                  </p>
                )}

                <p className="font-serif italic text-[11px] sm:text-sm text-slate-500 pt-0.5">
                  This certificate is proudly presented to
                </p>

                <p className="font-serif text-xl sm:text-4xl font-bold text-[#0D2C45] pb-1 border-b border-slate-300 inline-block px-10">
                  {displayName}
                </p>

                <p className="text-[10px] sm:text-xs text-slate-700 leading-relaxed pt-0.5 max-w-xl mx-auto">
                  {details.citation}
                </p>
              </div>

              {/* Footer: Issue Date | Verified Seal | Atul Sharma Sankhyayan Signature */}
              <div className="w-full flex items-end justify-between gap-4 pt-1 relative z-10">
                <div className="text-center w-40">
                  <p className="text-[10px] sm:text-xs font-bold text-[#0D2C45] border-b border-slate-400 pb-1">
                    {issueDate}
                  </p>
                  <p className="text-[8px] sm:text-[9px] font-bold text-slate-500 uppercase mt-1">
                    Date of Issue
                  </p>
                  <p className="font-mono text-[7px] sm:text-[8px] font-semibold text-slate-700">
                    ID: {sampleId}
                  </p>
                </div>

                {/* Official Verified Corporate Seal */}
                <div className="shrink-0 flex flex-col items-center justify-center">
                  <img
                    src={RAC_FORGE_STAMP_PATH}
                    alt="Officially Verified RAC Forge Private Limited Seal"
                    className="w-16 h-16 sm:w-20 sm:h-20 object-contain mix-blend-multiply"
                  />
                </div>

                {/* Authorized Signatory: Atul Sharma Sankhyayan */}
                <div className="text-center w-44">
                  <div className="border-b border-slate-400 pb-1 flex flex-col items-center">
                    <img
                      src={ATUL_SIGNATURE_PATH}
                      alt={`${AUTHORIZED_SIGNATORY_NAME} signature`}
                      className="h-9 sm:h-11 w-auto object-contain"
                    />
                  </div>
                  <p className="text-[9px] sm:text-[11px] font-bold text-[#0D2C45] mt-1">
                    {AUTHORIZED_SIGNATORY_NAME}
                  </p>
                  <p className="text-[7px] sm:text-[8px] font-bold text-slate-500 uppercase">
                    {AUTHORIZED_SIGNATORY_TITLE}
                  </p>
                  <p className="text-[7px] sm:text-[8px] text-slate-600">{COMPANY_LEGAL_NAME}</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
            <Eye className="w-3.5 h-3.5 text-[#1F6E82]" />
            <span>
              Full-bleed 297mm × 210mm A4 Landscape PDF ready for borderless printing &amp;
              automated email dispatch.
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handlePrintSample()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#0D2C45] bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 disabled:opacity-60 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print A4 Landscape</span>
            </button>
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownloadSamplePdf()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloading ? 'Generating PDF...' : 'Download Full-Page A4 PDF'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
