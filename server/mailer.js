// Plain email sending with the same providers as the sign-up codes (Mailjet or
// Brevo, from the MAILJET_* / BREVO_API_KEY + MAIL_FROM_* settings).
// Returns { ok: true, provider } ONLY when the provider accepted the message;
// otherwise { ok: false, error } -- callers must never show "sent" without ok.

const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

function mailConfigured() {
  const from = process.env.MAIL_FROM_EMAIL;
  if (!from) return null;
  if (process.env.MAILJET_API_KEY && process.env.MAILJET_SECRET_KEY) return 'mailjet';
  if (process.env.BREVO_API_KEY) return 'brevo';
  return null;
}

async function sendEmail({ to, toName, subject, text, html }) {
  const provider = mailConfigured();
  if (!provider) return { ok: false, error: 'No email service is configured on the server.' };
  const fromName = process.env.MAIL_FROM_NAME || 'OpenUp';
  try {
    if (provider === 'mailjet') {
      const auth = Buffer.from(`${process.env.MAILJET_API_KEY}:${process.env.MAILJET_SECRET_KEY}`).toString('base64');
      const r = await fetch('https://api.mailjet.com/v3.1/send', {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ Messages: [{ From: { Email: process.env.MAIL_FROM_EMAIL, Name: fromName }, To: [{ Email: to, Name: toName || to }], Subject: subject, TextPart: text, HTMLPart: html || `<p>${esc(text).replace(/\n/g, '<br>')}</p>` }] }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || body?.Messages?.[0]?.Status !== 'success') return { ok: false, error: `Email service refused the message (${r.status}).` };
      return { ok: true, provider };
    }
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { email: process.env.MAIL_FROM_EMAIL, name: fromName }, to: [{ email: to, name: toName || to }], subject, textContent: text, htmlContent: html || `<p>${esc(text).replace(/\n/g, '<br>')}</p>` }),
    });
    if (!r.ok) return { ok: false, error: `Email service refused the message (${r.status}).` };
    return { ok: true, provider };
  } catch (err) {
    return { ok: false, error: `Could not reach the email service (${err.message}).` };
  }
}

module.exports = { sendEmail, mailConfigured, esc };
