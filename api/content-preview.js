// "See 3 free posts for your business" for the $199/month content offer (/content-preview, then /my-posts?t=...).
// POST {action:'build'}: save the lead to GHL, read their site (or use the basics they typed),
//   have Claude write 3 posts from their real info, store them as a GHL note, return the link.
// GET ?t=token: show those 3 posts (token = contactId_noteId).
// POST {action:'claim', token}: they want the plan. Tag content-picked, tell Devon, return the checkout link if there is one.
// Works the same way as website-preview.js (same GHL rules: look up before upsert, only fill blanks, tags added separately).
// The small GHL helpers are copied from there on purpose, so this offer can't break the live $150 one.

const Anthropic = require('@anthropic-ai/sdk');
const { readSite } = require('./_lib/read-site');

const MODEL = process.env.PREVIEW_MODEL || 'claude-opus-5-5';
const PIXEL_ID = '4715176032136302';
// The Square subscription link for $199/month. Until it is set in Vercel, "Keep them coming" tells Devon to text them instead.
const CHECKOUT_URL = process.env.CONTENT_CHECKOUT_URL || '';
const MARKER = 'CG-POSTS v1';
const MAX_BUILDS = 2;
const GHL = 'https://services.leadconnectorhq.com';
const DEFAULT_BRAND = '#1f3a5f';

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

// ---------- storage (a GHL note on the contact) ----------

function parseToken(raw) {
  const m = String(raw || '').match(/^([A-Za-z0-9]{6,40})_([A-Za-z0-9]{6,40})$/);
  return m ? { contactId: m[1], noteId: m[2] } : null;
}

async function loadPosts(token) {
  const t = parseToken(token);
  if (!t) return null;
  const resp = await ghlGet(`/contacts/${t.contactId}/notes/${t.noteId}`);
  if (!resp.ok) return null;
  const body = String((((await resp.json()) || {}).note || {}).body || '');
  if (!body.startsWith(MARKER)) return null;
  try {
    return { ...t, data: JSON.parse(body.slice(body.indexOf('\n') + 1)) };
  } catch (e) {
    return null;
  }
}

async function postNotes(contactId) {
  const resp = await ghlGet(`/contacts/${contactId}/notes`);
  if (!resp.ok) return [];
  return ((((await resp.json()) || {}).notes) || [])
    .filter((n) => String(n.body || '').startsWith(MARKER))
    .sort((a, b) => String(b.dateAdded || '').localeCompare(String(a.dateAdded || '')));
}

// ---------- Claude: write 3 posts from their info ----------

function postsSchema(images, logos, colors) {
  const str = { type: 'string' };
  return {
    type: 'object',
    additionalProperties: false,
    required: ['business', 'trade', 'city', 'phone', 'brandColor', 'logo', 'posts'],
    properties: {
      business: str,
      trade: str,
      city: str,
      phone: str,
      brandColor: { type: 'string', enum: ['', ...colors] },
      logo: { type: 'string', enum: ['', ...logos] },
      posts: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'headline', 'sub', 'caption', 'hashtags', 'image'],
          properties: {
            kind: { type: 'string', enum: ['service', 'trust', 'tip'] },
            headline: str,
            sub: str,
            caption: str,
            hashtags: { type: 'array', items: str },
            image: { type: 'string', enum: ['', ...images] },
          },
        },
      },
    },
  };
}

