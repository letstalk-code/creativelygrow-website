// Reads a small business website for the "see your new website" preview: page text, phone numbers,
// a few photo and logo candidates, and up to two inner pages (about / services).
// Only public http(s) pages; never localhost, IP addresses or internal hostnames.

const MAX_BYTES = 1500000;
const PAGE_TEXT = 9000;

function safeUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
  let url;
  try { url = new URL(value); } catch (e) { return null; }
  const host = url.hostname.toLowerCase();
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  if (!host.includes('.') || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')
    || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) return null;
  url.hash = '';
  return url;
}

async function fetchPage(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SitePreviewBot/1.0)', Accept: 'text/html,*/*;q=0.8' },
    });
    if (!resp.ok || !/text\/html/i.test(resp.headers.get('content-type') || '')) return null;
    const final = safeUrl(resp.url);
    if (!final) return null;
    const html = (await resp.text()).slice(0, MAX_BYTES);
    return { url: final, html };
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&#x27;|&rsquo;/g, "'")
  .replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#\d+;/g, ' ');

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decode(m[2] || m[3] || m[4] || '') : '';
};

function abs(base, href) {
  if (!String(href || '').trim()) return '';
  try {
    const u = new URL(href, base);
    return ['http:', 'https:'].includes(u.protocol) ? u.href : '';
  } catch (e) { return ''; }
}

function textOf(html) {
  return decode(html
    .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h[1-6]|section|br|tr|header|footer)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

function parse(page) {
  const { html, url } = page;
  const head = (re) => { const m = html.match(re); return m ? decode(m[1]).trim() : ''; };
  const meta = (prop) => {
    const tag = (html.match(new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${prop}["'][^>]*>`, 'i')) || [])[0];
    return tag ? attr(tag, 'content') : '';
  };
  const images = [];
  const logos = [];
  // Logos may be SVG; photos must be real photos. The og:image (share picture) goes first.
  const sort = (src, hint) => {
    if (!src) return;
    hint = hint.toLowerCase();
    if (/logo/.test(hint)) logos.push(src);
    else if (!/\.(svg|gif)(\?|$)/i.test(src)
      && !/(icon|sprite|pixel|badge|avatar|spinner|placeholder|facebook|google|yelp|bbb|star)/.test(hint)) images.push(src);
  };
  const og = abs(url, meta('og:image'));
  sort(og, og);
  for (const tag of html.match(/<img\b[^>]*>/gi) || []) {
    const src = abs(url, attr(tag, 'src') || attr(tag, 'data-src') || (attr(tag, 'srcset').split(/\s+/)[0] || ''));
    if (!/^data:/i.test(src)) sort(src, tag + ' ' + src);
  }
  const phones = [];
  for (const m of html.matchAll(/href\s*=\s*["']tel:([^"']+)["']/gi)) phones.push(decode(m[1]));
  for (const m of textOf(html).matchAll(/\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g)) phones.push(m[0]);
  const inner = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>/gi)) {
    const href = abs(url, m[1]);
    if (href && new URL(href).host === url.host && /about|service|what-we-do|our-work/i.test(href)) inner.push(href.replace(/\/$/, ''));
  }
  return {
    title: head(/<title[^>]*>([\s\S]*?)<\/title>/i),
    description: meta('description') || meta('og:description'),
    siteName: meta('og:site_name'),
    text: textOf(html).slice(0, PAGE_TEXT),
    images,
    logos,
    phones,
    inner,
  };
}

// Their brand colors: the theme-color tag plus the most used non-grey hex colors in their CSS.
function hexColors(css) {
  const counts = {};
  for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    let h = m[1].toLowerCase();
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    if (Math.max(r, g, b) - Math.min(r, g, b) < 28) continue; // greys, black, white
    counts['#' + h] = (counts['#' + h] || 0) + 1;
  }
  return counts;
}

async function brandColors(home) {
  const html = home.html;
  const counts = hexColors((html.match(/<style[\s\S]*?<\/style>/gi) || []).join(' ') + ' '
    + (html.match(/style\s*=\s*"[^"]*"/gi) || []).join(' '));
  const sheets = [...html.matchAll(/<link\b[^>]*rel\s*=\s*["']?stylesheet[^>]*>/gi)]
    .map((m) => abs(home.url, attr(m[0], 'href')))
    .filter((u) => u && new URL(u).host === home.url.host)
    .slice(0, 2);
  for (const u of sheets) {
    const css = await fetchText(u, 5000);
    for (const [k, n] of Object.entries(hexColors(css))) counts[k] = (counts[k] || 0) + n;
  }
  const theme = (html.match(/<meta[^>]+name\s*=\s*["']theme-color["'][^>]*>/i) || [])[0];
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const themeColor = theme && /^#[0-9a-f]{6}$/i.test(attr(theme, 'content')) ? attr(theme, 'content').toLowerCase() : '';
  return [...new Set([themeColor, ...top].filter(Boolean))].slice(0, 8);
}

async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    if (!safeUrl(url)) return '';
    const resp = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SitePreviewBot/1.0)' } });
    return resp.ok ? (await resp.text()).slice(0, 400000) : '';
  } catch (e) {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

// Returns null when the site can't be read, so the caller can ask for the basics instead.
async function readSite(raw) {
  const start = safeUrl(raw);
  if (!start) return null;
  const home = await fetchPage(start.href, 9000);
  if (!home) return null;
  const first = parse(home);
  if (first.text.length < 80) return null;
  const extraUrls = [...new Set(first.inner)].filter((u) => u !== home.url.href.replace(/\/$/, '')).slice(0, 2);
  const [extrasRaw, colors] = await Promise.all([
    Promise.all(extraUrls.map((u) => fetchPage(u, 6000))),
    brandColors(home),
  ]);
  const extras = extrasRaw.filter(Boolean).map(parse);
  const all = [first, ...extras];
  const uniq = (list) => [...new Set(list)];
  return {
    url: home.url.href,
    title: first.title,
    description: first.description,
    siteName: first.siteName,
    pages: all.map((p, i) => ({ url: i === 0 ? home.url.href : extraUrls[i - 1], text: p.text })),
    images: uniq(all.flatMap((p) => p.images)).slice(0, 12),
    logos: uniq(all.flatMap((p) => p.logos)).slice(0, 3),
    phones: uniq(all.flatMap((p) => p.phones)).slice(0, 4),
    colors,
  };
}

module.exports = { readSite, safeUrl };
