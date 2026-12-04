// A local HTML file already carries its shell on disk. HTTPS installs it for offline launches.
if (location.protocol === 'https:' && 'serviceWorker' in navigator) {
  const notice = message => {
    const status = document.getElementById('offlineNotice');
    status.hidden = false;
    status.textContent = message;
  };
  // An update installed while this page is open is used from the next reload.
  const updating = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updating) notice('A new version of SpielVault is ready. Reload the page to use it. Your work is kept.');
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      notice('This browser cannot keep SpielVault available offline. It still works while you are online.');
    });
  });
}
