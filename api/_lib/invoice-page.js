// The branded invoice a client opens. Same layout as CG-1002. The print rules
// make "Save PDF" come out as a clean letter page.
const { PROVIDERS } = require('../../invoice-provider.js');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (cents) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const longDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

const CSS = `
@page{size:letter;margin:0}
*{box-sizing:border-box;margin:0}
body{font-family:Inter,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.65;color:#14100c;background:#f9f8eb;-webkit-print-color-adjust:exact;print-color-adjust:exact}
h1,h2,h3,.o{font-family:Oswald,Impact,sans-serif;font-weight:700;text-transform:uppercase}
.page{width:100%;max-width:816px;min-height:1056px;margin:0 auto;display:flex;flex-direction:column}
.nav{display:flex;justify-content:space-between;align-items:center;padding:24px 48px;border-bottom:1px solid #d6d3c4}
.nav div{display:flex;align-items:center;gap:14px}
.nav img{width:52px;height:52px;display:block}
.nav .o{font-size:12px;letter-spacing:.16em;line-height:1.5}
.dash{width:24px;height:3px;background:#ef7938}
.hero{display:grid;grid-template-columns:55% 45%;border-bottom:1px solid #d6d3c4}
.left{padding:44px 24px 44px 48px}
.pill{display:inline-block;background:#ef7938;border-radius:99px;padding:7px 16px;font-size:11px;letter-spacing:.14em;line-height:1.5}
h1{font-size:88px;line-height:.98;letter-spacing:-.01em;margin-top:26px}
h1 span{color:#ef7938;display:block}
.right{background:#ef7938;display:flex;align-items:flex-end;padding:0 48px 0 0}
.card{background:#14100c;color:#f9f8eb;width:100%;padding:28px 30px}
.card .o{font-size:12px;letter-spacing:.16em;color:#ef7938}
.card h2{font-size:58px;line-height:1.15}
.card h2.long{font-size:42px}
.info{display:grid;grid-template-columns:1fr 1fr 1fr;border-bottom:1px solid #d6d3c4}
.info>div{padding:26px 20px 26px 28px;border-left:1px solid #d6d3c4;font-size:13px;overflow-wrap:anywhere}
.info>div:first-child{border-left:0;padding-left:48px}
.lab{font-size:11px;letter-spacing:.18em;color:#ef7938;margin-bottom:6px}
.work{padding:34px 48px 40px}
.item{display:grid;grid-template-columns:44px 1fr auto;padding:20px 0;border-bottom:1px solid #d6d3c4;break-inside:avoid}
.item>div{min-width:0;overflow-wrap:anywhere}
.item .n{font-family:Oswald,Impact,sans-serif;font-weight:700;font-size:16px;color:#ef7938}
.item h3{font-size:19px;letter-spacing:.03em;line-height:1.3}
.item p{color:#4e5a4e;font-size:13px;margin-top:4px}
.amt{font-family:Oswald,Impact,sans-serif;font-weight:700;font-size:19px;line-height:1.3;padding-left:16px}
.note{margin-top:26px;color:#4e5a4e;white-space:pre-line;overflow-wrap:anywhere}
.pay{margin-top:auto;background:#14100c;color:#f9f8eb;display:flex;align-items:center;gap:26px;padding:34px 48px;break-inside:avoid}
.btn{background:#ef7938;color:#14100c;font-family:Oswald,Impact,sans-serif;font-weight:700;text-transform:uppercase;letter-spacing:.1em;font-size:18px;padding:15px 30px;text-decoration:none;white-space:nowrap}
.pay p{font-size:13px;color:#b8b8a8}
.foot{display:flex;justify-content:space-between;gap:16px;padding:18px 48px;font-size:11px;letter-spacing:.14em}
.save{display:block;margin:20px auto 32px;background:none;border:1px solid #14100c;color:#14100c;font:600 14px Inter,Helvetica,Arial,sans-serif;padding:11px 24px;cursor:pointer}
.save:hover,.save:focus-visible{background:#14100c;color:#f9f8eb}
@media print{.save{display:none}}
@media screen and (max-width:640px){
 .nav,.left,.work,.pay,.foot{padding-left:22px;padding-right:22px}
 .hero,.info{grid-template-columns:1fr}
 .right{padding:36px 22px 0 0}
 h1{font-size:72px}
 .nav .o{font-size:10px;letter-spacing:.1em;white-space:nowrap}
 .nav img{width:42px;height:42px}
 .dash{display:none}
 .info>div,.info>div:first-child{padding:18px 22px;border-left:0;border-bottom:1px solid #d6d3c4}
 .info>div:last-child{border-bottom:0}
 .item{grid-template-columns:32px 1fr auto}
 .pay{flex-direction:column;align-items:stretch;text-align:center;gap:14px}
}`;

