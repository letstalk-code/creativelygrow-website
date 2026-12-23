// Creatively Grow portal API: a branded window onto GoHighLevel.
// Everything except login needs the signed session cookie.
const crypto = require('crypto');
const ghl = require('./_lib/ghl');
const data = require('./_lib/portal-data');
const actions = require('./_lib/portal-actions');
const voice = require('./_lib/portal-voice');

const PASSWORD = process.env.PORTAL_PASSWORD || process.env.STUDIO_PASSWORD; // Studio's password unless the portal has its own
const SECRET = process.env.PORTAL_SESSION_SECRET;
const COOKIE = 'cg_portal';
const SESSION_HOURS = 24;

const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

// The password is part of the signature, so changing it signs everyone out.
const sign = (exp) => crypto.createHmac('sha256', SECRET).update(`${exp}.${PASSWORD}`).digest('hex');

function setCookie(res, value, maxAge) {
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/api/portal; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`);
}

function authed(req) {
  const m = new RegExp(`(?:^|; )${COOKIE}=(\\d+)\\.([0-9a-f]{64})(?:;|$)`).exec(req.headers.cookie || '');
  return Boolean(m) && Number(m[1]) > Date.now() && same(m[2], sign(m[1]));
}

// Failed logins per address. Kept in memory, so it slows guessing rather than
// stopping it outright; the long password is the real protection.
const fails = new Map();
const WINDOW = 15 * 60 * 1000;
const MAX_FAILS = 8;

async function login(req, res) {
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0];
  const rec = fails.get(ip);
  const recent = rec && Date.now() - rec.at < WINDOW ? rec.n : 0;
  if (recent >= MAX_FAILS) return res.status(429).json({ error: 'Too many tries. Wait 15 minutes, then try again.' });

  if (!same((req.body && req.body.password) || '', PASSWORD)) {
    if (fails.size > 5000) fails.clear();
    fails.set(ip, { n: recent + 1, at: Date.now() });
    await new Promise((r) => setTimeout(r, 700));
    return res.status(401).json({ error: 'That password is not right.' });
  }
  fails.delete(ip);
  const exp = Date.now() + SESSION_HOURS * 36e5;
  setCookie(res, `${exp}.${sign(exp)}`, SESSION_HOURS * 3600);
  return res.status(200).json({ ok: true });
}

const text = (v, max) => String(v || '').slice(0, max);
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');

const handler = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!PASSWORD || !SECRET) return res.status(500).json({ error: 'The portal password is not set up yet.' });

  const q = req.query || {};
  const action = text(q.action, 20);

  try {
    if (action === 'login' && req.method === 'POST') return await login(req, res);
    if (!authed(req) && !(handler.trust && handler.trust(req))) return res.status(401).json({ error: 'Sign in to continue.' });
    if (action === 'logout' && req.method === 'POST') {
      setCookie(res, '', 0);
      if (handler.signOut) handler.signOut(res);
      return res.status(200).json({ ok: true });
    }
    if (['do', 'voice-start'].includes(action) && req.method === 'POST') {
      // Only this site's own page may ask for a change or start a paid session.
      const from = req.headers.origin && new URL(req.headers.origin).host;
      if (from !== req.headers.host || !/^application\/json/.test(req.headers['content-type'] || '')) {
        return res.status(403).json({ error: 'That request did not come from this page.' });
      }
      if (action === 'voice-start') return res.status(200).json(await voice.session());
      const b = req.body || {};
      return res.status(200).json(await actions.run(text(b.name, 20), b.input, b.key));
    }
    if (req.method !== 'GET') return res.status(405).json({ error: 'Not allowed.' });
    if (action === 'calendars') return res.status(200).json(await actions.calendars());

    if (q.fresh === '1') ghl.clear();

    if (action === 'me') {
      const loc = await ghl.location();
      return res.status(200).json({ account: loc.name, timezone: loc.timezone, voice: voice.ready() });
    }

    if (action === 'voice') {
      return res.status(200).json(await voice.ask(text(q.tool, 20), {
        name: text(q.name, 80), contact_id: text(q.contact_id, 64), date: date(q.date),
        calendar: text(q.calendar, 80), calendarId: text(q.calendarId, 64),
      }));
    }

    const tab = text(q.tab, 20);
    if (!data.TABS.includes(tab)) return res.status(400).json({ error: 'Unknown section.' });

    if (action === 'kpis') return res.status(200).json(await data.kpis(tab, await data.zone(), q.quick === '1'));

    if (action === 'list') {
      return res.status(200).json(await data.list(tab, {
        status: text(q.status, 20), statuses: text(q.statuses, 200).split(',').filter(Boolean),
        q: text(q.q, 80).trim(), customer: text(q.customer, 64),
        from: date(q.from), to: date(q.to), cursor: text(q.cursor, 20),
      }, await data.zone()));
    }

    if (action === 'detail') {
      const id = text(q.id, 64);
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return res.status(400).json({ error: 'Unknown record.' });
      const d = await data.detail(tab, id);
      return d ? res.status(200).json(d) : res.status(404).json({ error: 'That record is no longer in GoHighLevel.' });
    }

    return res.status(400).json({ error: 'Unknown request.' });
  } catch (e) {
    if (e instanceof voice.VoiceError) return res.status(voice.ready() ? 502 : 503).json({ error: e.message });
    if (e instanceof actions.ActionError) return res.status(400).json({ error: e.message });
    if (e instanceof ghl.GhlError) return res.status(502).json({ error: e.message });
    console.error('portal', e);
    return res.status(500).json({ error: 'Something went wrong loading this.' });
  }
};

// A site with its own admin sign-in can set these two:
//   trust(req)   true when that sign-in is valid, so no second password is asked
//   signOut(res) clears it, so signing out here signs out there
handler.trust = null;
handler.signOut = null;

module.exports = handler;
