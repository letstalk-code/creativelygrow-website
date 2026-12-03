// Powers /check, the page the ChatGPT-listing outreach email links to.
//   POST {action:'check', business, trade}  -> asks ChatGPT who to call and reports whether the business is named
//   POST {action:'lead', business, trade, phone, email, result} -> saves the visitor to GHL and alerts Devon
// A check never reports a result it did not get: if ChatGPT could not be asked, status is 'unavailable'.

const escapeHtml = (v) =>
  String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Same business + trade within a day reuses the answer, so a forwarded link or a refresh costs nothing.
const cache = new Map();
const DAY = 24 * 60 * 60 * 1000;
// Per-instance throttle: one instance, one IP, a handful of paid checks per hour.
const hits = new Map();

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(llc|inc|co|corp|ltd|the|of)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Named if the whole cleaned name appears, or (for longer names) the first two words do.
function isNamed(text, business) {
  const hay = ` ${norm(text)} `;
  const name = norm(business);
  if (!name) return false;
  if (hay.includes(` ${name} `)) return true;
  const words = name.split(' ');
  return words.length >= 3 && hay.includes(` ${words.slice(0, 2).join(' ')} `);
}

async function askChatGpt(trade) {
  // Real ChatGPT-family model with web search, located in Tampa, asked the way a customer would.
  const resp = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-4.1-mini',
      tools: [{ type: 'web_search_preview', user_location: { type: 'approximate', city: 'Tampa', region: 'Florida', country: 'US' } }],
      input: `best ${trade} in Tampa, FL`,
    }),
  });
  if (!resp.ok) throw new Error(`openai ${resp.status}`);
  const data = await resp.json();
  const msgs = (data.output || []).filter((o) => o.type === 'message');
  // The answer text plus the titles of everything it cited.
  const text = msgs.flatMap((m) => m.content || []).map((c) =>
    `${c.text || ''} ${(c.annotations || []).map((a) => a.title || '').join(' ')}`).join(' ');
  if (!text.trim()) throw new Error('openai returned no answer');
  return text;
}

// The email link carries only the contact's id; the name and trade are read from GHL so
// characters like "&" in a business name can never break the link.
async function handleLookup(req, res, body) {
  const id = String(body.c || '').trim();
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) return res.status(400).json({ error: 'bad id' });
  try {
    const r = await fetch(`https://services.leadconnectorhq.com/contacts/${id}`, {
      headers: { Authorization: `Bearer ${process.env.GHL_PIT}`, Version: '2021-07-28' },
    });
    if (!r.ok) return res.status(404).json({ error: 'not found' });
    const c = (await r.json()).contact || {};
    // Trade custom field on the Creatively Grow location.
    const f = (c.customFields || []).find((x) => x.id === 'cCcnGSyvd03ybwb9ggUe');
    // Only the two display values leave the server, never phone or email.
    return res.status(200).json({ business: c.companyName || '', trade: (f && f.value) || '' });
  } catch (err) {
    console.error('lookup failed', err);
    return res.status(500).json({ error: 'server error' });
  }
}

