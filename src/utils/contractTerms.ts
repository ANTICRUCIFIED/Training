import firebaseConfig from '../../firebase-applet-config.json';
import type { ContractCountryType } from '../types';

export interface ContractClauseItem {
  id: string;
  number: string;
  title: string;
  summary: string;
  confirmationLabel: string;
  jurisdiction: 'all' | 'india' | 'international';
}

const CORE_CLAUSES: ContractClauseItem[] = [
  {
    id: 'brand_credibility',
    number: '01',
    title: 'Brand Credibility, Representation & Reputation Penalty',
    summary:
      'I agree to maintain the highest standards of brand credibility, professionalism, and ethical representation for RAC Forge Pvt. Ltd. across every client, partner, and public interaction. I understand that any misrepresentation, unauthorized commitment, or action that causes reputational or commercial harm to RAC Forge Pvt. Ltd. may result in financial penalties, legal remedies, and immediate termination of this agreement.',
    confirmationLabel: 'I agree to uphold RAC Forge Pvt. Ltd. brand credibility and accept penalties for any brand harm.',
    jurisdiction: 'all',
  },
  {
    id: 'independent_contractor',
    number: '02',
    title: 'Independent Contractor Status (No Full-Time Employment Benefits)',
    summary:
      'I explicitly acknowledge and agree that this engagement with RAC Forge Pvt. Ltd. is strictly on an independent contract / consultancy basis and does not create an employer-employee relationship. At no point during or after this contract shall I claim full-time employment benefits including, without limitation, Health Insurance, Provident Fund (PF), Gratuity, ESI, paid statutory leave, severance, or employee perks.',
    confirmationLabel: 'I confirm this is a contract-based agreement and I will never claim full-time employment benefits (Health, PF, etc.).',
    jurisdiction: 'all',
  },
  {
    id: 'google_business_profile',
    number: '03',
    title: 'Mandatory Google Business Profile ("in partnership with RAC Forge Pvt. Ltd.")',
    summary:
      'I agree that creating and maintaining an active, verified Google Business Profile (GBP) is a mandatory requirement of this sales contract. The profile must list reachable email IDs and the registered mobile number provided during portal onboarding, and must explicitly include the statement "in partnership with RAC Forge Pvt. Ltd." in its public business description.',
    confirmationLabel: 'I commit to creating and maintaining a Google Business Profile with reachable contacts (matching my registered mobile number) stating "in partnership with RAC Forge Pvt. Ltd.".',
    jurisdiction: 'all',
  },
  {
    id: 'platform_guidelines',
    number: '04',
    title: 'Active Platform Presence & Adherence to Issued Guidelines',
    summary:
      'I agree to remain consistently active across all assigned communication, reporting, and sales platforms and to adhere strictly to all operational, pricing, communication, and compliance guidelines issued by RAC Forge Pvt. Ltd. from time to time. I acknowledge that failure to stay active or non-adherence to issued guidelines can lead to termination of this contract.',
    confirmationLabel: 'I agree to stay active on all platforms and follow all guidelines issued from time to time, or face contract termination.',
    jurisdiction: 'all',
  },
  {
    id: 'crm_prior_notice',
    number: '05',
    title: 'Prior Notice via CRM Tool for Personal Obligations',
    summary:
      'I agree that in any instance where personal obligations, travel, medical emergencies, or unavailability prevent me from performing scheduled sales activities, I will inform RAC Forge Pvt. Ltd. in advance using the official RAC Forge CRM tool so client communications and pipeline coverage remain uninterrupted.',
    confirmationLabel: 'I agree to always notify management in advance via the CRM tool whenever I have personal obligations.',
    jurisdiction: 'all',
  },
  {
    id: 'training_deadlines',
    number: '06',
    title: 'Mandatory Training Modules & Completion Deadlines',
    summary:
      'I agree to complete all assigned Before-Onboarding and After-Onboarding training video modules and clear their mandatory questionnaires within the timelines and deadlines specified by RAC Forge Pvt. Ltd. I understand that access to After-Onboarding modules and ongoing eligibility depend on fulfilling these training requirements.',
    confirmationLabel: 'I commit to completing all assigned training modules and assessments within the specified deadlines.',
    jurisdiction: 'all',
  },
  {
    id: 'payment_schedule',
    number: '07',
    title: 'Payout Cycle & Verified Payout Account',
    summary:
      'I acknowledge and agree that all approved commissions, retainers, or contractual payouts earned under this agreement will be released once or twice per calendar month to my verified payout account (Indian Bank Account + IFSC Code for contractors in India, or PayPal Payment Link for international contractors), subject to verification of closed/delivered business.',
    confirmationLabel: 'I agree that payments will be released once or twice monthly to my verified payout account (India Bank/IFSC or International PayPal).',
    jurisdiction: 'all',
  },
  {
    id: 'confidentiality_ip',
    number: '08',
    title: 'Confidentiality, Non-Disclosure, Data Protection & Non-Solicitation',
    summary:
      'All client lists, CRM records, quotations, pricing sheets, training videos, technical drawings, and commercial strategies shared by RAC Forge Pvt. Ltd. are strictly confidential intellectual property. I will not copy, resell, leak, or use confidential data for competing businesses, nor solicit RAC Forge clients outside authorized channels during or after this contract.',
    confirmationLabel: 'I agree to strict confidentiality, IP protection, and non-solicitation of RAC Forge Pvt. Ltd. data and clients.',
    jurisdiction: 'all',
  },
];

