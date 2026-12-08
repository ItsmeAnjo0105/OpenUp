// Cebu mental health support resources shown by the AI Crisis Companion when
// it notices high distress (final-defense panel recommendation).
//
// Verification rule: only details found consistently in the organization's own
// channel or several independent listings are shown as contact details. Details
// that sources disagree on are NOT shown; the entry says what still needs
// verification instead. Nothing here is invented. Re-check before every release.
// Last checked: 8 December 2026.
//
// status:
//   'confirmed'  details appear on the organization's own page/channel or in several consistent listings
//   'listed'     details come from directories; shown with "please confirm before relying on it"
//   'unverified' current contact details could not be confirmed; only the official channel is shown
const LAST_CHECKED = '2026-12-08';

const EMERGENCY = [
  { name: 'Emergency hotline', contact: '911', note: 'Police, fire and medical emergencies, nationwide (24/7).' },
  { name: 'NCMH Crisis Hotline', contact: '1553 · 0917-899-8727 · 0966-351-4518', note: 'National Center for Mental Health, free, 24/7.' },
];

const RESOURCES = [
  {
    id: 'tawag_paglaum',
    name: 'Tawag Paglaum – Centro Bisaya',
    status: 'listed',
    description: {
      en: 'A 24/7 suicide-prevention and emotional crisis hotline based in Cebu. You can talk in Bisaya, Filipino or English.',
      fil: 'Isang 24/7 hotline para sa suicide prevention at emotional crisis na nakabase sa Cebu. Puwede kang magsalita sa Bisaya, Filipino o English.',
      ceb: 'Usa ka 24/7 nga hotline para sa suicide prevention ug emotional crisis dinhi sa Cebu. Pwede ka mostorya sa Bisaya, Filipino o English.',
    },
    services: ['Crisis and suicide-prevention phone counseling', 'Emotional support'],
    hours: '24/7',
    phones: ['0939-937-5433', '0939-936-5433'],
    location: 'Cebu City (phone service)',
    link: 'https://www.facebook.com/TawagPaglaumCB/',
    note: 'Numbers listed on the organization\'s Facebook page and the MentalHealthPH directory. Other numbers seen online could not be confirmed, so they are not shown.',
    sources: ['https://www.facebook.com/TawagPaglaumCB/', 'https://mentalhealthph.org/directory/listing/tawag-paglaum-centro-bisaya/'],
  },
  {
    id: 'talk2mika',
    name: 'DOH Central Visayas (DOH-7) – Talk 2 MIKA',
    status: 'listed',
    description: {
      en: 'An online mental health buddy from DOH-7. You can chat in Cebuano through Facebook Messenger and ask where to get free mental health care.',
      fil: 'Online na mental health buddy ng DOH-7. Puwede kang mag-chat sa Cebuano sa Facebook Messenger at magtanong kung saan may libreng mental health care.',
      ceb: 'Online nga mental health buddy sa DOH-7. Pwede ka mo-chat sa Bisaya pinaagi sa Facebook Messenger ug mangutana asa adunay libre nga mental health care.',
    },
    services: ['Chat support in Cebuano', 'Referral information for free mental health services'],
    hours: 'Needs verification',
    phones: [],
    location: 'Online (Facebook Messenger)',
    link: 'https://www.facebook.com/Talk2MIKA',
    note: 'Reach it through Messenger on the official Talk 2 MIKA page. Phone numbers and hours could not be confirmed from an official DOH-7 announcement.',
    sources: ['https://www.facebook.com/Talk2MIKA'],
  },
  {
    id: 'vsmmc_cbs',
    name: 'VSMMC – Center for Behavioral Sciences',
    status: 'listed',
    description: {
      en: 'The psychiatry and behavioral health center of Vicente Sotto Memorial Medical Center, a DOH hospital in Cebu City.',
      fil: 'Ang psychiatry at behavioral health center ng Vicente Sotto Memorial Medical Center, isang DOH hospital sa Cebu City.',
      ceb: 'Ang psychiatry ug behavioral health center sa Vicente Sotto Memorial Medical Center, usa ka DOH hospital sa Cebu City.',
    },
    services: ['Psychiatric consultation (outpatient)', 'Hospital emergency room for urgent cases'],
    hours: 'Outpatient: weekday office hours (confirm before visiting)',
    phones: ['(032) 253-4423'],
    location: 'B. Rodriguez St., Cebu City',
    link: 'https://vsmmc.doh.gov.ph/',
    note: 'Address consistent across listings. The phone number is listed by several directories; please call to confirm. For an emergency, go to the hospital\'s emergency room.',
    sources: ['https://vsmmc.doh.gov.ph/', 'https://en.wikipedia.org/wiki/Vicente_Sotto_Memorial_Medical_Center'],
  },
  {
    id: 'cchd_mhp',
    name: 'Cebu City Health Department – Mental Health Program',
    status: 'listed',
    description: {
      en: 'Free mental health services for Cebu City residents: walk-in counseling at Parian Health Center, and free medicines with a psychiatrist\'s prescription.',
      fil: 'Libreng mental health services para sa mga taga-Cebu City: walk-in counseling sa Parian Health Center, at libreng gamot kapag may reseta ng psychiatrist.',
      ceb: 'Libre nga mental health services para sa mga taga-Cebu City: walk-in counseling sa Parian Health Center, ug libre nga tambal kung naa kay reseta sa psychiatrist.',
    },
    services: ['Walk-in counseling', 'Free medicines for Cebu City residents (with prescription)', 'Appointments through their Facebook page'],
    hours: 'Office hours (confirm before visiting)',
    phones: [],
    email: 'mentalhealth.chd@gmail.com',
    location: 'Parian Health Center, Cebu City',
    link: 'https://www.facebook.com/p/Cebu-City-Health-Department-MENTAL-HEALTH-PROGRAM-100082988935961/',
    note: 'Email and location from the program\'s Facebook page and the MentalHealthPH directory. A landline seen in one directory could not be confirmed, so it is not shown.',
    sources: ['https://mentalhealthph.org/directory/listing/cebu-city-health-department-mental-health-program/'],
  },
  {
    id: 'mandaue_cho',
    name: 'Mandaue City Health Office – Outpatient Recovery Clinic',
    status: 'unverified',
    description: {
      en: 'Mandaue City\'s outpatient recovery services. The city now combines mental health care with its recovery program and refers clients to psychologists or psychiatrists.',
      fil: 'Outpatient recovery services ng Mandaue City. Pinagsasama na ng lungsod ang mental health care at ang recovery program nito at nire-refer ang kliyente sa psychologist o psychiatrist.',
      ceb: 'Outpatient recovery services sa Mandaue City. Gihiusa na sa siyudad ang mental health care ug ang recovery program niini ug gi-refer ang kliyente sa psychologist o psychiatrist.',
    },
    services: ['Outpatient recovery support', 'Referral to psychologists or psychiatrists'],
    hours: 'Needs verification',
    phones: [],
    location: 'Mandaue City (needs verification)',
    link: null,
    note: 'Current address, phone number and hours could not be confirmed online. Ask the Mandaue City Health Office directly.',
    sources: ['https://www.sunstar.com.ph/cebu/mandaue-merges-mental-health-care-into-citys-drug-treatment-program'],
  },
  {
    id: 'pmha_cebu',
    name: 'Philippine Mental Health Association – Cebu Chapter',
    status: 'unverified',
    description: {
      en: 'A non-government organization offering mental health services and community programs in Cebu.',
      fil: 'Isang non-government organization na nagbibigay ng mental health services at community programs sa Cebu.',
      ceb: 'Usa ka non-government organization nga naghatag og mental health services ug community programs sa Cebu.',
    },
    services: ['Mental health services and community programs'],
    hours: 'Needs verification',
    phones: [],
    location: 'Cebu City (sources list different addresses; needs verification)',
    link: 'https://www.facebook.com/pmhacebu/',
    note: 'Online listings give different addresses and phone numbers, so none are shown. Contact them through their official Facebook page.',
    sources: ['https://www.facebook.com/pmhacebu/'],
  },
  {
    id: 'lihok_pilipina',
    name: 'Lihok Pilipina Foundation – Cebu City',
    status: 'unverified',
    description: {
      en: 'A Cebu City foundation supporting women and families, known for its Bantay Banay program against domestic violence and its women\'s crisis support.',
      fil: 'Isang foundation sa Cebu City na tumutulong sa kababaihan at pamilya, kilala sa Bantay Banay program laban sa karahasan sa tahanan at sa women\'s crisis support nito.',
      ceb: 'Usa ka foundation sa Cebu City nga motabang sa kababayen-an ug pamilya, nailhan sa Bantay Banay program batok sa kapintasan sa panimalay ug sa women\'s crisis support niini.',
    },
    services: ['Support for women and families', 'Help for domestic violence situations (Bantay Banay)'],
    hours: 'Needs verification',
    phones: [],
    location: 'Cebu City (needs verification)',
    link: null,
    note: 'Spelled "Lihok Pilipina". Current phone numbers could not be confirmed; older listings disagree. Please verify before relying on it. For danger at home, call 911.',
    sources: ['https://www.irb-cisr.gc.ca/en/country-information/rir/Pages/index.aspx?doc=450527'],
  },
];

