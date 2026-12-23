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
    empty: 'No estimates yet. Create one and it shows up here.',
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
  followup: { label: 'Send follow-up', icon: 'send' },
  book: { label: 'Book call', icon: 'calendar' },
  estimate: { label: 'Create estimate', icon: 'doc' },
  invoice: { label: 'Create invoice', icon: 'doc' },
};

const ICONS = {
  send: 'M4 12 20 4l-6 16-3-7-7-1Z', calendar: 'M5 6h14v14H5zM5 10h14M9 3v5M15 3v5',
  doc: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5', refresh: 'M19 8a8 8 0 1 0 1 6M20 4v5h-5',
  out: 'M14 5H6v14h8M11 12h9M17 9l3 3-3 3', back: 'M14 6l-6 6 6 6', close: 'M6 6l12 12M18 6 6 18',
  mute: 'M9.5 9.5v2a2.5 2.5 0 0 0 4 2M14.5 11V6.500a2.500 2.500 0 0 0-4.800-1M6.500 11.500a5.500 5.500 0 0 0 9 4.200M17.500 11.500c0 .8-.2 1.500-.5 2.200M12 17v3M4 4l16 16',
  keys: 'M4 7h16v10H4zM7.500 10.500h.01M11 10.500h.01M14.500 10.500h.01M8 14h8', min: 'M6 12h12',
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
  if (m.pending) return el('p', { class: 'figure wait', 'aria-label': 'Loading' }, '…');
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
  if (window.stopVoice) window.stopVoice();
  if (THEME.signInAt) { location.href = THEME.signInAt; return; }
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
    state.voice = Boolean(me.voice);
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
let kpiTurn = 0;
async function loadKpis(fresh) {
  const tab = state.tab;
  const mine = ++kpiTurn;
  $('kpis').replaceChildren(el('div', { class: 'card wide loading' }), el('div', { class: 'card loading' }));
  let k;
  try { k = await api('kpis', { tab, quick: 1, ...(fresh ? { fresh: 1 } : {}) }); } catch (e) {
    if (mine === kpiTurn && e.message !== 'signed out') $('kpis').replaceChildren(el('div', { class: 'card span' }, problem(e, () => loadKpis())));
    return;
  }
  if (mine !== kpiTurn) return;
  drawKpis(k);
  if (!k.pending) return;
  // Second pass for the slow call history. If it fails the rest still stands.
  try { k = await api('kpis', { tab }); } catch (e) {
    if (mine !== kpiTurn || e.message === 'signed out') return;
    for (const m of [...k.metrics, k.feature]) if (m.pending) Object.assign(m, { pending: false, value: null, note: 'Call history did not load' });
  }
  if (mine === kpiTurn) drawKpis(k);
}

function drawKpis(k) {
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
// Fill in, review exactly what will happen, then confirm. Nothing is sent
// before the confirm button on the review step.
const pad = (n) => String(n).padStart(2, '0');
const inDays = (n) => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const field = (label, input, hint) => el('label', { class: 'f' }, el('span', null, label), input, hint && el('small', null, hint));
const lines = (pairs) => el('dl', { class: 'review' }, pairs.filter((p) => p && p[1]).map(([k, v]) => el('div', null, el('dt', null, k), el('dd', null, v))));
const longDay = (v) => new Date(`${v}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function modal(title, ...kids) {
  $('modal').replaceChildren(...[
    el('button', { class: 'icon', type: 'button', 'aria-label': 'Close', onclick: () => $('modal').close() }, icon('close')),
    el('h2', { id: 'modalTitle' }, title), ...kids].flat().filter(Boolean));
  $('modal').setAttribute('aria-labelledby', 'modalTitle');
  if (!$('modal').open) $('modal').showModal();
  $('modal').scrollTop = 0;
}

async function confirmAction(name, c) {
  if (!c || !c.id) return pickPerson(name);
  return FORMS[name](c);
}

// Search the CRM for who this is about, when no record is open.
function pickPerson(name) {
  let wait; let mine = 0;
  const found = el('div', { class: 'found' });
  const input = el('input', { type: 'search', placeholder: 'Name, phone or email', autocomplete: 'off' });
  const look = async () => {
    const at = ++mine;
    try {
      const r = await api('list', { tab: 'leads', q: input.value.trim() });
      if (at !== mine) return;
      found.replaceChildren(...r.rows.slice(0, 8).map((p) => el('button', {
        type: 'button',
        onclick: async () => {
          found.replaceChildren(el('p', null, 'Opening…'));
          try { FORMS[name]((await api('detail', { tab: 'leads', id: p.id })).contact); } catch (e) { found.replaceChildren(problem(e, look)); }
        },
      }, el('strong', null, phone(p.title)), el('small', null, phone(p.sub)))));
      if (!r.rows.length) found.replaceChildren(el('p', null, 'No one matches. New people are added in GoHighLevel first.'));
    } catch (e) { if (at === mine && e.message !== 'signed out') found.replaceChildren(problem(e, look)); }
  };
  input.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(look, 300); });
  modal(`${ACTIONS[name].label} for who?`, input, found);
  input.focus();
  look();
}

// form: the fields. read(): returns { input, review, button, title } or throws
// an Error with what to fix.
function compose(name, c, title, form, read) {
  const error = el('p', { class: 'warn', role: 'alert', hidden: true });
  const box = el('form', { class: 'compose', novalidate: true }, form, error, el('div', { class: 'acts' },
    el('button', { class: 'btn', type: 'button', onclick: () => $('modal').close() }, 'Cancel'),
    el('button', { class: 'btn accent', type: 'submit' }, 'Review')));
  const show = () => modal(title, el('p', { class: 'for' }, 'For ', el('strong', null, phone(c.name))),
    c.dnd && el('p', { class: 'warn' }, 'Marked do not contact. Messages to them will be refused.'), box);
  box.addEventListener('submit', (e) => {
    e.preventDefault();
    try { error.hidden = true; review(name, read(), show); } catch (err) { error.textContent = err.message; error.hidden = false; }
  });
  show();
}

function review(name, r, back) {
  const key = crypto.randomUUID();
  const error = el('p', { class: 'warn', role: 'alert', hidden: true });
  const go = el('button', { class: 'btn accent', type: 'button' }, r.button);
  const edit = el('button', { class: 'btn', type: 'button', onclick: back }, 'Go back');
  go.addEventListener('click', async () => {
    go.disabled = true; edit.disabled = true; go.textContent = 'Working…';
    try {
      const out = await api('do', {}, { name, key, input: r.input });
      finished(out);
    } catch (e) {
      if (e.message === 'signed out') return;
      error.textContent = e.message; error.hidden = false;
      go.textContent = r.button; edit.disabled = false;
      // Stay off: going back and reviewing again is a deliberate second try.
    }
  });
  modal(r.title, r.review, r.effect && el('p', { class: 'off' }, r.effect), error, el('div', { class: 'acts' }, edit, go));
}

function finished(out) {
  modal(out.warning ? 'Saved, not sent' : 'Done', el('p', { class: out.warning ? 'warn' : null }, out.message.replace(/\+1\d{10}/g, phone)), el('div', { class: 'acts' },
    out.tab && out.tab !== state.tab && el('button', { class: 'btn', type: 'button', onclick: () => { $('modal').close(); location.hash = `#${out.tab}`; } }, `Open ${TABS[out.tab].label.toLowerCase()}`),
    el('button', { class: 'btn accent', type: 'button', onclick: () => $('modal').close() }, 'Close')));
  loadKpis(); loadList();
}

