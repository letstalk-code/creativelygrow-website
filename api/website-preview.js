// "See your new website" for the $150 offer (/website-preview, then /my-site?t=...).
// POST {action:'build'}: save the lead to GHL, read their current site (or use the basics they typed),
//   have Claude fill one of our 14 looks with their real info, store it as a GHL note, return the link.
// GET ?t=token: render that preview (token = contactId_noteId).
// POST {action:'claim', token}: they want it. Tag website-picked, tell Devon, return the Square link.
// Same GHL rules as website-start.js: look up before upsert, only fill blanks, tags added separately.

const Anthropic = require('@anthropic-ai/sdk');
const { readSite } = require('./_lib/read-site');
const { renderPreview, LOOK_KEYS, LOOKS } = require('./_lib/odsite/render');
const CSS = require('./_lib/odsite/css');

// Which Claude model builds previews, and whether the design pass runs. Both can be changed in Vercel settings.
const MODEL = process.env.PREVIEW_MODEL || 'claude-opus-5-5';
const DESIGN_PASS = process.env.PREVIEW_DESIGN !== 'off';
const PIXEL_ID = '4715176032136302';
const SQUARE_URL = 'https://square.link/u/sUg41XF4';
const MARKER = 'CG-PREVIEW v1';
const MAX_BUILDS = 2;
const GHL = 'https://services.leadconnectorhq.com';

// Backup photos per look (the live sample sites), used when their site has no usable photo.
const SAMPLE_PHOTOS = {
  azalea: ['images/hero.jpg', 'images/family.jpg'],
  bayside: ['images/hero.jpg', 'images/about.jpg'],
  brightpath: ['images/hero.jpg', 'images/about.jpg'],
  greenline: ['images/hero.jpg', 'images/mower.jpg'],
  gulfair: ['images/hero.jpg', 'images/van.jpg'],
  gulfline: ['images/hero.jpg', 'images/about.jpg'],
  happytails: ['images/hero-dogs.jpg', 'images/dogs-on-lawn.jpg'],
  harborpoint: ['images/office.jpg', 'images/consult.jpg'],
  ironcoast: ['images/hero.jpg', 'images/driver.jpg'],
  lumiere: ['images/hero.jpg', 'images/about.jpg'],
  northgate: ['images/hero.jpg', 'images/about.jpg'],
  rooted: ['images/hero.jpg', 'images/about.jpg'],
  sudsscruff: ['images/hero.jpg', 'images/dogs.jpg'],
  voltway: ['images/hero-electrician.jpg', 'images/about-electrician.jpg'],
};
const samplePhoto = (look, i) => `https://cg-sample-${look}.vercel.app/${SAMPLE_PHOTOS[look][i]}`;

const ghlHeaders = () => ({
  Authorization: `Bearer ${process.env.GHL_PIT}`,
  Version: '2021-07-28',
  'Content-Type': 'application/json',
});
const ghlPost = (path, payload) => fetch(GHL + path, { method: 'POST', headers: ghlHeaders(), body: JSON.stringify(payload) });
const ghlGet = (path) => fetch(GHL + path, { headers: ghlHeaders() });

const ALLOWED_HOST_RE = /^(?:(?:www\.)?creativelygrow\.com|creativelygrow-website-[a-z0-9-]+-letstalk-codes-projects\.vercel\.app)$/i;

function publicBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const rawHost = String((req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '')
    .split(',')[0].trim().replace(/:\d+$/, '');
  return ALLOWED_HOST_RE.test(rawHost) ? `https://${rawHost}` : 'https://creativelygrow.com';
}

function allowedOrigin(origin) {
  try {
    const u = new URL(String(origin || ''));
    return u.protocol === 'https:' && ALLOWED_HOST_RE.test(u.hostname);
  } catch (e) {
    return false;
  }
}

const escHtml = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function sendSafely(label, promise) {
  try {
    const resp = await promise;
    if (!resp.ok) console.error(`${label} failed`, resp.status, await resp.text());
  } catch (err) {
    console.error(`${label} error`, err);
  }
}

// ---------- preview storage (a GHL note on the contact) ----------

function parseToken(raw) {
  const m = String(raw || '').match(/^([A-Za-z0-9]{6,40})_([A-Za-z0-9]{6,40})$/);
  return m ? { contactId: m[1], noteId: m[2] } : null;
}

