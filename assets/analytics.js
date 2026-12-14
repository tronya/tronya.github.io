// Google Analytics 4 for every page of the site. The measurement ID (G-...) comes from
// config.js, i.e. the GA_MEASUREMENT_ID env variable; with no ID nothing loads.
// On localhost hits are marked debug_mode, so they show in GA DebugView and stay out of the reports.
const config = await import('/config.js').then((m) => m.default || {}, () => ({}));
const id = (config.GA_MEASUREMENT_ID || '').trim();

if (/^G-[A-Z0-9]+$/i.test(id)) {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() { window.dataLayer.push(arguments); };
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  window.gtag('js', new Date());
  window.gtag('config', id, local ? { debug_mode: true } : {});
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.append(s);
}