const SYSTEM = `You write social media posts for a local small business, using only their real information.
Return JSON only, matching the schema.

Write exactly 3 posts, one of each kind, in this order:
1. "service": one specific thing they do and who it is for.
2. "trust": why people pick them. Use a real customer review quoted word for word from the material if there is one; otherwise a true fact about how they work.
3. "tip": one useful tip a customer of this kind of business would thank them for.

Rules:
- Use only facts found in the material given. Never invent years in business, license numbers, awards, prices, discounts, addresses, guarantees or reviews.
- headline: goes on the picture. 3 to 7 words, plain and confident. sub: one short line under it, under 12 words.
- caption: 2 to 4 short sentences in their voice, as if the owner wrote it. End with one clear next step (call, message or visit), and include their phone number only if it is in the material.
- hashtags: 3 to 5, without the # sign, mixing the trade and the town.
- image: for each post the photo from the list that best fits it, or "" if none fits. Use a different photo for each post when you can.
- brandColor: the color from the list that looks like their main brand color (not white, black or grey), or "". logo: their logo from the list, or "".
- city: the main town they serve. phone: their business phone as written in the material, or "".
- Write plainly. No em dashes. No emojis. No hype words like "elevate", "unleash", "seamless", "cutting-edge".`;

async function writePosts({ site, basics, model = MODEL }) {
  const images = site ? site.images : [];
  const logos = site ? site.logos : [];
  const colors = site ? (site.colors || []) : [];
  const material = site
    ? [
      `Website: ${site.url}`,
      `Title: ${site.title}`,
      site.description && `Description: ${site.description}`,
      site.siteName && `Site name: ${site.siteName}`,
      site.phones.length && `Phone numbers found: ${site.phones.join(', ')}`,
      `Brand colors found: ${colors.join(', ') || '(none)'}`,
      `Photos available:\n${images.join('\n') || '(none)'}`,
      `Logos available:\n${logos.join('\n') || '(none)'}`,
      ...site.pages.map((p) => `--- Page ${p.url} ---\n${p.text}`),
    ].filter(Boolean).join('\n\n')
    : `They have no website yet. What they told us:\nBusiness: ${basics.business}\nWhat they do: ${basics.trade}\nTown: ${basics.town}\nWrite simple, believable posts for this kind of business from these basics only.`;

  const response = await new Anthropic().beta.messages.create({
    model,
    max_tokens: 2500,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: postsSchema(images, logos, colors) } },
    messages: [{ role: 'user', content: material }],
  });
  if (response.stop_reason === 'refusal') throw new Error('model refused');
  return JSON.parse(response.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
}

// Clean what came back into what we store and show.
function toBrand(out, { site, lead }) {
  const tidy = (v, max) => String(v || '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').trim().slice(0, max);
  const images = site ? site.images : [];
  const logos = site ? site.logos : [];
  const kinds = ['service', 'trust', 'tip'];
  const posts = (out.posts || []).filter((p) => p && p.headline && p.caption).slice(0, 3).map((p, i) => ({
    kind: kinds.includes(p.kind) ? p.kind : kinds[i],
    headline: tidy(p.headline, 70),
    sub: tidy(p.sub, 110),
    caption: tidy(p.caption, 600),
    hashtags: (p.hashtags || []).map((h) => String(h || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 30)).filter(Boolean).slice(0, 5),
    image: images.includes(p.image) ? p.image : '',
  }));
  if (posts.length < 3) throw new Error('fewer than 3 posts came back');
  return {
    business: tidy(out.business, 80) || lead.business || 'Your Business',
    trade: tidy(out.trade, 60),
    city: tidy(out.city, 40),
    phone: tidy(out.phone, 25),
    brandColor: /^#[0-9a-f]{6}$/i.test(out.brandColor || '') ? out.brandColor.toLowerCase() : DEFAULT_BRAND,
    logo: logos.includes(out.logo) ? out.logo : '',
    posts,
  };
}

// ---------- the page that shows the 3 posts ----------

// White or dark text, whichever reads better on the brand color.
function textOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? '#14100c' : '#ffffff';
}

const KIND_LABEL = { service: 'What we do', trust: 'Why us', tip: 'Quick tip' };

