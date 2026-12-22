// Lets the autofill extension ask this server what a carrier's questions mean, using the agent's own sign-in.
// The extension never holds a sign-in of its own: it talks to this tab, and this tab talks to the server.
import { useEffect } from 'react';
import { learnQuestion, matchQuestions } from './api.ts';

const CALLS = { match: matchQuestions, learn: learnQuestion };

export function usePlugin() {
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'quote-autofill:ask') return;
      const { id, call, body } = event.data as { id: string; call: keyof typeof CALLS; body: unknown };
      if (!Object.hasOwn(CALLS, call)) return;
      const reply = (answer: object) => window.postMessage({ type: 'quote-autofill:answer', id, ...answer }, location.origin);
      CALLS[call](body).then((data) => reply({ data }), (err: Error) => reply({ error: err.message }));
    };
    window.addEventListener('message', onMessage);
    window.postMessage({ type: 'quote-autofill:platform', open: true }, location.origin);
    return () => {
      window.removeEventListener('message', onMessage);
      window.postMessage({ type: 'quote-autofill:platform', open: false }, location.origin);
    };
  }, []);
}
