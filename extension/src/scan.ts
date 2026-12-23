// Reads the unanswered questions on the page: the wording and the choices, never what has been typed.
import type { Handoff } from '../../shared/types.ts';
import { isBlocked, isElsewhere, isHealth, plain, redact, type PageQuestion } from '../../shared/questions.ts';
import { CUSTOM, PLACEHOLDER, describe, optionLabels, visible, type Control } from './dom.ts';
import { matchKey, norm } from './match.ts';

export interface Scanned extends PageQuestion {
  /** SSN, bank, signature, agent statement and so on: stays on the page and is only named in the popup. */
  blocked: boolean;
  /** Tick boxes and very long passages are left to the agent. */
  manual: boolean;
  /** How many fields with the same wording come before it, for the second beneficiary and so on. */
  nth: number;
  /** What the page already shows, when that is not the coverage the client asked for. */
  already?: string;
}

// Kept on the page between clicks, so a question keeps its id while the popup is open.
interface Registry {
  next: number;
  ids: WeakMap<Element, string>;
  /** What was still unanswered at the last look. */
  items: Map<string, HTMLElement[]>;
  /** Everything seen, so an answer can still be changed after it is filled. */
  kept: Map<string, HTMLElement[]>;
}
const root = globalThis as unknown as { __quoteRegistry?: Registry };
export const registry: Registry = (root.__quoteRegistry ??= { next: 1, ids: new WeakMap(), items: new Map(), kept: new Map() });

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

/** "current_ins_not_owned" and "sexbtn" name a field for programmers. They are not the question. */
const isCode = (text: string, els: HTMLElement[]) =>
  !/\s/.test(text) && (/[_\d]|[a-z][A-Z]|\w-\w+-/.test(text) || els.some((el) => text === el.id || text === el.getAttribute('name')));

const BLOCKS = 'p, li, td, th, div, section, article, fieldset, legend, label, h1, h2, h3, h4, h5, h6, dt, dd';
/** The last piece of text on the page before these controls, unless another field comes in between. */
function textAbove(els: HTMLElement[], skip: Set<Element>): string {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  walker.currentNode = els[0];
  for (let node = walker.previousNode(), steps = 0; node && steps < 200; node = walker.previousNode(), steps++) {
    if (node instanceof HTMLElement) {
      if (node.matches(FIELDS) && visible(node) && !els.includes(node)) return '';
      continue;
    }
    const parent = node.parentElement;
    if (!parent || !clean(node.textContent) || parent.closest('script, style, button, [role="listbox"]') || !visible(parent)) continue;
    if ([...skip].some((s) => s.contains(parent))) continue;
    const block = parent.closest<HTMLElement>(BLOCKS);
    const text = clean(block && !block.querySelector(FIELDS) ? words(block, skip) : node.textContent);
    if (/[a-z]{2}/i.test(text)) return text;
  }
  return '';
}

