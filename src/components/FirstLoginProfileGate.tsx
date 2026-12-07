import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { AlertTriangle, CheckCircle2, Globe, LogOut, Mail, Phone, UserCheck } from 'lucide-react';
import { saveOnboardingProfile } from '../services/firestoreService';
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

  const [legalName, setLegalName] = useState(
    existingProfile?.legalName || user.displayName || '',
  );
  const [phone, setPhone] = useState(existingProfile?.phone || '');
  const [selectedCountry, setSelectedCountry] = useState(
    isInitialPreset ? initialCountry : 'Other',
  );
  const [customCountry, setCustomCountry] = useState(isInitialPreset ? '' : initialCountry);
  const [contactEmail, setContactEmail] = useState(
    existingProfile?.contactEmail || user.email || '',
  );
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const resolvedCountry =
    selectedCountry === 'Other' ? customCountry.trim() : selectedCountry;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (legalName.trim().length < 2) {
      setErrorMsg('Please enter your full name exactly as printed on your legal documents.');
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
    if (!BLUEPRINT_LIMITS.EMAIL_PATTERN.test(contactEmail.trim().toLowerCase())) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }

    setSaving(true);
    try {
      const updated = await saveOnboardingProfile(user, {
        legalName: legalName.trim(),
        phone: phone.trim(),
        country: resolvedCountry,
        contactEmail: contactEmail.trim().toLowerCase(),
      });
      onCompleted(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save your profile details right now.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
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

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-xl w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#1F6E82]">
              First-Login Onboarding Verification · {roleSummary}
            </p>
            <h1 className="text-xl font-bold text-slate-900">
              Confirm Your Legal &amp; Contact Details
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Before entering the RAC Forge Training Portal for the first time, please provide your
              legal name, reachable phone number, country, and email ID. These records are stored
              for team onboarding and contract documentation.
            </p>
          </div>

          {errorMsg && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Full Name (as per legal documents) *
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.DISPLAY_NAME_MAX}
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  placeholder="Exact full name on Passport / Government ID / PAN"
                  className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Must match your official government identification or passport.
              </p>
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

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Email ID *
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  maxLength={BLUEPRINT_LIMITS.EMAIL_MAX}
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="name@gmail.com"
                  className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1F6E82] focus:bg-white"
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Signed-in Google Account: <span className="font-mono">{user.email}</span>
              </p>
            </div>

            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Required once on first approved access.
              </p>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#0D2C45] rounded-lg hover:bg-[#143d5e] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{saving ? 'Saving Details...' : 'Save & Continue to Portal'}</span>
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
};
