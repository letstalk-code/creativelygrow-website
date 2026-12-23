// Portal front end. Talks only to /api/portal, never to GoHighLevel directly.
// All record text goes in through textContent, so a contact's name or message
// can never run as code here.
const THEME = window.PORTAL_THEME;
const $ = (id) => document.getElementById(id);

const TABS = {
  leads: {
    label: 'Leads', one: 'lead', create: null, search: 'Search name, phone or email',
    statuses: [['inbound', 'Leads'], ['new', 'This week'], ['pipeline', 'In pipeline'], ['list', 'Outreach list'], ['', 'All']],
    actions: ['followup', 'book', 'estimate', 'invoice'],
    empty: 'No leads here. Try another filter or a wider date range.',
  },
  estimates: {
    label: 'Estimates', one: 'estimate', create: 'estimate', search: 'Search name or estimate number',
    statuses: [['', 'All'], ['draft', 'Draft'], ['sent', 'Open'], ['accepted', 'Accepted'], ['declined', 'Declined']],
    actions: ['followup', 'book', 'invoice'],
    empty: 'No estimates yet. Ones you create in GoHighLevel show up here.',
  },
  invoices: {
    label: 'Invoices', one: 'invoice', create: 'invoice', search: 'Search name or invoice number',
    statuses: [['', 'All'], ['draft', 'Draft'], ['unpaid', 'Unpaid'], ['overdue', 'Overdue'], ['paid', 'Paid']],
    actions: ['followup', 'book', 'invoice'],
    empty: 'No invoices match.',
  },
  payments: {
    label: 'Payments', one: 'payment', create: 'invoice', search: 'Search name or payment',
    statuses: [['', 'All'], ['paid', 'Paid'], ['failed', 'Failed'], ['refunded', 'Refunded']],
    actions: ['followup', 'book', 'invoice'],
    empty: 'No payments match.',
  },
  calendar: {
    label: 'Calendar', one: 'appointment', create: 'book', search: 'Search appointments',
    statuses: [['upcoming', 'Upcoming'], ['past', 'Past'], ['cancelled', 'Cancelled'], ['', 'All']],
    actions: ['followup', 'book'],
    empty: 'Nothing booked here. New bookings from your calendars show up on their own.',
  },
  messages: {
    label: 'Messages', one: 'conversation', create: null, search: 'Search conversations',
    statuses: [['', 'All'], ['unread', 'Unread']],
    actions: ['followup', 'book', 'estimate'],
    empty: 'No conversations match.',
  },
};

if (!THEME.outreachList) TABS.leads.statuses = TABS.leads.statuses.filter(([k]) => k !== 'list');

const ACTIONS = {
  followup: { label: 'Send follow-up', icon: 'send', ask: 'Send this follow-up?', effect: 'This texts or emails a real person.', message: true },
  book: { label: 'Book call', icon: 'calendar', ask: 'Book this call?', effect: 'This adds the call to your calendar and sends them a confirmation.' },
  estimate: { label: 'Create estimate', icon: 'doc', ask: 'Create this estimate?', effect: 'This can email or text the estimate to them.' },
  invoice: { label: 'Create invoice', icon: 'doc', ask: 'Create this invoice?', effect: 'This bills a real person.' },
};

const ICONS = {
  send: 'M4 12 20 4l-6 16-3-7-7-1Z', calendar: 'M5 6h14v14H5zM5 10h14M9 3v5M15 3v5',
  doc: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5', refresh: 'M19 8a8 8 0 1 0 1 6M20 4v5h-5',
  out: 'M14 5H6v14h8M11 12h9M17 9l3 3-3 3', back: 'M14 6l-6 6 6 6', close: 'M6 6l12 12M18 6 6 18',
  mic: 'M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4ZM6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3',
};

const state = { tab: 'leads', id: null, status: {}, zone: 'America/New_York', rows: [], next: null };
let turn = 0;       // goes up on every list load, so late answers are dropped
let detailTurn = 0;

// ---------- building blocks ----------
function el(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) node.style.setProperty(p, x);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return node;
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

