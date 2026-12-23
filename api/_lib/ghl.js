// GoHighLevel client for the portal. Reads go through request(). Writes go
// through write(), which only lets these exact endpoints out of the building.
const BASE = 'https://services.leadconnectorhq.com';
// The portal can have its own token, so it never depends on the website forms' one.
const PIT = process.env.PORTAL_GHL_PIT || process.env.GHL_PIT || process.env.GHL_API_KEY;
const LOC = process.env.PORTAL_GHL_LOCATION_ID || process.env.GHL_LOCATION_ID;
const TTL = 60 * 1000;
const CALL = 1; // GHL's number for a phone call in messageTypes
const cache = new Map();
const WRITES = [
  /^\/conversations\/messages$/, /^\/calendars\/events\/appointments$/,
  /^\/invoices\/$/, /^\/invoices\/[0-9a-f]{24}\/send$/,
  /^\/invoices\/estimate$/, /^\/invoices\/estimate\/[0-9a-f]{24}\/send$/,
];

class GhlError extends Error {}

async function request(method, path, { params, body, version = '2021-07-28', fresh } = {}) {
  if (method !== 'GET' && !(method === 'POST' && path === '/contacts/search')) {
    throw new Error(`Blocked: not a read (${method} ${path})`);
  }
  if (!PIT || !LOC) throw new GhlError('The GoHighLevel token or location is not set.');

  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  }
  const key = url.href + (body ? JSON.stringify(body) : '');
  const hit = cache.get(key);
  if (!fresh && hit && hit.until > Date.now()) return hit.value;

  // The promise is cached, so parallel callers share one request.
  const value = send(method, url, body, version, true);
  cache.set(key, { until: Date.now() + TTL, value });
  value.catch(() => cache.delete(key));
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return value;
}

async function write(method, path, body, version = '2021-07-28') {
  if (method !== 'POST' || !WRITES.some((r) => r.test(path))) throw new Error(`Blocked write: ${method} ${path}`);
  if (!PIT || !LOC) throw new GhlError('The GoHighLevel token or location is not set.');
  return send(method, new URL(BASE + path), body, version, false);
}

async function send(method, url, body, version, isRead) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${PIT}`,
          Version: version,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
    } catch (e) {
      // A dropped read is worth two more tries. A write may have gone through, so
      // it is never repeated on its own.
      console.error('GHL dropped', url.pathname, e.name, (e.cause && (e.cause.code || e.cause.message)) || e.message);
      if (!isRead) throw new GhlError('GoHighLevel did not answer, so this may or may not have gone through. Check there before trying again.');
      if (attempt < 2 && e.name !== 'TimeoutError') {
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
      throw new GhlError('GoHighLevel did not respond.');
    }
    if (res.ok) return res.json();
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      continue;
    }
    const why = (await res.text()).slice(0, 300);
    console.error('GHL', res.status, url.pathname, why);
    if (res.status === 401 || res.status === 403) {
      throw new GhlError('GoHighLevel refused the request. The token may be missing a permission.');
    }
    throw new GhlError(`GoHighLevel returned an error (${res.status}).`);
  }
}

const get = (path, params, version, fresh) => request('GET', path, { params, version, fresh });
const alt = { altId: LOC, altType: 'location' };

// Offset-paged lists. These are small for one business; the cap is a guard.
async function all(path, field, cap = 2000) {
  const out = [];
  for (let offset = 0; offset < cap; offset += 100) {
    const page = (await get(path, { ...alt, limit: 100, offset }))[field] || [];
    out.push(...page);
    if (page.length < 100) break;
  }
  return out;
}

// Payments a site takes outside GoHighLevel. A site can set this to a function
// returning rows shaped like GHL transactions, with amounts in dollars.
let otherPayments = null;

const live = (rows) => rows.filter((r) => r.liveMode !== false);

module.exports = {
  GhlError,
  write,
  clear: () => cache.clear(),
  location: async () => (await get(`/locations/${LOC}`)).location,

  invoices: async () => live(await all('/invoices/', 'invoices')),
  invoice: (id) => get(`/invoices/${id}`, alt),
  estimates: async () => live(await all('/invoices/estimate/list', 'estimates')),
  addPayments: (fn) => { otherPayments = fn; },
  transactions: async () => {
    const [ours, others] = await Promise.all([all('/payments/transactions', 'data'), otherPayments ? otherPayments() : []]);
    return live([...ours, ...others]);
  },
  subscriptions: async () => live(await all('/payments/subscriptions', 'data')),

  searchContacts: (body) => request('POST', '/contacts/search', { body: { locationId: LOC, ...body } }),
  contact: async (id, fresh) => (await get(`/contacts/${id}`, {}, undefined, fresh)).contact,
  users: async () => (await get('/users/', { locationId: LOC })).users || [],
  contactAppointments: async (id) => (await get(`/contacts/${id}/appointments`)).events || [],

  opportunities: async () => (await get('/opportunities/search', { location_id: LOC, limit: 100 })).opportunities || [],
  pipelines: async () => (await get('/opportunities/pipelines', { locationId: LOC })).pipelines || [],

  calendars: async () => (await get('/calendars/', { locationId: LOC })).calendars || [],
  freeSlots: async (id, startDate, endDate, timezone, fresh) =>
    Object.values(await get(`/calendars/${id}/free-slots`, { startDate, endDate, timezone }, undefined, fresh))
      .flatMap((d) => (d && d.slots) || []),
  events: async (calendarId, startTime, endTime) =>
    (await get('/calendars/events', { locationId: LOC, calendarId, startTime, endTime })).events || [],

  conversations: (params) => get('/conversations/search', { locationId: LOC, ...params }),
  conversation: (id) => get(`/conversations/${id}`, {}, '2021-04-15'),
  messages: async (id, limit) =>
    (await get(`/conversations/${id}/messages`, { limit }, '2021-04-15')).messages?.messages || [],

  // Calls since a date, read from the conversations that hold them. GHL has a
  // call export, but under load it refuses or, worse, answers with an empty
  // list, so it cannot be trusted to say "no missed calls".
  calls: async (since) => {
    const from = Date.parse(since);
    const threads = [];
    let before;
    for (let i = 0; i < 6; i++) {
      const page = (await get('/conversations/search', { locationId: LOC, limit: 100, sortBy: 'last_message_date', sort: 'desc', startAfterDate: before })).conversations || [];
      const recent = page.filter((c) => c.lastMessageDate >= from);
      threads.push(...recent.filter((c) => (c.messageTypes || []).includes(CALL) || c.lastMessageType === 'TYPE_CALL'));
      if (page.length < 100 || recent.length < page.length) break;
      before = page[page.length - 1].lastMessageDate;
    }
    const read = async (id) => {
      const out = [];
      let last;
      for (let i = 0; i < 5; i++) {
        const { messages: m } = await get(`/conversations/${id}/messages`, { limit: 100, lastMessageId: last }, '2021-04-15');
        const rows = (m && m.messages) || [];
        out.push(...rows);
        if (!m || !m.nextPage || !rows.length || Date.parse(rows[rows.length - 1].dateAdded) < from) break;
        last = m.lastMessageId;
      }
      return out.filter((x) => x.messageType === 'TYPE_CALL' && Date.parse(x.dateAdded) >= from);
    };
    const found = [];
    for (let i = 0; i < threads.length; i += 6) found.push(...(await Promise.all(threads.slice(i, i + 6).map((c) => read(c.id)))).flat());
    return found;
  },
};
