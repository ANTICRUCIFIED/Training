import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Globe,
  Link2,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Upload,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { saveOnboardingProfile } from '../services/firestoreService';
import {
  pushCrmPortalSyncEvent,
  sendAdminAlertEmail,
  sendLearnerLifecycleEmail,
} from '../services/mailNotificationService';
import { BLUEPRINT_LIMITS, type UserProfileRecord } from '../types';
import { compressImageFileToDataUrl } from '../utils/contractTerms';
import {
  derivePayoutType,
  formatStructuredPayoutSummary,
  isCountryIndia,
  isValidBankAccountNumber,
  isValidIfscCode,
  isValidPayPalPaymentLink,
  normalizeIfscCode,
} from '../utils/payoutAndGbp';
import { BrandMark } from './BrandMark';

interface FirstLoginProfileGateProps {
  user: User;
  existingProfile: UserProfileRecord | null;
  roleSummary: string;
  onCompleted: (profile: UserProfileRecord) => void;
  onSignOut: () => void;
}

const COMMON_COUNTRIES = [
  'India',
  'United States',
  'United Kingdom',
  'Canada',
  'Australia',
  'United Arab Emirates',
  'Singapore',
  'Germany',
  'France',
  'Netherlands',
  'Saudi Arabia',
  'Qatar',
  'South Africa',
  'Philippines',
  'Malaysia',
  'Indonesia',
  'Kenya',
  'Nigeria',
  'Mexico',
  'Brazil',
  'Other',
];

