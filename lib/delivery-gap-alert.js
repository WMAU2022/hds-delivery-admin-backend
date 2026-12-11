// Alerts admins when a checkout postcode/suburb lookup finds no deliverable
// date/time, so gaps in region/schedule coverage get noticed without someone
// having to go looking for them.

const { sendMail, isConfigured } = require('./mailer');

// In-memory dedupe: a real gap gets hit by every shopper who tries that
// postcode, so without this an unserviced postcode would send one email per
// checkout visit. Resets on deploy/restart, which just means one extra
// alert next time the same gap is hit — harmless.
const DEDUPE_WINDOW_MS = 24 * 60 * 60 * 1000;
const lastSentAt = new Map();

async function alertDeliveryGap({ postcode, suburb, region, reason }) {
  const key = `${postcode}|${suburb || ''}|${reason}`;
  const now = Date.now();
  const last = lastSentAt.get(key);
  if (last && now - last < DEDUPE_WINDOW_MS) {
    return { sent: false, reason: 'deduped' };
  }
  lastSentAt.set(key, now);

  if (!isConfigured()) {
    console.warn(`[delivery-gap] SMTP not configured — would alert: ${suburb || '(unresolved suburb)'} (${postcode}) — ${reason}`);
    return { sent: false, reason: 'smtp not configured' };
  }

  const subject = `Delivery gap: ${suburb || 'unknown suburb'} (${postcode}) has no deliverable date/time`;
  const text = [
    'A checkout delivery-options lookup found no deliverable date/time.',
    '',
    `Suburb: ${suburb || '(not resolved)'}`,
    `Postcode: ${postcode}`,
    `Region: ${region || '(not resolved)'}`,
    `Reason: ${reason}`,
    '',
    'This alert is sent at most once per 24h for the same postcode/suburb/reason.',
  ].join('\n');

  try {
    return await sendMail({ subject, text });
  } catch (err) {
    console.error('[delivery-gap] failed to send alert email:', err.message);
    return { sent: false, reason: err.message };
  }
}

module.exports = { alertDeliveryGap };
