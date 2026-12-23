// Turns GoHighLevel records into the small, safe shapes the portal shows.
// Every field is picked by hand: raw payment records carry Stripe internals
// (client secrets, IP addresses) that must never reach the browser.
const ghl = require('./ghl');

const DAY = 864e5;
const PAGE = 40;

// Tags put on bulk-imported outreach lists. Those people never contacted the
// business, so they only count as leads once they reply.
const LIST_TAGS = (process.env.PORTAL_LIST_TAGS || 'chatgpt-hook,leadlist2026,cold-outreach').split(',').map((t) => t.trim()).filter(Boolean);
const ONLY_LIST = { field: 'tags', operator: 'contains', value: LIST_TAGS };
const NOT_LIST = { group: 'OR', filters: [
  { field: 'tags', operator: 'not_contains', value: LIST_TAGS },
  { field: 'tags', operator: 'contains', value: ['replied'] },
] };
const notList = LIST_TAGS.length ? [NOT_LIST] : [];
const added = (gte, lte) => ({ field: 'dateAdded', operator: 'range', value: {
  ...(gte === null ? {} : { gte: new Date(gte).toISOString() }),
  ...(lte === null ? {} : { lte: new Date(lte).toISOString() }),
} });

// ---------- dates, in the business's own time zone ----------
const zone = async () => (await ghl.location()).timezone || 'America/New_York';
const dayKey = (v, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(v)); // 2026-12-22

// The instant a calendar day starts in the given zone.
function dayStart(key, tz) {
  const utc = Date.parse(`${key}T00:00:00Z`);
  const offsetAt = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(t).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  const guess = utc - offsetAt(utc);
  return utc - offsetAt(guess);
}

function recentMonths(tz, n = 4) {
  let [y, m] = dayKey(Date.now(), tz).split('-').map(Number);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.unshift(`${y}-${String(m).padStart(2, '0')}`);
    if (--m === 0) { m = 12; y--; }
  }
  return out;
}

const monthName = (key) =>
  new Date(`${key}-15T12:00:00Z`).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });

function byMonth(rows, dateOf, valueOf, tz) {
  return recentMonths(tz).map((key) => ({
    label: monthName(key),
    value: sum(rows.filter((r) => dayKey(dateOf(r), tz).startsWith(key)), valueOf),
  }));
}

// ---------- small helpers ----------
const sum = (rows, f) => rows.reduce((n, r) => n + (Number(f(r)) || 0), 0);
const within = (v, from, to) => { const t = new Date(v).getTime(); return t >= from && t <= to; };
const people = (rows, f) => [...new Set(rows.map(f).filter(Boolean))].slice(0, 6);
const share = (a, b) => (b > 0 ? a / b : 0);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function personName(c) {
  const raw = [c.firstName, c.lastName].filter(Boolean).join(' ')
    || c.contactName || c.companyName || c.businessName || c.phone || c.email || 'No name';
  // GHL lower-cases some names on search results.
  return raw === raw.toLowerCase() && !raw.includes('@')
    ? raw.replace(/(^|[\s-])\p{L}/gu, (x) => x.toUpperCase()) : raw;
}