async function loadPreview(token) {
  const t = parseToken(token);
  if (!t) return null;
  const resp = await ghlGet(`/contacts/${t.contactId}/notes/${t.noteId}`);
  if (!resp.ok) return null;
  const note = ((await resp.json()) || {}).note || {};
  const body = String(note.body || '');
  if (!body.startsWith(MARKER)) return null;
  try {
    return { ...t, data: JSON.parse(body.slice(body.indexOf('\n') + 1)) };
  } catch (e) {
    return null;
  }
}

async function previewNotes(contactId) {
  const resp = await ghlGet(`/contacts/${contactId}/notes`);
  if (!resp.ok) return [];
  return ((((await resp.json()) || {}).notes) || [])
    .filter((n) => String(n.body || '').startsWith(MARKER))
    .sort((a, b) => String(b.dateAdded || '').localeCompare(String(a.dateAdded || '')));
}

// ---------- Claude: fill a look with their info ----------

function clientSchema(images, logos) {
  const str = { type: 'string' };
  return {
    type: 'object',
    additionalProperties: false,
    required: ['look', 'business', 'trade', 'schemaType', 'primaryCity', 'state', 'cities', 'kicker', 'headline',
      'subheadline', 'ctaText', 'differentiator', 'about', 'services', 'trust', 'phone', 'email', 'hours',
      'heroImage', 'aboutImage', 'logo', 'reviews'],
    properties: {
      look: { type: 'string', enum: LOOK_KEYS },
      business: str,
      trade: str,
      schemaType: str,
      primaryCity: str,
      state: str,
      cities: { type: 'array', items: str },
      kicker: str,
      headline: str,
      subheadline: str,
      ctaText: str,
      differentiator: str,
      about: { type: 'array', items: str },
      services: {
        type: 'array',
        items: { type: 'object', additionalProperties: false, required: ['name', 'short'], properties: { name: str, short: str } },
      },
      trust: { type: 'array', items: str },
      phone: str,
      email: str,
      hours: str,
      heroImage: { type: 'string', enum: ['', ...images] },
      aboutImage: { type: 'string', enum: ['', ...images] },
      logo: { type: 'string', enum: ['', ...logos] },
      reviews: {
        type: 'array',
        items: {
          type: 'object', additionalProperties: false, required: ['name', 'text', 'stars'],
          properties: { name: str, text: str, stars: { type: 'integer' } },
        },
      },
    },
  };
}

const SYSTEM = `You fill in a small-business website template with the business's real information.
Return JSON only, matching the schema.

Rules:
- Use only facts found in the material given. Never invent years in business, license numbers, awards, prices, addresses or guarantees. If a fact is missing, leave the field "" (or the list empty).
- reviews: only customer reviews quoted word for word on their site, with the name shown there. Otherwise an empty list.
- look: pick the one look whose "fits" best matches this kind of business.
- headline: under 9 words, plain and confident, about what the customer gets. subheadline: one sentence naming the main services and the town.
- kicker: 2-4 words (e.g. "Licensed electricians"). ctaText: 2-4 words (e.g. "Get a free quote", "Book a visit").
- services: 3 to 6, each "short" under 10 words. about: 1 or 2 short paragraphs in their voice. trust: up to 4 short proof points that are true from the material.
- differentiator: one sentence on why to pick them, drawn from the material.
- schemaType: the closest schema.org LocalBusiness type, e.g. Electrician, Plumber, HVACBusiness, Dentist, LegalService, HomeAndConstructionBusiness, LocalBusiness.
- state: 2-letter code. cities: up to 5 nearby towns they say they serve (not the primaryCity).
- heroImage: the best wide photo of their work, team or storefront from the list, or "" if none fits. aboutImage: a different one, or "". logo: their logo from the list, or "".
- Write plainly. No em dashes. No hype words like "elevate", "unleash", "seamless", "cutting-edge".`;

function looksList() {
  return LOOK_KEYS.map((k) => `${k}: ${LOOKS[k].name} (fits: ${LOOKS[k].fits})`).join('\n');
}

