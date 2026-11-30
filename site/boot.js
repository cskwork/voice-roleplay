// Runs before first paint (blocking, in <head>) so the saved language and the .js class apply without a flash.
// Kept as a file, not an inline <script>, so the CSP can use script-src 'self'.
(function () {
  var d = document.documentElement, l = null;
  try { l = new URLSearchParams(location.search).get('lang') || localStorage.getItem('vr-lang'); } catch (e) {}
  if (l === 'ko' || l === 'en') { d.setAttribute('data-lang', l); d.lang = l; }
  d.classList.add('js');
})();