function plainText(html) {
  return String(html || '')
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
    // Email tracking links run to hundreds of characters and can carry tokens.
    .replace(/\[?https?:\/\/[^\s\]]{60,}\]?/g, '[link]')
    .replace(/[ \t\u00a0\u200c]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

// ---------- status ----------
const net = (t) => t.amount - (t.amountRefunded || 0);
const paid = (t) => t.status === 'succeeded';
const MISSED = ['no-answer', 'voicemail', 'missed', 'busy'];
const isMissed = (c) => c.direction === 'inbound' && MISSED.includes(c.status);

function invoiceStatus(i) {
  if (['draft', 'paid', 'void'].includes(i.status)) return i.status;
  return new Date(i.dueDate) < Date.now() ? 'overdue' : 'unpaid';
}
const isOpen = (i) => ['unpaid', 'overdue'].includes(invoiceStatus(i));

function estimateStatus(e) {
  const s = e.estimateStatus || e.status || 'draft';
  return ['draft', 'accepted', 'declined', 'invoiced'].includes(s) ? s : 'sent';
}

function paymentStatus(t) {
  if (paid(t) && t.amountRefunded > 0) return 'refunded';
  return paid(t) ? 'paid' : t.status;
}

function eventStatus(e) {
  const s = String(e.appointmentStatus || e.appoinmentStatus || '').toLowerCase();
  if (['cancelled', 'invalid'].includes(s)) return 'cancelled';
  if (s === 'noshow' || s === 'no-show') return 'no-show';
  return new Date(e.startTime) > Date.now() ? 'upcoming' : 'past';
}

const invoiceNo = (i) => `${i.invoiceNumberPrefix || ''}${i.invoiceNumber || ''}`;
const estimateNo = (e) => (e.estimateNumber ? `${e.estimateNumberPrefix || 'EST-'}${e.estimateNumber}` : 'Estimate');

async function allEvents() {
  const calendars = await ghl.calendars();
  // Rounded to the hour so repeat calls share the cache.
  const now = Math.floor(Date.now() / 36e5) * 36e5;
  const sets = await Promise.all(calendars.map(async (c) =>
    (await ghl.events(c.id, now - 180 * DAY, now + 180 * DAY)).map((e) => ({ ...e, calendarName: c.name }))));
  return sets.flat();
}

// Newest first. One search for most accounts, more pages only when needed.
async function leadsSince(gte) {
  const page = (n) => ghl.searchContacts({
    page: n, pageLimit: 100, sort: [{ field: 'dateAdded', direction: 'desc' }], filters: [added(gte, null), ...notList],
  });
  const first = await page(1);
  const pages = Math.min(Math.ceil(first.total / 100), 20);
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => page(i + 2)));
  return [first, ...rest].flatMap((r) => r.contacts);
}

// GoHighLevel's call history is slow, 2 to 11 seconds. On the quick pass the
// cards go out without it (null) and the page asks again for the full set.
async function callsSince(tz, quick) {
  const calls = ghl.calls(new Date(dayStart(`${recentMonths(tz)[0]}-01`, tz)).toISOString());
  if (!quick) return calls;
  calls.catch(() => {});
  return Promise.race([calls.catch(() => null), new Promise((r) => setTimeout(r, 400, null))]);
}

function missedCard(calls) {
  const inbound = (calls || []).filter((c) => c.direction === 'inbound' && within(c.dateAdded, Date.now() - 30 * DAY, Date.now()));
  const missed = inbound.filter(isMissed);
  return {
    label: 'Missed calls, last 30 days', value: missed.length, fill: share(missed.length, inbound.length),
    note: calls ? `of ${plural(inbound.length, 'incoming call')}` : 'Loading call history', people: [], pending: !calls,
  };
}

// Send date to the last successful payment on that invoice. The invoice's own
// updatedAt is no good for this: it moves again after the money lands.
function paidTimes(invoices, tx) {
  return invoices.filter((i) => i.status === 'paid').map((i) => {
    const pays = tx.filter((t) => paid(t) && t.entityId === i._id).map((t) => Date.parse(t.createdAt));
    if (!pays.length) return null;
    const at = Math.max(...pays);
    return {
      name: i.contactDetails?.name, at,
      days: Math.max(0, (at - Date.parse(i.sentAt || i.issueDate)) / DAY),
      onTime: at <= Date.parse(i.dueDate),
    };
  }).filter(Boolean).sort((a, b) => b.at - a.at);
}

