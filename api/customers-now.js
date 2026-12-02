// The "Customers now. Google later." 30-day free trial (/customers-now), saved to the Creatively
// Grow GHL location before the visitor goes to Square checkout. Same rules as website-start.js:
// spam filter, look up before upsert, only fill blanks on a known contact, one note, tell Devon.
// If this fails, the page still sends them to Square, and Square's payment email is Devon's backup alert.

const escapeHtml = (value) =>
  String(value).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

// Every answer the page can send, in note order. Anything else is ignored.
const FIELDS = [
  ['contact_name', 'Name', 80],
  ['phone', 'Phone', 25],
  ['email', 'Email', 254],
  ['business_name', 'Business', 120],
];

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'https://creativelygrow.com');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const body = req.body || {};
  const clean = {};
  for (const [key, , max] of FIELDS) {
    const value = String(body[key] || '').trim().slice(0, max);
    if (value) clean[key] = value;
  }
  if (clean.email) clean.email = clean.email.toLowerCase();
  if (clean.phone) clean.phone = clean.phone.replace(/[^\d+() -]/g, '').trim();

  const phoneDigits = String(clean.phone || '').replace(/\D/g, '');
  const validPhone = phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.startsWith('1'));
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.email || '');
  if (!clean.contact_name || !validPhone || !validEmail || !clean.business_name) {
    return res.status(400).json({ error: 'name, a valid phone, a valid email and the business name are needed' });
  }

  // Same bot filter as the other site forms: a dropped request still gets a 200.
  const tooFast = !(Number(body.fillMs) >= 3000);
  const trapFilled = String(body.company_site || '').trim() !== '';
  const [emailLocal, emailDomain] = clean.email.split('@');
  const dottedGmail = ['gmail.com', 'googlemail.com'].includes(emailDomain)
    && (emailLocal.match(/\./g) || []).length >= 3;
  if (tooFast || trapFilled || dottedGmail) {
    console.warn('customers-now dropped as spam', { tooFast, trapFilled, dottedGmail });
    return res.status(200).json({ ok: true });
  }

  const ghlHeaders = {
    Authorization: `Bearer ${process.env.GHL_PIT}`,
    Version: '2021-07-28',
    'Content-Type': 'application/json',
  };
  const ghl = (path, payload) => fetch(`https://services.leadconnectorhq.com${path}`, {
    method: 'POST', headers: ghlHeaders, body: JSON.stringify(payload),
  });
  const firstName = clean.contact_name.split(/\s+/)[0];

  try {
    // Look the person up first; the upsert matches on phone and overwrites what it's given.
    let existing = null;
    try {
      const dupResp = await fetch(`https://services.leadconnectorhq.com/contacts/search/duplicate?locationId=${encodeURIComponent(process.env.GHL_LOCATION_ID)}&number=${encodeURIComponent(clean.phone)}`, { headers: ghlHeaders });
      if (dupResp.ok) existing = ((await dupResp.json()) || {}).contact || null;
      else console.error('duplicate lookup failed', dupResp.status, await dupResp.text());
    } catch (dupErr) {
      console.error('duplicate lookup error', dupErr);
    }

    const payload = { locationId: process.env.GHL_LOCATION_ID, phone: clean.phone };
    if (!existing || !existing.firstName) payload.firstName = firstName;
    const lastName = clean.contact_name.split(/\s+/).slice(1).join(' ');
    if (lastName && (!existing || !existing.lastName)) payload.lastName = lastName;
    if (!existing || !existing.companyName) payload.companyName = clean.business_name;
    if (!existing || !existing.email) payload.email = clean.email;
    if (!existing || !existing.source) payload.source = 'customers-now-30-day';

    const resp = await ghl('/contacts/upsert', payload);
    if (!resp.ok) {
      console.error('GHL upsert failed', resp.status, await resp.text());
      return res.status(502).json({ error: 'could not save' });
    }
    const contactId = (((await resp.json()) || {}).contact || {}).id;
    if (!contactId) return res.status(502).json({ error: 'could not save' });

    // Tags go on separately: the upsert replaces a known contact's whole tag list.
    try {
      const tagResp = await ghl(`/contacts/${contactId}/tags`, { tags: ['customers-now-checkout'] });
      if (!tagResp.ok) console.error('tag add failed', tagResp.status, await tagResp.text());
    } catch (tagErr) {
      console.error('tag add error (contact still saved)', tagErr);
    }

    const lines = ['30 days free ($297/mo from day 31): filled the form, sent to Square checkout. Check Square for the card on file.'];
    for (const [key, label] of FIELDS) if (clean[key]) lines.push(`${label}: ${clean[key]}`);
    try {
      const noteResp = await ghl(`/contacts/${contactId}/notes`, { body: lines.join('\n') });
      if (!noteResp.ok) console.error('note attach failed', noteResp.status, await noteResp.text());
    } catch (noteErr) {
      console.error('note attach error (contact still saved)', noteErr);
    }

    // Tell Devon right away, so a new trial (or someone who backs out at checkout) gets a fast follow-up.
    const notifyId = process.env.GHL_NOTIFY_CONTACT_ID;
    if (notifyId) {
      const who = [clean.business_name, clean.contact_name, clean.phone, clean.email].join(' — ');
      const alerts = [
        { type: 'SMS', contactId: notifyId, message: `30-DAY FREE signup, sent to checkout: ${who}` },
        {
          type: 'Email',
          contactId: notifyId,
          emailFrom: 'Creatively Grow <letstalk@creativelygrow.com>',
          subject: `30-day free signup: ${clean.business_name}`,
          html: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join(''),
        },
      ];
      for (const alert of alerts) {
        try {
          const alertResp = await ghl('/conversations/messages', alert);
          if (!alertResp.ok) console.error(`${alert.type} notification failed`, alertResp.status, await alertResp.text());
        } catch (alertErr) {
          console.error(`${alert.type} notification error (contact still saved)`, alertErr);
        }
      }
    }

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('customers-now error', err);
    return res.status(500).json({ error: 'server error' });
  }
};
