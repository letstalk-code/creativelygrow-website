// Shared page pieces. Every look uses these exact sections; a look only changes the CSS.
// Each function takes the site object `s` (client.json plus derived values) and returns HTML.

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Preview builds point images straight at the business's own site, so allow absolute URLs.
const src = (v) => (/^https?:\/\//.test(String(v)) ? esc(v) : '/' + esc(v));

const telHref = (phone) => 'tel:+1' + String(phone).replace(/\D/g, '').slice(-10);

function head(s, page) {
  const url = s.siteUrl + page.path;
  const img = s.images.hero ? s.siteUrl + '/' + s.images.hero : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.description)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(page.title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:url" content="${esc(url)}">
${img ? `<meta property="og:image" content="${esc(img)}">` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="${esc(s.lookMeta.fonts)}" rel="stylesheet">
<link rel="stylesheet" href="/site.css">
${s.favicon ? `<link rel="icon" href="/${esc(s.favicon)}">` : ''}
${page.schema ? `<script type="application/ld+json">${JSON.stringify(page.schema).replace(/</g, '\\u003c')}</script>` : ''}
${page.noindex || s.sample ? '<meta name="robots" content="noindex">' : ''}
</head>
<body class="look-${esc(s.look)} hero-${esc(s.lookMeta.hero)}">`;
}

function header(s) {
  const brand = s.images.logo
    ? `<img src="${src(s.images.logo)}" alt="${esc(s.business)}" class="logo-img">`
    : `<span class="logo-text">${esc(s.business)}</span>`;
  const links = `<a href="/#services">Services</a><a href="/about/">About</a><a href="/#areas">Areas</a><a href="/contact/">Contact</a>`;
  return `<header class="site-header">
  <div class="wrap header-row">
    <a href="/" class="brand">${brand}</a>
    <nav class="nav">${links}</nav>
    <a href="${telHref(s.phone)}" class="btn btn-accent header-call">Call ${esc(s.phone)}</a>
    <details class="menu"><summary aria-label="Menu">Menu</summary><nav>${links}</nav></details>
  </div>
</header>`;
}

function hero(s, { h1, sub, image }) {
  const heroSrc = image || s.images.hero;
  const img = heroSrc ? `<img class="hero-img" src="${src(heroSrc)}" alt="" fetchpriority="high">` : '';
  const split = s.lookMeta.hero === 'split';
  return `<section class="hero">
  ${split ? '' : img}
  <div class="wrap hero-inner">
    <div class="hero-copy">
      ${s.kicker ? `<p class="kicker">${esc(s.kicker)}</p>` : ''}
      <h1>${esc(h1)}</h1>
      ${sub ? `<p class="hero-sub">${esc(sub)}</p>` : ''}
      <div class="hero-ctas">
        <a href="${telHref(s.phone)}" class="btn btn-accent">Call ${esc(s.phone)}</a>
        <a href="#quote" class="btn btn-ghost">${esc(s.ctaText)}</a>
      </div>
    </div>
    ${split ? img : ''}
  </div>
</section>`;
}

function trust(s) {
  if (!s.trust.length) return '';
  return `<section class="trust"><div class="wrap trust-row">${s.trust.map((t) => `<span>${esc(t)}</span>`).join('')}</div></section>`;
}

function servicesGrid(s, { exclude, heading } = {}) {
  const list = s.services.filter((x) => x.slug !== exclude);
  if (!list.length) return '';
  return `<section class="section" id="services">
  <div class="wrap">
    <h2>${esc(heading || 'What we do')}</h2>
    <div class="cards">
      ${list.map((x) => `<a class="card" href="/services/${esc(x.slug)}/">
        <h3>${esc(x.name)}</h3>
        <p>${esc(x.short)}</p>
        <span class="card-link">Learn more</span>
      </a>`).join('')}
    </div>
  </div>
</section>`;
}

function about(s, { full } = {}) {
  const paras = full ? s.aboutParas : s.aboutParas.slice(0, 1);
  if (!paras.length && !s.differentiator) return '';
  return `<section class="section section-alt">
  <div class="wrap split">
    <div>
      <h2>${esc(full ? `About ${s.business}` : `Why ${s.business}`)}</h2>
      ${s.differentiator ? `<p class="lead">${esc(s.differentiator)}</p>` : ''}
      ${paras.map((p) => `<p>${esc(p)}</p>`).join('')}
      ${full ? '' : '<p><a href="/about/" class="text-link">More about us</a></p>'}
    </div>
    ${s.images.about ? `<img class="rounded" src="${src(s.images.about)}" alt="${esc(s.business)}" loading="lazy">` : ''}
  </div>
</section>`;
}

function reviews(s) {
  if (!s.reviews.length && s.sample) {
    return `<section class="section"><div class="wrap"><h2>What customers say</h2>
    <div class="reviews"><figure class="review"><div class="stars">★★★★★</div>
    <blockquote>Your real Google reviews show here, word for word, with the customer's name.</blockquote>
    <figcaption>Sample spot</figcaption></figure></div></div></section>`;
  }
  if (!s.reviews.length) return '';
  return `<section class="section">
  <div class="wrap">
    <h2>What customers say</h2>
    <div class="reviews">
      ${s.reviews.map((r) => `<figure class="review">
        <div class="stars" aria-label="${esc(r.stars || 5)} out of 5 stars">${'★'.repeat(Math.max(1, Math.min(5, Number(r.stars) || 5)))}</div>
        <blockquote>${esc(r.text)}</blockquote>
        <figcaption>${esc(r.name)}</figcaption>
      </figure>`).join('')}
    </div>
    ${s.reviewLink ? `<p class="center"><a class="text-link" href="${esc(s.reviewLink)}" target="_blank" rel="noopener">Read more reviews on Google</a></p>` : ''}
  </div>
</section>`;
}

function areas(s, { exclude } = {}) {
  if (!s.cities.length) return '';
  return `<section class="section section-alt" id="areas">
  <div class="wrap">
    <h2>Areas we serve</h2>
    <div class="chips">
      ${s.cities.map((c) => (c.slug === exclude
        ? `<span class="chip chip-on">${esc(c.name)}</span>`
        : `<a class="chip" href="/areas/${esc(c.slug)}/">${esc(c.name)}</a>`)).join('')}
    </div>
  </div>
</section>`;
}

function leadForm(s, { heading } = {}) {
  const options = s.services.map((x) => `<option>${esc(x.name)}</option>`).join('');
  return `<section class="section quote" id="quote">
  <div class="wrap quote-box">
    <div>
      <h2>${esc(heading || s.ctaText)}</h2>
      <p>Tell us what you need and we'll get back to you${s.responseTime ? ' ' + esc(s.responseTime) : ' soon'}. In a hurry? Call <a href="${telHref(s.phone)}">${esc(s.phone)}</a>.</p>
    </div>
    <form class="lead-form" data-endpoint="${esc(s.leadEndpoint)}" data-site="${esc(s.slug)}" novalidate>
      <label>Your name<input name="name" autocomplete="name" required></label>
      <label>Phone<input name="phone" type="tel" autocomplete="tel" required></label>
      <label>What do you need?<select name="need">${options}<option>Something else</option></select></label>
      <label>Details (optional)<textarea name="message" rows="3"></textarea></label>
      <input name="company_site" class="trap" tabindex="-1" autocomplete="off" aria-hidden="true">
      <button class="btn btn-accent" type="submit">Send</button>
      <p class="form-note">By sending this, you agree ${esc(s.business)} can call or text you about your request.</p>
      <p class="form-msg" role="status"></p>
    </form>
  </div>
</section>`;
}

function footer(s) {
  const addr = s.address && s.address.street
    ? `${esc(s.address.street)}, ${esc(s.address.city)}, ${esc(s.address.state)} ${esc(s.address.zip || '')}`
    : `Serving ${esc(s.primaryCity)}, ${esc(s.state)} and nearby`;
  return `<footer class="site-footer">
  <div class="wrap footer-grid">
    <div>
      <p class="footer-name">${esc(s.business)}</p>
      <p>${addr}</p>
      <p><a href="${telHref(s.phone)}">${esc(s.phone)}</a>${s.email ? `<br><a href="mailto:${esc(s.email)}">${esc(s.email)}</a>` : ''}</p>
      ${s.hours ? `<p>${esc(s.hours)}</p>` : ''}
      ${s.license ? `<p>${esc(s.license)}</p>` : ''}
    </div>
    <div>
      <p class="footer-head">Services</p>
      ${s.services.map((x) => `<a href="/services/${esc(x.slug)}/">${esc(x.name)}</a>`).join('')}
    </div>
    <div>
      <p class="footer-head">Areas</p>
      ${s.cities.map((c) => `<a href="/areas/${esc(c.slug)}/">${esc(c.name)}</a>`).join('')}
    </div>
  </div>
  <div class="wrap footer-base">
    <span>© ${new Date().getFullYear()} ${esc(s.business)}</span>
    <a href="/privacy/">Privacy</a>
    ${s.gbpLink ? `<a href="${esc(s.gbpLink)}" target="_blank" rel="noopener">Find us on Google</a>` : ''}
    <span class="credit">Site by <a href="https://creativelygrow.com" rel="noopener">Creatively Grow</a></span>
  </div>
</footer>
<a href="${telHref(s.phone)}" class="call-bar">Call ${esc(s.phone)}</a>`;
}

// Posts the form to the shared endpoint, then sends the visitor to the thank-you page.
const FORM_SCRIPT = `<script>
(function(){var t0=Date.now();document.querySelectorAll('.lead-form').forEach(function(f){f.addEventListener('submit',function(e){e.preventDefault();var m=f.querySelector('.form-msg');var d={};new FormData(f).forEach(function(v,k){d[k]=v});
if(!d.name||String(d.phone).replace(/\\D/g,'').length<10){m.textContent='Please add your name and a 10-digit phone number.';return}
var b=f.querySelector('button');b.disabled=true;m.textContent='Sending...';d.site=f.dataset.site;d.page=location.pathname;d.fillMs=Date.now()-t0;
fetch(f.dataset.endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}).then(function(r){if(!r.ok)throw 0;location.href='/thank-you/'}).catch(function(){b.disabled=false;m.textContent='That did not go through. Please call us instead.'})})})})();
</script>`;

function close() {
  return `${FORM_SCRIPT}\n</body>\n</html>\n`;
}

module.exports = { esc, telHref, head, header, hero, trust, servicesGrid, about, reviews, areas, leadForm, footer, close };
