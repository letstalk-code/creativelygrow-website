// The only things the portal can change in GoHighLevel. Each one runs after the
// person has reviewed and confirmed it on screen; nothing here runs on its own.
const crypto = require('crypto');
const ghl = require('./ghl');

class ActionError extends Error {}
const need = (ok, message) => { if (!ok) throw new ActionError(message); };

const text = (v, max) => String(v === undefined || v === null ? '' : v).trim().slice(0, max);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const today = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function person(id) {
  need(/^[A-Za-z0-9_-]{6,64}$/.test(id || ''), 'Pick who this is for.');
  const c = await ghl.contact(id, true);
  need(c, 'That person is no longer in GoHighLevel.');
  const name = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.contactName || c.companyName || c.email || c.phone;
  return { id: c.id, name, email: c.email || '', phone: c.phone || '', raw: c };
}

// GoHighLevel keeps one overall switch and one per channel.
function mayReach(p, channel) {
  const s = (p.raw.dndSettings || {})[channel === 'sms' ? 'SMS' : 'Email'];
  const blocked = p.raw.dnd || (s && ['active', 'permanent'].includes(s.status));
  need(!blocked, `${p.name} is marked do not contact${p.raw.dnd ? '' : ` by ${channel === 'sms' ? 'text' : 'email'}`}. Nothing was sent.`);
  need(channel === 'sms' ? p.phone : p.email, `${p.name} has no ${channel === 'sms' ? 'phone number' : 'email address'}.`);
}

const channelsFor = { email: ['email'], sms: ['sms'], sms_and_email: ['sms', 'email'], draft: [] };

function lineItems(rows, fee) {
  need(Array.isArray(rows) && rows.length > 0 && rows.length <= 20, 'Add between 1 and 20 items.');
  const items = rows.map((r) => {
    const name = text(r.name, 100);
    const qty = Number(r.qty);
    const amount = Math.round(Number(r.amount) * 100) / 100;
    need(name, 'Every item needs a name.');
    need(Number.isInteger(qty) && qty >= 1 && qty <= 999, `Check the quantity for ${name}.`);
    need(amount > 0 && amount <= 100000, `Check the price for ${name}.`);
    return { name, description: text(r.description, 500), qty, amount, currency: 'USD' };
  });
  const subtotal = items.reduce((n, i) => n + i.amount * i.qty, 0);
  const pct = Number(fee) || 0;
  need(pct >= 0 && pct <= 10, 'Check the processing fee.');
  if (pct) items.push({ name: `Processing fee (${pct}%)`, description: '', qty: 1, amount: Math.round(subtotal * pct) / 100, currency: 'USD' });
  const total = Math.round(items.reduce((n, i) => n + i.amount * i.qty, 0) * 100) / 100;
  need(total <= 250000, 'That total is over the $250,000 limit.');
  return { items, total };
}

async function document(input, kind) {
  const deliver = text(input.deliver, 20) || 'draft';
  need(channelsFor[deliver], 'Pick how to send it.');
  const [p, loc] = await Promise.all([person(input.contactId), ghl.location()]);
  channelsFor[deliver].forEach((c) => mayReach(p, c));

  const { items, total } = lineItems(input.items, input.fee);
  const start = today(loc.timezone || 'America/New_York');
  const end = text(input.date, 10);
  need(isDay(end) && end >= start, kind === 'invoice' ? 'The due date has to be today or later.' : 'The expiry date has to be today or later.');

  const biz = loc.business || {};
  const body = {
    altId: loc.id, altType: 'location', liveMode: true, currency: 'USD',
    name: text(input.title, 40) || (kind === 'invoice' ? 'New invoice' : 'New estimate'),
    title: kind === 'invoice' ? 'INVOICE' : 'ESTIMATE',
    businessDetails: {
      name: loc.name, phoneNo: loc.phone || '', website: loc.website || '',
      logoUrl: loc.logoUrl || biz.logoUrl || '',
      address: { addressLine1: loc.address || '', city: loc.city || '', state: loc.state || '', countryCode: loc.country || 'US', postalCode: loc.postalCode || '' },
    },
    contactDetails: { id: p.id, name: p.name, phoneNo: p.phone, email: p.email },
    // Estimates are refused without a type on every line.
    items: items.map((i) => ({ ...i, type: 'one_time' })), discount: { type: 'percentage', value: 0 }, issueDate: start,
    sentTo: { email: p.email ? [p.email] : [], phoneNo: p.phone ? [p.phone] : [] },
    termsNotes: escapeHtml(text(input.terms, 2000)).replace(/\n/g, '<br>'),
    ...(kind === 'invoice' ? { dueDate: end } : { expiryDate: end, frequencySettings: { enabled: false } }),
  };
  const path = kind === 'invoice' ? '/invoices/' : '/invoices/estimate';
  const made = await ghl.write('POST', path, body);
  const id = made._id || (made.invoice && made.invoice._id) || (made.estimate && made.estimate._id);
  need(id, 'GoHighLevel did not confirm it was created. Check there before trying again.');

  const label = kind === 'invoice' ? 'Invoice' : 'Estimate';
  if (deliver === 'draft') return { id, tab: `${kind}s`, message: `${label} saved as a draft. Nothing was sent.` };
  try {
    const user = (await ghl.users())[0];
    await ghl.write('POST', `${kind === 'invoice' ? '/invoices/' : '/invoices/estimate/'}${id}/send`,
      { altId: loc.id, altType: 'location', liveMode: true, action: deliver, userId: user && user.id });
  } catch (e) {
    return { id, tab: `${kind}s`, warning: true, message: `${label} saved, but sending failed: ${e.message} Check it in GoHighLevel before trying again so they don't get it twice.` };
  }
  return { id, tab: `${kind}s`, message: `${label} for $${total.toLocaleString('en-US', { minimumFractionDigits: 2 })} sent to ${p.name}.` };
}