const pick = (name, options, value) => el('div', { class: 'pick' }, options.map(([v, label, off]) => el('label', null,
  el('input', { type: 'radio', name, value: v, checked: v === value, disabled: Boolean(off) }), el('span', null, label))));
const picked = (node) => (node.querySelector('input:checked') || {}).value;

const FORMS = {
  followup(c) {
    const how = pick('how', [['sms', 'Text', !c.phone], ['email', 'Email', !c.email]], c.phone ? 'sms' : 'email');
    const subject = field('Subject', el('input', { type: 'text', maxlength: 200 }));
    const body = el('textarea', { rows: 5, maxlength: 10000, placeholder: 'Write what you want to say' });
    const sync = () => { subject.hidden = picked(how) !== 'email'; };
    how.addEventListener('change', sync); sync();
    if (!c.phone && !c.email) return modal('Send follow-up', el('p', null, `${phone(c.name)} has no phone number or email saved, so there is no way to reach them from here.`));
    compose('followup', c, 'Send follow-up', [how, subject, field('Message', body)], () => {
      const channel = picked(how); const message = body.value.trim(); const sub = subject.querySelector('input').value.trim();
      if (!message) throw new Error('Write a message first.');
      if (channel === 'email' && !sub) throw new Error('Add a subject line.');
      if (channel === 'sms' && message.length > 1200) throw new Error('Texts can be up to 1,200 characters.');
      return {
        title: channel === 'sms' ? 'Send this text?' : 'Send this email?', button: channel === 'sms' ? 'Send text' : 'Send email',
        input: { contactId: c.id, channel, subject: sub, message },
        review: [lines([['To', phone(c.name)], [channel === 'sms' ? 'Phone' : 'Email', channel === 'sms' ? phone(c.phone) : c.email], channel === 'email' && ['Subject', sub]]), el('blockquote', null, message)],
        effect: 'This goes out right away and can\'t be taken back.',
      };
    });
  },

  async book(c) {
    modal('Book call', el('p', null, 'Checking your open times…'));
    let cals;
    try { cals = await api('calendars'); } catch (e) { if (e.message !== 'signed out') modal('Book call', problem(e, () => FORMS.book(c))); return; }
    if (!$('modal').open) return;
    if (!cals.length) { modal('Book call', el('p', null, 'None of your calendars have an opening in the next two weeks.')); return; }
    const cal = el('select', null, cals.map((x) => el('option', { value: x.id }, x.name)));
    const date = el('select'); const time_ = el('select');
    const now = () => cals.find((x) => x.id === cal.value);
    const label = (s) => when(s, { weekday: 'long', month: 'short', day: 'numeric' });
    const times = () => time_.replaceChildren(...now().slots.filter((s) => label(s) === date.value).map((s) => el('option', { value: s }, time(s))));
    const days = () => { date.replaceChildren(...[...new Set(now().slots.map(label))].map((d) => el('option', { value: d }, d))); times(); };
    cal.addEventListener('change', days); date.addEventListener('change', times); days();
    compose('book', c, 'Book call', [field('Calendar', cal), el('div', { class: 'two' }, field('Day', date), field('Time', time_))], () => ({
      title: 'Book this call?', button: 'Book call',
      input: { contactId: c.id, calendarId: cal.value, startTime: time_.value },
      review: lines([['With', phone(c.name)], ['Calendar', now().name], ['When', `${label(time_.value)}, ${time(time_.value)}`], ['Reaches them at', [phone(c.phone), c.email].filter(Boolean).join(', ')]]),
      effect: 'They get your calendar\'s usual confirmation and reminders.',
    }));
  },

  invoice: (c) => bill(c, 'invoice'),
  estimate: (c) => bill(c, 'estimate'),
};

