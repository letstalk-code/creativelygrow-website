// Voice assistant. Loads after portal.js and uses its helpers.
//
// The microphone and the paid session exist only between Start and Stop. A
// session also ends after 60 quiet seconds, on sign-out, and when the page goes.
//
// The agent never sends, bills or books anything itself. It can only put a card
// on screen. The card runs after a click on Confirm, or after this file (not the
// agent) hears a clear yes that came after the card was read out.
(() => {
  const VOICE = THEME.voice;
  if (!VOICE) { $('voiceBtn').hidden = true; return; }

  const QUIET_LIMIT = 60000;
  const HINTS = ['What did I miss today?', 'Who should I reach out to?', 'Who still owes me money?', 'When am I free on Friday?'];
  const LABEL = { idle: 'Ready', connecting: 'Connecting', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };

  const v = { session: null, run: 0, mode: 'idle', muted: false, typing: false, textOnly: false, lastSound: 0, busy: 0, card: null, said: { user: null, agent: null } };

  // ---------- drawer ----------
  const orb = el('span', { class: 'orb', 'data-s': 'idle', 'aria-hidden': 'true' });
  const status = el('small', { role: 'status' }, LABEL.idle);
  const log = el('div', { class: 'v-log', 'aria-live': 'polite', 'aria-label': 'Transcript', tabindex: 0 });
  const slot = el('div');
  const type = el('input', { type: 'text', placeholder: 'Type instead of talking', 'aria-label': 'Message to the assistant', maxlength: 500, autocomplete: 'off' });
  const typeRow = el('form', { class: 'v-type', hidden: true, onsubmit: (e) => { e.preventDefault(); sendTyped(); } }, type,
    el('button', { class: 'icon', type: 'submit', 'aria-label': 'Send' }, icon('send')));
  const main = el('button', { class: 'btn accent', type: 'button', onclick: () => (v.mode === 'idle' ? start() : stop()) }, 'Start');
  const muteBtn = el('button', { class: 'icon', type: 'button', 'aria-label': 'Mute microphone', title: 'Mute microphone', 'aria-pressed': 'false', disabled: true, onclick: () => setMuted(!v.muted) }, icon('mute'));
  const typeBtn = el('button', { class: 'icon', type: 'button', 'aria-label': 'Quiet mode: type and read', title: 'Quiet mode: type and read', 'aria-pressed': 'false', onclick: () => setTyping(!v.typing) }, icon('keys'));
  const mini = el('button', { class: 'icon', type: 'button', 'aria-label': 'Shrink', title: 'Shrink', onclick: () => $('voice').classList.toggle('mini') }, icon('min'));

  $('voice').append(
    el('div', { class: 'v-head' }, orb, el('div', null, el('strong', null, 'Voice assistant'), status), mini,
      el('button', { class: 'icon', type: 'button', 'aria-label': 'Stop and close', title: 'Stop and close', onclick: () => { stop(); toggle(false); } }, icon('close'))),
    log, slot, typeRow, el('div', { class: 'v-foot' }, main, muteBtn, typeBtn));
  $('voiceBtn').append(icon('mic'));
  $('voiceBtn').addEventListener('click', () => {
    if ($('voice').classList.contains('mini')) { $('voice').classList.remove('mini'); return; }
    if ($('voice').hidden) toggle(true); else if (v.mode === 'idle') toggle(false); else $('voice').classList.add('mini');
  });

  function toggle(show) {
    $('voice').hidden = !show;
    $('voice').classList.remove('mini');
    $('voiceBtn').setAttribute('aria-expanded', String(show));
    if (show && !log.children.length) hints();
    if (show) main.focus();
  }

  function hints() {
    log.replaceChildren(el('div', { class: 'v-hint' }, state.voice
      ? [el('p', null, 'Press Start and ask something like:'), el('ul', null, HINTS.map((t) => el('li', null, t)))]
      : el('p', null, 'The voice assistant needs an ElevenLabs key and agent before it can start.')));
    main.disabled = !state.voice;
  }

  function setMode(mode) {
    v.mode = mode;
    orb.dataset.s = mode;
    status.textContent = mode === 'listening' && v.typing ? 'Waiting for you to type' : mode === 'listening' && v.muted ? 'Microphone muted' : LABEL[mode];
    main.textContent = mode === 'idle' ? 'Start' : 'Stop';
    main.classList.toggle('accent', mode === 'idle');
    main.classList.toggle('ghost', mode !== 'idle');
    muteBtn.disabled = ['idle', 'connecting'].includes(mode) || v.textOnly || v.typing;
    $('voiceBtn').dataset.state = mode === 'idle' ? '' : 'live';
  }

  function say(who, text) {
    if (!text) return;
    log.append(el('div', { class: 'msg' + (who === 'user' ? ' out' : '') }, el('p', null, text)));
    log.scrollTop = log.scrollHeight;
  }
  function note(text) { log.append(el('p', { class: 'did' }, text)); log.scrollTop = log.scrollHeight; }

  // ---------- quiet rooms ----------
  function setMuted(on) {
    v.muted = on;
    muteBtn.setAttribute('aria-pressed', String(on));
    if (v.session && !v.textOnly) v.session.setMicMuted(on || v.typing);
    if (v.mode === 'listening') setMode('listening');
  }
  // Typing mode silences both directions without dropping the conversation.
  function setTyping(on) {
    if (v.textOnly && v.session && !on) { note('Press Stop, then Start, to switch to talking.'); return; }
    v.typing = on;
    typeBtn.setAttribute('aria-pressed', String(on));
    typeRow.hidden = !on;
    if (v.session && !v.textOnly) { v.session.setMicMuted(on || v.muted); v.session.setVolume({ volume: on ? 0 : 1 }); }
    setMode(v.mode);
    if (on) type.focus();
  }
  function sendTyped() {
    const text = type.value.trim();
    if (!text) return;
    if (!v.session) { note('Press Start first.'); return; }
    type.value = '';
    heard('user', text);
    v.session.sendUserMessage(text);
  }

  // ---------- session ----------
  let sdk;
  function loadSdk() {
    sdk = sdk || new Promise((ok, bad) => {
      document.head.append(el('script', { src: 'voice-sdk.js?v=1', onload: () => ok(window.ElevenLabsClient), onerror: () => { sdk = null; bad(new Error('The voice library did not load. Check your connection.')); } }));
    });
    return sdk;
  }

  async function start() {
    const run = ++v.run;
    const gone = () => run !== v.run;
    v.textOnly = v.typing;
    v.said = { user: null, agent: null };
    log.replaceChildren(); dropCard();
    setMode('connecting');
    try {
      if (!v.textOnly) {
        // Ask before anything is billed, so a "no" costs nothing.
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
          throw new Error('The microphone is blocked. Allow it in your browser, or use quiet mode to type.');
        });
        mic.getTracks().forEach((t) => t.stop());
        if (gone()) return;
      }
      const { Conversation } = await loadSdk();
      if (gone()) return;
      const { signedUrl } = await api('voice-start', {}, {});
      if (gone()) return;
      const session = await Conversation.startSession({
        signedUrl, connectionType: 'websocket', libsampleratePath: new URL('voice-resample.js?v=1', location.href).href, textOnly: v.textOnly, stripAudioTags: true, clientTools: TOOLS,
        dynamicVariables: { today: when(Date.now(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }), now: time(Date.now()), today_iso: isoDay() },
        onMessage: (m) => { if (!gone()) onMessage(m); },
        onModeChange: ({ mode }) => {
          if (gone() || v.mode === 'idle') return;
          active();
          if (mode === 'speaking') setMode('speaking'); else if (!v.busy) setMode('listening');
        },
        onVadScore: ({ vadScore }) => { if (!gone() && vadScore > 0.6 && !v.muted) active(); },
        onError: (message) => { if (!gone()) { console.error('voice', message); note('The connection had a problem. If it stops answering, press Stop and Start.'); } },
        onDisconnect: (d) => { if (!gone()) ended(d && d.reason === 'error' ? 'The connection dropped.' : 'Conversation ended.'); },
      });
      // Stop was pressed while this was still connecting.
      if (gone()) { session.endSession().catch(() => {}); return; }
      v.session = session;
      if (v.typing && !v.textOnly) { session.setMicMuted(true); session.setVolume({ volume: 0 }); }
      if (v.muted && !v.textOnly) session.setMicMuted(true);
      active(); watch();
      setMode(v.mode === 'speaking' ? 'speaking' : 'listening');
    } catch (e) {
      if (gone()) return;
      v.run++; setMode('idle');
      if (e.message !== 'signed out') note(e.message);
    }
  }

  function stop(why) {
    const session = v.session;
    if (v.mode === 'idle') return;
    ended(why || 'Stopped.');
    if (session) session.endSession().catch(() => {});
  }
  // Sign-out: stop, close, and leave no transcript behind on the sign-in screen.
  window.stopVoice = () => { stop(); toggle(false); log.replaceChildren(); dropCard(); };
  window.addEventListener('pagehide', () => stop());

  function ended(why) {
    v.run++;                    // anything still arriving belongs to the old session
    v.session = null; v.busy = 0;
    clearInterval(timer); cancelAnimationFrame(frame);
    orb.style.setProperty('--level', 0);
    if (v.muted) setMuted(false);
    setMode('idle');
    note(why);
  }

  // ---------- quiet timer and level ----------
  let timer; let frame;
  const active = () => { v.lastSound = Date.now(); };
  function watch() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (v.mode === 'speaking' || v.busy) active();
      const left = Math.ceil((QUIET_LIMIT - (Date.now() - v.lastSound)) / 1000);
      if (left <= 0) stop('Stopped after a minute of quiet.');
      else if (left <= 10 && v.mode === 'listening') status.textContent = `Stopping in ${left}`;
    }, 500);
    const draw = () => {
      const s = v.session;
      if (!s) return;
      const level = v.textOnly ? 0 : v.mode === 'speaking' ? s.getOutputVolume() : v.mode === 'listening' && !v.muted && !v.typing ? s.getInputVolume() : 0;
      orb.style.setProperty('--level', Math.min(1, level || 0).toFixed(2));
      frame = requestAnimationFrame(draw);
    };
    cancelAnimationFrame(frame); draw();
  }

  function onMessage({ message, source, role }) {
    const who = source === 'user' || role === 'user' ? 'user' : 'agent';
    // Typed text was already shown when it was sent.
    if (who === 'user' && v.said.user && v.said.user.text === message && Date.now() - v.said.user.at < 4000) return;
    heard(who, message);
  }
  function heard(who, text) {
    active();
    v.said[who] = { text, at: Date.now(), turn: ++turns };
    if (who === 'agent' && v.card && !v.card.readTurn) v.card.readTurn = turns;
    say(who, text);
    if (who === 'user') setMode('thinking');
    else if (v.textOnly || v.typing) setMode('listening');
  }
  let turns = 0;

  // ---------- what the agent can do ----------
  const isoDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: state.zone }).format(new Date());

  // Bring the matching screen up and reload it, so the page shows what it says.
  function show(tab, status_, id) {
    if (status_ !== undefined) state.status[tab] = status_;
    const hash = id ? `#${tab}/${id}` : `#${tab}`;
    if (state.tab === tab && !id) { pickNone(); loadKpis(); loadList(); } else if (location.hash === hash) { loadKpis(); loadList(); } else location.hash = hash;
  }

  const ask = (tool, params) => api('voice', { tool, ...Object.fromEntries(Object.entries(params || {}).filter(([, x]) => x)), fresh: 1 });

  // Every tool answers with text, even when it fails, so the agent can say so
  // instead of guessing.
  const tool = (doing, fn) => async (p) => {
    const run = v.run;
    v.busy++; active(); setMode('thinking'); note(doing);
    try { return JSON.stringify(await fn(p || {})); } catch (e) {
      return JSON.stringify({ error: e.message === 'signed out' ? 'They are signed out.' : e.message });
    } finally { if (run === v.run) { v.busy--; active(); } }
  };

  const OFF = { error: 'Drafting, sending and booking by voice are not turned on yet. They can use the buttons on screen.' };
  const TOOLS = {
    get_today: tool('Checking today', async () => { const r = await ask('today'); show('leads', 'new'); return r; }),
    get_followups: tool('Checking who to reach out to', async () => { const r = await ask('followups'); show('leads', 'new'); return r; }),
    get_money: tool('Checking estimates and invoices', async ({ show: which }) => {
      const r = await ask('money');
      if (which === 'estimates') show('estimates', 'sent'); else show('invoices', 'unpaid');
      return r;
    }),
    get_openings: tool('Checking the calendar', async ({ date, calendar }) => {
      const r = await ask('slots', { date, calendar, calendarId: VOICE.calendarId }); show('calendar', 'upcoming'); return r;
    }),
    get_person: tool('Looking them up', async ({ name, contact_id }) => {
      const r = await ask('person', { name, contact_id }); if (r.contact_id) show('leads', '', r.contact_id); return r;
    }),

    draft_message: tool('Writing a draft', async (p) => {
      if (!VOICE.actions) return OFF;
      const c = await contact(p.contact_id);
      const sms = p.channel !== 'email';
      if (sms ? !c.phone : !c.email) return { error: `${c.name} has no ${sms ? 'phone number' : 'email address'}.` };
      return card('followup', sms ? 'Send this text?' : 'Send this email?', sms ? 'Send text' : 'Send email',
        { contactId: c.id, channel: sms ? 'sms' : 'email', subject: p.subject, message: p.message },
        [['To', phone(c.name)], [sms ? 'Phone' : 'Email', sms ? phone(c.phone) : c.email], !sms && ['Subject', p.subject]], p.message);
    }),
    draft_bill: tool('Writing a draft', async (p) => {
      if (!VOICE.actions) return OFF;
      const kind = p.kind === 'estimate' ? 'estimate' : 'invoice';
      const c = await contact(p.contact_id);
      const items = (p.items || []).map((i) => ({ name: String(i.name || ''), qty: Number(i.quantity) || 1, amount: Number(i.price) }));
      if (!items.length || items.some((i) => !i.name || !(i.amount > 0))) return { error: 'Every item needs a name and a price.' };
      const date = /^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : inDays(kind === 'invoice' ? 7 : 30);
      // Always a draft. Sending a bill stays a separate, on-screen step.
      return card(kind, `Save this ${kind} as a draft?`, 'Save draft', { contactId: c.id, title: p.title, items, fee: 0, date, terms: '', deliver: 'draft' },
        [[kind === 'invoice' ? 'Billing' : 'For', phone(c.name)], ['Title', p.title], ...items.map((i) => [i.name, `${i.qty > 1 ? `${i.qty} at ` : ''}$${cash(i.amount)}`]),
          ['Total', `$${cash(items.reduce((n, i) => n + i.qty * i.amount, 0))}`], [kind === 'invoice' ? 'Due' : 'Good until', longDay(date)]]);
    }),
    draft_booking: tool('Writing a draft', async (p) => {
      if (!VOICE.actions) return OFF;
      const c = await contact(p.contact_id);
      if (!(Date.parse(p.start_time) > Date.now())) return { error: 'Use an exact start_time from get_openings.' };
      const cal = await ask('slots', { date: String(p.start_time).slice(0, 10), calendar: p.calendar, calendarId: VOICE.calendarId });
      const slot_ = (cal.days || []).flatMap((d) => d.times).find((t) => Date.parse(t.start_time) === Date.parse(p.start_time));
      if (!slot_) return { error: 'That time is not open. Check get_openings again.' };
      return card('book', 'Book this call?', 'Book call', { contactId: c.id, calendarId: cal.calendar_id, startTime: slot_.start_time },
        [['With', phone(c.name)], ['Calendar', cal.calendar], ['When', `${cal.days[0].day}, ${slot_.say}`]]);
    }),
    confirm_card: tool('Checking for your yes', async ({ card_id }) => {
      const c = v.card;
      if (!c || c.id !== card_id) return { error: 'That card is gone. Do not try again unless they ask.' };
      if (!saidYes(c)) return { error: 'Not confirmed. They have not clearly said yes since hearing the details. Read it out and ask again.' };
      return runCard();
    }),
    cancel_card: tool('Cancelling the draft', async () => { dropCard(); return { ok: true, note: 'Nothing was sent.' }; }),
  };

  async function contact(id) {
    const d = await api('detail', { tab: 'leads', id: String(id || '') });
    if (d.contact.dnd) throw new Error(`${d.contact.name} is marked do not contact.`);
    return d.contact;
  }

  // ---------- the approval card ----------
  const YES = /\b(yes|yeah|yep|yup|sure|confirm(ed)?|approved?|go ahead|do it|send it|book it|save it|create it|please do|sounds good|looks good|perfect)\b/i;
  const NO = /\b(no|nope|not|don'?t|do not|wait|stop|cancel|hold|hang on|change|instead|actually|but|never ?mind|later)\b/i;

  // Checked here because the agent's own word is not enough: it must have read
  // the card out, and the last thing the person said must come after that and
  // be a plain yes.
  function saidYes(c) {
    const { user } = v.said;
    return Boolean(user && c.readTurn && user.turn > c.readTurn && YES.test(user.text) && !NO.test(user.text));
  }

  function card(name, title, button, input, rows, body) {
    dropCard();
    const c = { id: Math.random().toString(36).slice(2, 8), key: crypto.randomUUID(), name, input, readTurn: 0 };
    c.error = el('p', { class: 'warn', role: 'alert', hidden: true });
    c.go = el('button', { class: 'btn accent small', type: 'button', onclick: async () => {
      const r = await runCard();
      if (v.session) v.session.sendContextualUpdate(r.error ? `They clicked Confirm but it failed: ${r.error}` : `They clicked Confirm. Done: ${r.done}`);
    } }, button);
    c.no = el('button', { class: 'btn small', type: 'button', onclick: () => {
      dropCard(); note('Draft cancelled. Nothing was sent.');
      if (v.session) v.session.sendContextualUpdate('They cancelled the card on screen. Nothing was sent.');
    } }, 'Cancel');
    v.card = c;
    slot.replaceChildren(el('div', { class: 'v-card', role: 'group', 'aria-label': title }, el('h3', null, title), lines(rows), body && el('blockquote', null, body), c.error,
      el('div', { class: 'acts' }, c.no, c.go)));
    $('voice').classList.remove('mini');
    return { card_id: c.id, status: 'waiting for approval, nothing sent', next: 'Read the exact details aloud, then ask if they want it. Call confirm_card only after a clear yes.' };
  }
  function dropCard() { v.card = null; slot.replaceChildren(); }

  async function runCard() {
    const c = v.card;
    if (!c || c.running) return { error: 'Already being handled.' };
    c.running = true; c.go.disabled = true; c.no.disabled = true;
    v.busy++;
    try {
      const out = await api('do', {}, { name: c.name, key: c.key, input: c.input });
      if (v.card === c) dropCard();
      note(out.message);
      if (out.tab) show(out.tab, ''); else { loadKpis(); loadList(); }
      return { done: out.message };
    } catch (e) {
      c.error.textContent = e.message; c.error.hidden = false; c.no.disabled = false;
      return { error: e.message };
    } finally { v.busy = Math.max(0, v.busy - 1); active(); }
  }
})();
