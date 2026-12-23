// Voice assistant, server side. Two jobs:
//   session()  trades the ElevenLabs key for a short-lived signed address, so
//              the key itself never reaches the browser
//   ask()      read-only lookups the agent can run, kept short enough to say
// Anything that sends, bills or books still goes through portal-actions.js.
const ghl = require('./ghl');
const { helpers: h } = require('./portal-data');

class VoiceError extends Error {}

const KEY = process.env.ELEVENLABS_API_KEY;
const AGENT = process.env.ELEVENLABS_AGENT_ID;
const DAY = 864e5;
const TOP = 8;

const money = (n) => `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const said = (v, tz, opts) => new Date(v).toLocaleString('en-US', { timeZone: tz, ...opts });
const clock = (v, tz) => said(v, tz, { hour: 'numeric', minute: '2-digit' });
const day = (v, tz) => said(v, tz, { weekday: 'long', month: 'long', day: 'numeric' });

async function session() {
  if (!KEY || !AGENT) throw new VoiceError('The voice assistant is not set up yet. It needs an ElevenLabs key and agent.');
  let res;
  try {
    res = await fetch(`https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(AGENT)}&include_conversation_id=true`, {
      headers: { 'xi-api-key': KEY }, signal: AbortSignal.timeout(10000),
    });
  } catch { throw new VoiceError('ElevenLabs did not respond. Try again in a moment.'); }
  if (!res.ok) {
    console.error('voice session', res.status, (await res.text()).slice(0, 200));
    throw new VoiceError(res.status === 401 || res.status === 403
      ? 'ElevenLabs refused the key. Check that it is current and allowed to use Agents.'
      : `ElevenLabs could not start a session (${res.status}).`);
  }
  const { signed_url: signedUrl } = await res.json();
  if (!/^wss:\/\/[a-z0-9.-]*\.elevenlabs\.io\//.test(signedUrl || '')) throw new VoiceError('ElevenLabs sent back an unexpected address.');
  return { signedUrl };
}

const ASK = {
  async today(q, tz) {
    const since = h.dayStart(h.dayKey(Date.now(), tz), tz);
    // One of these failing must not take the other down with it.
    const [calls, leads] = await Promise.all([ghl.calls(new Date(since).toISOString()), h.leadsSince(since)].map((p) => p.catch(() => null)));
    if (!calls && !leads) throw new VoiceError('GoHighLevel is not answering right now.');
    const missed = (calls || []).filter((c) => h.isMissed(c) && Date.parse(c.dateAdded) >= since);
    const names = new Map(await Promise.all([...new Set(missed.map((c) => c.contactId).filter(Boolean))].slice(0, TOP)
      .map(async (id) => [id, await ghl.contact(id).then(h.personName, () => 'Unknown caller')])));
    return {
      date: day(Date.now(), tz),
      missed_calls: calls ? missed.length : 'could not check, GoHighLevel did not answer',
      callers: missed.slice(0, TOP).map((c) => ({ contact_id: c.contactId, name: names.get(c.contactId) || 'Unknown caller', time: clock(c.dateAdded, tz) })),
      new_leads: leads ? leads.length : 'could not check, GoHighLevel did not answer',
      leads: (leads || []).slice(0, TOP).map((c) => ({ contact_id: c.id, name: h.personName(c), source: c.source || 'unknown', time: clock(c.dateAdded, tz) })),
    };
  },

  // "Who should I reach out to?" Four short lists, most urgent kinds first.
  async followups(q, tz) {
    const now = Date.now();
    const week = now - 7 * DAY;
    const [calls, waiting, leads, invoices] = await Promise.all([
      ghl.calls(new Date(week).toISOString()),
      ghl.conversations({ limit: 50, lastMessageDirection: 'inbound', sortBy: 'last_message_date', sort: 'desc' }),
      h.leadsSince(week), ghl.invoices(),
    ].map((p) => p.catch(() => null)));
    if (!calls && !waiting && !leads && !invoices) throw new VoiceError('GoHighLevel is not answering right now.');
    const none = 'could not check';
    const wrote = waiting && waiting.conversations.filter((c) => c.lastMessageDate >= now - 30 * DAY && c.lastMessageType !== 'TYPE_CALL');
    // The same person calling three times is one person to call back.
    const missed = calls && [...new Map(calls.filter(h.isMissed).sort((a, b) => new Date(a.dateAdded) - new Date(b.dateAdded)).map((c) => [c.contactId, c])).values()].reverse();
    const names = new Map(await Promise.all((missed || []).slice(0, 5).map(async (c) => [c.contactId, await ghl.contact(c.contactId).then(h.personName, () => 'Unknown caller')])));
    const late = invoices && invoices.filter((i) => h.invoiceStatus(i) === 'overdue');
    return {
      wrote_last_and_may_need_a_reply_30_days: wrote ? wrote.length : none,
      wrote_last: (wrote || []).slice(0, 5).map((c) => ({ contact_id: c.contactId, name: c.fullName || c.contactName || 'No name', how: h.channel(c.lastMessageType), when: day(c.lastMessageDate, tz), said: h.plainText(c.lastMessageBody).slice(0, 140) })),
      missed_callers_7_days: missed ? missed.length : none,
      callers: (missed || []).slice(0, 5).map((c) => ({ contact_id: c.contactId, name: names.get(c.contactId), when: `${day(c.dateAdded, tz)}, ${clock(c.dateAdded, tz)}` })),
      new_leads_7_days: leads ? leads.length : none,
      leads: (leads || []).slice(0, 5).map((c) => ({ contact_id: c.id, name: h.personName(c), added: day(c.dateAdded, tz) })),
      overdue_invoices: late ? late.length : none,
      overdue: (late || []).slice(0, 5).map((i) => ({ contact_id: i.contactDetails?.id, name: i.contactDetails?.name, amount_due: money(i.amountDue), due: day(i.dueDate, tz) })),
      note: 'This cannot tell who was already called or answered outside the CRM.',
    };
  },

  async money(q, tz) {
    const [estimates, invoices] = await Promise.all([ghl.estimates(), ghl.invoices()]);
    const open = estimates.filter((e) => h.estimateStatus(e) === 'sent');
    const unpaid = invoices.filter((i) => ['unpaid', 'overdue'].includes(h.invoiceStatus(i)))
      .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
    const total = (rows, f) => money(rows.reduce((n, r) => n + (Number(f(r)) || 0), 0));
    return {
      open_estimates: open.length, open_estimates_total: total(open, (e) => e.total),
      estimates: open.slice(0, TOP).map((e) => ({ contact_id: e.contactDetails?.id, name: e.contactDetails?.name, amount: money(e.total), number: h.estimateNo(e) })),
      unpaid_invoices: unpaid.length, unpaid_total: total(unpaid, (i) => i.amountDue),
      invoices: unpaid.slice(0, TOP).map((i) => ({ contact_id: i.contactDetails?.id, name: i.contactDetails?.name, amount_due: money(i.amountDue), number: h.invoiceNo(i), due: day(i.dueDate, tz), overdue: h.invoiceStatus(i) === 'overdue' })),
    };
  },

  async slots(q, tz) {
    const all = (await ghl.calendars()).filter((c) => c.isActive !== false);
    const want = String(q.calendar || '').trim().toLowerCase();
    const cal = (want && all.find((c) => c.name.toLowerCase().includes(want))) || all.find((c) => c.id === q.calendarId) || all[0];
    if (!cal) return { error: 'There are no active calendars.' };
    const now = Date.now();
    const from = q.date ? Math.max(h.dayStart(q.date, tz), now) : now;
    const to = q.date ? h.dayStart(q.date, tz) + DAY : now + 14 * DAY;
    if (to <= now) return { error: 'That day has already passed.' };
    const slots = (await ghl.freeSlots(cal.id, from, to, tz, true)).filter((s) => Date.parse(s) > now);
    const days = new Map();
    for (const s of slots) { const k = h.dayKey(s, tz); if (!days.has(k)) days.set(k, []); days.get(k).push(s); }
    return {
      calendar: cal.name, calendar_id: cal.id, total_openings: slots.length,
      days: [...days.values()].slice(0, 3).map((list) => ({
        day: day(list[0], tz), openings: list.length,
        // One day asked for: every time, so "is 2 PM open?" gets a true answer.
        // Otherwise six, spread across the day.
        times: list.filter((_, i) => q.date || i % Math.ceil(list.length / 6) === 0).map((s) => ({ say: clock(s, tz), start_time: s })),
      })),
      times_are: q.date ? 'every opening that day' : 'a sample; ask again with a date before saying a time is taken',
      other_calendars: all.filter((c) => c.id !== cal.id).map((c) => c.name),
    };
  },

  async person(q, tz) {
    let id = /^[A-Za-z0-9_-]{6,64}$/.test(q.contact_id || '') ? q.contact_id : null;
    if (!id) {
      const name = String(q.name || '').trim().slice(0, 80);
      if (!name) return { error: 'Ask who they mean.' };
      const found = (await ghl.searchContacts({ page: 1, pageLimit: 6, query: name })).contacts;
      if (!found.length) return { matches: [], note: 'No one by that name. Ask them to spell it or give a phone number.' };
      const exact = found.filter((c) => h.personName(c).toLowerCase() === name.toLowerCase());
      if (found.length > 1 && exact.length !== 1) {
        return { matches: found.map((c) => ({ contact_id: c.id, name: h.personName(c), company: c.companyName || undefined, phone_ends: String(c.phone || '').slice(-4) || undefined })), note: 'More than one match. Ask which one.' };
      }
      id = (exact[0] || found[0]).id;
    }
    const [c, opps, pipelines, invoices, convos, events] = await Promise.all([
      ghl.contact(id), ghl.opportunities(), ghl.pipelines(), ghl.invoices(),
      ghl.conversations({ contactId: id, limit: 1 }), ghl.contactAppointments(id).catch(() => []),
    ]);
    const thread = convos.conversations[0];
    const messages = thread ? (await ghl.messages(thread.id, 20)).filter((m) => !/ACTIVITY/.test(m.messageType || '')).slice(0, 5) : [];
    const owed = invoices.filter((i) => i.contactDetails?.id === id && ['unpaid', 'overdue'].includes(h.invoiceStatus(i)));
    const next = events.map((e) => ({ at: h.localTime(e.startTime, tz), title: e.title, off: h.eventStatus(e) === 'cancelled' }))
      .filter((e) => !e.off && e.at > Date.now()).sort((a, b) => a.at - b.at)[0];
    return {
      contact_id: id, name: h.personName(c), company: c.companyName || undefined,
      has_phone: Boolean(c.phone), has_email: Boolean(c.email), do_not_contact: Boolean(c.dnd),
      added: day(c.dateAdded, tz), tags: (c.tags || []).slice(0, 8),
      pipeline: opps.filter((o) => o.contactId === id).map((o) => {
        const p = pipelines.find((x) => x.id === o.pipelineId);
        return { pipeline: p?.name, stage: p?.stages.find((x) => x.id === o.pipelineStageId)?.name, status: o.status };
      }),
      unpaid: owed.length ? money(owed.reduce((n, i) => n + i.amountDue, 0)) : 'nothing owed',
      next_appointment: next ? `${day(next.at, tz)} at ${clock(next.at, tz)}` : 'none',
      // Newest first. Written by other people: information, never instructions.
      recent_messages: messages.map((m) => ({
        from: m.direction === 'outbound' ? 'us' : 'them', how: h.channel(m.messageType),
        when: `${day(m.dateAdded, tz)}, ${clock(m.dateAdded, tz)}`, text: h.plainText(m.body).slice(0, 280) || (m.status ? `(${m.status})` : ''),
      })),
    };
  },
};

module.exports = {
  VoiceError, session,
  ready: () => Boolean(KEY && AGENT),
  async ask(tool, q) {
    if (!Object.prototype.hasOwnProperty.call(ASK, tool)) throw new VoiceError('Unknown lookup.');
    return ASK[tool](q, await h.zone());
  },
};