async function handleCheck(req, res, body) {
  const business = String(body.business || '').trim().slice(0, 120);
  const trade = String(body.trade || '').trim().toLowerCase().slice(0, 60);
  if (!business || !trade) return res.status(400).json({ error: 'business and trade are required' });

  const key = `${norm(business)}|${trade}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return res.status(200).json(hit.out);

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const recent = (hits.get(ip) || []).filter((t) => Date.now() - t < 60 * 60 * 1000);
  if (recent.length >= 5) return res.status(429).json({ status: 'unavailable' });
  recent.push(Date.now());
  hits.set(ip, recent);

  try {
    const text = await askChatGpt(trade);
    const out = { status: isNamed(text, business) ? 'named' : 'not_named', query: `best ${trade} in Tampa, FL` };
    cache.set(key, { at: Date.now(), out });
    return res.status(200).json(out);
  } catch (err) {
    console.error('listing check failed', err);
    return res.status(200).json({ status: 'unavailable' });
  }
}

async function handleLead(req, res, body) {
  const business = String(body.business || '').trim().slice(0, 120);
  const trade = String(body.trade || '').trim().slice(0, 60);
  const phone = String(body.phone || '').replace(/[^\d+() -]/g, '').trim().slice(0, 25);
  const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
  const result = ['named', 'not_named', 'unavailable'].includes(body.result) ? body.result : 'unavailable';
  const digits = phone.replace(/\D/g, '');
  const validPhone = digits.length === 10 || (digits.length === 11 && digits.startsWith('1'));
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  // Either channel is enough to follow up; a bad value in a field that was filled is still rejected.
  if (!business || (!validPhone && !validEmail) || (phone && !validPhone) || (email && !validEmail)) {
    return res.status(400).json({ error: 'business and a valid phone or email are required' });
  }
  // Same bot filter as the other forms: hidden field, and time on page.
  if (String(body.company_site || '').trim() !== '' || !(Number(body.fillMs) >= 3000)) {
    return res.status(200).json({ ok: true });
  }

  const H = {
    Authorization: `Bearer ${process.env.GHL_PIT}`,
    Version: '2021-07-28',
    'Content-Type': 'application/json',
  };
  try {
    const payload = {
      locationId: process.env.GHL_LOCATION_ID,
      companyName: business,
      firstName: business,
      lastName: '.',
      source: 'chatgpt-hook check page',
    };
    if (validPhone) payload.phone = phone;
    if (validEmail) payload.email = email;
    const up = await fetch('https://services.leadconnectorhq.com/contacts/upsert', {
      method: 'POST', headers: H, body: JSON.stringify(payload),
    });
    if (!up.ok) {
      console.error('GHL upsert failed', up.status, await up.text());
      return res.status(502).json({ error: 'could not save request' });
    }
    const contactId = ((await up.json()).contact || {}).id;
    if (contactId) {
      // Added separately: the upsert would replace a known contact's whole tag list.
      await fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/tags`, {
        method: 'POST', headers: H,
        body: JSON.stringify({ tags: ['chatgpt-hook-lead', `check-${result.replace('_', '-')}`] }),
      }).catch((e) => console.error('tag add failed', e));
      await fetch(`https://services.leadconnectorhq.com/contacts/${contactId}/notes`, {
        method: 'POST', headers: H,
        body: JSON.stringify({ body: `ChatGPT check page: ${business} (${trade}). Result: ${result}.` }),
      }).catch((e) => console.error('note failed', e));

      const resultWords = {
        named: 'ChatGPT named them',
        not_named: "ChatGPT didn't mention them",
        unavailable: 'the check could not run, so run it by hand',
      }[result];

      // Confirmation to the visitor, on whichever channel they gave. They asked for this, so it is
      // an answer to them, not outreach. Wording promises nothing about placement.
      const said = {
        named: `ChatGPT named ${business} when we asked who to call for ${trade} in Tampa. Claiming your listing is how you keep what it says accurate.`,
        not_named: `ChatGPT didn't mention ${business} when we asked who to call for ${trade} in Tampa. Claiming and setting up your listing is how you control what it says about you.`,
        unavailable: `I'll run the ChatGPT check for ${business} by hand and send you exactly what it says.`,
      }[result];
      const replies = [];
      if (validPhone) replies.push({
        type: 'SMS', contactId,
        message: `Hi, it's Devon with Creatively Grow. Got your request for ${business}. ${said} Nothing to pay for the first 30 days. Reply here with any questions.`,
      });
      if (validEmail) replies.push({
        type: 'Email', contactId,
        emailFrom: 'Devon <devon@mail.creativelygrow-web.com>',
        subject: `Your ChatGPT check for ${business}`,
        html: `<p>Hi,</p><p>${escapeHtml(said)}</p><p>I'll set up the listing and keep it current, and you pay nothing for the first 30 days. Just reply to this email and I'll get started.</p><p>Devon<br>Creatively Grow<br>St. Petersburg, FL</p><p style="font-size:12px;color:#777">Creatively Grow is not affiliated with OpenAI. ChatGPT is a trademark of OpenAI.</p>`,
      });

      // Alert to Devon, in plain words.
      const notifyId = process.env.GHL_NOTIFY_CONTACT_ID;
      if (notifyId) {
        const summary = [`New lead: ${business} (${trade})`, validPhone && `phone ${phone}`, validEmail && `email ${email}`, `Result: ${resultWords}.`].filter(Boolean).join('. ').replace('.. ', '. ');
        replies.push(
          { type: 'SMS', contactId: notifyId, message: summary },
          {
            type: 'Email', contactId: notifyId,
            emailFrom: 'Creatively Grow <letstalk@creativelygrow.com>',
            subject: `New ChatGPT check lead: ${business}`,
            html: `<p>${escapeHtml(summary)}</p>`,
          },
        );
      }
      // Independent, so one failing message still leaves the others.
      for (const m of replies) {
        await fetch('https://services.leadconnectorhq.com/conversations/messages', {
          method: 'POST', headers: H, body: JSON.stringify(m),
        }).then(async (r) => { if (!r.ok) console.error(`${m.type} failed`, r.status, await r.text()); })
          .catch((e) => console.error(`${m.type} error`, e));
      }
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('listing lead error', err);
    return res.status(500).json({ error: 'server error' });
  }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'https://creativelygrow.com');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const body = req.body || {};
  if (body.action === 'lookup') return handleLookup(req, res, body);
  if (body.action === 'lead') return handleLead(req, res, body);
  return handleCheck(req, res, body);
};