const when = (v, opts) => new Date(v).toLocaleString('en-US', { timeZone: state.zone, ...opts });
function day(v) {
  if (!v) return '';
  const year = when(v, { year: 'numeric' }) === when(Date.now(), { year: 'numeric' }) ? undefined : 'numeric';
  return when(v, { month: 'short', day: 'numeric', year });
}
const time = (v) => when(v, { hour: 'numeric', minute: '2-digit' });
const cash = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n, cls = 'money') => el('span', { class: cls }, el('i', null, '$'), cash(n));
// +17275551234 reads as (727) 555-1234
const phone = (v) => String(v || '').replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');
const initials = (name) => {
  const w = String(name || '').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  return w.length ? (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase() : '#';
};
const face = (name) => el('span', { class: 'face', title: name, 'aria-hidden': 'true' }, initials(name));
const chip = (status) => status && el('span', { class: 'chip', 'data-s': status }, status[0].toUpperCase() + status.slice(1));

function figure(m) {
  if (m.value === null) return el('p', { class: 'figure' }, 'None yet');
  if (m.format === 'money') return el('p', { class: 'figure' }, money(m.value));
  if (m.format === 'days') {
    const n = m.value < 10 ? Math.round(m.value * 10) / 10 : Math.round(m.value);
    return el('p', { class: 'figure' }, String(n), el('i', null, n === 1 ? ' day' : ' days'));
  }
  return el('p', { class: 'figure' }, m.value.toLocaleString('en-US'));
}

// ---------- server ----------
async function api(action, params = {}, post) {
  let res;
  try {
    res = await fetch('/api/portal?' + new URLSearchParams({ action, ...params }), post
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(post) } : {});
  } catch {
    throw new Error('No connection. Check your internet and try again.');
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && action !== 'login') { showLogin(); throw new Error('signed out'); }
  if (!res.ok) throw new Error(body.error || 'Something went wrong loading this.');
  return body;
}

const problem = (e, retry) => el('div', { class: 'empty', role: 'alert' },
  el('p', null, e.message), el('button', { class: 'btn small', type: 'button', onclick: retry }, 'Try again'));

// ---------- sign in ----------
function showLogin() {
  $('app').hidden = true;
  $('login').hidden = false;
  $('kpis').replaceChildren(); $('list').replaceChildren(); $('detail').replaceChildren();
  if ($('modal').open) $('modal').close();
  $('password').focus();
}

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginError').textContent = '';
  try {
    await api('login', {}, { password: $('password').value });
    $('password').value = '';
    start();
  } catch (err) { $('loginError').textContent = err.message; }
});

$('logout').addEventListener('click', async () => {
  // Same password as the admin area, so signing out here signs out there too.
  if (THEME.adminKey) sessionStorage.removeItem(THEME.adminKey);
  try { await api('logout', {}, {}); showLogin(); } catch (e) { if (e.message !== 'signed out') alert(e.message); }
});

// Coming from the admin area in the same tab, use the sign-in already made there.
async function begin() {
  const key = THEME.adminKey && sessionStorage.getItem(THEME.adminKey);
  if (key) await api('login', {}, { password: key }).catch(() => {});
  start();
}

async function start() {
  try {
    const me = await api('me');
    state.zone = me.timezone || state.zone;
  } catch (e) {
    if (e.message === 'signed out') return;
  }
  $('login').hidden = true;
  $('app').hidden = false;
  route(true);
}

// ---------- navigation: #invoices or #invoices/<id> ----------
function route(force) {
  const [tab, id] = location.hash.slice(1).split('/');
  const next = TABS[tab] ? tab : 'leads';
  const changed = force === true || next !== state.tab;
  state.tab = next;
  state.id = id || null;
  if (changed) openTab(); else openDetail();
}
window.addEventListener('hashchange', () => { if (!$('app').hidden) route(); });

function openTab() {
  const t = TABS[state.tab];
  document.title = `${t.label} | ${THEME.name}`;
  $('title').textContent = t.label;
  $('nav').replaceChildren(...Object.entries(TABS).map(([k, x]) =>
    el('a', { href: `#${k}`, 'aria-current': k === state.tab ? 'page' : null }, x.label)));
  const nav = $('nav'); const on = nav.querySelector('[aria-current]');
  nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;

  $('create').hidden = !t.create;
  if (t.create) {
    $('create').replaceChildren(icon(ACTIONS[t.create].icon), ACTIONS[t.create].label);
    $('create').onclick = () => confirmAction(t.create, null);
  }
  $('q').placeholder = t.search;
  $('filters').reset();
  $('customer').replaceChildren();
  if (state.status[state.tab] === undefined) state.status[state.tab] = t.statuses[0][0];
  loadKpis();
  loadList();
}

