// Runs only on the quoting platform's own pages (see "matches" in manifest.json).
// It tells the page the extension is installed and passes Apply clicks to the background worker.
document.documentElement.setAttribute('data-quote-autofill', '1');

window.addEventListener('message', (event) => {
  // Accept messages from this page only, never from frames or other sites.
  if (event.source !== window || event.origin !== location.origin) return;
  if (event.data?.type !== 'quote-autofill:handoff') return;
  chrome.runtime.sendMessage({ type: 'handoff', client: event.data.client }, (response) => {
    window.postMessage({ type: 'quote-autofill:received', ok: Boolean(response?.ok) }, location.origin);
  });
});