function renderPosts(brand, { token }) {
  const e = escHtml;
  const color = /^#[0-9a-f]{6}$/i.test(brand.brandColor || '') ? brand.brandColor : DEFAULT_BRAND;
  const ink = textOn(color);
  const avatar = brand.logo
    ? `<img class="mp-av" src="${e(brand.logo)}" alt="">`
    : `<span class="mp-av mp-av-i">${e(brand.business.charAt(0).toUpperCase())}</span>`;
  const cards = brand.posts.map((p, i) => {
    const art = p.image
      ? `<div class="mp-art mp-photo" style="background-image:linear-gradient(180deg,rgba(0,0,0,.05) 30%,rgba(0,0,0,.78)),url('${e(encodeURI(p.image))}')">`
      : `<div class="mp-art mp-solid">`;
    return `<article class="mp-post">
  <p class="mp-n">Post ${i + 1} of 3</p>
  <div class="mp-card">
    <div class="mp-head">${avatar}<div><b>${e(brand.business)}</b><span>Just now</span></div></div>
    <p class="mp-cap">${e(p.caption)}${p.hashtags.length ? `<span class="mp-tags"> ${p.hashtags.map((h) => '#' + e(h)).join(' ')}</span>` : ''}</p>
    ${art}
      <span class="mp-kind">${e(KIND_LABEL[p.kind] || '')}</span>
      <div class="mp-words"><h2>${e(p.headline)}</h2>${p.sub ? `<p>${e(p.sub)}</p>` : ''}</div>
      <div class="mp-foot"><b>${e(brand.business)}</b>${brand.phone ? `<span>${e(brand.phone)}</span>` : ''}</div>
    </div>
    <div class="mp-acts"><span>Like</span><span>Comment</span><span>Share</span></div>
  </div>
</article>`;
  }).join('\n');

  // "One post, three places": the first post shown small, once per place it goes.
  const first = brand.posts[0];
  const thumb = first.image
    ? `<div class="mp-thumb" style="background-image:linear-gradient(180deg,rgba(0,0,0,.05) 20%,rgba(0,0,0,.78)),url('${e(encodeURI(first.image))}')"><b>${e(first.headline)}</b></div>`
    : `<div class="mp-thumb mp-thumb-solid"><b>${e(first.headline)}</b></div>`;
  const places = [
    ['Facebook', 'On your page, in your followers\' feed.'],
    ['Instagram', 'On your profile and in the feed.'],
    ['Google', 'On your Google listing, next to your hours and reviews.'],
  ].map(([name, where]) => `<div class="mp-place"><span>${name}</span>${thumb}<p>${where}</p></div>`).join('');
  // A sample month: 4 weeks, a post on Monday, Wednesday and Friday.
  const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const month = days.map((d) => `<i class="mp-d">${d}</i>`).join('')
    + Array.from({ length: 28 }, (_, i) => ([0, 2, 4].includes(i % 7) ? '<i class="mp-on">Post</i>' : '<i></i>')).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="robots" content="noindex">
<title>3 free posts for ${e(brand.business)} · Creatively Grow</title>
<link rel="icon" href="/favicon.ico?v=5" sizes="48x48">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Oswald:wght@500;700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<script>
!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '${PIXEL_ID}');
fbq('track', 'PageView');
</script>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f9f8eb;color:#14100c;font-family:Inter,system-ui,sans-serif;padding-bottom:110px}
.mp-top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:16px clamp(16px,3vw,40px);border-bottom:1px solid rgba(20,16,12,.15)}
.mp-top img{height:30px;width:auto}
.mp-top span{font:700 11px/1.5 Oswald,sans-serif;letter-spacing:.18em;text-transform:uppercase;text-align:right}
.mp-top span i{font-style:normal;color:#ef7938}
.mp-intro{max-width:1180px;margin:0 auto;padding:30px clamp(16px,3vw,40px) 6px}
.mp-intro h1{margin:0 0 10px;font:700 clamp(34px,5vw,60px)/.92 Oswald,sans-serif;text-transform:uppercase}
.mp-intro h1 span{color:#ef7938}
.mp-intro p{margin:0;max-width:620px;font-size:16px;line-height:1.5;color:#4e5a4e}
.mp-grid{max-width:1180px;margin:0 auto;padding:22px clamp(16px,3vw,40px) 10px;display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:26px;align-items:start}
.mp-n{margin:0 0 8px;font:700 12px/1 Oswald,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#4e5a4e}
.mp-card{background:#fff;border:2px solid #14100c;box-shadow:7px 7px 0 #14100c;overflow:hidden}
.mp-head{display:flex;align-items:center;gap:10px;padding:12px 12px 8px}
.mp-av{width:40px;height:40px;border-radius:50%;object-fit:contain;background:#fff;border:1px solid rgba(20,16,12,.15);flex:none}
.mp-av-i{display:flex;align-items:center;justify-content:center;background:${color};color:${ink};font:700 18px/1 Oswald,sans-serif;border:0}
.mp-head b{display:block;font-size:14px;line-height:1.2}
.mp-head span{font-size:12px;color:#65676b}
.mp-cap{margin:0;padding:0 12px 12px;font-size:14.5px;line-height:1.45}
.mp-tags{color:#1b6fd0}
.mp-art{position:relative;aspect-ratio:1/1;display:flex;flex-direction:column;justify-content:flex-end;color:#fff;background-size:cover;background-position:center}
.mp-solid{background:${color};color:${ink};background-image:repeating-linear-gradient(-45deg,rgba(255,255,255,.07) 0 14px,transparent 14px 28px)}
.mp-kind{position:absolute;top:14px;left:14px;background:${color};color:${ink};font:700 11px/1 Oswald,sans-serif;letter-spacing:.16em;text-transform:uppercase;padding:7px 10px}
.mp-solid .mp-kind{background:${ink};color:${color}}
.mp-words{padding:0 18px 14px}
.mp-words h2{margin:0;font:700 clamp(26px,3.4vw,36px)/.98 Oswald,sans-serif;text-transform:uppercase;text-wrap:balance}
.mp-words p{margin:8px 0 0;font-size:15px;line-height:1.35;font-weight:500}
.mp-foot{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 18px;background:${color};color:${ink};font-size:13px}
.mp-solid .mp-foot{background:rgba(0,0,0,.18)}
.mp-foot b{font:700 13px/1.2 Oswald,sans-serif;letter-spacing:.06em;text-transform:uppercase}
.mp-acts{display:flex;justify-content:space-around;padding:10px;border-top:1px solid rgba(20,16,12,.12);font-size:13px;font-weight:600;color:#65676b}
.mp-sec{max-width:1180px;margin:44px auto 0;padding:0 clamp(16px,3vw,40px)}
.mp-sec h2{margin:0 0 8px;font:700 clamp(28px,4vw,44px)/.95 Oswald,sans-serif;text-transform:uppercase}
.mp-sec h2 span{color:#ef7938}
.mp-lead{margin:0 0 18px;max-width:620px;font-size:16px;line-height:1.5;color:#4e5a4e}
.mp-places{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;max-width:820px}
.mp-place{background:#fff;border:2px solid #14100c;box-shadow:5px 5px 0 #14100c;padding:10px}
.mp-place span{display:block;font:700 13px/1 Oswald,sans-serif;letter-spacing:.14em;text-transform:uppercase;margin-bottom:8px}
.mp-place p{margin:8px 0 0;font-size:13px;line-height:1.4;color:#4e5a4e}
.mp-thumb{aspect-ratio:1/1;display:flex;align-items:flex-end;padding:10px;background-size:cover;background-position:center;color:#fff}
.mp-thumb-solid{background:${color};color:${ink};background-image:repeating-linear-gradient(-45deg,rgba(255,255,255,.07) 0 10px,transparent 10px 20px)}
.mp-thumb b{font:700 clamp(13px,1.8vw,20px)/1 Oswald,sans-serif;text-transform:uppercase}
.mp-month{display:grid;grid-template-columns:repeat(7,1fr);gap:6px;max-width:620px}
.mp-month i{font-style:normal;aspect-ratio:1/1;border:1px solid rgba(20,16,12,.18);background:#fffdf4;display:flex;align-items:center;justify-content:center;font:700 clamp(9px,1.5vw,12px)/1 Oswald,sans-serif;letter-spacing:.08em;text-transform:uppercase}
.mp-month .mp-d{aspect-ratio:auto;border:0;background:none;padding:2px 0;color:#4e5a4e}
.mp-month .mp-on{background:${color};color:${ink};border:2px solid #14100c}
.mp-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:30px}
.mp-no,.mp-next{margin:8px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px;font-size:16px;line-height:1.45}
.mp-no li::before{content:'✕';display:inline-block;width:26px;font-weight:700;color:#b3401a}
.mp-next{counter-reset:nx}
.mp-next li{counter-increment:nx;display:flex;gap:10px}
.mp-next li::before{content:counter(nx);flex:none;width:26px;height:26px;border-radius:50%;background:#14100c;color:#f9f8eb;font:700 14px/26px Oswald,sans-serif;text-align:center}
@media (max-width:600px){.mp-places{gap:8px}.mp-place{padding:6px;box-shadow:3px 3px 0 #14100c}.mp-place span{font-size:10px;letter-spacing:.08em}.mp-place p{font-size:11px}.mp-thumb{padding:6px}}
.mp-plan{max-width:760px;margin:34px auto 0;padding:0 clamp(16px,3vw,40px)}
.mp-plan ul{list-style:none;margin:0;padding:16px 20px;border:2px solid #14100c;background:#ef7938;box-shadow:6px 6px 0 #14100c;color:#fff;font-size:16px;font-weight:600;line-height:1.45;display:flex;flex-direction:column;gap:6px}
.mp-plan li::before{content:'✓ '}
.mp-plan p{margin:16px 0 0;font-size:14px;color:#4e5a4e}
.mp-plan a{color:#14100c}
.mp-claim{position:fixed;left:0;right:0;bottom:0;z-index:70;display:flex;align-items:center;justify-content:center;gap:16px;flex-wrap:wrap;background:#f9f8eb;border-top:2px solid #14100c;padding:12px 16px;box-shadow:0 -8px 24px rgba(0,0,0,.12)}
.mp-claim p{margin:0;font-size:14px;line-height:1.4;max-width:440px}
.mp-claim small{display:block;font-size:12px;color:#4e5a4e}
.mp-claim button{cursor:pointer;border:0;border-radius:999px;background:#ef7938;color:#14100c;font:700 17px/1 Oswald,Inter,system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;padding:15px 28px;box-shadow:0 8px 24px rgba(239,121,56,.3)}
.mp-claim button[disabled]{opacity:.6;cursor:progress}
@media (max-width:600px){.mp-claim{gap:8px;padding:10px 12px}.mp-claim p{font-size:13px;text-align:center}.mp-claim button{width:100%;padding:14px 20px}body{padding-bottom:140px}}
</style>
</head>
<body>
<div class="mp-top"><img src="/assets/logo.webp" alt="Creatively Grow"><span>Free to look<br><i>$199 a month to keep going</i></span></div>
<div class="mp-intro">
  <h1>3 posts for <span>${e(brand.business)}</span></h1>
  <p>These are yours, free. This is what your page looks like when we post for you 3 times a week.</p>
</div>
<div class="mp-grid">
${cards}
</div>
<section class="mp-sec">
  <h2>One post, <span>three places</span></h2>
  <p class="mp-lead">Every post goes out on all three, so wherever a customer looks you up, you look open.</p>
  <div class="mp-places">${places}</div>
</section>
<section class="mp-sec">
  <h2>Your month <span>with us</span></h2>
  <p class="mp-lead">3 posts a week. About 12 a month. Here is what 4 weeks looks like.</p>
  <div class="mp-month">${month}</div>
</section>
<section class="mp-sec mp-two">
  <div>
    <h2>What you <span>don't</span> do</h2>
    <ul class="mp-no"><li>Write anything</li><li>Design anything</li><li>Remember to post</li></ul>
  </div>
  <div>
    <h2>If you say <span>yes</span></h2>
    <ol class="mp-next">
      <li>Start your first month for $199.</li>
      <li>Connect your Facebook, Instagram and Google once. We text you the link. It takes about 2 minutes.</li>
      <li>Your first posts go out that week.</li>
    </ol>
  </div>
</section>
<div class="mp-plan">
  <ul>
    <li>$199 a month. We post 3 times a week for you.</li>
    <li>Facebook, Instagram and your Google profile.</li>
    <li>Month to month. Cancel anytime.</li>
  </ul>
  <p>Need a website too? <a href="/website-preview">See yours free</a>. Questions? Text (727) 270-8422.</p>
</div>
<div class="mp-claim" id="mpClaim">
  <p><b>Like them?</b> We keep them coming, 3 posts a week.<small>$199 a month. Cancel anytime.</small></p>
  <button type="button" id="mpGo">Keep them coming &nbsp;&rarr;</button>
</div>
<script>
(function () {
  var btn = document.getElementById('mpGo');
  btn.addEventListener('click', function () {
    btn.disabled = true;
    try { if (window.fbq) fbq('track', 'InitiateCheckout', { value: 199, currency: 'USD' }); } catch (e) {}
    fetch('/api/content-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'claim', token: ${JSON.stringify(token)} })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d && d.checkout) { location.href = d.checkout; return; }
      if (!d || !d.ok) throw d;
      document.getElementById('mpClaim').innerHTML = '<p><b>Got it.</b> We will text you in a few minutes to get you started.<small>Or text us now: (727) 270-8422</small></p>';
    }).catch(function () {
      btn.disabled = false;
      btn.textContent = 'Try again';
    });
  });
})();
</script>
</body>
</html>`;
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
    console.warn('content-preview dropped as spam', { tooFast, trapFilled, dottedGmail });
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
  if (!existing || !existing.source) payload.source = 'content-preview';
  const upResp = await ghlPost('/contacts/upsert', payload);
  if (!upResp.ok) {
    console.error('GHL upsert failed', upResp.status, await upResp.text());
    return res.status(502).json({ error: 'could not save' });
  }
  const contactId = (((await upResp.json()) || {}).contact || {}).id;
  if (!contactId) return res.status(502).json({ error: 'could not save' });
  await sendSafely('tag add', ghlPost(`/contacts/${contactId}/tags`, { tags: ['content-preview'] }));

  // Two builds per person; after that, show them their latest one.
  const earlier = await postNotes(contactId);
  if (earlier.length >= MAX_BUILDS) {
    return res.status(200).json({ ok: true, url: `/my-posts?t=${contactId}_${earlier[0].id}`, limited: true });
  }

  const site = clean.website ? await readSite(clean.website) : null;
  if (!site && !hasBasics) return res.status(200).json({ ok: true, needBasics: true });

  let brand;
  try {
    const out = await writePosts({ site, basics: { business: clean.business, trade: clean.trade, town: clean.town } });
    brand = toBrand(out, { site, lead: clean });
  } catch (err) {
    console.error('posts build failed', err);
    await sendSafely('build-failed note', ghlPost(`/contacts/${contactId}/notes`, {
      body: `Free posts build FAILED (${String(err.message || err).slice(0, 200)}). Website: ${clean.website || 'none'}`,
    }));
    return res.status(502).json({ error: 'could not build' });
  }

  const data = {
    brand,
    lead: { contact_name: clean.contact_name, phone: clean.phone, email: clean.email || '', website: site ? site.url : (clean.website || '') },
    createdAt: new Date().toISOString(),
  };
  const noteResp = await ghlPost(`/contacts/${contactId}/notes`, { body: `${MARKER}\n${JSON.stringify(data)}` });
  if (!noteResp.ok) {
    console.error('posts note failed', noteResp.status, await noteResp.text());
    return res.status(502).json({ error: 'could not save' });
  }
  const noteId = (((await noteResp.json()) || {}).note || {}).id;
  if (!noteId) return res.status(502).json({ error: 'could not save' });
  const path = `/my-posts?t=${contactId}_${noteId}`;
  const link = `${publicBaseUrl(req)}${path}`;

  await sendSafely('posts SMS', ghlPost('/conversations/messages', {
    type: 'SMS',
    contactId,
    message: `Hi ${firstName}, here are the 3 free posts we made for ${brand.business}: ${link} Want us to post 3 times a week for you? It's $199 a month, cancel anytime. Questions? Just reply here.`,
  }));
  if (clean.email) {
    await sendSafely('posts Email', ghlPost('/conversations/messages', {
      type: 'Email',
      contactId,
      emailFrom: 'Creatively Grow <letstalk@creativelygrow.com>',
      subject: `Your 3 free posts for ${brand.business}`,
      html: `<p>Hi ${escHtml(firstName)},</p><p>Here are the 3 free posts we made for <strong>${escHtml(brand.business)}</strong>:</p><p><a href="${escHtml(link)}">${escHtml(link)}</a></p><p>They are yours to use. Want us to post 3 times a week for you? It's $199 a month, cancel anytime.</p><p>Questions? Just reply to this email or text (727) 270-8422.</p><p>Devon<br>Creatively Grow</p>`,
    }));
  }
  const notifyId = process.env.GHL_NOTIFY_CONTACT_ID;
  if (notifyId) {
    await sendSafely('Devon alert', ghlPost('/conversations/messages', {
      type: 'SMS',
      contactId: notifyId,
      message: `Free posts built: ${brand.business}. ${clean.contact_name}, ${clean.phone}. ${link}`,
    }));
  }
  return res.status(200).json({ ok: true, url: path });
}

async function handleClaim(req, res, body) {
  const found = await loadPosts(body.token);
  if (!found) return res.status(404).json({ error: 'posts not found' });
  const { contactId, data } = found;
  const link = `${publicBaseUrl(req)}/my-posts?t=${found.contactId}_${found.noteId}`;
  await sendSafely('tag add', ghlPost(`/contacts/${contactId}/tags`, { tags: ['content-picked'] }));
  await sendSafely('claim note', ghlPost(`/contacts/${contactId}/notes`, {
    body: `$199/month content: clicked "Keep them coming" on their free posts${CHECKOUT_URL ? ', sent to checkout' : ' (no checkout link set, needs a text from Devon)'}\nBusiness: ${data.brand.business}\nPosts: ${link}`,
  }));
  const notifyId = process.env.GHL_NOTIFY_CONTACT_ID;
  if (notifyId) {
    await sendSafely('Devon alert', ghlPost('/conversations/messages', {
      type: 'SMS',
      contactId: notifyId,
      message: `$199 content: ${data.brand.business} clicked Keep them coming${CHECKOUT_URL ? ', sent to checkout' : '. TEXT THEM to get started'}. ${data.lead.contact_name}, ${data.lead.phone}. ${link}`,
    }));
  }
  return res.status(200).json({ ok: true, checkout: CHECKOUT_URL });
}

async function handleView(req, res) {
  const token = String((req.query || {}).t || '');
  const found = await loadPosts(token);
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (!found) {
    return res.status(404).send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Posts not found</title><body style="font-family:system-ui;padding:40px;text-align:center"><h1>We couldn't find those posts.</h1><p><a href="/content-preview">Make new ones</a></p></body>`);
  }
  res.setHeader('Cache-Control', 'private, max-age=60');
  return res.status(200).send(renderPosts(found.data.brand, { token }));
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
    console.error('content-preview error', err);
    return res.status(500).json({ error: 'server error' });
  }
};

// Exposed for local testing only.
module.exports._test = { writePosts, toBrand, renderPosts, postsSchema, SYSTEM };
