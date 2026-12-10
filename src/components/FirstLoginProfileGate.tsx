import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Globe,
  LogOut,
  Mail,
  MapPin,
  Phone,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { saveOnboardingProfile } from '../services/firestoreService';
import {
  pushCrmPortalSyncEvent,
  sendAdminAlertEmail,
  sendLearnerLifecycleEmail,
} from '../services/mailNotificationService';
import { BLUEPRINT_LIMITS, type UserProfileRecord } from '../types';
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
  const [preferredPaymentMethod, setPreferredPaymentMethod] = useState(
    existingProfile?.preferredPaymentMethod || 'PayPal',
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const resolvedCountry =
    selectedCountry === 'Other' ? customCountry.trim() : selectedCountry;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (legalName.trim().length < 2) {
      setErrorMsg('Please enter your full name exactly as printed on your National ID proof.');
      return;
    }
    if (phone.trim().length < 6) {
      setErrorMsg('Please enter a valid reachable phone number including country code.');
      return;
    }
    if (resolvedCountry.length < 2) {
      setErrorMsg('Please select or enter your country of residence.');
      return;
    }
    if (address.trim().length < 8) {
      setErrorMsg('Please enter your complete address as printed on your National ID proof.');
      return;
    }
    if (nationalIdNumber.trim().length < 4) {
      setErrorMsg(
        'Please enter your official National ID Number (Aadhaar, PAN, Passport, or Government ID).',
      );
      return;
    }
    if (!BLUEPRINT_LIMITS.EMAIL_PATTERN.test(verifiedGoogleEmail)) {
      setErrorMsg('A verified Google email address is required.');
      return;
    }
    if (preferredPaymentMethod.trim().length < 2) {
      setErrorMsg('Please enter your preferred payout method or PayPal ID.');
      return;
    }

    setSaving(true);
    try {
      const updated = await saveOnboardingProfile(user, {
        legalName: legalName.trim(),
        phone: phone.trim(),
        country: resolvedCountry,
        address: address.trim(),
        nationalIdNumber: nationalIdNumber.trim(),
        contactEmail: verifiedGoogleEmail,
        preferredPaymentMethod: preferredPaymentMethod.trim(),
      });

      void sendLearnerLifecycleEmail({
        eventType: 'first_login_profile_completed',
        learnerName: updated.legalName,
        teamRole: roleSummary,
        phone: updated.phone,
        country: updated.country,
        nationalIdNumber: updated.nationalIdNumber,
        address: updated.address,
        preferredPaymentMethod: updated.preferredPaymentMethod,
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
        preferredPaymentMethod: updated.preferredPaymentMethod,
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
        preferredPaymentMethod: updated.preferredPaymentMethod,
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

          <div className="p-6 sm:p-8 space-y-5 max-h-[82vh] overflow-y-auto">
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#1F6E82]">
                First-Login Onboarding &amp; Agreement Preparation · {roleSummary}
              </p>
              <h1 id="first-login-gate-title" className="text-xl font-bold text-slate-900">
                Complete Your Identity &amp; Agreement Details
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Welcome to the RAC Forge Training Portal. Your Google Gmail ID has been fetched
                automatically. Please complete your National ID and residential details below —
                these verified particulars are stored once and used to prepare your official
                RAC Forge agreement (Operations Employment / Team Agreement or Sales Independent
                Contractor Agreement) and training certificates.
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
                    Verified Gmail ID (Auto-fetched from Google)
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
                    Phone Number (with country code) *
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
                    National ID Number (Aadhaar / PAN / Passport / Gov ID No.) *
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
                    Preferred Payout Method / PayPal ID *
                  </label>
                  <div className="relative">
                    <Wallet className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.CONTRACT_PAYMENT_MAX}
                      value={preferredPaymentMethod}
                      onChange={(e) => setPreferredPaymentMethod(e.target.value)}
                      placeholder="PayPal (preferred) or PayPal email / UPI"
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                    />
                  </div>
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

              <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-slate-500">
                  Saved once for training certification and your Operations or Sales agreement.
                </p>
                <button
                  type="submit"
                  disabled={saving}
                  className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