function bill(c, kind) {
  const isInvoice = kind === 'invoice';
  const title = el('input', { type: 'text', maxlength: 40, placeholder: isInvoice ? 'Website edits' : 'New website' });
  const rows = el('div', { class: 'items' });
  const total = el('p', { class: 'sum' });
  const fee = el('input', { type: 'checkbox' });
  const items = () => [...rows.children].map((r) => {
    const [n, q, a] = r.querySelectorAll('input');
    return { name: n.value.trim(), qty: Number(q.value), amount: Number(a.value) };
  });
  const sums = () => {
    const sub = items().reduce((n, i) => n + (i.qty * i.amount || 0), 0);
    const extra = fee.checked ? Math.round(sub * THEME.processingFee) / 100 : 0;
    return { sub, extra, total: sub + extra };
  };
  const tally = () => total.replaceChildren('Total ', money(sums().total));
  const add = () => {
    const r = el('div', { class: 'item' },
      el('input', { type: 'text', maxlength: 100, placeholder: 'What it is for', 'aria-label': 'Item name' }),
      el('input', { type: 'number', min: 1, max: 999, step: 1, value: 1, 'aria-label': 'Quantity' }),
      el('input', { type: 'number', min: 0.01, step: 0.01, placeholder: '0.00', 'aria-label': 'Price each' }),
      el('button', { type: 'button', class: 'icon', 'aria-label': 'Remove item', onclick: () => { if (rows.children.length > 1) r.remove(); tally(); } }, icon('close')));
    rows.append(r);
  };
  add(); rows.addEventListener('input', tally); fee.addEventListener('change', tally); tally();
  const date = el('input', { type: 'date', min: inDays(0), value: inDays(isInvoice ? 7 : 30) });
  const terms = el('textarea', { rows: 2, maxlength: 2000 });
  const how = pick('how', [['draft', 'Save draft'], ['email', 'Email it', !c.email], ['sms', 'Text it', !c.phone], ['sms_and_email', 'Both', !c.email || !c.phone]], 'draft');

  compose(kind, c, isInvoice ? 'Create invoice' : 'Create estimate', [
    field('Title', title),
    el('div', { class: 'f' }, el('span', null, 'Items (name, quantity, price each)'), rows,
      el('button', { type: 'button', class: 'btn small', onclick: add }, 'Add another item')),
    THEME.processingFee && el('label', { class: 'check' }, fee, ` Add the ${THEME.processingFee}% processing fee`),
    total,
    field(isInvoice ? 'Due date' : 'Good until', date),
    field('Notes and terms (optional)', terms),
    el('div', { class: 'f' }, el('span', null, 'What to do with it'), how),
  ], () => {
    const list = items(); const t = sums(); const deliver = picked(how);
    if (!title.value.trim()) throw new Error('Add a title.');
    list.forEach((i) => {
      if (!i.name) throw new Error('Every item needs a name.');
      if (!Number.isInteger(i.qty) || i.qty < 1) throw new Error(`Check the quantity for ${i.name}.`);
      if (!(i.amount > 0)) throw new Error(`Add a price for ${i.name}.`);
    });
    if (!date.value || date.value < inDays(0)) throw new Error(isInvoice ? 'The due date has to be today or later.' : 'The date has to be today or later.');
    const to = { draft: 'Nobody yet, saved as a draft', email: c.email, sms: phone(c.phone), sms_and_email: `${phone(c.phone)} and ${c.email}` }[deliver];
    const verb = deliver === 'draft' ? 'Save draft' : `Send ${kind}`;
    return {
      title: deliver === 'draft' ? `Save this ${kind}?` : `Send this ${kind}?`, button: `${verb}, $${cash(t.total)}`,
      input: { contactId: c.id, title: title.value, items: list, fee: fee.checked ? THEME.processingFee : 0, date: date.value, terms: terms.value, deliver },
      review: [lines([[isInvoice ? 'Billing' : 'For', phone(c.name)], ['Goes to', to], ['Title', title.value.trim()], [isInvoice ? 'Due' : 'Good until', longDay(date.value)]]),
        el('ul', { class: 'lines' }, list.map((i) => el('li', null, el('span', null, i.qty > 1 ? `${i.name} (${i.qty} at $${cash(i.amount)})` : i.name), money(i.qty * i.amount))),
          t.extra > 0 && el('li', null, el('span', null, `Processing fee (${THEME.processingFee}%)`), money(t.extra)),
          el('li', { class: 'total' }, el('span', null, 'Total'), money(t.total))),
        terms.value.trim() && el('blockquote', null, terms.value.trim())],
      effect: deliver === 'draft' ? 'You can send it later from GoHighLevel.' : isInvoice ? 'They get a link to pay right away.' : 'They get a link to view and accept it.',
    };
  });
}

$('modal').addEventListener('click', (e) => { if (e.target === $('modal') && !$('modal').querySelector('.compose')) $('modal').close(); });

// ---------- wiring ----------
let typing;
$('filters').addEventListener('submit', (e) => e.preventDefault());
$('q').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { pickNone(); loadList(); }, 350); });
for (const id of ['customer', 'from', 'to']) $(id).addEventListener('change', () => { pickNone(); loadList(); });
$('clear').addEventListener('click', () => { $('filters').reset(); pickNone(); loadList(); });
$('refresh').addEventListener('click', async () => { await loadKpis(true); loadList(); });

for (const img of document.querySelectorAll('[data-logo]')) img.src = THEME.logo;
for (const n of document.querySelectorAll('[data-name]')) n.textContent = THEME.name;
if (THEME.home) $('home').replaceChildren(icon('back'), THEME.home.label); else $('home').hidden = true;
if (THEME.home) $('home').href = THEME.home.href;
$('refresh').append(icon('refresh'));
$('logout').append(icon('out'));

begin();
