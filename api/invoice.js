// Studio invoices.
//   GET  /i?n=<number>&k=<key>      the client's invoice page (see vercel.json)
//   GET  /api/invoice?action=list   Studio only
//   POST /api/invoice?action=save | paid | delete   Studio only
//
// Each invoice is one JSON file in a private Supabase Storage bucket, named by
// its number. Storage refuses a second file with the same name, which is what
// stops two invoices from ever sharing a number.
const crypto = require('crypto');
const { PROVIDERS, parse, detect } = require('../invoice-provider.js');
const { invoicePage, missingPage } = require('./_lib/invoice-page.js');

const SB_URL = process.env.CG_SUPABASE_URL;
const SB_KEY = process.env.CG_SUPABASE_SERVICE_KEY;
const PASSWORD = process.env.STUDIO_PASSWORD;
const BUCKET = 'invoices';
const LAST_MANUAL = 1002; // CG-1001 and CG-1002 were made by hand

class InputError extends Error {}
const need = (ok, msg) => { if (!ok) throw new InputError(msg); };

function same(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y);
}

function store(path, opts = {}) {
  return fetch(`${SB_URL}/storage/v1/${path}`, {
    cache: 'no-store',
    ...opts,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

// Storage reports some 404/409s as HTTP 400 with the real code in the body.
async function failure(r) {
  const b = await r.json().catch(() => ({}));
  return { code: Number(b.statusCode) || r.status, text: b.message || b.error || `status ${r.status}` };
}

async function read(number) {
  // Storage's CDN keeps serving the old copy after an edit; a one-off query skips it.
  const r = await store(`object/authenticated/${BUCKET}/${number}.json?fresh=${crypto.randomUUID()}`);
  if (r.ok) return r.json();
  const f = await failure(r);
  if (f.code === 404) return null;
  throw new Error(`invoice read failed: ${f.text}`);
}

/** True when saved, false when that number is already taken. */
async function write(inv, replace) {
  const r = await store(`object/${BUCKET}/${inv.number}.json`, {
    method: 'POST', body: JSON.stringify(inv), headers: { 'x-upsert': String(replace), 'cache-control': 'no-store' },
  });
  if (r.ok) return true;
  const f = await failure(r);
  if (f.code === 409 && !replace) return false;
  throw new Error(`invoice save failed: ${f.text}`);
}

async function numbers() {
  const all = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await store(`object/list/${BUCKET}`, { method: 'POST', body: JSON.stringify({ prefix: '', limit: 1000, offset }) });
    if (!r.ok) throw new Error(`invoice list failed: ${(await failure(r)).text}`);
    const page = await r.json();
    all.push(...page);
    if (page.length < 1000) break;
  }
  return all.map((f) => /^(\d+)\.json$/.exec(f.name)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => b - a);
}

const text = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

function clean(b) {
  const client = text(b.client, 80);
  need(client, 'Add the client name.');
  const date = text(b.date, 10);
  const day = new Date(`${date}T12:00:00Z`);
  need(/^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(day) && day.toISOString().slice(0, 10) === date, 'Pick an invoice date.');

  need(Array.isArray(b.items) && b.items.length && b.items.length <= 20, 'Add between 1 and 20 lines of work.');
  const items = b.items.map((i, n) => {
    const title = text(i && i.title, 100);
    need(title, `Line ${n + 1} needs a description.`);
    const raw = text(i.amount, 20).replace(/[$,\s]/g, '');
    need(/^\d{1,7}(\.\d{1,2})?$/.test(raw) && Number(raw) > 0, `Line ${n + 1} needs an amount, like 250 or 250.00.`);
    return { title, detail: text(i.detail, 200), cents: Math.round(Number(raw) * 100) };
  });

  const link = text(b.payLink, 1000);
  const url = link ? parse(link) : null;
  need(!link || url, 'The payment link has to start with https://');
  // Blank means "work it out from the link".
  const provider = Object.prototype.hasOwnProperty.call(PROVIDERS, b.provider || '') ? b.provider : detect(link);
  return {
    client, company: text(b.company, 80), email: text(b.email, 120), service: text(b.service, 32),
    date, items, note: text(b.note, 600), payLink: url ? url.href : '', provider,
    providerManual: Boolean(b.provider) && b.provider === provider,
  };
}

const forStudio = (v) => ({ ...v, total: v.items.reduce((s, i) => s + i.cents, 0), path: `/i?n=${v.number}&k=${v.key}` });

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = req.query || {};
  const action = String(q.action || '');
  try {
    if (!action) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Referrer-Policy', 'no-referrer');
      const inv = /^\d{4,7}$/.test(String(q.n || '')) ? await read(q.n) : null;
      if (!inv || !same(q.k, inv.key)) return res.status(404).send(missingPage());
      return res.status(200).send(invoicePage(inv));
    }

    if (!PASSWORD || !same(req.headers['x-studio-key'], PASSWORD)) return res.status(401).json({ error: 'unauthorized' });

    if (action === 'list') {
      const found = await Promise.all((await numbers()).map(read));
      return res.status(200).json({ invoices: found.filter(Boolean).map(forStudio) });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
    const b = req.body || {};

    if (action === 'save' && !b.number) {
      const data = clean(b);
      const base = { ...data, key: crypto.randomBytes(12).toString('base64url'), paid: false, createdAt: new Date().toISOString() };
      let number = Math.max(LAST_MANUAL, (await numbers())[0] || 0) + 1;
      for (let tries = 0; tries < 5; tries++, number++) {
        const inv = { number, ...base };
        if (await write(inv, false)) return res.status(200).json({ invoice: forStudio(inv) });
      }
      throw new Error('no free invoice number');
    }

    need(/^\d{4,7}$/.test(String(b.number || '')), 'Which invoice?');
    const inv = await read(b.number);
    if (!inv) return res.status(404).json({ error: 'That invoice no longer exists.' });

    if (action === 'save' || action === 'paid') {
      const next = action === 'save' ? { ...inv, ...clean(b) } : { ...inv, paid: b.paid === true };
      await write(next, true);
      return res.status(200).json({ invoice: forStudio(next) });
    }
    if (action === 'delete') {
      const r = await store(`object/${BUCKET}/${inv.number}.json`, { method: 'DELETE', headers: { 'Content-Type': 'text/plain' } });
      if (!r.ok) throw new Error(`invoice delete failed: ${(await failure(r)).text}`);
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'unknown action' });
  } catch (err) {
    if (err instanceof InputError) return res.status(400).json({ error: err.message });
    console.error('invoice api error', err);
    if (!action) return res.status(500).send('This invoice could not load. Please try again in a minute.');
    return res.status(500).json({ error: 'Something went wrong. Check the list before trying again.' });
  }
};
