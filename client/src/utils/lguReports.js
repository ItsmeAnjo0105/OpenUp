// Report builders for the barangay Export Report dialog. Each takes the chosen
// range and returns { report } (see utils/reportFile.js) or { error }.
import { API_URL, authHeader } from '../config';
import { inRange } from './reportRange';

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (n) => Number(n || 0).toFixed(2);
const fmtDate = (d) => new Date(d).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric' });
const getJson = async (path) => {
  const res = await fetch(`${API_URL}${path}`, { headers: authHeader() });
  const body = await res.json().catch(() => ({}));
  return res.ok ? { data: body } : { error: body?.error || 'Could not load the report data.' };
};
const STATUS_LABEL = { available: 'Available', reserved: 'Reserved', used: 'Used' };

// Narrative paragraphs of the Accomplishment Report (also shown on the page).
export function accomplishmentSections(data, periodWord = 'this period') {
  const name = data.barangay.name;
  const reach = `A total of ${data.resident_count} resident${data.resident_count === 1 ? '' : 's'} of Barangay ${name} ${
    data.resident_count === 1 ? 'is' : 'were'
  } registered on the OpenUp platform as of this reporting period, representing active engagement within the barangay.`;
  let services = `${data.sessions_confirmed} of ${data.sessions_requested} counseling session${data.sessions_requested === 1 ? '' : 's'} requested by residents of Barangay ${name} were confirmed ${periodWord}.`;
  services += data.crisis_escalations > 0
    ? ` ${data.crisis_escalations} case${data.crisis_escalations === 1 ? '' : 's'} were escalated directly to a licensed professional through the AI Crisis Companion.`
    : ` No crisis escalations were recorded ${periodWord}.`;
  let wellness;
  if (data.wellness_index == null) {
    wellness = `No residents logged a mood check-in ${periodWord}, so a Community Wellness Index could not be calculated for Barangay ${name}.`;
  } else {
    wellness = `Barangay ${name}'s Community Wellness Index stands at ${data.wellness_index}% ${periodWord}`;
    wellness += data.wellness_index_delta != null
      ? `, reflecting a ${data.wellness_index_delta >= 0 ? '+' : ''}${data.wellness_index_delta}% change from the previous period of the same length.`
      : ' (no prior-period data to compare against yet).';
  }
  const funds = data.care_credits_distributed > 0
    ? `₱${data.care_credits_distributed.toLocaleString()} in OpenUp Care Credits were distributed to residents of Barangay ${name}, supporting equitable access to professional counseling services.`
    : `No OpenUp Care Credits were distributed to residents of Barangay ${name} ${periodWord}.`;
  return [
    { title: 'I. Program Reach', body: reach },
    { title: 'II. Services Rendered', body: services },
    { title: 'III. Community Wellness Index', body: wellness },
    { title: 'IV. Fund Utilization', body: funds },
  ];
}

// Accomplishment Report: sessions by session date, credits by issue date,
// wellness from mood check-ins in the period (server-side).
export async function buildAccomplishment(range) {
  const { data, error } = await getJson(`/lgu/me/monthly-report?from=${range.from}&to=${range.to}`);
  if (error) return { error };
  return {
    report: {
      title: 'Accomplishment Report',
      org: `Barangay ${data.barangay.name}${data.barangay.city ? `, ${data.barangay.city}` : ''}`,
      summary: [
        ['Registered residents', String(data.resident_count)],
        ['Sessions requested', String(data.sessions_requested)],
        ['Sessions confirmed', String(data.sessions_confirmed)],
        ['Crisis escalations', String(data.crisis_escalations)],
        ['Community wellness index', data.wellness_index != null ? `${data.wellness_index}%` : 'No data'],
        ['Care Credits distributed', peso(data.care_credits_distributed)],
      ],
      sections: accomplishmentSections(data).map((s) => ({ heading: s.title, body: s.body })),
      columns: ['Indicator', 'Value'],
      rows: [
        ['Registered residents', data.resident_count],
        ['Sessions requested (by session date)', data.sessions_requested],
        ['Sessions confirmed', data.sessions_confirmed],
        ['Crisis escalations', data.crisis_escalations],
        ['Community wellness index (%)', data.wellness_index ?? 'No data'],
        ['Wellness index, previous period (%)', data.wellness_index_previous ?? 'No data'],
        ['Care Credits distributed (PHP, by issue date)', plain(data.care_credits_distributed)],
      ],
      numeric: [1],
    },
  };
}