// ---------- KPI cards ----------
async function loadKpis(fresh) {
  const tab = state.tab;
  $('kpis').replaceChildren(el('div', { class: 'card wide loading' }), el('div', { class: 'card loading' }));
  let k;
  try { k = await api('kpis', { tab, ...(fresh ? { fresh: 1 } : {}) }); } catch (e) {
    if (tab === state.tab && e.message !== 'signed out') $('kpis').replaceChildren(el('div', { class: 'card span' }, problem(e, () => loadKpis())));
    return;
  }
  if (tab !== state.tab) return;

  const top = Math.max(...k.feature.months.map((m) => m.value), 0);
  const short = (n) => (k.feature.format === 'money'
    ? '$' + (n >= 10000 ? (n / 1000).toFixed(1) + 'k' : Math.round(n).toLocaleString('en-US')) : n.toLocaleString('en-US'));

  $('kpis').replaceChildren(
    el('div', { class: 'card wide' }, k.metrics.map((m) => el('div', { class: 'metric' },
      el('h3', null, m.label), figure(m),
      el('div', { class: 'bar' }, el('span', { style: { width: `${Math.round(m.fill * 100)}%` } })),
      el('p', { class: 'note' }, m.note),
      el('div', { class: 'faces' }, m.people.map(face))))),
    el('div', { class: 'card feature' },
      el('div', null, el('h3', null, k.feature.label), figure(k.feature)),
      el('ol', { class: 'months', 'aria-label': 'Last four months' }, k.feature.months.map((m, i, all) => el('li', {
        class: i === all.length - 1 ? 'now' : null,
        style: { '--h': top ? m.value / top : 0 },
      }, el('b', null, short(m.value)), el('span', null, m.label))))));
}

// ---------- list ----------
const filters = () => ({
  status: state.status[state.tab], q: $('q').value.trim(), customer: $('customer').value,
  from: $('from').value, to: $('to').value,
});

function drawStatuses(counts) {
  $('statuses').replaceChildren(...TABS[state.tab].statuses.map(([key, label]) => el('button', {
    type: 'button', 'aria-pressed': String(key === state.status[state.tab]),
    onclick: () => { state.status[state.tab] = key; pickNone(); loadList(); },
  }, label, counts && key && counts[key] ? el('b', null, String(counts[key])) : null)));
}

// Changing a filter lets go of the open record, so the first match opens instead.
function pickNone() {
  state.id = null;
  history.replaceState(null, '', `#${state.tab}`);
  $('work').classList.remove('open');
}

async function loadList(more) {
  const mine = ++turn;
  const t = TABS[state.tab];
  const f = filters();
  $('clear').hidden = !(f.q || f.customer || f.from || f.to);
  if (!more) {
    state.rows = [];
    drawStatuses();
    const s = t.statuses.find(([k]) => k === f.status);
    $('listTitle').textContent = f.status ? s[1] : `All ${t.label.toLowerCase()}`;
    $('list').replaceChildren(...Array.from({ length: 6 }, () => el('div', { class: 'row loading' })));
    detailTurn++;
    $('detail').replaceChildren();
  }
  let r;
  try {
    r = await api('list', {
      tab: state.tab, ...f, statuses: t.statuses.map(([k]) => k).filter(Boolean).join(','),
      cursor: more ? state.next : '',
    });
  } catch (e) {
    if (mine === turn && e.message !== 'signed out') $('list').replaceChildren(problem(e, () => loadList()));
    return;
  }
  if (mine !== turn) return;

  state.rows.push(...r.rows);
  state.next = r.next;
  if (r.counts) drawStatuses(r.counts);
  if (r.total !== null && !more) $('listTitle').append(el('span', null, ` ${r.total.toLocaleString('en-US')}`));

  $('customerField').hidden = !(r.customers && r.customers.length);
  if (r.customers && !$('customer').options.length) {
    $('customer').replaceChildren(el('option', { value: '' }, 'All customers'),
      ...r.customers.map((c) => el('option', { value: c.id }, c.name)));
  }
  drawRows();
  if (!more) openDetail();
}