// ---------- KPI cards ----------
// metrics: three figures for the wide card. feature: one figure plus a month trend.
const KPIS = {
  async leads(tz, quick) {
    const now = Date.now();
    const since = dayStart(`${recentMonths(tz)[0]}-01`, tz);
    const [rows, calls] = await Promise.all([leadsSince(since), callsSince(tz, quick)]);
    const week = rows.filter((c) => within(c.dateAdded, now - 7 * DAY, now));
    const month = rows.filter((c) => within(c.dateAdded, now - 30 * DAY, now));
    return {
      pending: !calls,
      metrics: [
        { label: 'New leads this week', value: week.length, fill: share(week.length, month.length), note: `of ${month.length} in the last 30 days`, people: people(week, personName) },
        { label: 'New leads, last 30 days', value: month.length, fill: month.length ? 1 : 0, note: LIST_TAGS.length ? 'Imported outreach lists not counted' : 'Added to your account', people: people(month, personName) },
        missedCard(calls),
      ],
      feature: monthFeature('New leads this month', byMonth(rows, (c) => c.dateAdded, () => 1, tz)),
    };
  },

  async estimates(tz) {
    const rows = await ghl.estimates();
    const of = (s) => rows.filter((e) => estimateStatus(e) === s);
    const total = (r) => sum(r, (e) => e.total);
    const name = (e) => e.contactDetails?.name;
    const won = [...of('accepted'), ...of('invoiced')];
    const answered = won.length + of('declined').length;
    return {
      metrics: [
        { label: 'Waiting on an answer', value: total(of('sent')), format: 'money', fill: share(of('sent').length, rows.length), note: plural(of('sent').length, 'estimate'), people: people(of('sent'), name) },
        { label: 'Accepted', value: total(won), format: 'money', fill: share(won.length, answered), note: `${won.length} of ${answered} answered`, people: people(won, name) },
        { label: 'Drafts', value: of('draft').length, fill: share(of('draft').length, rows.length), note: 'Not sent yet', people: people(of('draft'), name) },
      ],
      feature: monthFeature('Estimated this month', byMonth(rows, (e) => e.issueDate || e.createdAt, (e) => e.total, tz), 'money'),
    };
  },

  async invoices(tz) {
    const [rows, tx] = await Promise.all([ghl.invoices(), ghl.transactions()]);
    const open = rows.filter(isOpen);
    const overdue = open.filter((i) => invoiceStatus(i) === 'overdue');
    const soon = open.filter((i) => within(i.dueDate, Date.now(), Date.now() + 30 * DAY));
    const due = (r) => sum(r, (i) => i.amountDue);
    const name = (i) => i.contactDetails?.name;
    const times = paidTimes(rows, tx);
    const onTime = times.filter((t) => t.onTime).length;
    return {
      metrics: [
        { label: 'Overdue', value: due(overdue), format: 'money', fill: share(due(overdue), due(open)), note: plural(overdue.length, 'invoice'), people: people(overdue, name) },
        { label: 'Due in the next 30 days', value: due(soon), format: 'money', fill: share(due(soon), due(open)), note: plural(soon.length, 'invoice'), people: people(soon, name) },
        { label: 'Average time to get paid', value: times.length ? sum(times, (t) => t.days) / times.length : null, format: 'days', fill: share(onTime, times.length), note: `${onTime} of ${times.length} paid by the due date`, people: people(times, (t) => t.name) },
      ],
      feature: collected(tx, tz),
    };
  },

  async payments(tz) {
    const [tx, subs] = await Promise.all([ghl.transactions(), ghl.subscriptions()]);
    const year = dayKey(Date.now(), tz).slice(0, 4);
    const thisYear = tx.filter((t) => dayKey(t.createdAt, tz).startsWith(year));
    const good = thisYear.filter(paid);
    const failed = thisYear.filter((t) => t.status === 'failed');
    const active = subs.filter((s) => s.status === 'active');
    return {
      metrics: [
        { label: `Collected in ${year}`, value: sum(good, net), format: 'money', fill: share(good.length, thisYear.length), note: plural(good.length, 'payment'), people: people(good, (t) => t.contactName) },
        { label: `Failed attempts in ${year}`, value: failed.length, fill: share(failed.length, thisYear.length), note: `of ${plural(thisYear.length, 'attempt')}, retries included`, people: people(failed, (t) => t.contactName) },
        { label: 'Active subscriptions', value: active.length, fill: share(active.length, subs.length), note: `of ${subs.length} ever started`, people: people(active, (s) => s.contactName) },
      ],
      feature: collected(tx, tz),
    };
  },

  async calendar(tz) {
    const rows = await allEvents();
    const now = Date.now();
    const booked = rows.filter((e) => !['cancelled'].includes(eventStatus(e)));
    const week = booked.filter((e) => within(e.startTime, now, now + 7 * DAY));
    const month = booked.filter((e) => within(e.startTime, now, now + 30 * DAY));
    const recent = booked.filter((e) => within(e.startTime, now - 90 * DAY, now));
    const noShow = recent.filter((e) => eventStatus(e) === 'no-show');
    return {
      metrics: [
        { label: 'Booked in the next 7 days', value: week.length, fill: share(week.length, month.length), note: `of ${month.length} in the next 30 days`, people: people(week, (e) => e.title) },
        { label: 'Booked in the next 30 days', value: month.length, fill: month.length ? 1 : 0, note: 'Across all calendars', people: people(month, (e) => e.title) },
        { label: 'No-shows, last 90 days', value: noShow.length, fill: share(noShow.length, recent.length), note: `of ${plural(recent.length, 'appointment')}`, people: people(noShow, (e) => e.title) },
      ],
      feature: monthFeature('Appointments this month', byMonth(booked, (e) => e.startTime, () => 1, tz)),
    };
  },

  async messages(tz, quick) {
    const [all, unread, waiting, calls] = await Promise.all([
      ghl.conversations({ limit: 1 }),
      ghl.conversations({ limit: 6, status: 'unread' }),
      ghl.conversations({ limit: 6, lastMessageDirection: 'inbound' }),
      callsSince(tz, quick),
    ]);
    const name = (c) => c.fullName || c.contactName;
    const inbound = (calls || []).filter((c) => c.direction === 'inbound');
    return {
      pending: !calls,
      metrics: [
        { label: 'Unread conversations', value: unread.total, fill: share(unread.total, all.total), note: `of ${all.total}`, people: people(unread.conversations, name) },
        { label: 'They wrote last', value: waiting.total, fill: share(waiting.total, all.total), note: 'May be waiting on a reply', people: people(waiting.conversations, name) },
        missedCard(calls),
      ],
      feature: { ...monthFeature('Incoming calls this month', byMonth(inbound, (c) => c.dateAdded, () => 1, tz)), pending: !calls },
    };
  },
};