async function fillTemplate({ site, basics, model = MODEL }) {
  const images = site ? site.images : [];
  const logos = site ? site.logos : [];
  const material = site
    ? [
      `Website: ${site.url}`,
      `Title: ${site.title}`,
      site.description && `Description: ${site.description}`,
      site.siteName && `Site name: ${site.siteName}`,
      site.phones.length && `Phone numbers found: ${site.phones.join(', ')}`,
      `Photos available:\n${images.join('\n') || '(none)'}`,
      `Logos available:\n${logos.join('\n') || '(none)'}`,
      ...site.pages.map((p) => `--- Page ${p.url} ---\n${p.text}`),
    ].filter(Boolean).join('\n\n')
    : `They have no website yet. What they told us:\nBusiness: ${basics.business}\nWhat they do: ${basics.trade}\nTown: ${basics.town}\nWrite simple, believable copy for this kind of business from these basics only.`;

  const response = await new Anthropic().beta.messages.create({
    model,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: clientSchema(images, logos) } },
    messages: [{ role: 'user', content: `Looks to choose from:\n${looksList()}\n\n${material}` }],
  });
  if (response.stop_reason === 'refusal') throw new Error('model refused');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}

// ---------- Claude: design pass (a signature style layer on top of the chosen look) ----------

const DESIGN_SYSTEM = `You are the design lead at a studio known for giving every small business a website that looks like it was made for them, not from a template.
You get a finished one-page site (its HTML, the base CSS and the CSS for the look it uses) plus the business's own brand colors.
Write one extra stylesheet that sits on top and makes this page distinctive for this business.

How to design it:
- Ground every choice in the business: its trade, its town, its customers, its brand colors. A roofer, a medspa and a dog groomer should not look alike.
- Use their brand colors for the palette (override the CSS variables in :root: --bg, --surface, --text, --muted, --line, --brand, --brand-text, --accent, --accent-text, --hero-shade, --radius). Keep text contrast readable (WCAG AA).
- Spend your boldness in one place: one memorable signature move (for example the hero composition, an oversized type treatment, a strong color band, an unusual service-list layout). Keep everything around it quiet and disciplined.
- Typography carries personality. You may pick a different Google Fonts pairing (one or two families) that fits the business, and set --head-font, --body-font, --head-weight, --head-case, --head-spacing to match.
- Avoid the generated-website tells: identical rounded cards with soft grey shadows everywhere, gradient washes as decoration, cream background with terracotta accent, all-caps labels above every heading, fade-up animations on every section.
- Motion: none, or a single subtle moment in the hero. Respect prefers-reduced-motion.

Hard rules:
- Only style the classes in the HTML you are given. Do not hide content, the phone number or the call buttons.
- Never use selectors containing "pv-". No @import, no url() except https image URLs already in the HTML, no JavaScript.
- Must work on phones (375px wide) and desktops. Use media queries where layout changes.
- Keep it under 6000 characters.

Return JSON: {"fonts": a https://fonts.googleapis.com/css2?... URL with display=swap, or "" to keep the look's fonts, "css": the stylesheet, "idea": one sentence naming the signature move}.`;

const DESIGN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['fonts', 'css', 'idea'],
  properties: { fonts: { type: 'string' }, css: { type: 'string' }, idea: { type: 'string' } },
};

