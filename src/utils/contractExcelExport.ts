import type { Timestamp } from 'firebase/firestore';
import * as XLSX from 'xlsx';
import type {
  SalesContractRecord,
  TeamAccessRecord,
  UserProfileRecord,
} from '../types';

export type ContractDateFilterMode =
  | 'all'
  | 'signed_and_approved_before'
  | 'signed_before'
  | 'approved_before'
  | 'signed_and_approved_range'
  | 'signed_range'
  | 'approved_range';

export interface ContractDateFilterState {
  mode: ContractDateFilterMode;
  beforeDate: string; // YYYY-MM-DD
  fromDate: string; // YYYY-MM-DD
  toDate: string; // YYYY-MM-DD
}

export const DATE_FILTER_OPTIONS: Array<{
  value: ContractDateFilterMode;
  label: string;
  kind: 'none' | 'before' | 'range';
}> = [
  { value: 'all', label: 'All Dates', kind: 'none' },
  {
    value: 'signed_and_approved_before',
    label: 'Signed & Approved On/Before',
    kind: 'before',
  },
  { value: 'signed_before', label: 'Signed On/Before', kind: 'before' },
  { value: 'approved_before', label: 'Approved On/Before', kind: 'before' },
  {
    value: 'signed_and_approved_range',
    label: 'Signed & Approved Date Range',
    kind: 'range',
  },
  { value: 'signed_range', label: 'Signed Date Range', kind: 'range' },
  { value: 'approved_range', label: 'Approved Date Range', kind: 'range' },
];

function parseStartOfDayMs(dateStr: string): number | null {
  if (!dateStr) return null;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0).getTime();
}

function parseEndOfDayMs(dateStr: string): number | null {
  if (!dateStr) return null;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999).getTime();
}

function toMs(ts: Timestamp | null | undefined): number | null {
  if (!ts) return null;
  try {
    return ts.toDate().getTime();
  } catch {
    return null;
  }
}