function drawRows() {
  const showMoney = state.rows.some((r) => r.amount !== null && r.amount !== undefined);
  $('list').replaceChildren(...state.rows.map((r) => el('a', {
    class: 'row' + (showMoney ? ' has-money' : ''), href: `#${state.tab}/${r.id}`, 'data-id': r.id,
    onclick: () => $('work').classList.add('open'),
  },
  face(r.title),
  el('span', { class: 'who' }, el('strong', null, phone(r.title)), el('small', null, phone(r.sub))),
  el('span', { class: 'meta' }, chip(r.status),
    el('small', null, [r.dateLabel, day(r.date), r.withTime ? time(r.date) : ''].filter(Boolean).join(' '))),
  showMoney && (r.amount !== null && r.amount !== undefined ? money(r.amount) : el('span', null)))));

  if (!state.rows.length) $('list').append(el('div', { class: 'empty' }, el('p', null, TABS[state.tab].empty)));
  if (state.next) {
    const b = el('button', { class: 'btn small', type: 'button', onclick: () => { b.disabled = true; loadList(true); } }, 'Show more');
    $('list').append(el('div', { class: 'more' }, b));
  }
  markRow();
}

function markRow() {
  const open = state.id || (state.rows[0] && state.rows[0].id);
  for (const a of $('list').querySelectorAll('a')) {
    if (a.dataset.id === open) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  }
}

// ---------- detail ----------
async function openDetail() {
  const mine = ++detailTurn;
  const id = state.id || (state.rows[0] && state.rows[0].id);
  $('work').classList.toggle('open', Boolean(state.id));
  markRow();
  if (!id) {
    $('detail').replaceChildren(el('div', { class: 'empty' }, el('p', null, `The ${TABS[state.tab].one} you pick shows up here.`)));
    return;
  }
  $('detail').replaceChildren(el('div', { class: 'loading fill' }));
  let d;
  try { d = await api('detail', { tab: state.tab, id }); } catch (e) {
    if (mine === detailTurn && e.message !== 'signed out') $('detail').replaceChildren(backLink(), problem(e, openDetail));
    return;
  }
  if (mine === detailTurn) drawDetail(d);
}

const backLink = () => el('a', { class: 'back', href: `#${state.tab}` }, icon('back'), `All ${TABS[state.tab].label.toLowerCase()}`);

function factText([, v, type]) {
  if (type === 'datetime') return `${day(v)}, ${time(v)}`;
  return type === 'date' ? day(v) : String(v);
}

function block(title, ...kids) { return el('section', { class: 'block' }, el('h4', null, title), ...kids); }

function drawDetail(d) {
  const c = d.contact || (d.fallbackName ? { name: d.fallbackName } : null);
  const heading = d.kind === 'Conversation' ? (c && c.name) || d.number || 'Conversation' : d.number;
  const facts = d.facts.filter((f) => f[1]);
  const isPerson = ['Lead', 'Conversation'].includes(d.kind);

  const parts = [
    backLink(),
    el('header', { class: 'd-head' },
      el('div', null,
        !isPerson && el('p', { class: 'soft' }, d.kind),
        el('h3', null, phone(heading), ' ', chip(d.status)),
        d.name && el('p', { class: 'soft' }, d.name)),
      c && el('div', { class: 'customer' }, !isPerson && face(c.name),
        el('div', null, !isPerson && el('strong', null, phone(c.name)),
          c.company && el('small', null, c.company),
          c.phone && el('a', { href: `tel:${c.phone}` }, phone(c.phone)),
          c.email && el('a', { href: `mailto:${c.email}` }, c.email)))),
    c && c.dnd && el('p', { class: 'warn' }, 'Marked do not contact. Check before you reach out.'),
    d.problem && el('p', { class: 'warn' }, `Why it failed: ${d.problem}`),
    facts.length > 0 && el('dl', { class: 'facts' }, facts.map((f) => el('div', null, el('dt', null, f[0]), el('dd', null, factText(f))))),
  ];

  if (d.items && d.items.length) {
    parts.push(el('div', { class: 'tiles' }, d.items.map((i) => el('div', { class: 'tile' },
      money(i.total), el('p', null, i.name), i.note && i.note !== i.name && el('small', null, i.note),
      i.qty > 1 && el('small', null, `${i.qty} at $${cash(i.amount)}`)))));
  }
  if (d.pipeline && d.pipeline.length) {
    parts.push(el('div', { class: 'tiles' }, d.pipeline.map((p) => el('div', { class: 'tile' },
      p.value ? money(p.value) : el('span', { class: 'money' }, p.stage || 'Open'),
      el('p', null, p.value ? p.stage : p.name), p.value ? el('small', null, p.name) : null))));
  }
  if (d.kind === 'Lead' && c.tags && c.tags.length) parts.push(block('Tags', el('div', { class: 'tags' }, c.tags.map((t) => el('span', null, t)))));
  if (d.appointments && d.appointments.length) {
    parts.push(block('Appointments', el('ul', { class: 'lines' }, d.appointments.map((a) => el('li', null,
      el('span', null, a.title || 'Appointment'), el('span', null, `${day(a.date)}, ${time(a.date)}`))))));
  }
  if (d.payments && d.payments.length) {
    parts.push(block('Payments', el('ul', { class: 'lines' }, d.payments.map((p) => el('li', null,
      el('span', null, day(p.date)), chip(p.status), money(p.amount))))));
  }
  if (d.note) parts.push(block('Notes', el('p', { class: 'text' }, d.note)));
  if (d.messages) {
    parts.push(el('div', { class: 'thread', tabindex: 0, 'aria-label': 'Messages' }, d.messages.map((m) => el('div', { class: 'msg' + (m.out ? ' out' : '') },
      el('p', null, m.text || (m.files ? '' : 'No text')),
      m.files > 0 && el('small', null, `${m.files} attached, open in GoHighLevel to view`),
      el('small', null, `${m.channel}${m.auto ? ', automatic' : ''}, ${day(m.date)} ${time(m.date)}`)))));
  }

  const names = TABS[state.tab].actions;
  parts.push(el('footer', { class: 'd-foot' },
    d.totals && el('dl', null, d.totals.map(([k, v]) => el('div', null, el('dt', null, k), el('dd', null, money(v))))),
    el('div', { class: 'acts' }, names.map((a, i) => el('button', {
      class: 'btn ' + (i === 0 ? 'accent' : 'ghost'), type: 'button', onclick: () => confirmAction(a, c),
    }, icon(ACTIONS[a].icon), ACTIONS[a].label)))));

  $('detail').replaceChildren(...parts.filter(Boolean));
  const thread = $('detail').querySelector('.thread');
  if (thread) thread.scrollTop = thread.scrollHeight;
}