function monthFeature(label, months, format) {
  return { label, value: months[months.length - 1].value, format, months };
}

function collected(tx, tz) {
  const good = tx.filter(paid);
  return {
    label: 'Collected in the last 30 days', format: 'money',
    value: sum(good.filter((t) => within(t.createdAt, Date.now() - 30 * DAY, Date.now())), net),
    months: byMonth(good, (t) => t.createdAt, net, tz),
  };
}

// ---------- lists ----------
// Every row: id, title, sub, date, status, amount, contactId.
const invoiceRow = (i) => ({
  id: i._id, title: i.contactDetails?.name || 'No customer', sub: invoiceNo(i),
  date: i.dueDate, dateLabel: 'Due', status: invoiceStatus(i), amount: i.total, contactId: i.contactDetails?.id,
});
const estimateRow = (e) => ({
  id: e._id, title: e.contactDetails?.name || 'No customer', sub: estimateNo(e),
  date: e.issueDate || e.createdAt, status: estimateStatus(e), amount: e.total, contactId: e.contactDetails?.id,
});
const paymentRow = (t) => ({
  id: t._id, title: t.contactName || 'No name', sub: t.entitySourceName || 'Payment',
  date: t.createdAt, status: paymentStatus(t), amount: t.amount, contactId: t.contactId,
});
const eventRow = (e) => ({
  id: e.id, title: e.title || 'Appointment', sub: e.calendarName,
  date: e.startTime, withTime: true, status: eventStatus(e), contactId: e.contactId,
});
const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const leadRow = (c) => ({
  id: c.id, title: personName(c),
  sub: c.email || (c.phone && digits(c.phone) === digits(personName(c)) ? 'No name yet' : c.phone) || c.companyName || 'No contact info',
  date: c.dateAdded, dateLabel: 'Added',
  status: Date.now() - Date.parse(c.dateAdded) < 7 * DAY ? 'new' : null, contactId: c.id,
});
const threadRow = (c) => ({
  id: c.id, title: c.fullName || c.contactName || c.phone || c.email || 'No name',
  sub: plainText(c.lastMessageBody).replace(/\n/g, ' ').slice(0, 90) || channel(c.lastMessageType),
  date: c.lastMessageDate, status: c.unreadCount > 0 ? 'unread' : null, contactId: c.contactId,
});

