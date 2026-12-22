// Reads the unanswered questions on the page: the wording and the choices, never what has been typed.
import type { Handoff } from '../../shared/types.ts';
import { isBlocked, isElsewhere, isHealth, redact, type PageQuestion } from '../../shared/questions.ts';
import { CUSTOM, PLACEHOLDER, describe, visible, type Control } from './dom.ts';
import { matchKey, norm } from './match.ts';

export interface Scanned extends PageQuestion {
  /** SSN, bank, signature, agent statement and so on: stays on the page and is only named in the popup. */
  blocked: boolean;
  /** Tick boxes and very long passages are left to the agent. */
  manual: boolean;
}

// Kept on the page between clicks, so a question keeps its id while the popup is open.
interface Registry { next: number; ids: WeakMap<Element, string>; items: Map<string, HTMLElement[]> }
const root = globalThis as unknown as { __quoteRegistry?: Registry };
export const registry: Registry = (root.__quoteRegistry ??= { next: 1, ids: new WeakMap(), items: new Map() });

const MAX = 1000;
const FIELDS = `input:not([type="hidden"]), select, textarea, ${CUSTOM}`;
const HEADINGS = 'h1, h2, h3, h4, h5, h6, [role="heading"], legend';
const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/** The text of a block without its fields, choices, notes for screen readers and scripts. */
function words(el: Element, skip: Set<Element>): string {
  if (skip.has(el) || el.matches('script, style, option, [role="listbox"], button')) return '';
  let out = '';
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) out += node.textContent;
    else if (node instanceof Element) out += ` ${words(node, skip)} `;
  }
  return out;
}

/** The question belonging to these controls: their own label, or the nearest text that is not about another field. */
function questionFor(els: HTMLElement[], own: string, optionLabels: Element[]): string {
  if (own) return own;
  const mine = new Set<Element>(els);
  const skip = new Set<Element>([...els, ...optionLabels]);
  for (let block = els[0].parentElement, depth = 0; block && block !== document.body && depth < 7; block = block.parentElement, depth++) {
    const others = [...block.querySelectorAll(FIELDS)].some((f) => !mine.has(f));
    if (others) {
      // The block holds other fields too, so only the text right before ours can be about it.
      let at: Element = els[0];
      while (at.parentElement && at.parentElement !== block) at = at.parentElement;
      const before = at.previousElementSibling;
      return before && !before.querySelector(FIELDS) && !before.matches(FIELDS) ? clean(words(before, skip)) : '';
    }
    const text = clean(words(block, skip));
    if (text) return text;
  }
  return '';
}

/** The heading above, plus a lead-in such as "In the past 5 years, have you been treated for:". */
function sectionFor(el: HTMLElement, label: string): string {
  let lead = '';
  for (let at: Element | null = el; at && at !== document.body; at = at.parentElement) {
    for (let before = at.previousElementSibling; before; before = before.previousElementSibling) {
      const heading = before.matches(HEADINGS) ? before : before.querySelector(FIELDS) ? null : [...before.querySelectorAll(HEADINGS)].pop();
      const text = clean(heading ? heading.textContent : before.textContent);
      if (heading && text !== label) return clean(lead ? `${text.replace(/[:.]$/, '')}: ${lead}` : text).slice(0, 400);
      if (!lead && !before.querySelector(FIELDS) && !before.matches(FIELDS) && text.length <= 400 && /[:…]$/.test(text) && text !== label) lead = text;
    }
  }
  return lead.slice(0, 400);
}

const yesNo = (options: string[]) => options.length <= 4 && options.some((o) => /^y(es)?\b/i.test(o)) && options.some((o) => /^no?\b/i.test(o));