// ---------- approval gate ----------
// Every action that texts, emails or bills someone goes through here. In this
// version nothing is wired behind it: the final button stays off, and the
// server refuses anything but reads.
function confirmAction(name, c) {
  const a = ACTIONS[name];
  const close = () => $('modal').close();
  const reach = c && [phone(c.phone), c.email].filter(Boolean).join(', ');
  $('modal').replaceChildren(...[
    el('button', { class: 'icon', type: 'button', 'aria-label': 'Close', onclick: close }, icon('close')),
    el('h2', { id: 'modalTitle' }, a.ask),
    el('p', null, a.effect),
    el('dl', { class: 'facts' },
      el('div', null, el('dt', null, 'Who'), el('dd', null, c ? phone(c.name) : 'You choose the customer here')),
      reach && el('div', null, el('dt', null, 'Reaches them at'), el('dd', null, reach))),
    c && c.dnd && el('p', { class: 'warn' }, 'Marked do not contact.'),
    a.message && el('label', { class: 'message' }, 'Message', el('textarea', { rows: 4, placeholder: 'Write what you want to say' })),
    el('p', { class: 'off' }, 'This is a preview. Actions are turned off, so nothing will be sent.'),
    el('div', { class: 'acts' },
      el('button', { class: 'btn', type: 'button', onclick: close }, 'Cancel'),
      el('button', { class: 'btn accent', type: 'button', disabled: true }, a.label)),
  ].filter(Boolean));
  $('modal').setAttribute('aria-labelledby', 'modalTitle');
  $('modal').showModal();
}
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) $('modal').close(); });

// ---------- wiring ----------
let typing;
$('filters').addEventListener('submit', (e) => e.preventDefault());
$('q').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { pickNone(); loadList(); }, 350); });
for (const id of ['customer', 'from', 'to']) $(id).addEventListener('change', () => { pickNone(); loadList(); });
$('clear').addEventListener('click', () => { $('filters').reset(); pickNone(); loadList(); });
$('refresh').addEventListener('click', async () => { await loadKpis(true); loadList(); });

for (const img of document.querySelectorAll('[data-logo]')) img.src = THEME.logo;
for (const n of document.querySelectorAll('[data-name]')) n.textContent = THEME.name;
$('refresh').append(icon('refresh'));
$('logout').append(icon('out'));
$('voiceSlot').append(icon('mic'));

begin();