// Care Credits: one row per credit, by issue date.
export async function buildCareCredits(range, barangayName) {
  const { data, error } = await getJson('/lgu/me/care-credits');
  if (error) return { error };
  const rows = data.filter((c) => inRange(c.created_at, range)).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const sum = (f) => rows.reduce((a, c) => a + f(c), 0);
  const used = rows.filter((c) => c.status === 'used');
  return {
    report: {
      title: 'Care Credits Report',
      org: barangayName ? `Barangay ${barangayName}` : '',
      summary: [
        ['Credits issued', String(rows.length)],
        ['Total value issued', peso(sum((c) => c.amount))],
        ['Used in sessions', `${used.length} · ${peso(used.reduce((a, c) => a + c.amount, 0))}`],
        ['Not yet used', String(rows.length - used.length)],
      ],
      columns: ['Date issued', 'Resident', 'Amount (PHP)', 'Status'],
      rows: rows.map((c) => [fmtDate(c.created_at), c.resident_name, plain(c.amount), STATUS_LABEL[c.status] || c.status]),
      numeric: [2],
      footer: 'Credits are listed by the date they were issued. Status is as of the report date. Contains resident names — confidential.',
    },
  };
}

// Funding & Budget: transactions by transaction date.
export async function buildFunding(range) {
  const { data, error } = await getJson('/lgu/me/funding');
  if (error) return { error };
  const tx = data.transactions.filter((t) => inRange(t.date, range)).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const sum = (type) => tx.filter((t) => t.type === type).reduce((a, t) => a + t.amount, 0);
  return {
    report: {
      title: 'Funding & Budget Report',
      org: data.barangay ? `Barangay ${data.barangay}` : '',
      summary: [
        ['Funding received in period', peso(sum('funding'))],
        ['Spent in period', peso(sum('expense'))],
        ['Net change in period', peso(sum('funding') - sum('expense'))],
        ['Total funded (all time)', peso(data.budget.funded)],
        ['Total spent (all time)', peso(data.budget.spent)],
        ['Remaining balance (today)', peso(data.budget.remaining)],
      ],
      columns: ['Date', 'Description', 'Type', 'Status', 'Amount (PHP)'],
      rows: tx.map((t) => [
        t.legacy ? `Before ${fmtDate(t.date)}` : fmtDate(t.date),
        t.description, t.type === 'funding' ? 'Funding' : 'Expense', t.status === 'received' ? 'Received' : 'Completed',
        `${t.type === 'funding' ? '' : '-'}${plain(t.amount)}`,
      ]),
      numeric: [4],
      footer: 'Funding by the date it was received; expenses are Care Credits by the date they were issued. "Before" rows cover amounts recorded before itemized history.',
    },
  };
}

// Resource Allocation: credits issued in the period, grouped per resident.
export async function buildAllocation(range, barangayName) {
  const { data, error } = await getJson('/lgu/me/care-credits');
  if (error) return { error };
  const by = new Map();
  for (const c of data.filter((x) => inRange(x.created_at, range))) {
    const r = by.get(c.resident_id) || { name: c.resident_name, issued: 0, allocated: 0, used: 0, usedValue: 0, last: c.created_at };
    r.issued += 1; r.allocated += c.amount;
    if (c.status === 'used') { r.used += 1; r.usedValue += c.amount; }
    if (c.created_at > r.last) r.last = c.created_at;
    by.set(c.resident_id, r);
  }
  const rows = [...by.values()].sort((a, b) => b.allocated - a.allocated || a.name.localeCompare(b.name));
  const total = rows.reduce((a, r) => a + r.allocated, 0);
  const usedVal = rows.reduce((a, r) => a + r.usedValue, 0);
  return {
    report: {
      title: 'Resource Allocation Report',
      org: barangayName ? `Barangay ${barangayName}` : '',
      summary: [
        ['Residents reached', String(rows.length)],
        ['Credits issued', String(rows.reduce((a, r) => a + r.issued, 0))],
        ['Total allocated', peso(total)],
        ['Used in sessions', peso(usedVal)],
      ],
      columns: ['Resident', 'Credits issued', 'Allocated (PHP)', 'Credits used', 'Used (PHP)', 'Last issued'],
      rows: rows.map((r) => [r.name, r.issued, plain(r.allocated), r.used, plain(r.usedValue), fmtDate(r.last)]),
      numeric: [1, 2, 3, 4],
      footer: 'Includes Care Credits issued in the reporting period. Usage is as of the report date. Contains resident names — confidential.',
    },
  };
}