function cleanDesign(out) {
  let css = String((out && out.css) || '').slice(0, 9000);
  // Drop anything that could reach outside the page or touch the preview bars.
  if (/pv-|@import|<\/?style|javascript:|expression\s*\(|behavior\s*:/i.test(css)) {
    css = css.replace(/[^{}]*pv-[^{}]*\{[^}]*\}/gi, '').replace(/@import[^;]*;/gi, '');
    if (/pv-|@import|<\/?style|javascript:|expression\s*\(|behavior\s*:/i.test(css)) css = '';
  }
  css = css.replace(/url\(\s*['"]?(?!https:\/\/)[^)]*\)/gi, 'none');
  const fonts = /^https:\/\/fonts\.googleapis\.com\/css2\?[^"'<>\s]+$/.test(String(out && out.fonts)) ? out.fonts : '';
  return { css, fonts, idea: String((out && out.idea) || '').slice(0, 200) };
}

async function designPass(client, site, { model = MODEL } = {}) {
  const html = renderPreview(client, { pixelId: '', claim: { endpoint: '', token: '' } });
  const body = html.slice(html.indexOf('<body')).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<div class="pv-[\s\S]*?<\/div>/g, '');
  const response = await new Anthropic().beta.messages.create({
    model,
    max_tokens: 8000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: DESIGN_SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: DESIGN_SCHEMA } },
    messages: [{
      role: 'user',
      content: `Business: ${client.business}, ${client.trade} in ${[client.primaryCity, client.state].filter(Boolean).join(', ') || 'their town'}.
Their brand colors (most used first): ${(site && site.colors && site.colors.length) ? site.colors.join(', ') : 'none found, choose a palette that suits the trade'}.
Look in use: ${LOOKS[client.look].name} (fonts now: ${LOOKS[client.look].fonts}).

--- Base CSS ---
${CSS.base}

--- Look CSS ---
${CSS.looks[client.look]}

--- Page HTML ---
${body.slice(0, 30000)}`,
    }],
  });
  if (response.stop_reason === 'refusal') throw new Error('design refused');
  return cleanDesign(JSON.parse(response.content.filter((b) => b.type === 'text').map((b) => b.text).join('')));
}

// Clean what came back and turn it into the engine's client object.
function toClient(out, { site, lead }) {
  const tidy = (v, max) => String(v || '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim().slice(0, max);
  const look = LOOK_KEYS.includes(out.look) ? out.look : 'voltway';
  const images = site ? site.images : [];
  const logos = site ? site.logos : [];
  const pageText = site ? site.pages.map((p) => p.text).join(' ').replace(/\s+/g, ' ') : '';
  const reviews = (out.reviews || [])
    .map((r) => ({ ...r, text: String((r && r.text) || '').replace(/\s+/g, ' ').trim() }))
    .filter((r) => r.text && r.text.length <= 600 && pageText.includes(r.text)) // word for word from their site only
    .slice(0, 3)
    .map((r) => ({ name: tidy(r.name, 60), text: r.text, stars: Math.max(1, Math.min(5, Number(r.stars) || 5)) }));
  const services = (out.services || []).filter((x) => x && x.name).slice(0, 6)
    .map((x) => ({ name: tidy(x.name, 50), short: tidy(x.short, 90) }));
  // Show US numbers as (813) 555-0100, however the site wrote them.
  const fmtPhone = (v) => {
    const d = String(v || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : tidy(v, 25);
  };
  const sitePhone = site && site.phones[0];
  return {
    look,
    business: tidy(out.business, 80) || lead.business || 'Your Business',
    trade: tidy(out.trade, 60) || 'Local service',
    schemaType: /^[A-Za-z]{3,40}$/.test(out.schemaType || '') ? out.schemaType : 'LocalBusiness',
    phone: fmtPhone(out.phone || sitePhone || lead.phone),
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email || '') ? out.email : '',
    hours: tidy(out.hours, 120),
    primaryCity: tidy(out.primaryCity, 40),
    state: tidy(out.state, 2).toUpperCase(),
    cities: (out.cities || []).map((c) => tidy(c, 40)).filter(Boolean).slice(0, 5),
    kicker: tidy(out.kicker, 40),
    headline: tidy(out.headline, 90),
    subheadline: tidy(out.subheadline, 200),
    ctaText: tidy(out.ctaText, 30) || 'Get a free quote',
    responseTime: 'within one business day',
    differentiator: tidy(out.differentiator, 200),
    about: (out.about || []).map((p) => tidy(p, 700)).filter(Boolean).slice(0, 2),
    services: services.length ? services : [{ name: tidy(out.trade, 50) || 'Our services', short: '' }],
    trust: (out.trust || []).map((t) => tidy(t, 50)).filter(Boolean).slice(0, 4),
    reviews,
    images: {
      hero: images.includes(out.heroImage) ? out.heroImage : samplePhoto(look, 0),
      about: images.includes(out.aboutImage) && out.aboutImage !== out.heroImage ? out.aboutImage : samplePhoto(look, 1),
      logo: logos.includes(out.logo) ? out.logo : '',
    },
  };
}

// ---------- handlers ----------

async function handleBuild(req, res, body) {
  const clean = {};
  const fields = [['contact_name', 80], ['phone', 25], ['email', 254], ['website', 300], ['business', 120], ['trade', 120], ['town', 80]];
  for (const [key, max] of fields) {
    const value = String(body[key] || '').trim().slice(0, max);
    if (value) clean[key] = value;
  }
  if (clean.email) clean.email = clean.email.toLowerCase();
  // Email is optional; a bad one is dropped rather than blocking the build.
  if (clean.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.email)) delete clean.email;
  if (clean.phone) clean.phone = clean.phone.replace(/[^\d+() -]/g, '').trim();
  const phoneDigits = String(clean.phone || '').replace(/\D/g, '');
  const validPhone = phoneDigits.length === 10 || (phoneDigits.length === 11 && phoneDigits.startsWith('1'));
  const hasBasics = clean.business && clean.trade && clean.town;
  if (!clean.contact_name || !validPhone || (!clean.website && !hasBasics)) {
    return res.status(400).json({ error: 'name, phone and a website (or business, trade and town) are needed' });
  }

  // Same bot filter as the other site forms.
  const tooFast = !(Number(body.fillMs) >= 3000);
  const trapFilled = String(body.company_site || '').trim() !== '';
  const [emailLocal, emailDomain] = (clean.email || '@').split('@');
  const dottedGmail = ['gmail.com', 'googlemail.com'].includes(emailDomain) && (emailLocal.match(/\./g) || []).length >= 3;
  if (tooFast || trapFilled || dottedGmail) {
    console.warn('website-preview dropped as spam', { tooFast, trapFilled, dottedGmail });
    return res.status(200).json({ ok: true, needBasics: !hasBasics });
  }

  // Save the lead first, so we keep them even if the build fails.
  let existing = null;
  try {
    const dupResp = await ghlGet(`/contacts/search/duplicate?locationId=${encodeURIComponent(process.env.GHL_LOCATION_ID)}&number=${encodeURIComponent(clean.phone)}`);
    if (dupResp.ok) existing = ((await dupResp.json()) || {}).contact || null;
  } catch (err) {
    console.error('duplicate lookup error', err);
  }
  const firstName = clean.contact_name.split(/\s+/)[0];
  const lastName = clean.contact_name.split(/\s+/).slice(1).join(' ');
  const payload = { locationId: process.env.GHL_LOCATION_ID, phone: clean.phone };
  if (!existing || !existing.firstName) payload.firstName = firstName;
  if (lastName && (!existing || !existing.lastName)) payload.lastName = lastName;
  if (clean.email && (!existing || !existing.email)) payload.email = clean.email;
  if (clean.business && (!existing || !existing.companyName)) payload.companyName = clean.business;
  if (clean.website && (!existing || !existing.website)) payload.website = clean.website;
  if (!existing || !existing.source) payload.source = 'website-preview';
  const upResp = await ghlPost('/contacts/upsert', payload);
  if (!upResp.ok) {
    console.error('GHL upsert failed', upResp.status, await upResp.text());
    return res.status(502).json({ error: 'could not save' });
  }
  const contactId = (((await upResp.json()) || {}).contact || {}).id;
  if (!contactId) return res.status(502).json({ error: 'could not save' });
  await sendSafely('tag add', ghlPost(`/contacts/${contactId}/tags`, { tags: ['website-preview'] }));

  // Two builds per person; after that, show them their latest one.
  const earlier = await previewNotes(contactId);
  if (earlier.length >= MAX_BUILDS) {
    return res.status(200).json({ ok: true, url: `/my-site?t=${contactId}_${earlier[0].id}`, limited: true });
  }

  const site = clean.website ? await readSite(clean.website) : null;
  if (!site && !hasBasics) return res.status(200).json({ ok: true, needBasics: true });

  let client;
  try {
    const out = await fillTemplate({ site, basics: { business: clean.business, trade: clean.trade, town: clean.town } });
    client = toClient(out, { site, lead: clean });
  } catch (err) {
    console.error('preview build failed', err);
    await sendSafely('build-failed note', ghlPost(`/contacts/${contactId}/notes`, {
      body: `Website preview build FAILED (${String(err.message || err).slice(0, 200)}). Website: ${clean.website || 'none'}`,
    }));
    return res.status(502).json({ error: 'could not build' });
  }

  if (DESIGN_PASS) {
    try {
      client.design = await designPass(client, site);
    } catch (err) {
      console.error('design pass failed, using the plain look', err);
    }
  }

  const data = {
    client,
    lead: { contact_name: clean.contact_name, phone: clean.phone, email: clean.email || '', website: site ? site.url : (clean.website || '') },
    createdAt: new Date().toISOString(),
  };
  const noteResp = await ghlPost(`/contacts/${contactId}/notes`, { body: `${MARKER}\n${JSON.stringify(data)}` });
  if (!noteResp.ok) {
    console.error('preview note failed', noteResp.status, await noteResp.text());
    return res.status(502).json({ error: 'could not save' });
  }
  const noteId = (((await noteResp.json()) || {}).note || {}).id;
  if (!noteId) return res.status(502).json({ error: 'could not save' });
  const path = `/my-site?t=${contactId}_${noteId}`;
  const link = `${publicBaseUrl(req)}${path}`;

  await sendSafely('preview SMS', ghlPost('/conversations/messages', {
    type: 'SMS',
    contactId,
    message: `Hi ${firstName}, here's the new website we made for ${client.business}: ${link} Like it? It's yours for $150, one time. Questions? Just reply here.`,
  }));
  if (clean.email) {
    await sendSafely('preview Email', ghlPost('/conversations/messages', {
      type: 'Email',
      contactId,
      emailFrom: 'Creatively Grow <letstalk@creativelygrow.com>',
      subject: `Your new website preview for ${client.business}`,
      html: `<p>Hi ${escHtml(firstName)},</p><p>Here is the new website preview we put together for <strong>${escHtml(client.business)}</strong>:</p><p><a href="${escHtml(link)}">${escHtml(link)}</a></p><p>Free to look. Like it? It's yours for $150, one time (2 rounds of changes, money back if you're not happy).</p><p>Questions? Just reply to this email or text (727) 270-8422.</p><p>Devon<br>Creatively Grow</p>`,
    }));
  }
  const notifyId = process.env.GHL_NOTIFY_CONTACT_ID;
  if (notifyId) {
    await sendSafely('Devon alert', ghlPost('/conversations/messages', {
      type: 'SMS',
      contactId: notifyId,
      message: `Site preview built: ${client.business} (${LOOKS[client.look].name}). ${clean.contact_name}, ${clean.phone}. ${link}`,
    }));
  }
  return res.status(200).json({ ok: true, url: path });
}

async function handleClaim(req, res, body) {
  const preview = await loadPreview(body.token);
  if (!preview) return res.status(404).json({ error: 'preview not found' });
  const { contactId, data } = preview;
  const look = LOOKS[data.client.look];
  const link = `${publicBaseUrl(req)}/my-site?t=${preview.contactId}_${preview.noteId}`;
  await sendSafely('tag add', ghlPost(`/contacts/${contactId}/tags`, { tags: ['website-picked'] }));
  await sendSafely('claim note', ghlPost(`/contacts/${contactId}/notes`, {
    body: `$150 website: clicked "Make it mine" on their preview, sent to Square checkout\nLook: ${look.name} (${data.client.look})\nBusiness: ${data.client.business}\nPreview: ${link}`,
  }));
  const notifyId = process.env.GHL_NOTIFY_CONTACT_ID;
  if (notifyId) {
    await sendSafely('Devon alert', ghlPost(`/conversations/messages`, {
      type: 'SMS',
      contactId: notifyId,
      message: `$150 site: ${data.client.business} clicked Make it mine, sent to checkout. ${data.lead.contact_name}, ${data.lead.phone}. ${link}`,
    }));
  }
  return res.status(200).json({
    ok: true,
    checkout: SQUARE_URL,
    saved: { template: data.client.look, contact_id: contactId, contact_name: data.lead.contact_name, phone: data.lead.phone, email: data.lead.email },
  });
}

async function handleView(req, res) {
  const token = String((req.query || {}).t || '');
  const preview = await loadPreview(token);
  res.setHeader('X-Robots-Tag', 'noindex');
  if (!preview) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(404).send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Preview not found</title><body style="font-family:system-ui;padding:40px;text-align:center"><h1>We couldn't find that preview.</h1><p><a href="/website-preview">Make a new one</a></p></body>`);
  }
  const html = renderPreview(preview.data.client, { pixelId: PIXEL_ID, claim: { endpoint: '/api/website-preview', token } });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'private, max-age=60');
  return res.status(200).send(html);
}

module.exports = async (req, res) => {
  const origin = req && req.headers && req.headers.origin;
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin(origin) ? origin : 'https://creativelygrow.com');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  try {
    if (req.method === 'GET') return await handleView(req, res);
    if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
    const body = req.body || {};
    if (body.action === 'claim') return await handleClaim(req, res, body);
    if (body.action === 'build') return await handleBuild(req, res, body);
    return res.status(400).json({ error: 'unknown action' });
  } catch (err) {
    console.error('website-preview error', err);
    return res.status(500).json({ error: 'server error' });
  }
};

// Exposed for local testing only.
module.exports._test = { toClient, clientSchema, SYSTEM, fillTemplate, designPass, cleanDesign };
