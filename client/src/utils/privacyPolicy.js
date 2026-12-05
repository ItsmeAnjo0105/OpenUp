// Privacy Policy & Consent text, shared by the consent screen and the full
// Privacy Policy page. POLICY_VERSION must match PRIVACY_POLICY_VERSION in
// server/index.js; bump both when a change needs everyone to consent again.
export const POLICY_VERSION = '1.0';
export const POLICY_EFFECTIVE_DATE = 'December 1, 2026';

export const CONSENT_STATEMENT =
  'I have read and understood the Privacy Policy and Consent. I voluntarily agree to the collection and processing of my personal information for the purposes explained above.';

// Barangay Administrators agree to their own Privacy & Confidentiality Agreement.
export const LGU_CONSENT_STATEMENT =
  'I have read and understood the Barangay Administrator Privacy & Confidentiality Agreement. I will use resident information only for official barangay mental health programs, keep it confidential, and follow the responsibilities described above.';

export const ROLE_LABEL = { resident: 'Resident', psychologist: 'Psychologist', lgu: 'Barangay (LGU) Administrator' };

// Shown first, tailored to the person reading it.
export const ROLE_SECTION = {
  resident: {
    title: 'Your information as a Resident',
    intro: 'What you share in OpenUp is personal, and we treat it that way.',
    points: [
      'Your mood check-ins, voice journals, assessments, inquiries and counseling records are confidential.',
      'Your psychologist sees only what is needed to support you: your sessions, the inquiries you send them, and what you choose to share.',
      'Your barangay receives community-level totals (for example, how many residents are doing okay). Your journal entries, chats and personal concerns are never shown to them.',
      'Your name is never shown publicly. Your testimonials and comments appear as "Anonymous Resident" to other residents.',
    ],
  },
  psychologist: {
    title: 'Your responsibilities as a Psychologist',
    intro: 'You will handle residents\' sensitive information, so access comes with professional duties.',
    points: [
      'Resident information, session notes and counseling records are confidential and may be used only to provide care.',
      'You can only see residents who booked a session with you or sent you an inquiry. Do not copy, share or keep their information outside OpenUp.',
      'Follow the ethical and legal duties of your profession, including the Data Privacy Act of 2012 (RA 10173) and the Philippine Mental Health Act (RA 11036).',
      'Your own professional details (name, license, credentials) are used for verification and shown to residents on your public profile.',
    ],
  },
  lgu: {
    title: 'Your responsibilities as a Barangay Administrator',
    intro: 'You manage resident and program information on behalf of your barangay.',
    points: [
      'Resident records, Care Credit allocations, reports and administrative records may be used only for official barangay mental health programs.',
      'You see only residents registered in your own barangay, and wellness data mostly as anonymized totals. You cannot read residents\' journals, chats or session notes.',
      'Do not share, print or export resident information except for authorized barangay purposes, and keep downloaded reports secure.',
      'Your account activity, such as issuing Care Credits and generating reports, is recorded for accountability.',
    ],
  },
};

export const SECTIONS = [
  {
    key: 'privacy',
    title: 'Data Privacy and Confidentiality',
    points: [
      'Your personal information and account details are kept confidential.',
      'Information you submit through mood check-ins, journals, assessments, inquiries and counseling sessions is stored and handled securely.',
      'Only authorized personnel can access information, and only what their role and responsibilities require.',
      'Your personal information is never publicly displayed or shared without proper authorization or a valid legal basis.',
    ],
  },
  {
    key: 'purpose',
    title: 'Why We Collect Your Information',
    intro: 'OpenUp collects information to:',
    points: [
      'Monitor emotional well-being and mental health.',
      'Provide personalized mental health recommendations and support.',
      'Help psychologists understand residents\' concerns.',
      'Manage counseling appointments and inquiries.',
      'Generate reports and community wellness insights.',
    ],
  },
  {
    key: 'limits',
    title: 'Confidentiality and Its Limits',
    paragraphs: [
      'Your confidentiality is respected. However, information may need to be disclosed when required by law, or when there is a serious and immediate risk of harm to you or to another person.',
      'Any such disclosure follows applicable laws and established safeguarding procedures, and only the information needed to keep someone safe is shared.',
    ],
  },
  {
    key: 'rights',
    title: 'Your Rights',
    intro: 'You have the right to:',
    points: [
      'Know how your personal information is collected and used.',
      'Request access to your personal information.',
      'Request corrections to inaccurate information.',
      'Request deletion or withdraw your consent, subject to applicable legal and record-retention requirements.',
      'Contact the system administrator about any privacy concern.',
    ],
  },
];

// Extra detail for the full Privacy Policy page.
export const FULL_POLICY_EXTRA = [
  {
    title: 'Information We Collect',
    points: [
      'Account details: name, email address, barangay, and role. Psychologists also provide license and credential details.',
      'Wellness information you choose to submit: mood check-ins and the factors you select, voice journal recordings and transcripts, assessment answers, and AI Crisis Companion conversations.',
      'Counseling information: bookings, payments, Care Credits, inquiries and messages with psychologists, and session notes written by your psychologist.',
      'Basic technical information needed to keep you signed in and the service secure.',
    ],
  },
  {
    title: 'How Your Information Is Protected',
    points: [
      'Passwords are stored as one-way encrypted hashes and are never stored in readable form.',
      'Information is sent over encrypted (HTTPS) connections on the live site.',
      'Access is restricted by role: residents, psychologists, barangay administrators and system administrators can each see only what their role requires.',
      'Uploaded credential documents are kept in private storage and opened only through short-lived links.',
    ],
  },
  {
    title: 'Withdrawing Consent',
    paragraphs: [
      'You can withdraw your consent at any time from your Profile page. Once withdrawn, features that rely on your personal information (mood check-ins, journals, counseling, messages and reports) are locked until you agree again.',
      'Withdrawing consent does not automatically delete records that must be kept for legal, payment or safety reasons. To request deletion of your data, contact the system administrator.',
    ],
  },
  {
    title: 'Changes to This Policy',
    paragraphs: [
      'If this policy changes in a way that affects how your information is used, you will be asked to review it and give your consent again the next time you sign in.',
    ],
  },
];

export const CONTACT_TEXT =
  'For privacy questions, access or correction requests, or to request deletion of your data, contact the OpenUp system administrator through your barangay health office.';