function formatExcelDate(ts: Timestamp | null | undefined): string {
  if (!ts) return '';
  try {
    const d = ts.toDate();
    return d.toLocaleString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function matchesBefore(ms: number | null, cutoffMs: number | null): boolean {
  if (cutoffMs === null) return true;
  if (ms === null) return false;
  return ms <= cutoffMs;
}

function matchesRange(
  ms: number | null,
  fromMs: number | null,
  toMsLimit: number | null,
): boolean {
  if (fromMs === null && toMsLimit === null) return true;
  if (ms === null) return false;
  if (fromMs !== null && ms < fromMs) return false;
  if (toMsLimit !== null && ms > toMsLimit) return false;
  return true;
}

export function contractMatchesDateFilter(
  contract: SalesContractRecord,
  filter: ContractDateFilterState,
): boolean {
  if (filter.mode === 'all') return true;

  const signedMs = toMs(contract.submittedAt);
  const approvedMs = contract.status === 'approved' ? toMs(contract.reviewedAt) : null;

  if (filter.mode === 'signed_before') {
    const cutoff = parseEndOfDayMs(filter.beforeDate);
    if (cutoff === null) return true;
    return matchesBefore(signedMs, cutoff);
  }

  if (filter.mode === 'approved_before') {
    const cutoff = parseEndOfDayMs(filter.beforeDate);
    if (cutoff === null) return true;
    return contract.status === 'approved' && matchesBefore(approvedMs, cutoff);
  }

  if (filter.mode === 'signed_and_approved_before') {
    const cutoff = parseEndOfDayMs(filter.beforeDate);
    if (cutoff === null) return true;
    return (
      contract.status === 'approved' &&
      matchesBefore(signedMs, cutoff) &&
      matchesBefore(approvedMs, cutoff)
    );
  }

  const fromMs = parseStartOfDayMs(filter.fromDate);
  const toMsLimit = parseEndOfDayMs(filter.toDate);
  if (fromMs === null && toMsLimit === null) return true;

  if (filter.mode === 'signed_range') {
    return matchesRange(signedMs, fromMs, toMsLimit);
  }

  if (filter.mode === 'approved_range') {
    return contract.status === 'approved' && matchesRange(approvedMs, fromMs, toMsLimit);
  }

  if (filter.mode === 'signed_and_approved_range') {
    return (
      contract.status === 'approved' &&
      matchesRange(signedMs, fromMs, toMsLimit) &&
      matchesRange(approvedMs, fromMs, toMsLimit)
    );
  }

  return true;
}

function autoFitSheetColumns(rows: Array<Record<string, string | number>>): XLSX.ColInfo[] {
  if (rows.length === 0) return [];
  const headers = Object.keys(rows[0]);
  return headers.map((header) => {
    let maxLen = header.length;
    rows.forEach((row) => {
      const val = String(row[header] ?? '');
      if (val.length > maxLen) maxLen = val.length;
    });
    return { wch: Math.min(Math.max(maxLen + 3, 14), 48) };
  });
}

function formatStatusReadable(status: SalesContractRecord['status']): string {
  switch (status) {
    case 'approved':
      return 'Approved & Executed';
    case 'submitted':
      return 'Signed (Pending Admin Review)';
    case 'changes_requested':
      return 'Changes Requested';
    case 'invited':
      return 'Invited (Not Signed Yet)';
  }
}

export function exportContractsToExcel(params: {
  contracts: SalesContractRecord[];
  userProfiles: UserProfileRecord[];
  teamAccessList: TeamAccessRecord[];
  dateFilter: ContractDateFilterState;
  statusFilterLabel: string;
}): void {
  const { contracts, userProfiles, teamAccessList, dateFilter, statusFilterLabel } = params;

  const profileByEmail = new Map<string, UserProfileRecord>();
  const profileByUid = new Map<string, UserProfileRecord>();
  userProfiles.forEach((p) => {
    if (p.email) profileByEmail.set(p.email.toLowerCase(), p);
    if (p.uid) profileByUid.set(p.uid, p);
  });

  const contractByEmail = new Map<string, SalesContractRecord>();
  contracts.forEach((c) => contractByEmail.set(c.email.toLowerCase(), c));

  const teamByEmail = new Map<string, TeamAccessRecord>();
  teamAccessList.forEach((t) => teamByEmail.set(t.email.toLowerCase(), t));

  // Sheet 1: Filtered Sales Contracts enriched with First-Login Legal & Contact Profile
  const contractRows: Array<Record<string, string | number>> = contracts.map((c, idx) => {
    const profile =
      (c.uid ? profileByUid.get(c.uid) : undefined) ??
      profileByEmail.get(c.email.toLowerCase());

    const legalName = c.fullName || profile?.legalName || '';
    const phone = c.phone || profile?.phone || '';
    const country = c.countryName || profile?.country || '';
    const address = c.address || profile?.address || '';
    const nationalIdNumber = c.nationalIdNumber || profile?.nationalIdNumber || '';
    const contactEmail = profile?.contactEmail || c.email;

    const referenceEmail = c.referenceEmail || profile?.referenceEmail || '';
    const bankAccountNumber = c.bankAccountNumber || profile?.bankAccountNumber || '';
    const bankIfscCode = c.bankIfscCode || profile?.bankIfscCode || '';
    const paypalPaymentLink = c.paypalPaymentLink || profile?.paypalPaymentLink || '';

    return {
      'S.No.': idx + 1,
      'Contract Ref No': c.contractRefNo || '',
      'Contract Status': formatStatusReadable(c.status),
      'Name (As Per National ID Proof)': legalName,
      'National ID Number': nationalIdNumber,
      'National ID Proof Uploaded':
        (c.nationalIdDocumentDataUrl || profile?.nationalIdDocumentDataUrl || '').length >= 30
          ? 'Yes'
          : 'No',
      'Phone Number': phone,
      Country: country,
      'Contact Email ID': contactEmail,
      'Verified Login Email': c.email,
      'Reference Email ID': referenceEmail,
      'Jurisdiction Regime':
        c.countryType === 'india' ? 'India (Domestic)' : 'International (Cross-Border)',
      'Complete Address (As Per National ID)': address,
      'Preferred Payment Method': c.paymentMethod || '',
      'Bank Account Number (India)': bankAccountNumber,
      'IFSC Code (India)': bankIfscCode,
      'PayPal Payment Link (International)': paypalPaymentLink,
      'Google Business Profile Name': c.gbpBusinessName || '',
      'Google Business Profile Link': c.gbpProfileUrl || '',
      'GBP Registered Mobile': c.gbpRegisteredPhone || '',
      'Training Deadline': c.trainingDeadline || '',
      'Clauses Agreed Count': c.acceptedClauses.length,
      'Invited / Generated On': formatExcelDate(c.createdAt),
      'Invited By': c.invitedBy || '',
      'Signed / Submitted On': formatExcelDate(c.submittedAt),
      'Approved / Reviewed On': formatExcelDate(c.reviewedAt),
      'Approved / Reviewed By': c.reviewedBy || '',
      'Admin Review Remark': c.reviewNote || '',
      'First-Login Profile Completed On': formatExcelDate(profile?.onboardingProfileCompletedAt),
    };
  });

  const workbook = XLSX.utils.book_new();

  const contractsSheet =
    contractRows.length > 0
      ? XLSX.utils.json_to_sheet(contractRows)
      : XLSX.utils.json_to_sheet([
          {
            Notice: 'No contracts matched the selected status and date filters.',
            'Status Filter': statusFilterLabel,
            'Date Filter Mode': dateFilter.mode,
          },
        ]);
  contractsSheet['!cols'] = autoFitSheetColumns(
    contractRows.length > 0
      ? contractRows
      : [
          {
            Notice: 'No contracts matched the selected status and date filters.',
            'Status Filter': statusFilterLabel,
            'Date Filter Mode': dateFilter.mode,
          },
        ],
  );
  XLSX.utils.book_append_sheet(workbook, contractsSheet, 'Sales Contracts');

  // Sheet 2: All First-Login User Profiles (Legal Name, National ID, Phone, Country, Address, Email)
  const profileRows: Array<Record<string, string | number>> = userProfiles.map((p, idx) => {
    const emailKey = p.email.toLowerCase();
    const team = teamByEmail.get(emailKey);
    const matchedContract = contractByEmail.get(emailKey);
    const windows: string[] = [];
    if (team?.operationsAccess) windows.push('Operations');
    if (team?.salesAccess) windows.push('Sales');
    if (team?.customAccess) windows.push('Custom');

    return {
      'S.No.': idx + 1,
      'Name (As Per National ID Proof)': p.legalName || p.displayName || '',
      'National ID Number': p.nationalIdNumber || matchedContract?.nationalIdNumber || '',
      'National ID Proof Uploaded':
        (p.nationalIdDocumentDataUrl || matchedContract?.nationalIdDocumentDataUrl || '').length >=
        30
          ? 'Yes'
          : 'No',
      'Phone Number': p.phone || '',
      Country: p.country || '',
      'Complete Address (As Per National ID)': p.address || matchedContract?.address || '',
      'Contact Email ID': p.contactEmail || p.email,
      'Verified Login Email': p.email,
      'Reference Email ID': p.referenceEmail || matchedContract?.referenceEmail || '',
      'Bank Account Number (India)': p.bankAccountNumber || matchedContract?.bankAccountNumber || '',
      'IFSC Code (India)': p.bankIfscCode || matchedContract?.bankIfscCode || '',
      'PayPal Payment Link (International)':
        p.paypalPaymentLink || matchedContract?.paypalPaymentLink || '',
      'GBP Profile Link': matchedContract?.gbpProfileUrl || '',
      'GBP Registered Mobile': matchedContract?.gbpRegisteredPhone || '',
      'Assigned Windows': windows.join(', ') || 'Pending / Direct',
      'First-Login Profile Submitted On': formatExcelDate(p.onboardingProfileCompletedAt),
      'Sales Contract Status (In Current Filter)': matchedContract
        ? formatStatusReadable(matchedContract.status)
        : '—',
      'Contract Ref No': matchedContract?.contractRefNo || '',
    };
  });

  if (profileRows.length > 0) {
    const profilesSheet = XLSX.utils.json_to_sheet(profileRows);
    profilesSheet['!cols'] = autoFitSheetColumns(profileRows);
    XLSX.utils.book_append_sheet(workbook, profilesSheet, 'First-Login Profiles');
  }

  const todaySlug = new Date().toISOString().slice(0, 10);
  const filterSlug =
    dateFilter.mode === 'all'
      ? 'all_dates'
      : dateFilter.mode.includes('before')
        ? `${dateFilter.mode}_${dateFilter.beforeDate || 'any'}`
        : `${dateFilter.mode}_${dateFilter.fromDate || 'start'}_to_${dateFilter.toDate || 'end'}`;

  XLSX.writeFile(workbook, `RAC_Forge_Contracts_${filterSlug}_${todaySlug}.xlsx`);
}