// Which resources to show for each level, most relevant first.
const BY_LEVEL = {
  moderate: ['tawag_paglaum', 'talk2mika', 'cchd_mhp'],
  high: ['tawag_paglaum', 'talk2mika', 'vsmmc_cbs', 'cchd_mhp', 'mandaue_cho', 'pmha_cebu', 'lihok_pilipina'],
  immediate: ['tawag_paglaum', 'vsmmc_cbs', 'talk2mika', 'cchd_mhp'],
};

function langKey(language) {
  if (!language) return 'en';
  if (/bisaya|cebuano/i.test(language)) return 'ceb';
  if (/filipino|tagalog|taglish/i.test(language)) return 'fil';
  return 'en';
}

function resourcesFor(level, language) {
  const ids = BY_LEVEL[level];
  if (!ids) return null;
  const lang = langKey(language);
  return {
    level,
    last_checked: LAST_CHECKED,
    emergency: level === 'immediate' || level === 'high' ? EMERGENCY : [],
    resources: ids.map((id) => RESOURCES.find((r) => r.id === id)).filter(Boolean).map((r) => ({
      id: r.id, name: r.name, status: r.status, description: r.description[lang] || r.description.en,
      services: r.services, hours: r.hours, phones: r.phones, email: r.email || null, location: r.location, link: r.link, note: r.note,
    })),
  };
}

// Short text for the AI so it mentions resources accurately (and nothing else).
function promptList(level) {
  const ids = BY_LEVEL[level] || [];
  const lines = ids.map((id) => RESOURCES.find((r) => r.id === id)).filter(Boolean)
    .map((r) => `- ${r.name}: ${r.description.en}${r.phones.length ? ` Phone: ${r.phones.join(' / ')}.` : ''}${r.status !== 'confirmed' ? ' (details should be confirmed)' : ''}`);
  return lines.join('\n');
}

module.exports = { RESOURCES, EMERGENCY, resourcesFor, promptList, LAST_CHECKED };
