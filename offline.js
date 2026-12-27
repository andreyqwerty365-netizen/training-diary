// Let an immediate reload finish before beginning the first cache installation.
if ('serviceWorker' in navigator && (location.protocol==='https:' || location.hostname==='localhost')) {
  const workers = navigator.serviceWorker;
  let timer;
  async function connect(attempt = 0) {
    try {
      await workers.register('./sw.js', {updateViaCache:'none'});
    } catch {
      // Retry transient failures below or when the browser comes back online.
    }
    if (!workers.controller && attempt < 3) {
      timer = setTimeout(() => connect(attempt+1), 800 * (attempt+1));
    }
  }
  function scheduleInstall() {
    clearTimeout(timer);
    timer = setTimeout(() => connect(), 180);
  }
  window.addEventListener('pageshow', scheduleInstall);
  window.addEventListener('online', scheduleInstall);
  window.addEventListener('pagehide', () => clearTimeout(timer));
}