/** The question belonging to these controls: their own label, or the nearest text that is not about another field. */
function questionFor(els: HTMLElement[], own: string, optionLabels: Element[]): string {
  if (own && !isCode(own, els)) return own;
  const mine = new Set<Element>(els);
  const skip = new Set<Element>([...els, ...optionLabels]);
  for (let block = els[0].parentElement, depth = 0; block && block !== document.body && depth < 12; block = block.parentElement, depth++) {
    const others = [...block.querySelectorAll(FIELDS)].some((f) => !mine.has(f) && visible(f as HTMLElement));
    if (others) {
      // The block holds other fields too, so only the text right before ours can be about it.
      let at: Element = els[0];
      while (at.parentElement && at.parentElement !== block) at = at.parentElement;
      const before = at.previousElementSibling;
      const text = before && !before.querySelector(FIELDS) && !before.matches(FIELDS) ? clean(words(before, skip)) : '';
      return text || textAbove(els, skip);
    }
    const text = clean(words(block, skip));
    if (text) return text;
  }
  return textAbove(els, skip);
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
  const people = [...(client.details?.beneficiaries ?? []), ...(client.details?.backups ?? []), ...(client.details ? [client.details.owner] : [])];
  const names = [`${client.firstName} ${client.lastName}`.trim(), client.firstName, client.lastName, ...people.flatMap((p) => [`${p.first} ${p.last}`.trim(), p.first, p.last])].filter(Boolean);
  const seen = new Map<string, number>();
  const found: Scanned[] = [];
  registry.items.clear();

  const add = (els: HTMLElement[], own: string, optionLabels: Element[], kind: 'text' | 'choice', options: string[], naming: string, type: string, autocomplete = '', answered = false) => {
    const asked = questionFor(els, clean(own), optionLabels);
    const label = asked || clean(naming);
    if (!label) return;
    const section = sectionFor(els[0], asked);
    // Counted for answered fields too, so the second beneficiary stays the second when the first is filled in.
    const same = `${plain(label)}|${/\b(contingent|secondary|backup)\b/i.test(`${section} ${label}`)}|${/beneficiar/i.test(`${section} ${label}`)}`;
    const nth = seen.get(same) ?? 0;
    seen.set(same, nth + 1);
    const whole = `${section} ${label}`;
    let rule = isElsewhere(section) ? null : matchKey({ text: `${asked} ${naming}`, type, autocomplete });
    // Some pages start with an amount of their own. We leave it, but the agent has to know.
    const shown = els[0] instanceof HTMLSelectElement ? els[0].selectedOptions[0]?.text ?? '' : (els[0] as HTMLInputElement).value ?? '';
    const differs = answered && rule === 'coverage' && /^\$?\s*[\d,]+(\.00)?$/.test(shown.trim()) && Number(shown.replace(/[$,\s]/g, '')) !== client.coverage;
    if (answered && !differs) return;
    const id = registry.ids.get(els[0]) ?? `q${registry.next++}`;
    registry.ids.set(els[0], id);
    registry.items.set(id, els);
    registry.kept.set(id, els);
    // "Have you in the last 12 months" is not asking for a last name, and "unexplained weight loss" not for a weight.
    if (isHealth(label) || (yesNo(options) && rule !== 'tobacco')) rule = null;
    found.push({
      id, kind, rule, nth,
      label: redact(label, names).slice(0, MAX),
      section: redact(section, names),
      options: options.map((o) => redact(o, names).slice(0, 80)).filter(Boolean).slice(0, 30),
      blocked: type === 'password' || isBlocked(whole),
      manual: type === 'checkbox' || label.length > MAX || differs,
      ...(differs ? { already: shown.trim() } : {}),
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
    const answered = Boolean(el instanceof HTMLSelectElement ? el.selectedIndex > 0 && el.value : el.value.trim());
    const options = el instanceof HTMLSelectElement ? [...el.options].filter((o) => o.value && !PLACEHOLDER.test(o.text)).map((o) => clean(o.text)) : [];
    add([el], own, [], el instanceof HTMLSelectElement ? 'choice' : 'text', options, describe(el), type, el.getAttribute('autocomplete') ?? '', answered);
  }

  for (const radios of groups.values()) {
    if (radios.some((r) => r.checked)) continue;
    const box = radios[0].closest('fieldset, [role="radiogroup"]');
    const whole = box && !([...box.querySelectorAll(FIELDS)] as Element[]).some((f) => !radios.includes(f as HTMLInputElement)) ? box : null;
    const by = whole?.getAttribute('aria-labelledby');
    const own = whole?.getAttribute('aria-label') ?? (by ? document.getElementById(by)?.textContent : '') ?? whole?.querySelector('legend')?.textContent ?? '';
    // Some pages point the question's own label at the first button. That one is the question, not a choice.
    const labels = radios.flatMap(optionLabels);
    const labelled = radios.flatMap((r) => [...(r.labels ?? [])]).find((l) => !labels.includes(l))?.textContent;
    // Choices without a <label> are plain text beside the button.
    const options = radios.map((r) => clean(optionLabels(r).map((l) => l.textContent).join(' ')) || r.getAttribute('aria-label') || clean(r.nextSibling?.textContent) || r.value);
    let question = questionFor(radios, clean(labelled) || clean(own), labels);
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
    add([el], own || prompt, [], 'choice', [], naming, 'select', '', Boolean(answered));
  }
  return found.slice(0, 200);
}