// ---------------------------------------------------------------------------
// Modules backed by GET /lgu/me/export/:module (period-filtered server-side).
// ---------------------------------------------------------------------------
const fetchExport = (module, range) => getJson(`/lgu/me/export/${module}${range.from ? `?from=${range.from}&to=${range.to}` : ''}`);
const orgOf = (d) => (d.barangay ? `Barangay ${d.barangay}${d.city ? `, ${d.city}` : ''}` : '');
const fmtDateTime = (d) => new Date(d).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtDay = (s) => (s ? new Date(`${String(s).slice(0, 10)}T12:00:00+08:00`).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const val = (v, suffix = '') => (v == null ? 'Not enough data' : `${v}${typeof v === 'number' ? suffix : ''}`);
const groupNote = (d) => `Counts under 5 residents are shown as "Fewer than 5", and a wellness index needs at least ${d.min_group_size || 3} residents, to protect privacy.`;

export async function buildDashboard(range) {
  const { data, error } = await fetchExport('dashboard', range);
  if (error) return { error };
  return {
    report: {
      title: 'LGU Dashboard Summary', org: orgOf(data),
      summary: data.indicators.slice(0, 6).map(([k, v]) => [k, String(v)]),
      columns: ['Indicator', 'Value'], rows: data.indicators, numeric: [1],
      tables: [{
        heading: 'Trend', columns: ['Period', 'Mood check-ins', 'Residents checked in', 'Wellness index (%)', 'Crisis events'],
        rows: data.trend.map((t) => [t.label, t.checkins, t.residents_checked_in, val(t.wellness_index), t.crisis_events]), numeric: [1, 2, 3, 4],
      }],
      footer: `Sessions by session date; check-ins by check-in date; Care Credits by issue date. ${groupNote(data)}`,
    },
  };
}

export async function buildMonitoring(range) {
  const { data, error } = await fetchExport('monitoring', range);
  if (error) return { error };
  return {
    report: {
      title: 'Mental Health Monitoring Report', org: orgOf(data),
      summary: [
        ['Mood check-ins', String(data.trend.reduce((a, t) => a + t.checkins, 0))],
        ['Crisis events', String(data.trend.reduce((a, t) => a + t.crisis_events, 0))],
      ],
      columns: ['Period', 'Residents monitored', 'Mood check-ins', 'Residents with a risk signal', 'Crisis events'],
      rows: data.trend.map((t) => [t.label, t.monitored, t.checkins, t.flagged, t.crisis_events]),
      numeric: [1, 2, 3, 4],
      footer: `Monitored = logged a mood check-in or took an assessment. Risk signal = assessment safety flag, Voice Journal risk or AI Companion crisis detection. ${groupNote(data)}`,
    },
  };
}

export async function buildWellness(range) {
  const { data, error } = await fetchExport('wellness', range);
  if (error) return { error };
  return {
    report: {
      title: 'Community Wellness Report', org: orgOf(data),
      summary: [['Mood check-ins', String(data.trend.reduce((a, t) => a + t.checkins, 0))]],
      columns: ['Period', 'Check-ins', 'Residents checked in', 'Wellness index (%)', 'Very low', 'Low', 'Okay', 'Good', 'Great'],
      rows: data.trend.map((t) => [t.label, t.checkins, t.residents_checked_in, val(t.wellness_index), ...t.mood_distribution]),
      numeric: [1, 2, 3, 4, 5, 6, 7, 8],
      footer: `Wellness index = share of residents whose latest check-in in the period was "Okay" or better. ${groupNote(data)}`,
    },
  };
}

export async function buildRiskCases(range) {
  const { data, error } = await fetchExport('risk-cases', range);
  if (error) return { error };
  const open = data.rows.filter((r) => !r.resolved).length;
  return {
    report: {
      title: 'Barangay Risk Alerts Report', org: orgOf(data),
      summary: [['Cases opened', String(data.rows.length)], ['Still open', String(open)], ['Resolved or closed', String(data.rows.length - open)],
        ['Critical', String(data.rows.filter((r) => r.priority === 'Critical').length)]],
      columns: ['Opened', 'Resident', 'Priority', 'Status', 'Assigned to', 'Follow-up due', 'Resolved / closed'],
      rows: data.rows.map((r) => [fmtDateTime(r.opened), r.resident, r.priority, r.status, r.assigned_to, fmtDay(r.follow_up_due), r.resolved ? fmtDateTime(r.resolved) : '']),
      footer: 'Cases listed by the date they were opened; status is as of the report date. Contains resident names — confidential.',
    },
  };
}

export async function buildResidents(range) {
  const { data, error } = await fetchExport('residents', range);
  if (error) return { error };
  return {
    report: {
      title: 'Registered Residents Report', org: orgOf(data),
      summary: [['Residents in report', String(data.rows.length)], ['All registered residents', String(data.total_residents)],
        ['Flagged by your office', String(data.rows.filter((r) => r.flagged).length)], ['With an open case', String(data.rows.filter((r) => r.open_case).length)]],
      columns: ['Resident', 'Registered', 'Account', 'Last check-in', 'Flagged', 'Open case'],
      rows: data.rows.map((r) => [r.name, fmtDay(r.registered.slice(0, 10)), r.account_status === 'active' ? 'Active' : (r.account_status || ''), r.last_checkin ? fmtDay(r.last_checkin) : 'None', r.flagged ? 'Yes' : 'No', r.open_case || '']),
      footer: 'Residents listed by registration date. Contains resident names — confidential.',
    },
  };
}

export async function buildSubscription(range) {
  const { data, error } = await fetchExport('subscription', range);
  if (error) return { error };
  const REQ = { pending: 'Pending approval', approved: 'Approved', scheduled: 'Scheduled', activated: 'Activated', rejected: 'Rejected', cancelled: 'Cancelled' };
  return {
    report: {
      title: 'Subscription Report', org: orgOf(data),
      summary: [['History events', String(data.history.length)], ['Renewal requests', String(data.requests.length)]],
      columns: ['Date', 'Event', 'Plan', 'Status', 'Price (PHP)', 'Care Credits', 'By'],
      rows: data.history.map((h) => [fmtDateTime(h.date), h.action, h.plan, h.status, h.price != null ? Number(h.price).toFixed(2) : '', h.credits ?? '', h.by]),
      numeric: [4, 5],
      tables: [{ heading: 'Renewal requests', columns: ['Requested', 'Plan', 'Status', 'Price (PHP)'], rows: data.requests.map((r) => [fmtDateTime(r.date), r.plan, REQ[r.status] || r.status, r.price != null ? Number(r.price).toFixed(2) : '']), numeric: [3] }],
    },
  };
}

export async function buildAi(range) {
  const { data, error } = await fetchExport('ai', range);
  if (error) return { error };
  const a = data.ai;
  return {
    report: {
      title: 'AI Effectiveness Report', org: orgOf(data),
      summary: [
        ['AI checks', String(a.checks)], ['Risks detected', String(a.detections)], ['Detection rate', a.detection_rate != null ? `${a.detection_rate}%` : '—'],
        ['Escalations matched', `${a.escalations_matched} (${a.escalations_confirmed} confirmed)`], ['Escalations waiting', String(a.escalations_queued)],
        ['Resident ratings', a.ratings ? `${a.ratings} · avg ${a.rating_avg} / 5` : 'None'],
      ],
      columns: ['Date', 'Source', 'Event'],
      rows: data.events.map((e) => [fmtDateTime(e.date), e.source, e.event]),
      footer: 'Detection rate = risks detected ÷ AI checks (Voice Journal entries and AI Companion conversations). It is not an accuracy score. No resident names are included.',
    },
  };
}

export async function buildGovernance(range) {
  const { data, error } = await fetchExport('governance', range);
  if (error) return { error };
  const c = data.consent_counts;
  return {
    report: {
      title: 'Data Governance & Consent Report', org: orgOf(data),
      summary: [['Consents accepted', String(c.accepted)], ['Declined', String(c.declined)], ['Withdrawn', String(c.withdrawn)],
        ['Office actions recorded', String(data.rows.filter((r) => r.category === 'Office activity').length)]],
      columns: ['Date', 'Category', 'Event', 'By', 'Outcome'],
      rows: data.rows.map((r) => [fmtDateTime(r.date), r.category, r.event, r.by, r.outcome]),
      footer: 'Resident consent decisions and your office’s recorded actions (audit log), by date. Contains names — confidential.',
    },
  };
}

export async function buildPsychologists(range) {
  const { data, error } = await fetchExport('psychologists', range);
  if (error) return { error };
  return {
    report: {
      title: 'Psychologist Directory Report', org: orgOf(data),
      summary: [['Verified psychologists', String(data.rows.length)], ['Working with your residents', String(data.rows.filter((r) => r.residents > 0).length)],
        ['Sessions with your residents', String(data.rows.reduce((a, r) => a + r.sessions, 0))]],
      columns: ['Psychologist', 'Credentials', 'Specialties', 'Fee (PHP)', 'Experience (yrs)', 'Your residents', 'Sessions', 'Completed'],
      rows: data.rows.map((r) => [r.name, r.credentials, r.specialties, Number(r.fee || 0).toFixed(2), r.experience ?? '', r.residents, r.sessions, r.completed]),
      numeric: [3, 4, 5, 6, 7],
      footer: 'Sessions with your residents are counted by session date within the reporting period. Only counts are shown; no resident names.',
    },
  };
}
