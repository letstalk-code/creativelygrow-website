// The one file to change when this portal is branded for another business.
// Copy it, swap the values, and the whole portal follows.
window.PORTAL_THEME = {
  name: 'Creatively Grow',
  logo: 'assets/logo.webp',
  favicon: 'favicon.ico?v=5',

  // Where the site's own admin area keeps its sign-in for this browser tab, so
  // opening the portal from there skips a second password. null if there is none.
  adminKey: 'cg_studio_key',
  // Link back to the site's admin area, or null.
  home: { href: '/studio', label: 'Studio' },
  // Where to send people who are signed out. null shows the portal's own form.
  signInAt: null,
  // Show the filter for bulk-imported outreach lists (see PORTAL_LIST_TAGS).
  outreachList: true,
  // Percent offered as an optional line on invoices and estimates. 0 hides it.
  processingFee: 4,

  // Voice assistant. calendarId is the one it checks unless told otherwise.
  // actions stays false until drafting, sending and booking by voice is approved.
  voice: { calendarId: 'wqEdRVZtgyao29r0gL99', actions: false },

  fonts: {
    href: 'https://fonts.googleapis.com/css2?family=Oswald:wght@400;500;600&family=Inter:wght@400;500;600&display=swap',
    display: "'Oswald', sans-serif",
    body: "'Inter', sans-serif",
  },

  colors: {
    shell: '#0d140d',        // page background
    surface: '#1a231a',      // dark cards
    raised: '#273227',       // tiles and pills on dark cards
    onDark: '#f9f8eb',       // main text on dark
    onDarkSoft: '#a9b0a0',   // quieter text on dark
    accent: '#ef7938',       // active tab, main buttons, trend highlight
    onAccent: '#14100c',     // text on the accent
    nav: '#f9f8eb',          // floating nav pill
    workspace: '#ffffff',    // the light split panel
    onLight: '#14100c',      // main text on light
    onLightSoft: '#5f6659',  // quieter text on light
    line: '#e6e6dc',         // hairlines on light
  },
};

(function applyTheme(t) {
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(t.colors)) {
    root.setProperty('--' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), v);
  }
  root.setProperty('--display', t.fonts.display);
  root.setProperty('--body', t.fonts.body);
  for (const [rel, href] of [['stylesheet', t.fonts.href], ['icon', t.favicon]]) {
    document.head.append(Object.assign(document.createElement('link'), { rel, href }));
  }
  document.title = t.name;
})(window.PORTAL_THEME);