const INDIA_CLAUSES: ContractClauseItem[] = [
  {
    id: 'india_contract_tax',
    number: '09',
    title: 'India Domestic Contractual Framework, Tax & Statutory Compliance',
    summary:
      'As an independent contractor domiciled in India, this agreement is governed by the Indian Contract Act, 1872. I am solely responsible for my own income tax filings, PAN/GST registrations (where applicable), and applicable statutory compliances in India. RAC Forge Pvt. Ltd. may deduct Tax Deducted at Source (TDS) as required under the Income-tax Act, 1961 on eligible contractual payouts.',
    confirmationLabel: 'I accept Indian Contract Act, 1872 terms and my independent tax/TDS/GST compliance obligations in India.',
    jurisdiction: 'india',
  },
  {
    id: 'india_termination_jurisdiction',
    number: '10',
    title: 'Termination, Handover & Governing Courts (India)',
    summary:
      'Either party may terminate this agreement with written notice as communicated in operational guidelines, while RAC Forge Pvt. Ltd. reserves the right to terminate immediately for breach of brand guidelines, misconduct, or inactivity. Upon termination, all CRM data, leads, and brand references (including partnership descriptions) must be promptly handed over or removed. Disputes shall be subject to the laws of India and courts of competent jurisdiction in India.',
    confirmationLabel: 'I agree to the termination, handover obligations, and governing law/jurisdiction of India.',
    jurisdiction: 'india',
  },
];

const INTERNATIONAL_CLAUSES: ContractClauseItem[] = [
  {
    id: 'intl_cross_border_status',
    number: '09',
    title: 'International Independent Contractor Status, Local Taxes & FEMA Compliance',
    summary:
      'This is an international business-to-business independent contractor agreement between RAC Forge Pvt. Ltd. (a company registered in India) and a foreign independent contractor operating outside India. I operate as an independent foreign service provider with zero authority to bind RAC Forge Pvt. Ltd. legally or create a Permanent Establishment (PE) in my country. I am solely responsible for all local taxes, business licenses, social security, and regulatory filings in my country of residence, and I will furnish valid cross-border invoices and documentation required under Indian Foreign Exchange Management Act (FEMA) and banking regulations for remittances.',
    confirmationLabel: 'I accept the international independent contractor terms, local tax responsibility, no-PE clause, and cross-border invoice/FEMA compliance.',
    jurisdiction: 'international',
  },
  {
    id: 'intl_governing_law_arbitration',
    number: '10',
    title: 'Cross-Border Data Protection, Termination & Governing Law / Arbitration',
    summary:
      'I agree to comply with applicable cross-border data privacy standards when handling prospect data in the RAC Forge CRM and to immediately cease using RAC Forge branding or partnership claims upon contract termination. Any dispute arising out of or in connection with this international agreement shall be governed by and construed in accordance with the laws of India, with disputes resolved via arbitration seated in India under the Arbitration and Conciliation Act, 1996 (as amended), conducted in English.',
    confirmationLabel: 'I agree to cross-border data protection, termination/brand removal obligations, and Indian governing law & arbitration.',
    jurisdiction: 'international',
  },
];