function channel(type) {
  const t = String(type || '').replace('TYPE_', '').toLowerCase().replace(/_/g, ' ');
  return { sms: 'Text', email: 'Email', call: 'Call', instagram: 'Instagram', facebook: 'Facebook' }[t]
    || (t ? t[0].toUpperCase() + t.slice(1) : 'Message');
}

// Lists small enough to load whole, then filter here.
const WHOLE = {
  invoices: { load: ghl.invoices, row: invoiceRow },
  estimates: { load: ghl.estimates, row: estimateRow },
  payments: { load: ghl.transactions, row: paymentRow },
  calendar: { load: allEvents, row: eventRow },
};
// "Unpaid" means anything still owed, so it includes overdue.
const MATCH = { unpaid: ['unpaid', 'overdue'], accepted: ['accepted', 'invoiced'], past: ['past', 'no-show'] };

async function list(tab, f, tz) {
  const offset = Number(f.cursor) || 0;
  const inDates = (r) => (!f.from || dayKey(r.date, tz) >= f.from) && (!f.to || dayKey(r.date, tz) <= f.to);
  const inText = (r) => !f.q || `${r.title} ${r.sub}`.toLowerCase().includes(f.q.toLowerCase());

  if (WHOLE[tab]) {
    const rows = (await WHOLE[tab].load()).map(WHOLE[tab].row);
    const customers = [...new Map(rows.filter((r) => r.contactId).map((r) => [r.contactId, r.title]))]
      .map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
    const counts = {};
    const base = rows.filter((r) => inDates(r) && inText(r) && (!f.customer || r.contactId === f.customer));
    const wanted = (s) => MATCH[s] || [s];
    for (const s of f.statuses) counts[s] = base.filter((r) => wanted(s).includes(r.status)).length;
    const hits = base.filter((r) => !f.status || wanted(f.status).includes(r.status));
    const soonestFirst = tab === 'calendar' && f.status === 'upcoming';
    hits.sort((a, b) => (new Date(b.date) - new Date(a.date)) * (soonestFirst ? -1 : 1));
    return {
      rows: hits.slice(offset, offset + PAGE), total: hits.length, counts, customers,
      next: hits.length > offset + PAGE ? offset + PAGE : null,
    };
  }

  if (tab === 'leads') {
    if (f.status === 'pipeline') {
      const opps = (await ghl.opportunities()).filter((o) => o.status === 'open' && o.contact);
      const rows = [...new Map(opps.map((o) => [o.contactId, {
        id: o.contactId, contactId: o.contactId, title: personName({ contactName: o.contact.name }),
        sub: o.contact.email || o.contact.phone || '', date: o.createdAt, dateLabel: 'Opened',
        status: 'in pipeline', amount: o.monetaryValue || null,
      }])).values()].filter((r) => inDates(r) && inText(r));
      return { rows, total: rows.length, next: null };
    }
    const now = Math.floor(Date.now() / 6e4) * 6e4;
    let gte = f.from ? dayStart(f.from, tz) : null;
    if (f.status === 'new') gte = Math.max(gte || 0, now - 7 * DAY);
    // The end of a day is the start of the next one, which is right on DST days too.
    const lte = f.to ? dayStart(dayKey(dayStart(f.to, tz) + 30 * 36e5, tz), tz) - 1 : null;
    const filters = [];
    if (gte !== null || lte !== null) filters.push(added(gte, lte));
    if (f.status === 'list') filters.push(ONLY_LIST);
    else if (f.status) filters.push(...notList);
    const page = offset || 1;
    const r = await ghl.searchContacts({
      page, pageLimit: PAGE, sort: [{ field: 'dateAdded', direction: 'desc' }],
      ...(f.q ? { query: f.q } : {}),
      ...(filters.length ? { filters } : {}),
    });
    return { rows: r.contacts.map(leadRow), total: r.total, next: page * PAGE < r.total ? page + 1 : null };
  }

  // Messages: newest first, paged by the date of the last row seen.
  const until = f.to ? dayStart(f.to, tz) + DAY : null;
  const r = await ghl.conversations({
    limit: PAGE, sortBy: 'last_message_date', sort: 'desc', query: f.q || undefined,
    status: f.status === 'unread' ? 'unread' : undefined,
    startAfterDate: offset || until || undefined,
  });
  const rows = r.conversations.map(threadRow).filter(inDates);
  const last = r.conversations[r.conversations.length - 1];
  const more = r.conversations.length === PAGE && rows.length === PAGE;
  return { rows, total: f.from || f.to ? null : r.total, next: more ? last.lastMessageDate : null };
}

