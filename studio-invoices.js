// Studio invoices tab. Uses $, KEY, logout and escapeHtml from studio.js.
let INVOICES = [];
let EDITING = null;

async function invoiceApi(action, body) {
  const res = await fetch(`/api/invoice?action=${action}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Key': KEY },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { logout(); throw new Error('Please sign in again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}

const usd = (cents) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });

async function loadInvoices() {
  $('invError').textContent = '';
  if (!INVOICES.length) $('invList').innerHTML = '<p class="st-empty">Loading…</p>';
  try {
    INVOICES = (await invoiceApi('list')).invoices;
    drawInvoices();
  } catch (e) {
    $('invList').innerHTML = '';
    $('invError').textContent = e.message;
  }
}

function drawInvoices() {
  $('invEmpty').hidden = INVOICES.length > 0;
  $('invList').innerHTML = INVOICES.map((v) => `
    <div class="st-inv" data-number="${v.number}">
      <div class="st-inv-top">
        <div><strong>CG-${v.number} · ${escapeHtml(v.client)}</strong>
          <span>${escapeHtml([v.company, v.date].filter(Boolean).join(' · '))}</span></div>
        <div class="st-inv-sum"><strong>${usd(v.total)}</strong>
          <span class="${v.paid ? '' : 'is-open'}">${v.paid ? 'Paid' : 'Unpaid'}</span></div>
      </div>
      <div class="st-inv-acts">
        <a class="st-share-btn" href="${escapeHtml(v.path)}" target="_blank" rel="noopener">Open / PDF</a>
        <button class="st-share-btn" data-do="copy" type="button">Copy link</button>
        <button class="st-share-btn" data-do="edit" type="button">Edit</button>
        <button class="st-share-btn" data-do="paid" type="button">${v.paid ? 'Mark unpaid' : 'Mark paid'}</button>
        <button class="st-remove" data-do="delete" type="button">Delete</button>
      </div>
    </div>`).join('');
}

$('invList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-do]');
  if (!btn) return;
  const v = INVOICES.find((x) => x.number === Number(btn.closest('.st-inv').dataset.number));
  const act = btn.dataset.do;
  $('invError').textContent = '';
  try {
    if (act === 'edit') return openInvoice(v);
    if (act === 'copy') {
      await navigator.clipboard.writeText(location.origin + v.path);
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = 'Copy link'; }, 1500);
      return;
    }
    if (act === 'delete' && !confirm(`Delete invoice CG-${v.number} for ${v.client}? Their link stops working and this can't be undone.`)) return;
    btn.disabled = true;
    await invoiceApi(act, { number: v.number, paid: !v.paid });
    await loadInvoices();
  } catch (err) {
    btn.disabled = false;
    $('invError').textContent = err.message;
  }
});

// ---------- form ----------
function addLine(item = {}) {
  const row = document.createElement('div');
  row.className = 'st-line';
  row.innerHTML = `
    <input type="text" data-f="title" maxlength="100" placeholder="On-site video shoot, 2 hours" aria-label="Work">
    <input type="text" data-f="amount" inputmode="decimal" maxlength="14" placeholder="250.00" aria-label="Amount in dollars">
    <input type="text" data-f="detail" maxlength="200" placeholder="Details (optional)" aria-label="Details">
    <button class="st-remove" type="button">Remove</button>`;
  row.querySelector('[data-f=title]').value = item.title || '';
  row.querySelector('[data-f=detail]').value = item.detail || '';
  row.querySelector('[data-f=amount]').value = item.cents ? (item.cents / 100).toFixed(2) : '';
  row.querySelector('button').addEventListener('click', () => { row.remove(); syncForm(); });
  $('invLines').appendChild(row);
  syncForm();
}

const lineValues = () => [...$('invLines').children].map((row) => Object.fromEntries(
  [...row.querySelectorAll('input')].map((i) => [i.dataset.f, i.value.trim()])));

function syncForm() {
  const rows = [...$('invLines').children];
  rows.forEach((r) => { r.querySelector('button').hidden = rows.length === 1; });
  const total = lineValues().reduce((s, l) => s + Math.round((Number(l.amount.replace(/[$,\s]/g, '')) || 0) * 100), 0);
  $('invTotal').textContent = usd(total);

  const link = $('invLink').value.trim();
  const { PROVIDERS, parse, detect } = InvoiceProvider;
  const found = detect(link);
  $('invProvider').options[0].textContent = link && parse(link) && found !== 'other' ? `Automatic (${PROVIDERS[found].name})` : 'Automatic';
  $('invCaption').textContent = !link ? 'No link, so the invoice will have no Pay button.'
    : !parse(link) ? 'The link has to start with https://'
      : `Invoice will say: "${PROVIDERS[$('invProvider').value || found].caption}" Make sure the link charges ${usd(total)}.`;
}

function openInvoice(v) {
  EDITING = v || null;
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const d = v || { date: today };
  $('invFormTitle').textContent = v ? `Edit CG-${v.number}` : 'New invoice';
  $('invSave').textContent = v ? 'Save changes' : 'Create invoice';
  $('invClient').value = d.client || '';
  $('invCompany').value = d.company || '';
  $('invEmail').value = d.email || '';
  $('invService').value = d.service || '';
  $('invDate').value = d.date;
  $('invNote').value = d.note || '';
  $('invLink').value = d.payLink || '';
  $('invProvider').value = d.providerManual ? d.provider : '';
  $('invLines').innerHTML = '';
  (d.items || [{}]).forEach(addLine);
  $('invFormError').textContent = '';
  $('invModal').classList.add('is-open');
  $('invClient').focus();
}

$('invNew').addEventListener('click', () => openInvoice());
$('invAdd').addEventListener('click', () => addLine());
// No click-outside-to-close here: one stray click would lose a filled-in form.
$('invClose').addEventListener('click', () => $('invModal').classList.remove('is-open'));
$('invForm').addEventListener('input', syncForm);
$('invForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('invFormError').textContent = '';
  $('invSave').disabled = true;
  try {
    await invoiceApi('save', {
      number: EDITING ? EDITING.number : undefined,
      client: $('invClient').value, company: $('invCompany').value, email: $('invEmail').value,
      service: $('invService').value, date: $('invDate').value, note: $('invNote').value,
      payLink: $('invLink').value, provider: $('invProvider').value, items: lineValues(),
    });
    $('invModal').classList.remove('is-open');
    await loadInvoices();
  } catch (err) {
    $('invFormError').textContent = err.message;
  } finally {
    $('invSave').disabled = false;
  }
});
