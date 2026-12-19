// Receives help requests from creativelygrow.com/help.
//
// Each request becomes a card on the "Client Support" pipeline in the Creatively
// Grow GHL location, with the client's words saved as a note. The client gets a
// text and an email with a private link to see where their request stands, and
// Devon gets a text and an email. Contact handling copies api/leak-check.js.
const { ghlHeaders, statusUrl, getPipeline } = require('./_lib/support');

const API = 'https://services.leadconnectorhq.com';
const STATUS_FIELD_ID = '62bVMmEuI432MusoqCMu'; // contact field "Support Status Link"
const FROM = 'Creatively Grow <letstalk@creativelygrow.com>';
const URGENCY = { 'not-urgent': 'Not urgent', soon: 'Soon', urgent: 'Urgent, something is broken' };

const escapeHtml = (value) =>
  String(value).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

// Every GHL call after the contact is saved is best-effort: one failing must not
// stop the others, and none of them may lose the request.
async function ghl(label, path, body, method = 'POST') {
  try {
    const resp = await fetch(`${API}${path}`, { method, headers: ghlHeaders(), body: JSON.stringify(body) });
    if (!resp.ok) {
      console.error(`${label} failed`, resp.status, await resp.text());
      return null;
    }
    return await resp.json();
  } catch (err) {
    console.error(`${label} error`, err);
    return null;
  }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'https://creativelygrow.com');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const { firstName, business, phone, email, issue, urgency, fillMs, company_site: honeypot } = req.body || {};
  const cleanFirst = String(firstName || '').trim().slice(0, 60);
  const cleanBusiness = String(business || '').trim().slice(0, 120);
  const cleanPhone = String(phone || '').replace(/[^\d+() -]/g, '').trim().slice(0, 25);
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 254);
  const cleanIssue = String(issue || '').trim().slice(0, 2000);
  const urgencyLabel = URGENCY[urgency] || URGENCY['not-urgent'];

  const phoneDigits = cleanPhone.replace(/\D/g, '');
  const validPhone = phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.startsWith('1'));
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
  if (!cleanFirst || !cleanBusiness || !validPhone || !validEmail || cleanIssue.length < 5) {
    return res.status(400).json({ error: 'name, business, a valid phone, a valid email and what is wrong are required' });
  }

  // Same bot filter as the contact form. A dropped request still gets a 200 so
  // the bot learns nothing.
  const tooFast = !(Number(fillMs) >= 3000);
  const trapFilled = String(honeypot || '').trim() !== '';
  const [emailLocal, emailDomain] = cleanEmail.split('@');
  const dottedGmail = ['gmail.com', 'googlemail.com'].includes(emailDomain) && (emailLocal.match(/\./g) || []).length >= 3;
  if (tooFast || trapFilled || dottedGmail) {
    console.warn('support-request dropped as spam', { tooFast, trapFilled, dottedGmail, business: cleanBusiness });
    return res.status(200).json({ ok: true, statusUrl: null });
  }

  try {
    // Match on email, not phone: a phone number can belong to someone else's
    // contact, and the upsert merges on phone. Blank fields get filled, nothing
    // already on the contact is overwritten.
    let existing = null;
    try {
      const dupResp = await fetch(
        `${API}/contacts/search/duplicate?locationId=${encodeURIComponent(process.env.GHL_LOCATION_ID)}&email=${encodeURIComponent(cleanEmail)}`,
        { headers: ghlHeaders() },
      );
      if (dupResp.ok) existing = (await dupResp.json()).contact || null;
      else console.error('duplicate lookup failed', dupResp.status, await dupResp.text());
    } catch (dupErr) {
      console.error('duplicate lookup error', dupErr);
    }

    let contactId = existing && existing.id;
    if (contactId) {
      const fill = {};
      if (!existing.firstName) fill.firstName = cleanFirst;
      if (!existing.companyName) fill.companyName = cleanBusiness;
      if (!existing.phone) fill.phone = cleanPhone;
      if (!existing.source) fill.source = 'website-help';
      if (Object.keys(fill).length) await ghl('contact fill', `/contacts/${contactId}`, fill, 'PUT');
    } else {
      const created = await ghl('contact create', '/contacts/', {
        locationId: process.env.GHL_LOCATION_ID,
        firstName: cleanFirst,
        companyName: cleanBusiness,
        email: cleanEmail,
        phone: cleanPhone,
        source: 'website-help',
      });
      contactId = created && created.contact && created.contact.id;
    }
    if (!contactId) return res.status(502).json({ error: 'could not save request' });

    await ghl('tag add', `/contacts/${contactId}/tags`, { tags: ['support-request'] });

    // The card on the support board. If this fails the request is still saved
    // on the contact and Devon is still told, just without a status link.
    const shortIssue = cleanIssue.replace(/\s+/g, ' ').slice(0, 60) + (cleanIssue.length > 60 ? '…' : '');
    let link = null;
    try {
      const pipeline = await getPipeline();
      const opp = await ghl('opportunity create', '/opportunities/', {
        locationId: process.env.GHL_LOCATION_ID,
        pipelineId: pipeline.id,
        pipelineStageId: pipeline.stages[0].id,
        contactId,
        name: `${cleanBusiness}: ${shortIssue}`,
        status: 'open',
      });
      const oppId = opp && opp.opportunity && opp.opportunity.id;
      if (oppId) link = statusUrl(oppId);
    } catch (pipeErr) {
      console.error('support pipeline error', pipeErr);
    }

    await ghl('note attach', `/contacts/${contactId}/notes`, {
      body: [
        `Help request (${urgencyLabel}): ${cleanBusiness}`,
        `Name given: ${cleanFirst}`,
        `Email given: ${cleanEmail}`,
        `What's wrong: ${cleanIssue}`,
        link ? `Client's status link: ${link}` : 'No support card was created (check the Client Support pipeline).',
      ].join('\n'),
    });

    // Saved on the contact so the stage-change workflow can text the same link.
    if (link) {
      await ghl('status link save', `/contacts/${contactId}`, { customFields: [{ id: STATUS_FIELD_ID, field_value: link }] }, 'PUT');
    }

    // The client hears back on two channels, each sent on its own.
    const ack = link
      ? `Hi ${cleanFirst}, Grace here from Creatively Grow. Got your help request and we're on it. See where it stands any time: ${link} You can also reply right here.`
      : `Hi ${cleanFirst}, Grace here from Creatively Grow. Got your help request and we're on it. You can reply right here.`;
    await ghl('client SMS', '/conversations/messages', { type: 'SMS', contactId, message: ack });
    await ghl('client email', '/conversations/messages', {
      type: 'Email',
      contactId,
      emailFrom: FROM,
      subject: 'We got your help request',
      html: `<p>Hi ${escapeHtml(cleanFirst)},</p><p>We got your help request for ${escapeHtml(cleanBusiness)} and we're on it.</p>`
        + `<p><b>What you sent:</b><br>${escapeHtml(cleanIssue).replace(/\n/g, '<br>')}</p>`
        + (link ? `<p><a href="${link}">See where your request stands</a></p>` : '')
        + '<p>Reply to this email or text (727) 270-8422 if anything changes.</p><p>Grace<br>Creatively Grow</p>',
    });

    // Devon's alerts, also sent independently.
    const notifyId = process.env.GHL_NOTIFY_CONTACT_ID;
    if (notifyId) {
      const summary = [cleanBusiness, cleanFirst, cleanPhone, cleanEmail, `"${cleanIssue}"`].join(' — ');
      const label = urgency === 'urgent' ? 'URGENT help request' : 'Help request';
      const boardNote = link ? '' : ' (support card NOT created, check GHL)';
      await ghl('Devon SMS', '/conversations/messages', {
        type: 'SMS', contactId: notifyId, message: `${label}${boardNote}: ${summary}`.slice(0, 1500),
      });
      await ghl('Devon email', '/conversations/messages', {
        type: 'Email',
        contactId: notifyId,
        emailFrom: FROM,
        subject: `${label}: ${cleanBusiness}${boardNote}`,
        html: `<p>${escapeHtml(summary)}</p>${link ? `<p><a href="${link}">Client's status page</a></p>` : ''}`,
      });
    } else {
      console.error('GHL_NOTIFY_CONTACT_ID missing: Devon was not alerted about a help request');
    }

    return res.status(200).json({ ok: true, statusUrl: link });
  } catch (err) {
    console.error('support-request error', err);
    return res.status(500).json({ error: 'server error' });
  }
};