export function getContractClausesForCountry(
  countryType: ContractCountryType,
): ContractClauseItem[] {
  const coreWithCountryPayout = CORE_CLAUSES.map((clause) => {
    if (clause.id !== 'payment_schedule') return clause;
    if (countryType === 'india') {
      return {
        ...clause,
        title: 'Payout Cycle & Verified India Bank Transfer (Account Number + IFSC)',
        summary:
          'I acknowledge and agree that all approved commissions, retainers, or contractual payouts earned under this agreement will be released once or twice per calendar month via Indian Bank Transfer (NEFT/IMPS/RTGS) to the Bank Account Number and IFSC Code provided in this agreement, subject to verification of closed/delivered business.',
        confirmationLabel:
          'I agree that payments will be released once or twice monthly via Bank Transfer to my verified Indian Bank Account & IFSC Code.',
      };
    }
    return {
      ...clause,
      title: 'Payout Cycle & Preferred International Payment Method (PayPal)',
      summary:
        'I acknowledge and agree that all approved commissions, retainers, or contractual payouts earned under this agreement will be released once or twice per calendar month via my verified PayPal payment link (the mutually agreed and preferred international payment method of RAC Forge Pvt. Ltd.), subject to verification of closed/delivered business.',
      confirmationLabel:
        'I agree that payments will be released once or twice monthly via my verified PayPal payment link.',
    };
  });
  return [
    ...coreWithCountryPayout,
    ...(countryType === 'india' ? INDIA_CLAUSES : INTERNATIONAL_CLAUSES),
  ];
}

