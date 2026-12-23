// The small note on the carrier's page: how much is left to check, and the way to stop.
// It shows counts only, never anything about the client. The page's own scripts cannot reach inside it.
import { visible } from './dom.ts';
import { FIELDS, onScreen, registry } from './scan.ts';

export interface PanelState {
  check: number;
  left: number;
  /** Answers on earlier pages that nobody marked as right. */
  passed: number;
  busy: boolean;
  problem?: string;
}
interface Page {
  host?: HTMLElement;
  body?: HTMLElement;
  small?: boolean;
  state?: PanelState;
  watching?: { stop(): void };
}
const page: Page = ((globalThis as unknown as { __quotePage?: Page }).__quotePage ??= {});
const tell = (what: string) => { chrome.runtime.sendMessage({ type: 'page', what }).catch(() => {}); };

// Styles are set on the elements themselves, because many carrier pages refuse added style sheets.
function make<K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.style.cssText = css;
  node.textContent = text;
  return node;
}
const BUTTON = 'font:600 13px system-ui,sans-serif;padding:7px 11px;min-height:34px;border-radius:3px;cursor:pointer;border:1px solid #14201b;';
function button(text: string, main: boolean, act: () => void) {
  const node = make('button', `${BUTTON}${main ? 'background:#0b6b4b;border-color:#0b6b4b;color:#fff' : 'background:#fff;color:#14201b'}`, text);
  node.type = 'button';
  // Only a real click counts, never one made by a script on the page.
  node.addEventListener('click', (e) => { if (e.isTrusted) act(); });
  return node;
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function panel(state: PanelState | null) {
  if (!state) {
    page.host?.remove();
    page.host = page.body = page.state = undefined;
    return;
  }
  page.state = state;
  if (!page.host?.isConnected) {
    page.host = make('div', 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647');
    page.host.setAttribute('data-quote-autofill-panel', '');
    page.body = make('div', '');
    page.body.setAttribute('role', 'status');
    page.host.attachShadow({ mode: 'closed' }).append(page.body);
    document.documentElement.append(page.host);
  }
  draw();
}

function draw() {
  const { state, body } = page;
  if (!state || !body) return;
  const wait = state.check > 0;
  body.style.cssText = `box-sizing:border-box;width:${page.small ? 'auto' : '290px'};max-width:calc(100vw - 32px);padding:12px 14px;background:#fff;color:#14201b;font:14px/1.45 system-ui,sans-serif;border:1px solid #14201b;border-top:5px solid ${wait ? '#c47a00' : '#0b6b4b'};box-shadow:0 6px 20px rgba(0,0,0,.2)`;
  const title = state.busy ? 'Filling this page…' : wait ? `${n(state.check, 'answer')} to check` : 'Nothing to check here';
  const head = make('div', 'display:flex;justify-content:space-between;align-items:center;gap:12px');
  const toggle = make('button', 'font:13px system-ui,sans-serif;background:none;border:0;padding:6px;color:#14201b;text-decoration:underline;cursor:pointer', page.small ? 'Open' : 'Hide');
  toggle.type = 'button';
  toggle.addEventListener('click', () => { page.small = !page.small; draw(); });
  head.append(make('strong', 'font-size:15px', title), toggle);
  body.replaceChildren(head);
  if (page.small) return;
  const line = (text: string, colour = '#46534d') => body.append(make('p', `margin:4px 0 0;font-size:13px;color:${colour}`, text));
  if (state.problem) line(state.problem, '#9b1c1c');
  if (!state.busy && state.left > 0) line(`${n(state.left, 'question')} left for you.`);
  if (state.passed > 0) line(`${n(state.passed, 'answer')} not checked on earlier pages. Click the plugin icon to see ${state.passed === 1 ? 'it' : 'them'}.`, '#8a4b00');
  line('You press Next yourself. This never submits.');
  const row = make('div', 'display:flex;flex-wrap:wrap;gap:8px;margin-top:10px');
  if (!state.busy && (wait || state.left > 0)) row.append(button('Show next', wait, () => tell('next')));
  if (!state.busy && wait) row.append(button('All are right', false, () => tell('right')));
  row.append(button('Stop', false, () => tell('stop')));
  body.append(row);
}

/** Tells the plugin when questions appear or go without the page loading again. */
export function watch(on: boolean) {
  page.watching?.stop();
  page.watching = undefined;
  if (!on) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let touched = 0;
  let told = false;
  const before = onScreen().join();
  const look = () => {
    timer = undefined;
    if (told) return;
    // Wait for the agent to stop typing or clicking, so nothing jumps under their hands.
    const quiet = Date.now() - touched;
    if (quiet < 1000) { timer = setTimeout(look, 1050 - quiet); return; }
    const fresh = [...document.querySelectorAll<HTMLElement>(FIELDS)].some((el) => !registry.looked.has(el) && visible(el));
    // Said once: the next look at the page starts a new watch.
    if (fresh || onScreen().join() !== before) { told = true; tell('changed'); }
  };
  const later = () => { timer ??= setTimeout(look, 400); };
  const touch = (e: Event) => { if (e.isTrusted) touched = Date.now(); };
  const seen = new MutationObserver(later);
  seen.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-hidden'] });
  const events = ['keydown', 'pointerdown'] as const;
  for (const e of events) document.addEventListener(e, touch, true);
  page.watching = { stop() { seen.disconnect(); clearTimeout(timer); for (const e of events) document.removeEventListener(e, touch, true); } };
  later();
}
