// Read-only GoHighLevel client for the portal.
// Only GET requests and the one POST search endpoint are allowed out of here,
// so nothing in the portal can text, email or bill anyone yet.
const BASE = 'https://services.leadconnectorhq.com';
// The portal can have its own token, so it never depends on the website forms' one.
const PIT = process.env.PORTAL_GHL_PIT || process.env.GHL_PIT;
const LOC = process.env.PORTAL_GHL_LOCATION_ID || process.env.GHL_LOCATION_ID;
const TTL = 60 * 1000;
const cache = new Map();

class GhlError extends Error {}

async function request(method, path, { params, body, version = '2021-07-28' } = {}) {
  if (method !== 'GET' && !(method === 'POST' && path === '/contacts/search')) {
    throw new Error(`Blocked: the portal is read-only (${method} ${path})`);
  }
  if (!PIT || !LOC) throw new GhlError('The GoHighLevel token or location is not set.');

  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  }
  const key = url.href + (body ? JSON.stringify(body) : '');
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;

  // The promise is cached, so parallel callers share one request.
  const value = send(method, url, body, version);
  cache.set(key, { until: Date.now() + TTL, value });
  value.catch(() => cache.delete(key));
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return value;
}

async function send(method, url, body, version) {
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
      // A dropped connection is worth one more try; a timeout has waited enough.
      if (attempt === 0 && e.name !== 'TimeoutError') continue;
      throw new GhlError('GoHighLevel did not respond.');
    }
    if (res.ok) return res.json();
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      continue;
    }
    console.error('GHL', res.status, url.pathname, (await res.text()).slice(0, 300));
    if (res.status === 401 || res.status === 403) {
      throw new GhlError('GoHighLevel refused the request. The token may be missing a permission.');
    }
    throw new GhlError(`GoHighLevel returned an error (${res.status}).`);
  }
}

const get = (path, params, version) => request('GET', path, { params, version });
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

const live = (rows) => rows.filter((r) => r.liveMode !== false);

module.exports = {
  GhlError,
  clear: () => cache.clear(),
  location: async () => (await get(`/locations/${LOC}`)).location,

  invoices: async () => live(await all('/invoices/', 'invoices')),
  invoice: (id) => get(`/invoices/${id}`, alt),
  estimates: async () => live(await all('/invoices/estimate/list', 'estimates')),
  transactions: async () => live(await all('/payments/transactions', 'data')),
  subscriptions: async () => live(await all('/payments/subscriptions', 'data')),

  searchContacts: (body) => request('POST', '/contacts/search', { body: { locationId: LOC, ...body } }),
  contact: async (id) => (await get(`/contacts/${id}`)).contact,
  contactAppointments: async (id) => (await get(`/contacts/${id}/appointments`)).events || [],

  opportunities: async () => (await get('/opportunities/search', { location_id: LOC, limit: 100 })).opportunities || [],
  pipelines: async () => (await get('/opportunities/pipelines', { locationId: LOC })).pipelines || [],

  calendars: async () => (await get('/calendars/', { locationId: LOC })).calendars || [],
  events: async (calendarId, startTime, endTime) =>
    (await get('/calendars/events', { locationId: LOC, calendarId, startTime, endTime })).events || [],

  conversations: (params) => get('/conversations/search', { locationId: LOC, ...params }),
  conversation: (id) => get(`/conversations/${id}`, {}, '2021-04-15'),
  messages: async (id, limit) =>
    (await get(`/conversations/${id}/messages`, { limit }, '2021-04-15')).messages?.messages || [],

  calls: async (since) => {
    const out = [];
    let cursor;
    for (let i = 0; i < 10; i++) {
      const page = await get('/conversations/messages/export',
        { locationId: LOC, channel: 'Call', limit: 100, startDate: since, cursor }, '2021-04-15');
      out.push(...(page.messages || []));
      cursor = page.nextCursor;
      if (!cursor || (page.messages || []).length < 100) break;
    }
    return out;
  },
};
