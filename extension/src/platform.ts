// Runs only on the quoting platform's own pages (see "matches" in manifest.json).
// It tells the page the extension is installed and carries messages between the page and the background worker.
document.documentElement.setAttribute('data-quote-autofill', '1');

const waiting = new Map<string, (answer: unknown) => void>();

window.addEventListener('message', (event) => {
  // Accept messages from this page only, never from frames or other sites.
  if (event.source !== window || event.origin !== location.origin) return;
  if (event.data?.type === 'quote-autofill:handoff') {
    chrome.runtime.sendMessage({ type: 'handoff', client: event.data.client }, (response) => {
      window.postMessage({ type: 'quote-autofill:received', ok: Boolean(response?.ok) }, location.origin);
    });
  }
  // The signed-in app says when it is ready to look questions up.
  if (event.data?.type === 'quote-autofill:platform') chrome.runtime.sendMessage({ type: 'platform', open: event.data.open === true });
  if (event.data?.type === 'quote-autofill:answer') {
    waiting.get(event.data.id)?.({ data: event.data.data, error: event.data.error });
    waiting.delete(event.data.id);
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'ask') return;
  const id = crypto.randomUUID();
  waiting.set(id, reply);
  setTimeout(() => {
    if (waiting.delete(id)) reply({ error: 'The platform took too long to answer.' });
  }, 90_000);
  window.postMessage({ type: 'quote-autofill:ask', id, call: message.call, body: message.body }, location.origin);
  return true;
});