export async function hashEmailSha256(rawEmail: string): Promise<string> {
  const normalized = rawEmail.trim().toLowerCase();
  const encoded = new TextEncoder().encode(normalized);
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', encoded);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function compressImageFileToDataUrl(
  file: File,
  options: { maxWidth: number; maxHeight: number; quality?: number; fillWhiteBg?: boolean },
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please upload a valid image file (PNG, JPG, or WebP).');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Image file is too large (max 10 MB before compression).');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Unable to decode uploaded image.'));
    image.src = dataUrl;
  });

  const ratio = Math.min(options.maxWidth / img.width, options.maxHeight / img.height, 1);
  const targetW = Math.max(1, Math.round(img.width * ratio));
  const targetH = Math.max(1, Math.round(img.height * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Browser canvas is unavailable for image processing.');

  if (options.fillWhiteBg !== false) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let quality = options.quality ?? 0.78;
  let output = canvas.toDataURL('image/jpeg', quality);
  while (output.length > 180000 && quality > 0.35) {
    quality -= 0.12;
    output = canvas.toDataURL('image/jpeg', quality);
  }

  if (output.length > 195000) {
    throw new Error('Compressed image is still too large. Please upload a smaller image.');
  }

  return output;
}

export function buildCrmIntegrationPrompt(): string {
  return `Integrate this RAC Forge CRM portal with the separate RAC Forge Training Portal (Firebase Project: "${firebaseConfig.projectId}").

BOTH PORTALS ARE ON SEPARATE FIREBASE PROJECTS — IMPLEMENT BOTH SYNC LAYERS:

====================================================================
PART 1: CROSS-PROJECT LOGIN GATE (ZERO-PII FIRESTORE CHECK)
====================================================================
RULES:
- Bootstrap Admins (sankhyayan@gmail.com, racforge@gmail.com) and Operations Team users are EXEMPT and log into CRM normally.
- Sales BDM contractors may ONLY enter the CRM if their Sales Contractor Agreement has been approved in the Training Portal.

HOW TO IMPLEMENT:
1. Create src/services/trainingGate.ts initializing a secondary read-only Firebase app ("racforge-training-gate"):
   - projectId: "${firebaseConfig.projectId}"
   - apiKey: import.meta.env.VITE_TRAINING_GATE_API_KEY (add VITE_TRAINING_GATE_API_KEY to .env.example and set it in Settings > Secrets using the Training Portal's Firebase Web API key from firebase-applet-config.json)
   - authDomain: "${firebaseConfig.authDomain}"
   - appId: "${firebaseConfig.appId}"
   - firestoreDatabaseId: "${firebaseConfig.firestoreDatabaseId}"

2. Connect Firestore explicitly:
   const trainingApp = initializeApp(trainingGateConfig, 'racforge-training-gate');
   const trainingDb = getFirestore(trainingApp, '${firebaseConfig.firestoreDatabaseId}');

3. After Google Sign-In in CRM:
   - Normalize email = user.email.trim().toLowerCase().
   - If Admin or Operations Team in CRM, allow immediately.
   - If import.meta.env.VITE_TRAINING_GATE_API_KEY is missing, show a clear configuration error rather than silently bypassing.
   - Otherwise compute SHA-256 hex digest of email via Web Crypto API and read:
     getDoc(doc(trainingDb, 'crmContractChecks', emailHash))
   - Allow login ONLY if snap.exists() && snap.data().approved === true.
   - If blocked, show: "Your RAC Forge Sales Contractor Agreement must be signed and approved before accessing CRM." with link to https://training.racforge.com, "Re-check Approval", and "Sign Out".

====================================================================
PART 2: FULL LEARNER, CONTRACT & CERTIFICATE SYNC WEBHOOK
====================================================================
Add a server-side POST /api/training/webhook endpoint in CRM server.ts:
1. Verify header "X-Racforge-Sync-Secret" against process.env.RACFORGE_SYNC_SECRET using crypto.timingSafeEqual (add RACFORGE_SYNC_SECRET= to .env.example).
2. Accept JSON payloads with:
   {
     "eventType": "first_login_profile_completed" | "team_access_updated" | "certificate_issued" | "sales_contract_updated" | "audience_payment_completed" | "full_sync",
     "email": string,
     "fullName"?: string,
     "phone"?: string,
     "country"?: string,
     "address"?: string,
     "nationalIdNumber"?: string,
     "referenceEmail"?: string,
     "payoutType"?: "india_bank" | "international_paypal" | "pending",
     "bankAccountNumber"?: string,
     "bankIfscCode"?: string,
     "paypalPaymentLink"?: string,
     "preferredPaymentMethod"?: string,
     "gbpBusinessName"?: string,
     "gbpProfileUrl"?: string,
     "gbpRegisteredPhone"?: string,
     "operationsAccess"?: boolean,
     "salesAccess"?: boolean,
     "customAccess"?: boolean,
     "customAudienceIds"?: string[],
     "customAudienceNames"?: string[],
     "audienceName"?: string,
     "paymentStatus"?: "paid" | "waived",
     "paymentAmount"?: number,
     "paymentCurrency"?: "INR" | "USD",
     "contractStatus"?: "invited" | "submitted" | "approved" | "changes_requested",
     "contractRefNo"?: string,
     "certificateType"?: "preliminary" | "course_completion",
     "certificateId"?: string,
     "roleTitle"?: string,
     "issueDate"?: string,
     "syncedAt": string
   }
3. Upsert into CRM's Firestore collection "trainedPersonnel/{email}" (and link to CRM user directory / BDM team profile UI) so CRM automatically displays each BDM/Operations member's verified legal name, phone, country, National ID, address, optional reference email, structured India Bank/IFSC or International PayPal payout details, Google Business Profile name/link/registered phone, custom audience memberships, payment status, earned certificate IDs, and contract status without re-typing anything.`;
}
