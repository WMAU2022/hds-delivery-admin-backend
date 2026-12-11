// Thin SMTP wrapper, ported from the hds-order-loop-enrichment service's
// lib/mailer.js so both backends alert the same way.
//
// Deliberately optional: a service running without SMTP configured must not
// crash or spam its logs on every request — isConfigured()/sendMail() degrade
// to "nothing to do" rather than throwing.

let cachedTransport;
let cachedConfigKey;

function config() {
  return {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.ALERT_EMAIL_FROM || process.env.SMTP_USER || '',
    to: String(process.env.ALERT_EMAIL_TO || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    bcc: String(process.env.ALERT_EMAIL_BCC || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

function isConfigured() {
  const c = config();
  return Boolean(c.host && c.user && c.pass && c.from && c.to.length);
}

// Recreated only when the relevant env vars actually change, so a long-running
// process picks up a corrected SMTP password without a restart.
function transport() {
  const c = config();
  const key = JSON.stringify([c.host, c.port, c.secure, c.user, c.pass]);
  if (cachedTransport && cachedConfigKey === key) return cachedTransport;

  const nodemailer = require('nodemailer');
  cachedTransport = nodemailer.createTransport({
    host: c.host,
    port: c.port,
    secure: c.secure,
    auth: { user: c.user, pass: c.pass },
  });
  cachedConfigKey = key;
  return cachedTransport;
}

// { subject, text, to? }. Silently does nothing when SMTP isn't configured.
async function sendMail({ subject, text, to = null }) {
  if (!isConfigured()) return { sent: false, reason: 'SMTP not configured' };

  const c = config();
  const recipients = to || c.to;

  if (!recipients || recipients.length === 0) {
    return { sent: false, reason: 'No recipients configured' };
  }

  await transport().sendMail({
    from: c.from,
    to: (Array.isArray(recipients) ? recipients : [recipients]).join(', '),
    ...(c.bcc.length ? { bcc: c.bcc.join(', ') } : {}),
    subject,
    text,
  });
  return { sent: true, to: Array.isArray(recipients) ? recipients : [recipients], bcc: c.bcc };
}

module.exports = { isConfigured, sendMail, config };
