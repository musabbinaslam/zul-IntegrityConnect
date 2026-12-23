// Lists the fields on the current page so an exact map can be written for that carrier.
// It reads how each field is named and what choices it offers. It never reads what has been typed into a field.
import { matchKey } from './match.ts';

export interface CapturedField {
  tag: string;
  type: string;
  id: string;
  name: string;
  label: string;
  placeholder: string;
  role: string;
  /** Choices of a dropdown or radio group, as shown. */
  options: string[];
  disabled: boolean;
  /** What the general matching thinks this field is, or "" when it does not recognise it. */
  guess: string;
  /** The kind of elements around a field whose question we could not read. Their names and how much text they hold, not the text. */
  around?: string[];
}

export interface Capture {
  host: string;
  path: string;
  title: string;
  fields: CapturedField[];
}

const clip = (text: string | null | undefined, max = 80) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function labelOf(el: HTMLElement): string {
  const own = 'labels' in el ? [...((el as HTMLInputElement).labels ?? [])].map((l) => l.textContent).join(' ') : '';
  const by = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id ? document.getElementById(id)?.textContent : '')).join(' ');
  const legend = el.closest('fieldset')?.querySelector('legend')?.textContent ?? '';
  const before = el.previousElementSibling?.textContent ?? el.parentElement?.previousElementSibling?.textContent ?? '';
  return clip([legend, own, by, el.getAttribute('aria-label')].filter(Boolean).join(' ') || before);
}

function around(el: HTMLElement): string[] {
  const sketch = (e: Element) => `${e.localName}${e.className && typeof e.className === 'string' ? `.${e.className.trim().split(/\s+/).slice(0, 3).join('.')}` : ''}${e.attributes.length ? `[${[...e.attributes].map((a) => a.name).filter((n) => n !== 'class' && n !== 'style').slice(0, 8).join(' ')}]` : ''}(${(e.textContent ?? '').trim().length})${e.shadowRoot ? '#open' : ''}`;
  const out: string[] = [];
  for (let at: Element | null = el, depth = 0; at && at !== document.body && depth < 8; at = at.parentElement, depth++) {
    out.push(`${sketch(at)}${at.previousElementSibling ? ` after ${sketch(at.previousElementSibling)}` : ''}`);
  }
  return out;
}

export function capturePage(): Capture {
  const selector = 'input, select, textarea, [role="combobox"], [role="radiogroup"], [aria-haspopup="listbox"], button[aria-haspopup]';
  const fields: CapturedField[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    const type = el instanceof HTMLInputElement ? el.type : el instanceof HTMLSelectElement ? 'select' : '';
    if (['hidden', 'password', 'submit', 'button', 'file'].includes(type)) continue;
    if (el.getClientRects().length === 0) continue;
    const isInput = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
    const options =
      el instanceof HTMLSelectElement ? [...el.options].slice(0, 40).map((o) => clip(o.text, 60))
      : type === 'radio' || type === 'checkbox' ? [clip((el as HTMLInputElement).labels?.[0]?.textContent, 60)]
      : [];
    const label = labelOf(el);
    // For a custom dropdown the text it shows is its prompt ("Gender"), which is how it is recognised.
    const prompt = isInput ? '' : clip(el.textContent, 40);
    const field: CapturedField = {
      tag: el.tagName.toLowerCase(),
      type,
      id: clip(el.id),
      name: clip(el.getAttribute('name')),
      label: label || prompt,
      placeholder: clip(el.getAttribute('placeholder')),
      role: clip(el.getAttribute('role')),
      options: options.filter(Boolean),
      disabled: (el as HTMLInputElement).disabled === true || el.getAttribute('aria-disabled') === 'true',
      guess: '',
    };
    field.guess = matchKey({ text: [field.label, field.name, field.id, field.placeholder].join(' '), type: type || 'select' }) ?? '';
    if (!/\s/.test(field.label) || type === 'radio') field.around = around(el);
    fields.push(field);
    if (fields.length >= 300) break;
  }
  return { host: location.hostname, path: location.pathname, title: clip(document.title), fields };
}

(globalThis as unknown as { __quoteCapture: typeof capturePage }).__quoteCapture = capturePage;
