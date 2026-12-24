// Works out who handles the payment from the pasted link. Shared by the Studio
// form (live caption) and api/invoice.js (the invoice itself), so they can't disagree.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.InvoiceProvider = factory();
}(this, function () {
  const PROVIDERS = {
    square: { name: 'Square', caption: 'Card or bank, securely through Square.', domains: ['square.link', 'square.site', 'squareup.com'] },
    stripe: { name: 'Stripe', caption: 'Pay online, securely through Stripe.', domains: ['stripe.com'] },
    paypal: { name: 'PayPal', caption: 'Pay online, securely through PayPal.', domains: ['paypal.com', 'paypal.me'] },
    other: { name: 'Other', caption: 'Pay securely online.', domains: [] },
  };

  /** Only a plain https address can become the Pay button. */
  function parse(link) {
    try {
      const u = new URL(String(link || '').trim());
      return u.protocol === 'https:' && !u.username && !u.password ? u : null;
    } catch { return null; }
  }

  // Match the whole domain, so "stripe.com.example.net" is not Stripe.
  function detect(link) {
    const u = parse(link);
    if (!u) return 'other';
    return Object.keys(PROVIDERS).find((k) =>
      PROVIDERS[k].domains.some((d) => u.hostname === d || u.hostname.endsWith('.' + d))) || 'other';
  }

  return { PROVIDERS, parse, detect };
}));
