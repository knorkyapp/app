// Runs in index.html's <head>, inlined by vite.config.ts, before the page is
// drawn: puts the person's theme on <html> at once. The settings themselves
// load later and asynchronously (a file on the desktop), and until then the
// page was drawn in the light theme. src/styles/bootTheme.ts writes the copy
// this reads. Plain JavaScript, with nothing imported: it runs as it is.
;(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('boot-theme') || 'null')
    if (!saved || typeof saved.theme !== 'string') return
    var el = document.documentElement
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    el.dataset.theme = saved.theme === 'system' ? (dark ? 'dark' : 'light') : saved.theme
    // the web app's manifest holds the colour of Android's buttons: browserBars.ts
    var manifest = document.querySelector('link[rel="manifest"]')
    if (manifest) manifest.setAttribute('href', '/manifest-' + el.dataset.theme + '.json')
    if (typeof saved.accent === 'string') el.dataset.accent = saved.accent
    if (typeof saved.primary === 'string') el.style.setProperty('--primary', saved.primary)
  } catch (e) {
    // no storage, or a broken copy: the settings put the theme on when they load
  }
})()