export function scanPage(client: Handoff): Scanned[] {
  const names = [`${client.firstName} ${client.lastName}`.trim(), client.firstName, client.lastName];
  const found: Scanned[] = [];
  registry.items.clear();

  const add = (els: HTMLElement[], own: string, optionLabels: Element[], kind: 'text' | 'choice', options: string[], naming: string, type: string, autocomplete = '') => {
    const asked = questionFor(els, clean(own), optionLabels);
    const label = asked || clean(naming);
    if (!label) return;
    const section = sectionFor(els[0], asked);
    const id = registry.ids.get(els[0]) ?? `q${registry.next++}`;
    registry.ids.set(els[0], id);
    registry.items.set(id, els);
    const whole = `${section} ${label}`;
    let rule = isElsewhere(section) ? null : matchKey({ text: `${asked} ${naming}`, type, autocomplete });
    // "Have you in the last 12 months" is not asking for a last name, and "unexplained weight loss" not for a weight.
    if (isHealth(label) || (yesNo(options) && rule !== 'tobacco')) rule = null;
    found.push({
      id, kind, rule,
      label: redact(label, names).slice(0, MAX),
      section: redact(section, names),
      options: options.map((o) => redact(o, names).slice(0, 80)).filter(Boolean).slice(0, 30),
      blocked: type === 'password' || isBlocked(whole),
      manual: type === 'checkbox' || label.length > MAX,
    });
  };

  const groups = new Map<string, HTMLInputElement[]>();
  for (const el of document.querySelectorAll<Control>('input, select, textarea')) {
    if (el.disabled || (el as HTMLInputElement).readOnly || !visible(el) || el.matches(CUSTOM)) continue;
    const type = el instanceof HTMLSelectElement ? 'select' : el instanceof HTMLTextAreaElement ? 'text' : el.type;
    if (['hidden', 'submit', 'button', 'reset', 'image', 'file', 'search'].includes(type)) continue;
    if (type === 'radio') {
      const id = `${el.form ? [...document.forms].indexOf(el.form) : -1}:${el.name || clean(el.closest('fieldset, [role="radiogroup"]')?.textContent)}`;
      groups.set(id, [...(groups.get(id) ?? []), el as HTMLInputElement]);
      continue;
    }
    const labelledBy = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id ? document.getElementById(id)?.textContent ?? '' : '')).join(' ');
    const own = clean([...(el.labels ?? [])].map((l) => clean(words(l, new Set([el])))).join(' ') || labelledBy || el.getAttribute('aria-label'));
    if (type === 'checkbox') {
      if (!(el as HTMLInputElement).checked) add([el], own, [], 'choice', [], '', type);
      continue;
    }
    if (el instanceof HTMLSelectElement ? el.selectedIndex > 0 && el.value : el.value.trim()) continue;
    const options = el instanceof HTMLSelectElement ? [...el.options].filter((o) => o.value && !PLACEHOLDER.test(o.text)).map((o) => clean(o.text)) : [];
    add([el], own, [], el instanceof HTMLSelectElement ? 'choice' : 'text', options, describe(el), type, el.getAttribute('autocomplete') ?? '');
  }

  for (const radios of groups.values()) {
    if (radios.some((r) => r.checked)) continue;
    const box = radios[0].closest('fieldset, [role="radiogroup"]');
    const whole = box && !([...box.querySelectorAll(FIELDS)] as Element[]).some((f) => !radios.includes(f as HTMLInputElement)) ? box : null;
    const by = whole?.getAttribute('aria-labelledby');
    const own = whole?.getAttribute('aria-label') ?? (by ? document.getElementById(by)?.textContent : '') ?? whole?.querySelector('legend')?.textContent ?? '';
    const labels = radios.flatMap((r) => [...(r.labels ?? [])]);
    // Choices without a <label> are plain text beside the button.
    const options = radios.map((r) => clean([...(r.labels ?? [])].map((l) => l.textContent).join(' ')) || r.getAttribute('aria-label') || clean(r.nextSibling?.textContent) || r.value);
    let question = questionFor(radios, clean(own), labels);
    if (labels.length === 0) for (const o of options) question = clean(question.replace(new RegExp(`\\s*${o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`), ''));
    add(radios, question, labels, 'choice', options, radios[0].name, 'radio');
  }

  for (const el of document.querySelectorAll<HTMLElement>(CUSTOM)) {
    if (!visible(el) || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const shown = el instanceof HTMLInputElement ? el.value : clean(el.textContent);
    const labelledBy = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id && id !== el.id ? document.getElementById(id)?.textContent ?? '' : '')).join(' ');
    const naming = [el.getAttribute('placeholder') ?? '', el.id, el.getAttribute('name') ?? ''].join(' ');
    const own = clean([...((el as HTMLInputElement).labels ?? [])].map((l) => l.textContent).join(' ') || labelledBy || el.getAttribute('aria-label'));
    // A list that shows its own name ("Gender") as its prompt has not been answered yet.
    const prompt = shown.length <= 40 && !PLACEHOLDER.test(shown) && matchKey({ text: shown, type: 'select' }) !== null ? shown : '';
    const answered = shown && !PLACEHOLDER.test(shown) && !prompt && norm(shown) !== norm(own);
    if (!answered) add([el], own || prompt, [], 'choice', [], naming, 'select');
  }
  return found.slice(0, 200);
}