// ---------- detail ----------
async function contactCard(id) {
  if (!id) return null;
  const c = await ghl.contact(id).catch(() => null);
  return c && {
    id: c.id, name: personName(c), company: c.companyName || null, email: c.email || null,
    phone: c.phone || null, source: c.source || null, tags: c.tags || [],
    added: c.dateAdded, dnd: Boolean(c.dnd),
  };
}

const lineItems = (rows) => (rows || []).map((i) => ({
  name: i.name, note: plainText(i.description).slice(0, 200), qty: i.qty || 1, amount: i.amount, total: i.amount * (i.qty || 1),
}));

const paymentLine = (t) => ({ date: t.createdAt, amount: t.amount, status: paymentStatus(t) });

function failReason(t) {
  const e = t.chargeSnapshot?.last_payment_error;
  return t.status === 'failed' ? (e?.message || e?.decline_code || 'Stripe gave no reason.') : null;
}

const DETAIL = {
  async invoices(id) {
    const i = await ghl.invoice(id);
    const [contact, tx] = await Promise.all([contactCard(i.contactDetails?.id), ghl.transactions()]);
    const items = lineItems(i.invoiceItems);
    return {
      kind: 'Invoice', number: invoiceNo(i), name: i.name, status: invoiceStatus(i), contact,
      fallbackName: i.contactDetails?.name, items,
      facts: [['Issued', i.issueDate, 'date'], ['Due', i.dueDate, 'date'], ['Sent', i.sentAt, 'date']],
      payments: tx.filter((t) => t.entityId === id).map(paymentLine),
      totals: [['Subtotal', sum(items, (x) => x.total)], ['Total', i.total], ['Balance due', i.amountDue]],
    };
  },

  async estimates(id) {
    const e = (await ghl.estimates()).find((x) => x._id === id);
    if (!e) return null;
    const items = lineItems(e.items || e.invoiceItems);
    return {
      kind: 'Estimate', number: estimateNo(e), name: e.name, status: estimateStatus(e),
      contact: await contactCard(e.contactDetails?.id), fallbackName: e.contactDetails?.name, items,
      facts: [['Issued', e.issueDate, 'date'], ['Expires', e.expiryDate, 'date']],
      totals: [['Subtotal', sum(items, (x) => x.total)], ['Total', e.total]],
    };
  },

  async payments(id) {
    const t = (await ghl.transactions()).find((x) => x._id === id);
    if (!t) return null;
    const invoice = t.entityType === 'invoice'
      ? (await ghl.invoices()).find((i) => i._id === t.entityId) : null;
    return {
      kind: 'Payment', number: t.entitySourceName || 'Payment', status: paymentStatus(t),
      contact: await contactCard(t.contactId), fallbackName: t.contactName,
      problem: failReason(t),
      facts: [['Date', t.createdAt, 'datetime'], ['Paid through', t.paymentProviderType === 'stripe' ? 'Stripe' : t.paymentProviderType],
        ['Came from', String(t.entitySourceType || '').replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase())]],
      items: lineItems(invoice?.invoiceItems),
      totals: [['Amount', t.amount], ['Refunded', t.amountRefunded || 0], ['Kept', paid(t) ? net(t) : 0]],
    };
  },

  async calendar(id) {
    const e = (await allEvents()).find((x) => x.id === id);
    if (!e) return null;
    return {
      kind: 'Appointment', number: e.title || 'Appointment', status: eventStatus(e),
      contact: await contactCard(e.contactId), fallbackName: e.title,
      facts: [['Starts', e.startTime, 'datetime'], ['Ends', e.endTime, 'datetime'], ['Calendar', e.calendarName], ['Where', e.address]],
      note: plainText(e.notes),
    };
  },

  async leads(id, tz) {
    const contact = await contactCard(id);
    if (!contact) return null;
    const [opps, pipelines, tx, events] = await Promise.all([
      ghl.opportunities(), ghl.pipelines(), ghl.transactions(), ghl.contactAppointments(id).catch(() => []),
    ]);
    const stage = (o) => pipelines.find((p) => p.id === o.pipelineId);
    const mine = tx.filter((t) => t.contactId === id);
    return {
      kind: 'Lead', number: contact.name, contact,
      status: Date.now() - Date.parse(contact.added) < 7 * DAY ? 'new' : null,
      facts: [['Added', contact.added, 'date'], ['Source', contact.source], ['Company', contact.company]],
      pipeline: opps.filter((o) => o.contactId === id).map((o) => ({
        name: stage(o)?.name || 'Pipeline', status: o.status, value: o.monetaryValue || 0,
        stage: stage(o)?.stages.find((s) => s.id === o.pipelineStageId)?.name || '',
      })),
      payments: mine.map(paymentLine),
      appointments: events.map((e) => ({ title: e.title, date: localTime(e.startTime, tz) })),
      totals: [['Paid to date', sum(mine.filter(paid), net)]],
    };
  },

  async messages(id) {
    const [c, messages] = await Promise.all([ghl.conversation(id), ghl.messages(id, 30)]);
    return {
      kind: 'Conversation', contact: await contactCard(c.contactId), number: c.fullName || c.contactName || null,
      status: c.unreadCount > 0 ? 'unread' : null, facts: [],
      messages: messages.map((m) => ({
        id: m.id, out: m.direction === 'outbound', channel: channel(m.messageType), date: m.dateAdded,
        auto: m.source === 'workflow',
        text: plainText(m.body).slice(0, 1200) || (m.messageType === 'TYPE_CALL' ? `Call, ${m.status || 'no status'}` : ''),
        files: (m.attachments || []).length,
      })).reverse(),
    };
  },
};

// Some GHL endpoints give appointment times without a zone ("2027-01-05 10:00:00"),
// meaning the business's own clock.
function localTime(v, tz) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?$/.exec(v || '');
  return m ? dayStart(m[1], tz) + (Number(m[2]) * 60 + Number(m[3])) * 6e4 : Date.parse(v);
}

module.exports = {
  helpers: {
    zone, dayKey, dayStart, localTime, personName, plainText, channel, isMissed, leadsSince,
    invoiceStatus, invoiceNo, estimateStatus, estimateNo, eventStatus,
  },
  TABS: Object.keys(KPIS),
  zone, list,
  kpis: (tab, tz, quick) => KPIS[tab](tz, quick),
  detail: async (tab, id) => DETAIL[tab](id, await zone()),
};
