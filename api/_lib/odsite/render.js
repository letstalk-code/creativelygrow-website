// Renders one Open Door Sites home page from a client object, for the "see your new website" preview.
// Same sections and CSS as the engine in ~/Desktop2/open-door-sites (build.js), home page only,
// with the CSS inlined, a "Preview" bar on top and a "Make it mine" bar at the bottom.

const S = require('./sections');
const LOOKS = require('./looks');
const CSS = require('./css');

const slugify = (v) => String(v).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Mirrors build.js prepare(), minus the things a preview doesn't need (domain, extra pages).
function prepare(client) {
  const services = client.services.map((x) => ({ name: x.name, slug: slugify(x.name), short: x.short || '', details: [] }));
  const cityNames = [client.primaryCity].concat(client.cities || []).filter((c, i, a) => c && a.indexOf(c) === i);
  const trust = (client.trust && client.trust.length ? client.trust : [
    client.years && `${client.years}+ years in business`,
    client.license,
    client.insured && 'Licensed & insured',
    client.primaryCity && `Serving ${client.primaryCity} & nearby`,
  ]).filter(Boolean);
  return {
    ...client,
    slug: 'preview',
    lookMeta: LOOKS[client.look],
    siteUrl: 'https://creativelygrow.com',
    leadEndpoint: '',
    ctaText: client.ctaText || 'Get a free quote',
    services,
    cities: cityNames.map((name) => ({ name, slug: slugify(name) })),
    trust,
    reviews: client.reviews || [],
    aboutParas: [].concat(client.about || []),
    images: client.images || {},
  };
}

const PREVIEW_CSS = `
.pv-top{position:relative;z-index:60;display:block;background:#14100c;color:#f9f8eb;font:700 12px/1.3 Oswald,Inter,system-ui,sans-serif;letter-spacing:.16em;text-transform:uppercase;padding:9px 14px;text-align:center}
.pv-top b{color:#ef7938}
.pv-claim{position:fixed;left:0;right:0;bottom:0;z-index:70;display:flex;align-items:center;justify-content:center;gap:16px;flex-wrap:wrap;background:#f9f8eb;border-top:2px solid #14100c;padding:12px 16px;box-shadow:0 -8px 24px rgba(0,0,0,.12);font-family:Inter,system-ui,sans-serif;color:#14100c}
.pv-claim p{margin:0;font-size:14px;line-height:1.4;max-width:420px}
.pv-claim button{cursor:pointer;border:0;border-radius:999px;background:#ef7938;color:#14100c;font:700 17px/1 Oswald,Inter,system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;padding:15px 28px;box-shadow:0 8px 24px rgba(239,121,56,.3)}
.pv-claim button[disabled]{opacity:.6;cursor:progress}
.pv-claim small{display:block;font-size:12px;color:#4e5a4e}
.pv-msg{width:100%;text-align:center;font-size:13px;color:#b3401a;min-height:0}
body{padding-bottom:110px}
@media (max-width:600px){.pv-top{font-size:10px;letter-spacing:.12em;padding:7px 10px}.pv-claim{gap:8px;padding:10px 12px}.pv-claim p{font-size:13px;text-align:center}.pv-claim small{font-size:11px}.pv-claim button{width:100%;padding:14px 20px}body{padding-bottom:120px}}
.call-bar{display:none!important}
`;

// pixelId: Meta pixel; claim: {endpoint, token} the claim button posts to before Square.
function renderPreview(client, { pixelId, claim }) {
  const s = prepare(client);
  const city = [s.primaryCity, s.state].filter(Boolean).join(', ');
  const page = {
    path: '/',
    title: `${s.business} · your new website preview`,
    description: `Preview of a new website for ${s.business}.`,
    noindex: true,
  };
  // client.design = the per-business style layer from the design pass (optional): extra CSS and fonts.
  const design = client.design || {};
  const css = CSS.base + '\n' + CSS.looks[s.look] + '\n' + (design.css || '') + '\n' + PREVIEW_CSS;
  let head = S.head(s, page).replace('<link rel="stylesheet" href="/site.css">', `<style>${css}</style>`);
  if (design.fonts) head = head.replace(S.esc(s.lookMeta.fonts), S.esc(design.fonts));

  const body = S.hero(s, { h1: s.headline || `${s.trade} in ${city}`, sub: s.subheadline })
    + S.trust(s) + S.servicesGrid(s) + S.about(s) + S.reviews(s) + S.areas(s) + S.leadForm(s);

  const top = `<div class="pv-top">Preview of your new site · <b>${S.esc(s.lookMeta.name)}</b> look</div>`;
  const bar = `<div class="pv-claim">
  <p><strong>Like it? It's yours for $150.</strong><small>One-time. We polish it with your photos, 2 rounds of changes, money back if you're not happy.</small></p>
  <button type="button" id="pvClaim">Make it mine: $150</button>
  <p class="pv-msg" id="pvMsg" role="status"></p>
</div>`;

  const pixel = pixelId ? `<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${S.esc(pixelId)}');fbq('track','PageView');</script>` : '';

  // In the preview, nothing navigates away: links, calls and the sample form are just for show.
  const script = `<script>
(function(){
document.addEventListener('click',function(e){var a=e.target.closest('a');if(!a)return;var h=a.getAttribute('href')||'';if(h.charAt(0)==='#')return;e.preventDefault();});
document.addEventListener('submit',function(e){if(e.target.classList.contains('lead-form')){e.preventDefault();var m=e.target.querySelector('.form-msg');if(m)m.textContent='This is a preview. Once your site is live, requests go straight to your phone.';}},true);
var btn=document.getElementById('pvClaim'),msg=document.getElementById('pvMsg');
btn.addEventListener('click',function(){
  btn.disabled=true;btn.textContent='One sec…';msg.textContent='';
  fetch(${JSON.stringify(claim.endpoint)},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'claim',token:${JSON.stringify(claim.token)}})})
  .then(function(r){return r.json().then(function(d){if(!r.ok||!d.checkout)throw 0;return d;});})
  .then(function(d){
    try{localStorage.setItem('cgWebsite',JSON.stringify(d.saved||{}));}catch(_){}
    if(window.fbq)fbq('track','InitiateCheckout',{value:150,currency:'USD'});
    setTimeout(function(){location.href=d.checkout;},300);
  })
  .catch(function(){btn.disabled=false;btn.textContent='Make it mine: $150';msg.textContent='That didn’t go through. Please try again, or text (727) 270-8422.';});
});
})();
</script>`;

  return head.replace('</head>', `${pixel}\n</head>`)
    + top + S.header(s) + '<main>' + body + '</main>' + S.footer(s) + bar + script + '\n</body>\n</html>\n';
}

module.exports = { renderPreview, LOOK_KEYS: Object.keys(LOOKS), LOOKS };
