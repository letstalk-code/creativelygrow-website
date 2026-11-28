// Client onboarding intake (/onboarding), saved to the Creatively Grow GHL location.
// Same rules as website-start.js: spam filter, look up before upsert, only fill
// blanks on a known contact, one note per submission, tell Devon.
// The client then replies to the confirmation email with their customer list and logo,
// so no files are uploaded through this endpoint.

const escapeHtml = (value) =>
  String(value).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

// Every answer the page can send, in note order: [field, note label, max length, section].
// Anything else is ignored.
const FIELDS = [
  ['contact_name', 'Name', 80, 'You'],
  ['phone', 'Cell (alerts go here)', 25, 'You'],
  ['email', 'Email', 254, 'You'],
  ['business_name', 'Business name', 120, 'Business'],
  ['legal_name', 'Legal name', 160, 'Business'],
  ['address', 'Address', 300, 'Business'],
  ['hours', 'Hours', 200, 'Business'],
  ['service_area', 'Towns served', 300, 'Business'],
  ['business_phone', 'Main business phone', 25, 'Business'],
  ['website_url', 'Website', 300, 'Business'],
  ['services', 'Top services', 1000, 'What they do'],
  ['known_for', 'Known for', 1000, 'What they do'],
  ['job_value', 'Typical job value', 120, 'What they do'],
  ['tone', 'Style', 20, 'Voice'],
  ['sample_text', 'Sample text they sent', 1000, 'Voice'],
  ['avoid', 'Never say', 1000, 'Voice'],
  ['list_size', 'Past customers', 60, 'Reactivation'],
  ['last_contact', 'Last reached out', 120, 'Reactivation'],
  ['list_location', 'Customer list is in', 200, 'Reactivation'],
  ['offer', 'Returning-customer offer', 600, 'Reactivation'],
  ['can_keep_up', 'Can answer 20 replies a week', 10, 'Reactivation'],
  ['google_review', 'Google review link / name', 300, 'Reviews'],
  ['job_software', 'Job software', 160, 'Reviews'],
  ['job_done', 'How they know a job is done', 200, 'Reviews'],
  ['phone_plan', 'Phone number', 20, 'Phone'],
  ['carrier', 'Carrier', 120, 'Phone'],
  ['qualify_questions', 'Before booking, ask', 800, 'Booking'],
  ['appt_length', 'Appointment length', 80, 'Booking'],
  ['availability', 'Availability', 200, 'Booking'],
  ['ein', 'EIN', 20, 'Texting registration'],
  ['entity_type', 'Business type', 80, 'Texting registration'],
  ['legal_address', 'Legal address', 300, 'Texting registration'],
  ['anything_else', 'Anything else', 1500, 'Other'],
];

// The EIN stays in the GHL note only. It never goes out in an SMS or email.
const PRIVATE_FIELDS = ['ein'];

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
    return res.status(400).json({ error: 'name, a valid phone, a valid email and the business name are required' });
  }

  // Same bot filter as the other site forms: a dropped request still gets a 200.
  const tooFast = !(Number(body.fillMs) >= 3000);
  const trapFilled = String(body.company_site || '').trim() !== '';
  const [emailLocal, emailDomain] = clean.email.split('@');
  const dottedGmail = ['gmail.com', 'googlemail.com'].includes(emailDomain)
    && (emailLocal.match(/\./g) || []).length >= 3;
  if (tooFast || trapFilled || dottedGmail) {
    console.warn('client-intake dropped as spam', { tooFast, trapFilled, dottedGmail });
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

  // Which reactivation version fits, from their own answer (Version B is for the $197 plan only).
  const fit = clean.can_keep_up === 'no'
    ? 'Says they can NOT keep up with replies: candidate for Reactivation Version B (AI, $197 plan only)'
    : 'Start on Reactivation Version A (simple)';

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
    if (!existing || !existing.source) payload.source = 'client-intake';

    const resp = await ghl('/contacts/upsert', payload);
    if (!resp.ok) {
      console.error('GHL upsert failed', resp.status, await resp.text());
      return res.status(502).json({ error: 'could not save' });
    }
    const contactId = (((await resp.json()) || {}).contact || {}).id;
    if (!contactId) return res.status(502).json({ error: 'could not save' });

    // Tags go on separately: the upsert replaces a known contact's whole tag list.
    try {
      const tagResp = await ghl(`/contacts/${contactId}/tags`, { tags: ['intake-complete'] });
      if (!tagResp.ok) console.error('tag add failed', tagResp.status, await tagResp.text());
    } catch (tagErr) {
      console.error('tag add error (contact still saved)', tagErr);
    }

    // One note with every answer, grouped by section.
    const noteLines = ['CLIENT INTAKE', fit];
    let section = '';
    for (const [key, label, , group] of FIELDS) {
      if (!clean[key]) continue;
      if (group !== section) { noteLines.push('', `— ${group} —`); section = group; }
      noteLines.push(`${label}: ${clean[key]}`);
    }
    try {
      const noteResp = await ghl(`/contacts/${contactId}/notes`, { body: noteLines.join('\n') });
      if (!noteResp.ok) console.error('note attach failed', noteResp.status, await noteResp.text());
    } catch (noteErr) {
      console.error('note attach error (contact still saved)', noteErr);
    }

    // Confirmation email to the client. They reply to it with their customer list and logo.
    try {
      const mailResp = await ghl('/conversations/messages', {
        type: 'Email',
        contactId,
        emailFrom: 'Creatively Grow <letstalk@creativelygrow.com>',
        subject: `Got your answers for ${clean.business_name}`,
        html: [
          `<p>Hi ${escapeHtml(firstName)},</p>`,
          `<p>Thanks, we got your answers for ${escapeHtml(clean.business_name)}.</p>`,
          '<p><b>One last step:</b> reply to this email with your customer list and your logo attached. A spreadsheet with name, phone, email and last job date is perfect. If your list lives in Jobber, QuickBooks or similar, most of them have an "Export" button that makes one.</p>',
          '<p>We\'ll start setting everything up and text you when it\'s ready for you to look at.</p>',
          '<p>Devon<br>Creatively Grow<br>(727) 270-8422</p>',
        ].join(''),
      });
      if (!mailResp.ok) console.error('confirmation email failed', mailResp.status, await mailResp.text());
    } catch (mailErr) {
      console.error('confirmation email error (contact still saved)', mailErr);
    }

    // Tell Devon. The EIN is left out of both alerts.
    const notifyId = process.env.GHL_NOTIFY_CONTACT_ID;
    if (notifyId) {
      const alertLines = ['CLIENT INTAKE', fit];
      for (const [key, label] of FIELDS) {
        if (!clean[key]) continue;
        alertLines.push(`${label}: ${PRIVATE_FIELDS.includes(key) ? 'given (see the GHL note)' : clean[key]}`);
      }
      const alerts = [
        {
          type: 'SMS',
          contactId: notifyId,
          message: `Client intake in: ${clean.business_name}, ${clean.contact_name}, ${clean.phone}. Full answers in your email and the GHL note.`,
        },
        {
          type: 'Email',
          contactId: notifyId,
          emailFrom: 'Creatively Grow <letstalk@creativelygrow.com>',
          subject: `Client intake: ${clean.business_name}`,
          html: alertLines.map((l) => `<p>${escapeHtml(l)}</p>`).join(''),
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
    console.error('client-intake error', err);
    return res.status(500).json({ error: 'server error' });
  }
};
