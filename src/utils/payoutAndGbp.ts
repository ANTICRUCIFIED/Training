import { BLUEPRINT_LIMITS, type ContractCountryType } from '../types';

/**
 * Strips whitespace, hyphens, parentheses, dots, and leading '+' so two phone numbers
 * can be compared reliably across formatting differences (e.g. "+91 98765-43210" vs "+919876543210").
 */
export function normalizePhoneDigits(raw: string): string {
  return raw.replace(/\D/g, '');
}

/**
 * Returns true if two phone numbers represent the same mobile number.
 * Compares full normalized digits first, and also accepts an exact 10-digit suffix match
 * when one entry includes a country code (e.g. "919876543210") and the other omits it ("9876543210").
 */
export function doPhoneNumbersMatch(phoneA: string, phoneB: string): boolean {
  const a = normalizePhoneDigits(phoneA);
  const b = normalizePhoneDigits(phoneB);
  if (a.length < 6 || b.length < 6) return false;
  if (a === b) return true;
  if (a.length >= 10 && b.length >= 10) {
    return a.slice(-10) === b.slice(-10);
  }
  return false;
}

export function isCountryIndia(country: string): boolean {
  return country.trim().toLowerCase() === 'india';
}

export function normalizeIfscCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidIfscCode(raw: string): boolean {
  const cleaned = normalizeIfscCode(raw);
  return BLUEPRINT_LIMITS.BANK_IFSC_PATTERN.test(cleaned);
}

export function isValidBankAccountNumber(raw: string): boolean {
  const cleaned = raw.trim().replace(/\s+/g, '');
  return cleaned.length >= 6 && cleaned.length <= BLUEPRINT_LIMITS.BANK_ACCOUNT_MAX && /^[a-zA-Z0-9\-]+$/.test(cleaned);
}

export function isValidPayPalPaymentLink(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 10 || trimmed.length > BLUEPRINT_LIMITS.PAYPAL_LINK_MAX) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'paypal.me' ||
      host.endsWith('.paypal.me') ||
      host === 'paypal.com' ||
      host.endsWith('.paypal.com')
    );
  } catch {
    return false;
  }
}

export function isValidGbpProfileUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 10 || trimmed.length > BLUEPRINT_LIMITS.GBP_URL_MAX) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

export function formatStructuredPayoutSummary(params: {
  countryType: ContractCountryType;
  bankAccountNumber?: string;
  bankIfscCode?: string;
  paypalPaymentLink?: string;
  fallback?: string;
}): string {
  if (params.countryType === 'india') {
    const acct = (params.bankAccountNumber ?? '').trim().replace(/\s+/g, '');
    const ifsc = normalizeIfscCode(params.bankIfscCode ?? '');
    if (acct && ifsc) {
      return `India Bank Transfer — A/C ${acct} · IFSC ${ifsc}`.slice(
        0,
        BLUEPRINT_LIMITS.CONTRACT_PAYMENT_MAX,
      );
    }
    return (params.fallback ?? '').trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_PAYMENT_MAX);
  }

  const link = (params.paypalPaymentLink ?? '').trim();
  if (link) {
    return `PayPal — ${link}`.slice(0, BLUEPRINT_LIMITS.CONTRACT_PAYMENT_MAX);
  }
  return (params.fallback ?? '').trim().slice(0, BLUEPRINT_LIMITS.CONTRACT_PAYMENT_MAX);
}

export function derivePayoutType(params: {
  countryType: ContractCountryType;
  bankAccountNumber?: string;
  bankIfscCode?: string;
  paypalPaymentLink?: string;
}): 'india_bank' | 'international_paypal' | 'pending' {
  if (params.countryType === 'india') {
    if (
      isValidBankAccountNumber(params.bankAccountNumber ?? '') &&
      isValidIfscCode(params.bankIfscCode ?? '')
    ) {
      return 'india_bank';
    }
    return 'pending';
  }
  if (isValidPayPalPaymentLink(params.paypalPaymentLink ?? '')) {
    return 'international_paypal';
  }
  return 'pending';
}