export const FirstLoginProfileGate: React.FC<FirstLoginProfileGateProps> = ({
  user,
  existingProfile,
  roleSummary,
  onCompleted,
  onSignOut,
}) => {
  const initialCountry = existingProfile?.country?.trim() || 'India';
  const isInitialPreset = COMMON_COUNTRIES.includes(initialCountry) && initialCountry !== 'Other';
  const verifiedGoogleEmail = (user.email || existingProfile?.email || '').trim().toLowerCase();

  const [legalName, setLegalName] = useState(
    existingProfile?.legalName || user.displayName || '',
  );
  const [phone, setPhone] = useState(existingProfile?.phone || '');
  const [selectedCountry, setSelectedCountry] = useState(
    isInitialPreset ? initialCountry : 'Other',
  );
  const [customCountry, setCustomCountry] = useState(isInitialPreset ? '' : initialCountry);
  const [address, setAddress] = useState(existingProfile?.address || '');
  const [nationalIdNumber, setNationalIdNumber] = useState(
    existingProfile?.nationalIdNumber || '',
  );
  const [nationalIdDocumentDataUrl, setNationalIdDocumentDataUrl] = useState(
    existingProfile?.nationalIdDocumentDataUrl || '',
  );
  const [uploadingIdDoc, setUploadingIdDoc] = useState(false);
  const [referenceEmail, setReferenceEmail] = useState(
    existingProfile?.referenceEmail || '',
  );
  const [bankAccountNumber, setBankAccountNumber] = useState(
    existingProfile?.bankAccountNumber || '',
  );
  const [bankIfscCode, setBankIfscCode] = useState(
    existingProfile?.bankIfscCode || '',
  );
  const [paypalPaymentLink, setPaypalPaymentLink] = useState(
    existingProfile?.paypalPaymentLink || '',
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const resolvedCountry =
    selectedCountry === 'Other' ? customCountry.trim() : selectedCountry;
  const indiaSelected = isCountryIndia(resolvedCountry);

  const mandatoryFieldsFilled =
    legalName.trim().length >= 2 &&
    phone.trim().length >= 6 &&
    resolvedCountry.length >= 2 &&
    nationalIdNumber.trim().length >= 4 &&
    nationalIdDocumentDataUrl.length >= 30 &&
    address.trim().length >= 8 &&
    BLUEPRINT_LIMITS.EMAIL_PATTERN.test(verifiedGoogleEmail);

  const handleNationalIdFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (legalName.trim().length < 2) {
      setErrorMsg('Please enter your full name exactly as printed on your National ID proof.');
      return;
    }
    if (phone.trim().length < 6) {
      setErrorMsg('Please enter a valid reachable mobile/phone number including country code.');
      return;
    }
    if (resolvedCountry.length < 2) {
      setErrorMsg('Please select or enter your country of residence.');
      return;
    }
    if (nationalIdNumber.trim().length < 4) {
      setErrorMsg(
        'Please enter your official National ID Number (Aadhaar, PAN, Passport, or Government ID).',
      );
      return;
    }
    if (nationalIdDocumentDataUrl.length < 30) {
      setErrorMsg(
        'Please upload a clear photo or scan of your National ID proof (mandatory).',
      );
      return;
    }
    if (address.trim().length < 8) {
      setErrorMsg('Please enter your complete address as printed on your National ID proof.');
      return;
    }
    if (!BLUEPRINT_LIMITS.EMAIL_PATTERN.test(verifiedGoogleEmail)) {
      setErrorMsg('A verified Google email address is required.');
      return;
    }

    const trimmedRefEmail = referenceEmail.trim().toLowerCase();
    if (trimmedRefEmail && !BLUEPRINT_LIMITS.EMAIL_PATTERN.test(trimmedRefEmail)) {
      setErrorMsg('Please enter a valid Reference Email ID, or leave it blank.');
      return;
    }

    // Country-conditional payout validation (skippable on first login, mandatory at contract signing)
    const cleanedAcct = bankAccountNumber.trim().replace(/\s+/g, '');
    const cleanedIfsc = normalizeIfscCode(bankIfscCode);
    const cleanedPaypal = paypalPaymentLink.trim();

    if (indiaSelected) {
      if (cleanedAcct || cleanedIfsc) {
        if (!isValidBankAccountNumber(cleanedAcct)) {
          setErrorMsg(
            'Please enter a valid Indian Bank Account Number (6–34 alphanumeric/digit characters), or leave both bank fields blank to skip until contract signing.',
          );
          return;
        }
        if (!isValidIfscCode(cleanedIfsc)) {
          setErrorMsg(
            'Please enter a valid 11-character Indian IFSC Code (e.g., HDFC0001234), or leave both bank fields blank to skip until contract signing.',
          );
          return;
        }
      }
    } else if (cleanedPaypal && !isValidPayPalPaymentLink(cleanedPaypal)) {
      setErrorMsg(
        'Please enter a valid HTTPS PayPal payment link (e.g., https://paypal.me/yourname), or leave it blank to skip until contract signing.',
      );
      return;
    }

    const countryType = indiaSelected ? 'india' : 'international';
    const computedPayoutSummary = formatStructuredPayoutSummary({
      countryType,
      bankAccountNumber: indiaSelected ? cleanedAcct : '',
      bankIfscCode: indiaSelected ? cleanedIfsc : '',
      paypalPaymentLink: indiaSelected ? '' : cleanedPaypal,
    });
    const payoutType = derivePayoutType({
      countryType,
      bankAccountNumber: indiaSelected ? cleanedAcct : '',
      bankIfscCode: indiaSelected ? cleanedIfsc : '',
      paypalPaymentLink: indiaSelected ? '' : cleanedPaypal,
    });

    setSaving(true);
    try {
      const updated = await saveOnboardingProfile(user, {
        legalName: legalName.trim(),
        phone: phone.trim(),
        country: resolvedCountry,
        address: address.trim(),
        nationalIdNumber: nationalIdNumber.trim(),
        nationalIdDocumentDataUrl,
        contactEmail: verifiedGoogleEmail,
        referenceEmail: trimmedRefEmail,
        bankAccountNumber: indiaSelected ? cleanedAcct : '',
        bankIfscCode: indiaSelected ? cleanedIfsc : '',
        paypalPaymentLink: indiaSelected ? '' : cleanedPaypal,
        preferredPaymentMethod: computedPayoutSummary,
      });

      const payoutDisplayForEmail =
        updated.preferredPaymentMethod || 'Skipped on first login (mandatory at contract signing)';

      void sendLearnerLifecycleEmail({
        eventType: 'first_login_profile_completed',
        learnerName: updated.legalName,
        teamRole: roleSummary,
        phone: updated.phone,
        country: updated.country,
        nationalIdNumber: updated.nationalIdNumber,
        address: updated.address,
        referenceEmail: updated.referenceEmail || undefined,
        preferredPaymentMethod: payoutDisplayForEmail,
        dedupeKey: `profile_done_${user.uid}`,
      });
      void sendAdminAlertEmail({
        eventType: 'first_login_profile_completed',
        learnerName: updated.legalName,
        teamRole: roleSummary,
        phone: updated.phone,
        country: updated.country,
        nationalIdNumber: updated.nationalIdNumber,
        address: updated.address,
        referenceEmail: updated.referenceEmail || undefined,
        preferredPaymentMethod: payoutDisplayForEmail,
        dedupeKey: `admin_profile_done_${user.uid}`,
      });
      void pushCrmPortalSyncEvent({
        eventType: 'first_login_profile_completed',
        email: updated.email,
        fullName: updated.legalName,
        phone: updated.phone,
        country: updated.country,
        address: updated.address,
        nationalIdNumber: updated.nationalIdNumber,
        nationalIdDocumentUploaded: true,
        referenceEmail: updated.referenceEmail || '',
        payoutType,
        bankAccountNumber: updated.bankAccountNumber || '',
        bankIfscCode: updated.bankIfscCode || '',
        paypalPaymentLink: updated.paypalPaymentLink || '',
        preferredPaymentMethod: updated.preferredPaymentMethod || '',
      });

      onCompleted(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save your onboarding details right now.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 h-16 flex items-center justify-between gap-4">
        <BrandMark />
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign out</span>
        </button>
      </header>

      {/* First-Login Agreement-Preparation Popup Modal */}
      <div
        className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby="first-login-gate-title"
      >
        <div className="max-w-2xl w-full bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden my-auto">
          <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
            <BrandMark size="sm" />
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Switch Account</span>
            </button>
          </div>

          <div className="p-6 sm:p-8 space-y-5 max-h-[84vh] overflow-y-auto">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#1F6E82]">
                First-Login Onboarding &amp; Agreement Preparation · {roleSummary}
              </p>
              <h1 id="first-login-gate-title" className="text-xl font-bold text-slate-900">
                Complete Your Identity &amp; Agreement Details
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Welcome to the RAC Forge Training Portal. All identity and residential fields below
                are mandatory before entering the portal (only Reference Email ID is optional, and
                payout details can be skipped now and completed when signing your agreement).
              </p>
            </div>

            {errorMsg && (
              <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Full Name (as per National ID Proof) *
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.DISPLAY_NAME_MAX}
                      value={legalName}
                      onChange={(e) => setLegalName(e.target.value)}
                      placeholder="Full legal name on ID proof"
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Verified Gmail ID (Auto-fetched from Google) *
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      readOnly
                      value={verifiedGoogleEmail}
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-700 cursor-not-allowed"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Registered Mobile / Phone Number (with country code) *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      required
                      maxLength={BLUEPRINT_LIMITS.CONTRACT_PHONE_MAX}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Use the same mobile number you will register on your Google Business Profile.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Country *
                  </label>
                  <div className="relative">
                    <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      value={selectedCountry}
                      onChange={(e) => setSelectedCountry(e.target.value)}
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    >
                      {COMMON_COUNTRIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {selectedCountry === 'Other' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Specify Country Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.CONTRACT_COUNTRY_MAX}
                    value={customCountry}
                    onChange={(e) => setCustomCountry(e.target.value)}
                    placeholder="Enter your country of residence"
                    className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    National ID Number (Aadhaar / PAN / Passport / Gov ID) *
                  </label>
                  <div className="relative">
                    <CreditCard className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.CONTRACT_NATIONAL_ID_MAX}
                      value={nationalIdNumber}
                      onChange={(e) => setNationalIdNumber(e.target.value)}
                      placeholder="e.g., Passport / PAN / Aadhaar / National ID"
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>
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
                      placeholder="Referrer email (if referred by someone)"
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Mandatory National ID Proof Document Upload */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Upload National ID Proof (Aadhaar / PAN / Passport / Gov ID Photo) *
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Upload a clear, legible photo or scan (PNG, JPG, or WebP) matching the ID
                      number above. Required to continue.
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-semibold ${
                      nationalIdDocumentDataUrl ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {nationalIdDocumentDataUrl ? 'Uploaded' : 'Mandatory'}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                  {nationalIdDocumentDataUrl ? (
                    <img
                      src={nationalIdDocumentDataUrl}
                      alt="Uploaded National ID Proof preview"
                      className="w-40 h-24 object-cover rounded-lg border border-slate-300 bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-40 h-24 rounded-lg border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-slate-400 shrink-0">
                      <CreditCard className="w-6 h-6 mb-1" />
                      <span className="text-[11px]">No ID proof yet</span>
                    </div>
                  )}

                  <label className="min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#0D2C45] bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {uploadingIdDoc
                        ? 'Processing ID Proof...'
                        : nationalIdDocumentDataUrl
                          ? 'Replace ID Proof Image'
                          : 'Upload National ID Proof *'}
                    </span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => void handleNationalIdFileChange(e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Complete Address (as per National ID Proof) *
                </label>
                <div className="relative">
                  <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                  <textarea
                    rows={2}
                    required
                    maxLength={BLUEPRINT_LIMITS.CONTRACT_ADDRESS_MAX}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="House/Flat No., Street, City, State/Province, Postal/ZIP Code, Country"
                    className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                  />
                </div>
              </div>

              {/* Country-Conditional Payout Section (Skippable Now, Mandatory at Contract Signing) */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-[#1F6E82] shrink-0" />
                    <h2 className="text-xs font-semibold text-slate-900">
                      {indiaSelected
                        ? 'India Bank Payout Details'
                        : 'International PayPal Payout Details'}
                    </h2>
                  </div>
                  <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                    Skippable now · Mandatory for contract signing
                  </span>
                </div>

                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {indiaSelected
                    ? 'For contractors based in India, Bank Account Number and IFSC Code are required to sign the agreement. You may fill them now or skip and complete them during contract signing.'
                    : 'For contractors outside India, a PayPal payment link (e.g., https://paypal.me/yourname) is required to sign the agreement. You may fill it now or skip and complete it during contract signing.'}
                </p>

                {indiaSelected ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Bank Account Number <span className="text-slate-400 font-normal">(Can skip now)</span>
                      </label>
                      <div className="relative">
                        <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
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
                        IFSC Code <span className="text-slate-400 font-normal">(Can skip now)</span>
                      </label>
                      <input
                        type="text"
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
                      PayPal Payment Link <span className="text-slate-400 font-normal">(Can skip now)</span>
                    </label>
                    <div className="relative">
                      <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="url"
                        maxLength={BLUEPRINT_LIMITS.PAYPAL_LINK_MAX}
                        value={paypalPaymentLink}
                        onChange={(e) => setPaypalPaymentLink(e.target.value)}
                        placeholder="https://paypal.me/yourname"
                        className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82]"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  All fields marked with <strong className="text-slate-700">*</strong> are mandatory
                  and synced securely to your RAC Forge profile and CRM.
                </p>
                <button
                  type="submit"
                  disabled={saving || !mandatoryFieldsFilled}
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{saving ? 'Saving Details...' : 'Save & Continue to Portal'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