function shell(title, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title><link rel="icon" href="/favicon.ico?v=5" sizes="48x48">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Oswald:wght@700&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>${body}</body></html>`;
}

function invoicePage(v) {
  const total = v.items.reduce((s, i) => s + i.cents, 0);
  const rows = v.items.map((i, n) => `<div class="item"><span class="n">${String(n + 1).padStart(2, '0')}</span>`
    + `<div><h3>${esc(i.title)}</h3>${i.detail ? `<p>${esc(i.detail)}</p>` : ''}</div><span class="amt">${money(i.cents)}</span></div>`).join('');
  const billed = [`<b>${esc(v.client)}</b>`, esc(v.company), esc(v.email)].filter(Boolean).join('<br>');
  // A paid invoice loses its Pay button, so nobody pays twice.
  const pay = v.paid ? '<div class="pay"><p>Paid in full. Thank you.</p></div>'
    : v.payLink ? `<div class="pay"><a class="btn" href="${esc(v.payLink)}">Pay ${money(total)} &rarr;</a><p>${esc((PROVIDERS[v.provider] || PROVIDERS.other).caption)}</p></div>` : '';
  // The title is what browsers suggest as the PDF's file name.
  return shell(`Creatively-Grow-Invoice-CG-${v.number}`, `<div class="page">
<div class="nav"><div><img src="/assets/logo.png?v=5" alt="Creatively Grow"><span class="o">Creatively Grow<br>Tampa Bay, FL</span></div>
<div><i class="dash"></i><span class="o">Questions? Text us<br>(727) 270-8422</span></div></div>
<div class="hero"><div class="left">${v.service ? `<span class="pill o">${esc(v.service)}</span>` : ''}<h1>Invoice.<span>${v.paid ? 'Paid' : 'Due now'}.</span></h1></div>
<div class="right"><div class="card"><div class="o">${v.paid ? 'Total paid' : 'Total due'}</div><h2${total >= 1000000 ? ' class="long"' : ''}>${money(total)}</h2></div></div></div>
<div class="info"><div><div class="lab o">Billed to</div>${billed}</div>
<div><div class="lab o">From</div><b>Devon Curry</b><br>Creatively Grow<br>letstalk@creativelygrow.com</div>
<div><div class="lab o">Invoice date</div><b>${longDate(v.date)}</b><br>No. CG-${v.number}</div></div>
<div class="work"><div class="lab o">The work</div>${rows}${v.note ? `<p class="note">${esc(v.note)}</p>` : ''}</div>
${pay}<div class="foot o"${pay ? '' : ' style="margin-top:auto"'}><span>Creatively Grow</span><span>creativelygrow.com</span></div>
</div><button class="save" type="button" onclick="window.print()">Save PDF</button>`);
}

const missingPage = () => shell('Invoice not found', '<div style="padding:90px 24px;text-align:center"><h2>We can\'t find that invoice.</h2><p style="margin-top:12px">Check the link, or text us at (727) 270-8422.</p></div>');

module.exports = { invoicePage, missingPage };
