import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileCheck2,
  FileSignature,
  Globe,
  ImagePlus,
  Link2,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Upload,
  User as UserIcon,
  Users,
  Video,
  Wallet,
} from 'lucide-react';
import { submitSalesContract } from '../services/firestoreService';
import {
  pushCrmPortalSyncEvent,
  sendAdminAlertEmail,
  sendLearnerLifecycleEmail,
} from '../services/mailNotificationService';
import {
  BLUEPRINT_LIMITS,
  type ContractCountryType,
  type SalesContractRecord,
  type TrainingVideo,
  type UserProfileRecord,
} from '../types';
import {
  RAC_FORGE_WEBSITE_URL,
  downloadSignedContractPdf,
} from '../utils/contractPdf';
import {
  compressImageFileToDataUrl,
  getContractClausesForCountry,
} from '../utils/contractTerms';
import {
  derivePayoutType,
  doPhoneNumbersMatch,
  formatStructuredPayoutSummary,
  isValidBankAccountNumber,
  isValidGbpProfileUrl,
  isValidIfscCode,
  isValidPayPalPaymentLink,
  normalizeIfscCode,
} from '../utils/payoutAndGbp';
import {
  formatDueTimestamp,
  VIDEO_COMPLETION_WINDOW_MS,
} from '../utils/trainingDeadlines';
import { RAC_FORGE_LOGO_PATH } from './BrandMark';
import {
  ATUL_SIGNATURE_PATH,
  AUTHORIZED_SIGNATORY_NAME,
  AUTHORIZED_SIGNATORY_TITLE,
  COMPANY_LEGAL_NAME,
  RAC_FORGE_STAMP_PATH,
} from '../utils/officialAssets';

interface SalesContractFormProps {
  user: User;
  contract: SalesContractRecord | null;
  userProfile?: UserProfileRecord | null;
  salesPostOnboardingVideos?: TrainingVideo[];
  onGoToSalesTrack?: () => void;
}

type ContractStep = 1 | 2 | 3;