const ACTIONS = {
  async followup(input) {
    const channel = input.channel === 'email' ? 'email' : 'sms';
    const message = text(input.message, channel === 'sms' ? 1200 : 10000);
    need(message, 'Write a message first.');
    const p = await person(input.contactId);
    mayReach(p, channel);
    const subject = text(input.subject, 200);
    if (channel === 'email') need(subject, 'Add a subject line.');
    await ghl.write('POST', '/conversations/messages', channel === 'sms'
      ? { type: 'SMS', contactId: p.id, message }
      : { type: 'Email', contactId: p.id, subject, html: `<p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>` }, '2021-04-15');
    return { message: `${channel === 'sms' ? 'Text' : 'Email'} sent to ${p.name}.` };
  },

  async book(input) {
    const [p, calendars, loc] = await Promise.all([person(input.contactId), ghl.calendars(), ghl.location()]);
    const cal = calendars.find((c) => c.id === input.calendarId && c.isActive !== false);
    need(cal, 'Pick a calendar.');
    const start = Date.parse(input.startTime);
    need(start > Date.now(), 'Pick a time in the future.');
    const open = await ghl.freeSlots(cal.id, start - 36e5, start + 36e5, loc.timezone, true);
    need(open.some((s) => Date.parse(s) === start), 'That time was just taken. Pick another one.');
    const mins = cal.slotDurationUnit === 'hours' ? cal.slotDuration * 60 : cal.slotDuration || 30;
    const made = await ghl.write('POST', '/calendars/events/appointments', {
      calendarId: cal.id, locationId: loc.id, contactId: p.id, title: `${p.name}: ${cal.name}`,
      startTime: input.startTime, endTime: new Date(start + mins * 6e4).toISOString(),
      appointmentStatus: 'confirmed', toNotify: true,
    }, '2021-04-15');
    return { id: made.id, tab: 'calendar', message: `Call with ${p.name} is booked.` };
  },

  invoice: (input) => document(input, 'invoice'),
  estimate: (input) => document(input, 'estimate'),
};

// A double click or a retried request carries the same key and gets the first
// answer back instead of sending again.
const done = new Map();

module.exports = {
  ActionError,
  run(name, input, key) {
    need(Object.prototype.hasOwnProperty.call(ACTIONS, name), 'Unknown action.');
    need(/^[0-9a-f-]{36}$/.test(key || ''), 'Reload the page and try again.');
    if (done.has(key)) return done.get(key);
    const job = ACTIONS[name](input || {}).then((r) => {
      ghl.clear();
      console.log('portal action', name, crypto.createHash('sha256').update(String(input.contactId)).digest('hex').slice(0, 8));
      return r;
    });
    done.set(key, job);
    // A refused action never reached anyone, so the same form may be fixed and resent.
    job.catch((e) => { if (e instanceof ActionError) done.delete(key); });
    if (done.size > 500) done.delete(done.keys().next().value);
    return job;
  },
  // Calendars that have an opening in the next two weeks.
  async calendars() {
    const [all, loc] = await Promise.all([ghl.calendars(), ghl.location()]);
    const now = Math.floor(Date.now() / 36e5) * 36e5;
    const withSlots = await Promise.all(all.filter((c) => c.isActive !== false).map(async (c) => {
      const slots = await ghl.freeSlots(c.id, now, now + 14 * 864e5, loc.timezone).catch(() => []);
      return { id: c.id, name: c.name, slots: slots.filter((s) => Date.parse(s) > Date.now()) };
    }));
    return withSlots.filter((c) => c.slots.length);
  },
};