function formatDate(ts: SalesContractRecord['submittedAt']): string {
  if (!ts) return '—';
  try {
    return ts.toDate().toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export const SalesContractForm: React.FC<SalesContractFormProps> = ({
  user,
  contract,
  userProfile,
  salesPostOnboardingVideos = [],
  onGoToSalesTrack,
}) => {
  const [step, setStep] = useState<ContractStep>(1);

  const profileCountry = userProfile?.country?.trim() || '';
  const profileIsIndia = !profileCountry || profileCountry.toLowerCase() === 'india';

  // Step 1: Basic Details, Payout, Mandatory GBP & Profile Photo (pre-filled from first-login profile when available)
  const [fullName, setFullName] = useState(
    userProfile?.legalName || user.displayName || '',
  );
  const [phone, setPhone] = useState(userProfile?.phone || '');
  const [nationalIdNumber, setNationalIdNumber] = useState(
    userProfile?.nationalIdNumber || '',
  );
  const [referenceEmail, setReferenceEmail] = useState(
    userProfile?.referenceEmail || '',
  );
  const [countryType, setCountryType] = useState<ContractCountryType>(
    profileIsIndia ? 'india' : 'international',
  );
  const [countryName, setCountryName] = useState(profileIsIndia ? 'India' : profileCountry);
  const [address, setAddress] = useState(userProfile?.address || '');
  const [bankAccountNumber, setBankAccountNumber] = useState(
    userProfile?.bankAccountNumber || '',
  );
  const [bankIfscCode, setBankIfscCode] = useState(userProfile?.bankIfscCode || '');
  const [paypalPaymentLink, setPaypalPaymentLink] = useState(
    userProfile?.paypalPaymentLink || '',
  );
  const [gbpBusinessName, setGbpBusinessName] = useState('');
  const [gbpProfileUrl, setGbpProfileUrl] = useState('');
  const [gbpRegisteredPhone, setGbpRegisteredPhone] = useState(userProfile?.phone || '');
  const [profilePhotoDataUrl, setProfilePhotoDataUrl] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [nationalIdDocumentDataUrl, setNationalIdDocumentDataUrl] = useState(
    userProfile?.nationalIdDocumentDataUrl || '',
  );
  const [uploadingIdDoc, setUploadingIdDoc] = useState(false);

  // Step 2: Terms & Conditions Questionnaire
  const [acceptedClauses, setAcceptedClauses] = useState<string[]>([]);

  // Step 3: Signature Image Upload
  const [signatureDataUrl, setSignatureDataUrl] = useState('');
  const [uploadingSig, setUploadingSig] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Hydrate form when contract or first-login profile loads
  useEffect(() => {
    if (!contract) return;
    if (contract.fullName) {
      setFullName(contract.fullName);
    } else if (userProfile?.legalName) {
      setFullName(userProfile.legalName);
    }
    if (contract.phone) {
      setPhone(contract.phone);
    } else if (userProfile?.phone) {
      setPhone(userProfile.phone);
    }
    if (contract.nationalIdNumber) {
      setNationalIdNumber(contract.nationalIdNumber);
    } else if (userProfile?.nationalIdNumber) {
      setNationalIdNumber(userProfile.nationalIdNumber);
    }
    if (contract.nationalIdDocumentDataUrl) {
      setNationalIdDocumentDataUrl(contract.nationalIdDocumentDataUrl);
    } else if (userProfile?.nationalIdDocumentDataUrl) {
      setNationalIdDocumentDataUrl(userProfile.nationalIdDocumentDataUrl);
    }
    if (contract.referenceEmail) {
      setReferenceEmail(contract.referenceEmail);
    } else if (userProfile?.referenceEmail) {
      setReferenceEmail(userProfile.referenceEmail);
    }
    if (contract.countryName && contract.status !== 'invited') {
      setCountryType(contract.countryType);
      setCountryName(
        contract.countryType === 'india' ? 'India' : contract.countryName || '',
      );
    } else if (userProfile?.country) {
      const isInd = userProfile.country.trim().toLowerCase() === 'india';
      setCountryType(isInd ? 'india' : 'international');
      setCountryName(isInd ? 'India' : userProfile.country.trim());
    } else {
      setCountryType(contract.countryType);
      setCountryName(
        contract.countryType === 'india' ? 'India' : contract.countryName || '',
      );
    }
    if (contract.address) {
      setAddress(contract.address);
    } else if (userProfile?.address) {
      setAddress(userProfile.address);
    }
    if (contract.bankAccountNumber) {
      setBankAccountNumber(contract.bankAccountNumber);
    } else if (userProfile?.bankAccountNumber) {
      setBankAccountNumber(userProfile.bankAccountNumber);
    }
    if (contract.bankIfscCode) {
      setBankIfscCode(contract.bankIfscCode);
    } else if (userProfile?.bankIfscCode) {
      setBankIfscCode(userProfile.bankIfscCode);
    }
    if (contract.paypalPaymentLink) {
      setPaypalPaymentLink(contract.paypalPaymentLink);
    } else if (userProfile?.paypalPaymentLink) {
      setPaypalPaymentLink(userProfile.paypalPaymentLink);
    }
    if (contract.gbpBusinessName) setGbpBusinessName(contract.gbpBusinessName);
    if (contract.gbpProfileUrl) setGbpProfileUrl(contract.gbpProfileUrl);
    if (contract.gbpRegisteredPhone) {
      setGbpRegisteredPhone(contract.gbpRegisteredPhone);
    } else if (userProfile?.phone) {
      setGbpRegisteredPhone(userProfile.phone);
    }
    if (contract.profilePhotoDataUrl) setProfilePhotoDataUrl(contract.profilePhotoDataUrl);
    if (contract.acceptedClauses.length > 0) setAcceptedClauses(contract.acceptedClauses);
    if (contract.signatureDataUrl) setSignatureDataUrl(contract.signatureDataUrl);
  }, [contract, userProfile]);

  const registeredStartingPhone = (userProfile?.phone || phone).trim();
  const gbpPhoneMatchesStarting =
    gbpRegisteredPhone.trim().length >= 6 &&
    registeredStartingPhone.length >= 6 &&
    doPhoneNumbersMatch(gbpRegisteredPhone, registeredStartingPhone);

  const activeClauses = useMemo(
    () => getContractClausesForCountry(countryType),
    [countryType],
  );

  const acceptedActiveCount = useMemo(
    () => activeClauses.filter((c) => acceptedClauses.includes(c.id)).length,
    [activeClauses, acceptedClauses],
  );

  const allClausesAccepted = acceptedActiveCount === activeClauses.length;

  const handleCountryTypeSwitch = (nextType: ContractCountryType) => {
    setCountryType(nextType);
    if (nextType === 'india') {
      setCountryName('India');
    } else if (countryName.trim().toLowerCase() === 'india') {
      setCountryName('');
    }
    // Clear jurisdiction-specific checkboxes when switching regimes so user explicitly re-confirms
    setAcceptedClauses((prev) =>
      prev.filter(
        (id) =>
          id !== 'india_contract_tax' &&
          id !== 'india_termination_jurisdiction' &&
          id !== 'intl_cross_border_status' &&
          id !== 'intl_governing_law_arbitration',
      ),
    );
  };

  const handleProfilePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setUploadingPhoto(true);
    try {
      const compressed = await compressImageFileToDataUrl(file, {
        maxWidth: 360,
        maxHeight: 360,
        quality: 0.78,
        fillWhiteBg: true,
      });
      setProfilePhotoDataUrl(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process profile photo.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleNationalIdDocChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setUploadingIdDoc(true);
    try {
      const compressed = await compressImageFileToDataUrl(file, {
        maxWidth: 1000,
        maxHeight: 800,
        quality: 0.78,
        fillWhiteBg: true,
      });
      setNationalIdDocumentDataUrl(compressed);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to process National ID proof image.',
      );
    } finally {
      setUploadingIdDoc(false);
    }
  };

  const handleSignatureImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setUploadingSig(true);
    try {
      const compressed = await compressImageFileToDataUrl(file, {
        maxWidth: 560,
        maxHeight: 200,
        quality: 0.82,
        fillWhiteBg: true,
      });
      setSignatureDataUrl(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process signature image.');
    } finally {
      setUploadingSig(false);
    }
  };

  const toggleClause = (id: string) => {
    setErrorMsg(null);
    setAcceptedClauses((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const validateStep1 = (): string | null => {
    if (fullName.trim().length < 2) return 'Please enter your full legal name.';
    if (phone.trim().length < 6) return 'Please enter a reachable phone number with country code.';
    if (nationalIdNumber.trim().length < 4) {
      return 'Please enter your National ID Number (as per government ID proof).';
    }
    const trimmedRef = referenceEmail.trim().toLowerCase();
    if (trimmedRef && !BLUEPRINT_LIMITS.EMAIL_PATTERN.test(trimmedRef)) {
      return 'Please enter a valid Reference Email ID, or leave it blank.';
    }
    const resolvedCountry = countryType === 'india' ? 'India' : countryName.trim();
    if (resolvedCountry.length < 2) return 'Please enter your country of residence.';
    if (address.trim().length < 8) {
      return 'Please enter your complete address as per your National ID proof.';
    }

    // Mandatory country-conditional payout validation
    if (countryType === 'india') {
      if (!isValidBankAccountNumber(bankAccountNumber)) {
        return 'Bank Account Number (6–34 alphanumeric/digit characters) is mandatory for Indian contractors before signing.';
      }
      if (!isValidIfscCode(bankIfscCode)) {
        return 'A valid 11-character Indian IFSC Code (e.g., HDFC0001234) is mandatory before signing.';
      }
    } else if (!isValidPayPalPaymentLink(paypalPaymentLink)) {
      return 'A valid HTTPS PayPal payment link (e.g., https://paypal.me/yourname) is mandatory for international contractors before signing.';
    }

    // Mandatory Google Business Profile validation
    if (gbpBusinessName.trim().length < 3) {
      return 'Please enter your Google Business Profile Business Name (mandatory).';
    }
    if (!isValidGbpProfileUrl(gbpProfileUrl)) {
      return 'Please enter a valid HTTPS Google Business Profile URL/link (mandatory).';
    }
    if (gbpRegisteredPhone.trim().length < 6) {
      return 'Please enter the Registered Mobile Number listed on your Google Business Profile.';
    }
    if (!doPhoneNumbersMatch(gbpRegisteredPhone, registeredStartingPhone)) {
      return `Your Google Business Profile Registered Mobile Number must match the mobile number you provided at first login (${registeredStartingPhone || phone}).`;
    }

    if (nationalIdDocumentDataUrl.length < 30) {
      return 'Please upload a clear photo or scan of your National ID proof (mandatory before signing).';
    }
    if (!profilePhotoDataUrl) {
      return 'Please upload a clear profile photograph before proceeding.';
    }
    return null;
  };

  const handleNextFromStep1 = () => {
    const err = validateStep1();
    if (err) {
      setErrorMsg(err);
      return;
    }
    setErrorMsg(null);
    setStep(2);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleNextFromStep2 = () => {
    if (!allClausesAccepted) {
      setErrorMsg(
        `Please review and confirm all ${activeClauses.length} mandatory agreement clauses before continuing (${acceptedActiveCount}/${activeClauses.length} confirmed).`,
      );
      return;
    }
    setErrorMsg(null);
    setStep(3);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmitContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const step1Err = validateStep1();
    if (step1Err) {
      setErrorMsg(step1Err);
      setStep(1);
      return;
    }
    if (!allClausesAccepted) {
      setErrorMsg('All Terms & Conditions clauses must be confirmed before submitting.');
      setStep(2);
      return;
    }
    if (!signatureDataUrl) {
      setErrorMsg('Please upload your signature image to sign and submit the agreement.');
      return;
    }

    setSubmitting(true);
    try {
      const validActiveIds = activeClauses.map((c) => c.id);
      const resolvedCountryName = countryType === 'india' ? 'India' : countryName.trim();
      const resolvedRefNo = contract?.contractRefNo || 'Pending Reference';
      const cleanedAcct = countryType === 'india' ? bankAccountNumber.trim().replace(/\s+/g, '') : '';
      const cleanedIfsc = countryType === 'india' ? normalizeIfscCode(bankIfscCode) : '';
      const cleanedPaypal = countryType === 'international' ? paypalPaymentLink.trim() : '';
      const cleanedRefEmail = referenceEmail.trim().toLowerCase();
      const computedPaymentSummary = formatStructuredPayoutSummary({
        countryType,
        bankAccountNumber: cleanedAcct,
        bankIfscCode: cleanedIfsc,
        paypalPaymentLink: cleanedPaypal,
      });
      const payoutType = derivePayoutType({
        countryType,
        bankAccountNumber: cleanedAcct,
        bankIfscCode: cleanedIfsc,
        paypalPaymentLink: cleanedPaypal,
      });

      await submitSalesContract(user, {
        fullName: fullName.trim(),
        phone: phone.trim(),
        countryType,
        countryName: resolvedCountryName,
        address: address.trim(),
        nationalIdNumber: nationalIdNumber.trim(),
        nationalIdDocumentDataUrl,
        referenceEmail: cleanedRefEmail,
        bankAccountNumber: cleanedAcct,
        bankIfscCode: cleanedIfsc,
        paypalPaymentLink: cleanedPaypal,
        paymentMethod: computedPaymentSummary,
        gbpBusinessName: gbpBusinessName.trim(),
        gbpProfileUrl: gbpProfileUrl.trim(),
        gbpRegisteredPhone: gbpRegisteredPhone.trim(),
        profilePhotoDataUrl,
        acceptedClauses: validActiveIds,
        signatureDataUrl,
      });

      void sendLearnerLifecycleEmail({
        eventType: 'sales_contract_submitted',
        learnerName: fullName.trim(),
        contractRefNo: resolvedRefNo,
        countryName: resolvedCountryName,
      });
      void sendAdminAlertEmail({
        eventType: 'sales_contract_submitted',
        learnerName: fullName.trim(),
        contractRefNo: resolvedRefNo,
        countryName: resolvedCountryName,
        phone: phone.trim(),
        nationalIdNumber: nationalIdNumber.trim(),
        referenceEmail: cleanedRefEmail || undefined,
        preferredPaymentMethod: computedPaymentSummary,
        gbpBusinessName: gbpBusinessName.trim(),
        gbpProfileUrl: gbpProfileUrl.trim(),
        gbpRegisteredPhone: gbpRegisteredPhone.trim(),
      });
      void pushCrmPortalSyncEvent({
        eventType: 'sales_contract_updated',
        email: (user.email ?? '').trim().toLowerCase(),
        fullName: fullName.trim(),
        phone: phone.trim(),
        country: resolvedCountryName,
        address: address.trim(),
        nationalIdNumber: nationalIdNumber.trim(),
        nationalIdDocumentUploaded: true,
        referenceEmail: cleanedRefEmail,
        payoutType,
        bankAccountNumber: cleanedAcct,
        bankIfscCode: cleanedIfsc,
        paypalPaymentLink: cleanedPaypal,
        preferredPaymentMethod: computedPaymentSummary,
        gbpBusinessName: gbpBusinessName.trim(),
        gbpProfileUrl: gbpProfileUrl.trim(),
        gbpRegisteredPhone: gbpRegisteredPhone.trim(),
        contractStatus: 'submitted',
        contractRefNo: contract?.contractRefNo ?? '',
      });

      if (salesPostOnboardingVideos.length > 0) {
        const now = Date.now();
        const unlockedPostModules = salesPostOnboardingVideos.slice(0, 15).map((v, idx) => ({
          title: v.title,
          stageLabel: 'After Onboarding',
          dueText: formatDueTimestamp(now + (idx + 1) * VIDEO_COMPLETION_WINDOW_MS),
          statusText: idx === 0 ? 'Unlocked Now (24h window)' : 'Upcoming (Unlocks next)',
        }));
        void sendLearnerLifecycleEmail({
          eventType: 'upcoming_due_modules_reminder',
          learnerName: fullName.trim(),
          trackLabel: 'Sales Team (BDM)',
          reason: 'after_onboarding_unlocked',
          modules: unlockedPostModules,
          dedupeKey: `post_onboarding_unlocked_${user.uid}_${resolvedRefNo}`,
        });
      }

      setSuccessMsg(
        'Your Sales Contractor Agreement has been signed and submitted for administrator approval. After-Onboarding training videos are now unlocked and your upcoming schedule has been emailed.',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit signed contract.');
    } finally {
      setSubmitting(false);
    }
  };

  // Case 1: Contract has not yet been shared by admin
  if (!contract) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto space-y-4">
        <FileSignature className="w-9 h-9 text-slate-400 mx-auto" />
        <h1 className="text-lg font-bold text-slate-900">
          Sales Contractor Agreement Unlocks After Preliminary Certificate
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Your Independent Sales Contractor Agreement for{' '}
          <strong className="text-slate-900">{user.email}</strong> is issued automatically once you
          complete and pass the Preliminary Certificate training module (or when shared directly by
          an administrator).
        </p>
        <p className="text-xs text-slate-500 leading-relaxed">
          Complete your Before-Onboarding Sales videos and pass the certificate-linked assessment.
          Your certificate will be emailed first, followed immediately by a separate email with your
          Sales Contractor Agreement signing instructions.
        </p>
        {onGoToSalesTrack && (
          <div className="pt-2">
            <button
              type="button"
              onClick={onGoToSalesTrack}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors cursor-pointer"
            >
              <span>Go to Sales Training Window</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    );
  }

  // Case 2: Contract Submitted (awaiting admin review) OR Approved
  if (contract.status === 'submitted' || contract.status === 'approved') {
    const isApproved = contract.status === 'approved';
    const clauses = getContractClausesForCountry(contract.countryType);

    return (
      <div className="space-y-6 max-w-4xl mx-auto">
        {/* Status Banner Card */}
        <div
          className={`bg-white border rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 ${
            isApproved ? 'border-emerald-200' : 'border-amber-200'
          }`}
        >
          <div className="flex items-start gap-4">
            <div className="mt-0.5 shrink-0">
              {isApproved ? (
                <CheckCircle2 className="w-7 h-7 text-emerald-600" />
              ) : (
                <Clock className="w-7 h-7 text-amber-600" />
              )}
            </div>
            <div>
              <p
                className={`text-xs font-semibold ${
                  isApproved ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {isApproved
                  ? 'Contract Approved & Executed · CRM Login Unlocked'
                  : 'Signed & Submitted · Pending Administrator Review'}
              </p>
              <h1 className="text-xl font-bold text-slate-900 mt-1">
                RAC Forge Pvt. Ltd. — Independent Sales Contractor Agreement
              </h1>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                Ref: {contract.contractRefNo || '—'} · Signed: {formatDate(contract.submittedAt)}
                {isApproved && contract.reviewedAt
                  ? ` · Approved: ${formatDate(contract.reviewedAt)}`
                  : ''}
                {' · '}
                <a
                  href={RAC_FORGE_WEBSITE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#1F6E82] underline hover:text-[#0D2C45]"
                >
                  www.racforge.com
                </a>
              </p>
              <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                {isApproved
                  ? 'Your contract has been approved. Both your After-Onboarding training modules and your RAC Forge CRM login are now active, and your signed contract PDF is ready for download.'
                  : 'Your After-Onboarding Sales training videos are now unlocked. Once an administrator approves your signed agreement, your downloadable PDF and RAC Forge CRM login will unlock automatically.'}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 shrink-0">
            {isApproved && (
              <button
                type="button"
                onClick={() => void downloadSignedContractPdf(contract)}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download Signed Contract PDF</span>
              </button>
            )}
            {onGoToSalesTrack && (
              <button
                type="button"
                onClick={onGoToSalesTrack}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-[#0D2C45] bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>Open Sales Training</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Executed Contract Summary */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row items-start justify-between gap-6 pb-6 border-b border-slate-100">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 text-xs flex-1">
              <div>
                <p className="text-slate-500">Full Legal Name</p>
                <p className="font-semibold text-slate-900 mt-0.5">{contract.fullName}</p>
              </div>
              <div>
                <p className="text-slate-500">Verified Gmail</p>
                <p className="font-semibold text-slate-900 mt-0.5">{contract.email}</p>
              </div>
              <div>
                <p className="text-slate-500">Phone Number</p>
                <p className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                  {contract.phone}
                </p>
              </div>
              <div>
                <p className="text-slate-500">National ID Number</p>
                <p className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                  {contract.nationalIdNumber || '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Country &amp; Regime</p>
                <p className="font-semibold text-slate-900 mt-0.5">
                  {contract.countryName} (
                  {contract.countryType === 'india' ? 'India Domestic' : 'International'})
                </p>
              </div>
              {contract.referenceEmail && (
                <div>
                  <p className="text-slate-500">Reference Email ID</p>
                  <p className="font-medium text-slate-900 mt-0.5 font-mono">
                    {contract.referenceEmail}
                  </p>
                </div>
              )}
              <div className="sm:col-span-2">
                <p className="text-slate-500">Complete Address (As Per National ID Proof)</p>
                <p className="font-medium text-slate-900 mt-0.5">{contract.address}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-slate-500">Verified Payout Details</p>
                {contract.countryType === 'india' && contract.bankAccountNumber ? (
                  <p className="font-mono text-slate-900 mt-0.5">
                    Bank A/C: <strong>{contract.bankAccountNumber}</strong> · IFSC:{' '}
                    <strong>{contract.bankIfscCode}</strong>
                  </p>
                ) : contract.paypalPaymentLink ? (
                  <a
                    href={contract.paypalPaymentLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#1F6E82] underline mt-0.5 break-all"
                  >
                    <span>{contract.paypalPaymentLink}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ) : (
                  <p className="font-medium text-slate-900 mt-0.5">{contract.paymentMethod}</p>
                )}
              </div>
              <div>
                <p className="text-slate-500">Google Business Profile Title</p>
                <p className="font-medium text-slate-900 mt-0.5">
                  {contract.gbpBusinessName || '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">GBP Registered Mobile Number</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {contract.gbpRegisteredPhone || contract.phone || '—'}
                </p>
              </div>
              {contract.gbpProfileUrl && (
                <div className="sm:col-span-2">
                  <p className="text-slate-500">Google Business Profile Link</p>
                  <a
                    href={contract.gbpProfileUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#1F6E82] underline mt-0.5 break-all"
                  >
                    <span>{contract.gbpProfileUrl}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                </div>
              )}
            </div>

            {contract.profilePhotoDataUrl && (
              <div className="shrink-0 text-center">
                <img
                  src={contract.profilePhotoDataUrl}
                  alt={contract.fullName}
                  referrerPolicy="no-referrer"
                  className="w-28 h-28 object-cover rounded-lg border border-slate-200"
                />
                <p className="text-[11px] text-slate-500 mt-1.5">Profile Photo</p>
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Confirmed Terms &amp; Conditions ({clauses.length} Clauses)
            </h2>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
              {clauses.map((c) => (
                <div key={c.id} className="px-4 py-3 flex items-start justify-between gap-4 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {c.number}. {c.title}
                    </p>
                    <p className="text-slate-600 mt-0.5 leading-relaxed">{c.summary}</p>
                  </div>
                  <span className="text-emerald-700 font-semibold whitespace-nowrap shrink-0">
                    Agreed
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-4 border-t border-slate-100">
            <div>
              <p className="text-xs font-semibold text-slate-700 mb-2">Uploaded Signature</p>
              {contract.signatureDataUrl ? (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg inline-block">
                  <img
                    src={contract.signatureDataUrl}
                    alt="Contractor signature"
                    referrerPolicy="no-referrer"
                    className="max-h-20 object-contain"
                  />
                </div>
              ) : (
                <p className="text-xs text-slate-400">No signature image</p>
              )}
            </div>

            <div>
              <p className="text-xs font-semibold text-slate-700 mb-2">
                Authorized Signatory &amp; Official Seal ({COMPANY_LEGAL_NAME})
              </p>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <img
                      src={ATUL_SIGNATURE_PATH}
                      alt={`${AUTHORIZED_SIGNATORY_NAME} signature`}
                      className="h-12 object-contain"
                    />
                    <p className="font-semibold text-slate-900 mt-1">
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
                <div className="pt-2 border-t border-slate-200/80 space-y-0.5">
                  <p className="font-semibold text-slate-900">
                    {isApproved ? 'Approved & Executed' : 'Awaiting Countersign Review by Admin'}
                  </p>
                  {contract.reviewedBy && (
                    <p className="text-slate-600">Reviewed By: {contract.reviewedBy}</p>
                  )}
                  {contract.reviewedAt && (
                    <p className="text-slate-500 font-mono tabular-nums">
                      Date: {formatDate(contract.reviewedAt)}
                    </p>
                  )}
                  {contract.reviewNote && (
                    <p className="text-slate-600 pt-0.5">Remark: {contract.reviewNote}</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Case 3: Invited or Changes Requested — Interactive 3-Window Contract Signing Flow
  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-start gap-3.5">
            <img
              src={RAC_FORGE_LOGO_PATH}
              alt="RAC Forge Pvt. Ltd."
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-lg object-contain bg-white border border-slate-200 p-1 shrink-0"
            />
            <div>
              <p className="text-xs font-semibold text-[#1F6E82] flex flex-wrap items-center gap-1.5">
                <span>RAC Forge Pvt. Ltd.</span>
                <span aria-hidden="true">·</span>
                <a
                  href={RAC_FORGE_WEBSITE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-[#0D2C45]"
                >
                  www.racforge.com
                </a>
              </p>
              <h1 className="text-xl font-bold text-slate-900 mt-0.5">
                Independent Sales Contractor Agreement
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                Shared by {contract.invitedBy} · Ref: {contract.contractRefNo || 'Pending'}
                {contract.trainingDeadline
                  ? ` · Training Deadline: ${contract.trainingDeadline}`
                  : ''}
              </p>
            </div>
          </div>
          <div className="text-right text-xs text-slate-500">
            <p className="font-medium text-slate-700">Step {step} of 3</p>
            <p className="mt-0.5">
              {step === 1
                ? 'Basic Details & Photo'
                : step === 2
                  ? 'Terms Questionnaire'
                  : 'Signature & Submit'}
            </p>
          </div>
        </div>

        {contract.invitedNote && (
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
            <span className="font-semibold text-slate-900">Administrator Note:</span>{' '}
            {contract.invitedNote}
          </div>
        )}

        {contract.status === 'changes_requested' && (
          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Administrator Requested Changes</p>
              <p className="mt-0.5">
                {contract.reviewNote ||
                  'Please review your details, terms acceptance, and uploaded images, then re-submit for approval.'}
              </p>
            </div>
          </div>
        )}

        {/* 3-Window Stepper */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
          {(
            [
              { num: 1 as const, label: '1. Basic Details & Photo' },
              { num: 2 as const, label: '2. Terms & Conditions' },
              { num: 3 as const, label: '3. Upload Signature' },
            ] as const
          ).map((item) => {
            const active = step === item.num;
            const completed = step > item.num;
            return (
              <button
                key={item.num}
                type="button"
                onClick={() => {
                  if (item.num < step) {
                    setErrorMsg(null);
                    setStep(item.num);
                  }
                }}
                className={`min-h-[44px] py-2.5 px-3 rounded-lg border text-xs font-semibold text-left transition-colors ${
                  active
                    ? 'bg-[#0D2C45] text-white border-[#0D2C45]'
                    : completed
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200 cursor-pointer'
                      : 'bg-slate-50 text-slate-500 border-slate-200 cursor-default'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {completed && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                  <span className="truncate">{item.label}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-xs text-red-800 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmitContract}>
        {/* =============================================================== */}
        {/* WINDOW 1: BASIC DETAILS & PROFILE IMAGE                         */}
        {/* =============================================================== */}
        {step === 1 && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <UserIcon className="w-4 h-4 text-[#1F6E82]" />
                <span>Window 1 — Contractor Details &amp; Profile Photo</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Provide accurate contact, jurisdiction, and payout information. Your country choice
                determines whether India Domestic or International Cross-Border contractual terms
                apply in Window 2.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Full Legal Name *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.DISPLAY_NAME_MAX}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="As on government ID"
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Verified Gmail / Email *
                    </label>
                    <input
                      type="email"
                      readOnly
                      value={user.email ?? contract.email}
                      className="w-full px-3.5 py-2 text-sm bg-slate-100 border border-slate-200 rounded-lg text-slate-600 cursor-not-allowed"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Reachable Phone Number (with Country Code) *
                    </label>
                    <input
                      type="tel"
                      required
                      maxLength={BLUEPRINT_LIMITS.CONTRACT_PHONE_MAX}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="e.g., +91 98765 43210 or +1 555-0192"
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Country / Legal Jurisdiction *
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => handleCountryTypeSwitch('india')}
                        className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          countryType === 'india'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        India
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCountryTypeSwitch('international')}
                        className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          countryType === 'international'
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        International
                      </button>
                    </div>
                  </div>
                </div>

                {countryType === 'international' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Country of Residence (Outside India) *
                    </label>
                    <div className="relative">
                      <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.CONTRACT_COUNTRY_MAX}
                        value={countryName}
                        onChange={(e) => setCountryName(e.target.value)}
                        placeholder="e.g., United States, United Kingdom, UAE, Singapore..."
                        className="w-full pl-9 pr-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">
                      International cross-border contractor clauses (Indian company RAC Forge Pvt.
                      Ltd. &amp; foreign independent contractor) will apply automatically.
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      National ID Number (As Per ID Proof) *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.CONTRACT_NATIONAL_ID_MAX}
                      value={nationalIdNumber}
                      onChange={(e) => setNationalIdNumber(e.target.value)}
                      placeholder="e.g., Aadhaar, PAN, Passport, SSN, or Gov ID"
                      className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Reference Email ID <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <div className="relative">
                      <Users className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        maxLength={BLUEPRINT_LIMITS.EMAIL_MAX}
                        value={referenceEmail}
                        onChange={(e) => setReferenceEmail(e.target.value)}
                        placeholder="Referrer email (optional)"
                        className="w-full pl-9 pr-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Complete Address (As Per National ID Proof) *
                  </label>
                  <div className="relative">
                    <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <textarea
                      rows={2}
                      required
                      maxLength={BLUEPRINT_LIMITS.CONTRACT_ADDRESS_MAX}
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="House/flat no., street, city, state/province, postal/ZIP code"
                      className="w-full pl-9 pr-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>
                </div>

                {/* Mandatory Country-Conditional Payout Section */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Wallet className="w-4 h-4 text-[#1F6E82]" />
                      <h3 className="text-xs font-semibold text-slate-900">
                        {countryType === 'india'
                          ? 'Mandatory Payout Details — India Bank Account *'
                          : 'Mandatory Payout Details — International PayPal Link *'}
                      </h3>
                    </div>
                    <span className="text-[11px] font-semibold text-rose-700">
                      Required before signing
                    </span>
                  </div>

                  {countryType === 'india' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Bank Account Number *
                        </label>
                        <div className="relative">
                          <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            required
                            maxLength={BLUEPRINT_LIMITS.BANK_ACCOUNT_MAX}
                            value={bankAccountNumber}
                            onChange={(e) => setBankAccountNumber(e.target.value)}
                            placeholder="e.g., 12345678901234"
                            className="w-full pl-9 pr-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          IFSC Code *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.BANK_IFSC_MAX}
                          value={bankIfscCode}
                          onChange={(e) => setBankIfscCode(e.target.value.toUpperCase())}
                          placeholder="e.g., HDFC0001234"
                          className="w-full px-3 py-2 text-sm font-mono uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        PayPal Payment Link *
                      </label>
                      <div className="relative">
                        <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="url"
                          required
                          maxLength={BLUEPRINT_LIMITS.PAYPAL_LINK_MAX}
                          value={paypalPaymentLink}
                          onChange={(e) => setPaypalPaymentLink(e.target.value)}
                          placeholder="https://paypal.me/yourname"
                          className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">
                        Enter your full HTTPS PayPal payment link (e.g., https://paypal.me/yourhandle).
                      </p>
                    </div>
                  )}
                </div>

                {/* Mandatory Google Business Profile Section + Required Preliminary Certificate Video Notice */}
                <div className="p-4 rounded-xl bg-white border-2 border-[#1F6E82]/30 space-y-3.5">
                  <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 flex items-start gap-2.5">
                    <Video className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-950 leading-relaxed">
                      <p className="font-bold text-amber-900">
                        Need help creating your Google Business Profile?
                      </p>
                      <p className="mt-0.5">
                        <strong>
                          Check the email sent with your Preliminary Certificate for the video link
                          on how to make a Google Business Profile.
                        </strong>
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-[#0D2C45]">
                      Mandatory Google Business Profile (GBP) Details *
                    </h3>
                    <span className="text-[11px] font-semibold text-rose-700">
                      All 3 fields required
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Google Business Profile Business Name *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.CONTRACT_GBP_MAX}
                        value={gbpBusinessName}
                        onChange={(e) => setGbpBusinessName(e.target.value)}
                        placeholder='e.g., "[Your Name] — in partnership with RAC Forge Pvt. Ltd."'
                        className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Registered Mobile Number on GBP Contact *
                      </label>
                      <div className="relative">
                        <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="tel"
                          required
                          maxLength={BLUEPRINT_LIMITS.CONTRACT_PHONE_MAX}
                          value={gbpRegisteredPhone}
                          onChange={(e) => setGbpRegisteredPhone(e.target.value)}
                          placeholder={registeredStartingPhone || '+91 98765 43210'}
                          className={`w-full pl-9 pr-3 py-2 text-sm font-mono tabular-nums rounded-lg border focus:outline-none focus:ring-2 ${
                            gbpRegisteredPhone.trim().length > 0
                              ? gbpPhoneMatchesStarting
                                ? 'bg-emerald-50/50 border-emerald-300 focus:ring-emerald-600'
                                : 'bg-rose-50/50 border-rose-300 focus:ring-rose-600'
                              : 'bg-slate-50 border-slate-200 focus:ring-[#1F6E82] focus:bg-white'
                          }`}
                        />
                      </div>
                      {gbpRegisteredPhone.trim().length > 0 ? (
                        gbpPhoneMatchesStarting ? (
                          <p className="text-[11px] text-emerald-700 font-medium mt-1 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            <span>Matches the mobile number provided at first login.</span>
                          </p>
                        ) : (
                          <p className="text-[11px] text-rose-700 font-medium mt-1">
                            Must match your first-login mobile number ({registeredStartingPhone || 'not set'}).
                          </p>
                        )
                      ) : (
                        <p className="text-[11px] text-slate-500 mt-1">
                          Must match the mobile number you entered at first login (
                          <span className="font-mono">{registeredStartingPhone || 'enter phone above'}</span>
                          ).
                        </p>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Google Business Profile Link / URL *
                    </label>
                    <div className="relative">
                      <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="url"
                        required
                        maxLength={BLUEPRINT_LIMITS.GBP_URL_MAX}
                        value={gbpProfileUrl}
                        onChange={(e) => setGbpProfileUrl(e.target.value)}
                        placeholder="https://share.google/... or https://maps.app.goo.gl/..."
                        className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                      <Mail className="w-3 h-3 text-[#1F6E82] shrink-0" />
                      <span>
                        Paste the public HTTPS link to your Google Business Profile listing.
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Right Column: Profile Photo + Mandatory National ID Proof Uploads */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 flex flex-col items-center justify-between text-center space-y-3.5">
                  <div className="w-full">
                    <h3 className="text-xs font-semibold text-slate-900">Profile Photograph *</h3>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Upload a clear headshot photo. It will appear on your signed contract PDF.
                    </p>
                  </div>

                  {profilePhotoDataUrl ? (
                    <img
                      src={profilePhotoDataUrl}
                      alt="Profile preview"
                      referrerPolicy="no-referrer"
                      className="w-32 h-32 object-cover rounded-xl border border-slate-200 bg-white"
                    />
                  ) : (
                    <div className="w-32 h-32 rounded-xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-slate-400">
                      <ImagePlus className="w-7 h-7 mb-1.5" />
                      <span className="text-[11px]">No photo yet</span>
                    </div>
                  )}

                  <label className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#0D2C45] bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {uploadingPhoto
                        ? 'Processing Photo...'
                        : profilePhotoDataUrl
                          ? 'Replace Profile Photo'
                          : 'Upload Profile Photo *'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleProfilePhotoChange(e)}
                      className="hidden"
                    />
                  </label>
                </div>

                {/* Mandatory National ID Proof Document Upload Card */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 flex flex-col items-center justify-between text-center space-y-3.5">
                  <div className="w-full">
                    <h3 className="text-xs font-semibold text-slate-900">
                      National ID Proof Copy *
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Upload a clear photo or scan of your Aadhaar, PAN, Passport, or Gov ID card
                      matching the ID number entered.
                    </p>
                  </div>

                  {nationalIdDocumentDataUrl ? (
                    <img
                      src={nationalIdDocumentDataUrl}
                      alt="National ID Proof preview"
                      referrerPolicy="no-referrer"
                      className="w-full h-32 object-cover rounded-xl border border-slate-200 bg-white"
                    />
                  ) : (
                    <div className="w-full h-32 rounded-xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-slate-400">
                      <ImagePlus className="w-7 h-7 mb-1.5" />
                      <span className="text-[11px]">No ID proof uploaded yet</span>
                    </div>
                  )}

                  <label className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#0D2C45] bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {uploadingIdDoc
                        ? 'Processing ID Proof...'
                        : nationalIdDocumentDataUrl
                          ? 'Replace ID Proof Copy'
                          : 'Upload National ID Proof *'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleNationalIdDocChange(e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={handleNextFromStep1}
                className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors cursor-pointer"
              >
                <span>Continue to Terms &amp; Conditions</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* WINDOW 2: TERMS & CONDITIONS QUESTIONNAIRE                      */}
        {/* =============================================================== */}
        {step === 2 && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#1F6E82]" />
                  <span>
                    Window 2 — Terms &amp; Conditions Questionnaire (
                    {countryType === 'india'
                      ? 'India Domestic Agreement'
                      : `International Agreement — ${countryName}`}
                    )
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Read and individually confirm each contractual declaration below. All{' '}
                  {activeClauses.length} clauses are mandatory.
                </p>
              </div>
              <span className="font-mono text-xs font-semibold text-[#0D2C45] tabular-nums">
                {acceptedActiveCount} / {activeClauses.length} confirmed
              </span>
            </div>

            <div className="space-y-3">
              {activeClauses.map((clause) => {
                const checked = acceptedClauses.includes(clause.id);
                return (
                  <div
                    key={clause.id}
                    className={`p-4 rounded-xl border transition-colors ${
                      checked
                        ? 'bg-emerald-50/40 border-emerald-200'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="text-sm font-semibold text-slate-900">
                        <span className="font-mono text-xs text-[#1F6E82] mr-2">
                          {clause.number}.
                        </span>
                        {clause.title}
                      </h3>
                      {clause.jurisdiction !== 'all' && (
                        <span className="text-[11px] font-semibold text-[#1F6E82] whitespace-nowrap shrink-0">
                          {clause.jurisdiction === 'india' ? 'India Specific' : 'International'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed mt-2">{clause.summary}</p>
                    <label className="mt-3 pt-3 border-t border-slate-100 flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleClause(clause.id)}
                        className="mt-0.5 w-4 h-4 accent-[#0D2C45] rounded cursor-pointer shrink-0"
                      />
                      <span className="text-xs font-semibold text-slate-900 leading-snug">
                        {clause.confirmationLabel}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep(1);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Details</span>
              </button>

              <button
                type="button"
                onClick={handleNextFromStep2}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] transition-colors cursor-pointer"
              >
                <span>Continue to Upload Signature</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* =============================================================== */}
        {/* WINDOW 3: SIGNATURE IMAGE UPLOAD & FINAL SUBMISSION             */}
        {/* =============================================================== */}
        {step === 3 && (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-[#1F6E82]" />
                <span>Window 3 — Upload Signature Image &amp; Submit Agreement</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Upload a clear photo or scan of your handwritten signature on a plain white
                background. Once submitted, your After-Onboarding videos will unlock immediately and
                your agreement will be routed to the administrator for approval and PDF issuance.
              </p>
            </div>

            {/* Summary Review Strip */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
              <div className="sm:col-span-9 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block">Signer Name &amp; National ID</span>
                  <span className="font-semibold text-slate-900">
                    {fullName} · <span className="font-mono">{nationalIdNumber}</span>
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Jurisdiction</span>
                  <span className="font-semibold text-slate-900">
                    {countryType === 'india' ? 'India (Domestic)' : `International (${countryName})`}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Phone &amp; Email</span>
                  <span className="font-medium text-slate-800">
                    {phone} · {user.email}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Terms Confirmed</span>
                  <span className="font-semibold text-emerald-700 font-mono tabular-nums">
                    {acceptedActiveCount} / {activeClauses.length} clauses agreed
                  </span>
                </div>
              </div>
              {profilePhotoDataUrl && (
                <div className="sm:col-span-3 flex sm:justify-end">
                  <img
                    src={profilePhotoDataUrl}
                    alt="Profile"
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 object-cover rounded-lg border border-slate-200"
                  />
                </div>
              )}
            </div>

            {/* Signature Image Uploader */}
            <div className="border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Contractor Signature Image *
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Accepted formats: PNG, JPG, or WebP (automatically optimized for your signed
                    PDF)
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1F6E82] rounded-lg hover:bg-[#175768] transition-colors cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {uploadingSig
                      ? 'Processing...'
                      : signatureDataUrl
                        ? 'Replace Signature Image'
                        : 'Upload Signature Image'}
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleSignatureImageChange(e)}
                    className="hidden"
                  />
                </label>
              </div>

              {signatureDataUrl ? (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-6 flex flex-col items-center justify-center">
                  <img
                    src={signatureDataUrl}
                    alt="Uploaded signature preview"
                    referrerPolicy="no-referrer"
                    className="max-h-28 object-contain bg-white border border-slate-200 rounded p-2"
                  />
                  <p className="text-[11px] text-emerald-700 font-medium mt-2">
                    Signature image attached and ready for submission
                  </p>
                </div>
              ) : (
                <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 bg-slate-50 rounded-lg p-8 text-center hover:border-[#1F6E82] transition-colors cursor-pointer">
                  <FileSignature className="w-7 h-7 text-slate-400 mb-2" />
                  <span className="text-xs font-semibold text-slate-800">
                    Click to upload your signature image
                  </span>
                  <span className="text-[11px] text-slate-500 mt-0.5">
                    Sign on plain white paper, take a clear cropped photo, and upload it here
                  </span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleSignatureImageChange(e)}
                    className="hidden"
                  />
                </label>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep(2);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Terms</span>
              </button>

              <button
                type="submit"
                disabled={submitting || !signatureDataUrl}
                className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <FileSignature className="w-4 h-4" />
                <span>
                  {submitting ? 'Submitting Signed Agreement...' : 'Sign & Submit for Admin Review'}
                </span>
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
};
