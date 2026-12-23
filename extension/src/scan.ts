// Reads the unanswered questions on the page: the wording and the choices, never what has been typed.
import type { Handoff } from '../../shared/types.ts';
import { isBlocked, isElsewhere, isHealth, plain, redact, type PageQuestion } from '../../shared/questions.ts';
import { CUSTOM, PLACEHOLDER, describe, optionLabels, visible, type Control } from './dom.ts';
import { detailTopic } from '../../shared/details.ts';
import { conditionsIn, isNone } from '../../shared/health.ts';
import { mapFor } from './carriers.ts';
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
  /** A "select all that apply" list: the options are tick boxes, one of them usually "None of the above". */
  multi?: boolean;
}

// Kept on the page between clicks, so a question keeps its id while the popup is open.
interface Registry {
  next: number;
  ids: WeakMap<Element, string>;
  /** What was still unanswered at the last look. */
  items: Map<string, HTMLElement[]>;
  /** Everything seen, so an answer can still be changed after it is filled. */
  kept: Map<string, HTMLElement[]>;
  /** Every field that was on the page at the last look, answered or not. */
  looked: WeakSet<Element>;
  /** Tells this loaded page from the next one. */
  doc: string;
}
const root = globalThis as unknown as { __quoteRegistry?: Registry };
export const registry: Registry = (root.__quoteRegistry ??= { next: 1, ids: new WeakMap(), items: new Map(), kept: new Map(), looked: new WeakSet(), doc: Math.random().toString(36).slice(2) });

const MAX = 1000;
/** The questions seen so far that are on screen. A styled button's real field is often hidden, so its box counts too. */
export const onScreen = () => [...registry.kept].filter(([, [el]]) => el?.isConnected && (visible(el) || Boolean(el.parentElement && visible(el.parentElement)))).map(([id]) => id);

export const FIELDS = `input:not([type="hidden"]), select, textarea, ${CUSTOM}`;
const HEADINGS = 'h1, h2, h3, h4, h5, h6, [role="heading"], legend';
// Some pages hide the name of an arrow picture inside the label.
const clean = (text: string | null | undefined) => (text ?? '').replace(/\b(caret|chevron|arrow)[ -](down|up|right)( icon)?\b/gi, ' ').replace(/\s+/g, ' ').trim();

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

/** Words that name another field or one of its choices can never be our question. */
function namesAnother(at: Element, els: HTMLElement[]): boolean {
  const control = at.closest('label')?.control;
  return Boolean(control && !els.includes(control));
}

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
    if (namesAnother(parent, els)) return '';
    const block = parent.closest<HTMLElement>(BLOCKS);
    const text = clean(block && !block.querySelector(FIELDS) ? words(block, skip) : node.textContent);
    if (/[a-z]{2}/i.test(text)) return text;
  }
  return '';
}

/** Text inside a component that keeps its insides to itself is not part of the normal page, but the extension may read it. */
function insideOf(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot;
  if (!el.localName.includes('-')) return null;
  const dom = (globalThis as unknown as { chrome?: { dom?: { openOrClosedShadowRoot?(el: Element): ShadowRoot | null } } }).chrome?.dom;
  try { return dom?.openOrClosedShadowRoot?.(el) ?? null; } catch { return null; }
}

interface Seen { text: string; box: DOMRect; at: Element }
let shown: { texts: Seen[]; fields: { el: HTMLElement; box: DOMRect }[] } | null = null;
/** Every piece of text and every field, with its place on the page. Read once per look. */
function layout() {
  if (shown) return shown;
  const blocks = new Map<Element, Seen>();
  const fields: { el: HTMLElement; box: DOMRect }[] = [];
  const walk = (root: ParentNode, holder: Element | null) => {
    for (const node of root.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = clean(node.textContent);
        const parent = (node.parentElement ?? holder) as HTMLElement | null;
        if (!text || !parent) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        if (box.width === 0 || box.height === 0 || !visible(parent)) continue;
        const block = parent.closest(BLOCKS) ?? parent;
        const before = blocks.get(block);
        if (!before) { blocks.set(block, { text, box, at: parent }); continue; }
        const [left, top] = [Math.min(before.box.left, box.left), Math.min(before.box.top, box.top)];
        blocks.set(block, { at: before.at, text: `${before.text} ${text}`, box: new DOMRect(left, top, Math.max(before.box.right, box.right) - left, Math.max(before.box.bottom, box.bottom) - top) });
      } else if (node instanceof Element && !node.matches('script, style, noscript, option, [role="listbox"]')) {
        if (node.matches(FIELDS) && visible(node as HTMLElement)) fields.push({ el: node as HTMLElement, box: node.getBoundingClientRect() });
        const inside = insideOf(node);
        if (inside) walk(inside, node);
        walk(node, node);
      }
    }
  };
  walk(document.body, document.body);
  return (shown = { texts: [...blocks.values()], fields });
}

/** What a person would read as the question: the words just above these controls on the screen, or to their left. */
function textOnScreen(els: HTMLElement[], optionLabels: Element[]): string {
  const { texts: all, fields } = layout();
  const texts = all.filter((t) => !namesAnother(t.at, els));
  const boxes = [...els, ...optionLabels].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
  if (boxes.length === 0) return '';
  const top = Math.min(...boxes.map((b) => b.top));
  const bottom = Math.max(...boxes.map((b) => b.bottom));
  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.right));
  const others = fields.filter((f) => !els.includes(f.el));
  const above = texts.filter((t) => /[a-z]{3}.*\s/i.test(t.text) && t.box.bottom <= top + 6 && top - t.box.bottom < 260 && t.box.left < right + 40 && t.box.right > left - 40
    // Words that sit above another field belong to that one.
    && !others.some((f) => f.box.top >= t.box.bottom - 4 && f.box.bottom <= top + 4 && f.box.left < right + 40 && f.box.right > left - 40))
    .sort((a, b) => b.box.bottom - a.box.bottom);
  const beside = texts.filter((t) => /[a-z]{3}/i.test(t.text) && t.box.right <= left + 4 && t.box.bottom > top && t.box.top < bottom && !others.some((f) => f.box.left >= t.box.right - 4 && f.box.right <= left && f.box.bottom > top && f.box.top < bottom));
  // A note can sit between the question and the buttons, so the nearest one that asks something wins.
  return ([...beside, ...above].find((t) => /\?|:$/.test(t.text)) ?? beside[0] ?? above[0])?.text ?? '';
}

/** A component can carry its question as a setting: <radio-group label="Are you a citizen?">. */
function fromSettings(els: HTMLElement[]): string {
  for (let at = els[0].parentElement, depth = 0; at && depth < 6 && at !== document.body; at = at.parentElement, depth++) {
    if ([...at.querySelectorAll(FIELDS)].some((f) => !els.includes(f as HTMLElement) && visible(f as HTMLElement))) return '';
    for (const name of ['aria-label', 'label', 'legend', 'question', 'question-text', 'data-question', 'data-label', 'heading', 'title']) {
      const text = clean(at.getAttribute(name));
      if (/\s/.test(text) && !isCode(text, els)) return text;
    }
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
  let part = '';
  for (let at: Element | null = el; at && at !== document.body; at = at.parentElement) {
    for (let before = at.previousElementSibling; before; before = before.previousElementSibling) {
      // "Policy 2" says which one, and "Follow up to unowned policies" what it is about, even when neither is a real heading.
      const loose = before.querySelector(FIELDS) ? '' : clean(before.textContent);
      if (!part && /^policy #?\d$/i.test(loose)) { part = loose; continue; }
      if (/^follow[ -]?up to\b/i.test(loose) && loose.length < 90) return `${loose}${part ? `: ${part}` : ''}`;
      const heading = before.matches(HEADINGS) ? before : before.querySelector(FIELDS) ? null : [...before.querySelectorAll(HEADINGS)].pop();
      const text = clean(heading ? heading.textContent : before.textContent);
      if (heading && !part && /^policy #?\d$/i.test(text)) { part = text; continue; }
      if (heading && text !== label) return clean(part ? `${text}: ${part}` : lead ? `${text.replace(/[:.]$/, '')}: ${lead}` : text).slice(0, 400);
      if (!lead && !before.querySelector(FIELDS) && !before.matches(FIELDS) && text.length <= 400 && /[:…]$/.test(text) && text !== label) lead = text;
    }
  }
  return (part || lead).slice(0, 400);
}

const yesNo = (options: string[]) => options.length <= 4 && options.some((o) => /^y(es)?\b/i.test(o)) && options.some((o) => /^no?\b/i.test(o));

const tickText = (b: HTMLInputElement) => clean([...(b.labels ?? [])].map((l) => l.textContent).join(' ')) || clean(b.getAttribute('aria-label')) || clean(b.nextSibling?.textContent) || clean(b.parentElement?.textContent);

/** Whether the page asks something new between two tick boxes, so they belong to different lists. */
function newQuestionBetween(a: HTMLInputElement, b: HTMLInputElement): boolean {
  const range = document.createRange();
  range.setStartAfter(a);
  range.setEndBefore(b);
  const between = clean(clean(range.toString()).replace(tickText(a), '').replace(tickText(b), ''));
  return /\?|\b(have|has|are|is|do|does|did|were|was) (you|the|any)\b/i.test(between);
}

/**
 * Tick boxes that answer one health question together: "select all that apply ... None of the above".
 * A choice we cannot read stays in the list, so that "None of the above" is never ticked without it.
 */
function tickLists(): HTMLInputElement[][] {
  const lists: HTMLInputElement[][] = [];
  let run: HTMLInputElement[] = [];
  for (const el of document.querySelectorAll<HTMLInputElement>(FIELDS)) {
    if (!visible(el)) continue;
    if (el.type !== 'checkbox') { run = []; continue; }
    if (run.length > 0 && newQuestionBetween(run[run.length - 1], el)) run = [];
    run.push(el);
    if (!isNone(tickText(el))) continue;
    if (run.length > 1 && run.some((b) => conditionsIn(tickText(b)))) lists.push(run);
    run = [];
  }
  return lists;
}

export function scanPage(client: Handoff): Scanned[] {
  const people = [...(client.details?.beneficiaries ?? []), ...(client.details?.backups ?? []), ...(client.details ? [client.details.owner] : [])];
  const names = [`${client.firstName} ${client.lastName}`.trim(), client.firstName, client.lastName, ...people.flatMap((p) => [`${p.first} ${p.last}`.trim(), p.first, p.last])].filter(Boolean);
  const seen = new Map<string, number>();
  const found: Scanned[] = [];
  registry.items.clear();
  for (const el of document.querySelectorAll<HTMLElement>(FIELDS)) if (visible(el)) registry.looked.add(el);
  shown = null;

  const add = (els: HTMLElement[], own: string, optionLabels: Element[], kind: 'text' | 'choice', options: string[], naming: string, type: string, autocomplete = '', answered = false, multi = false) => {
    const asked = questionFor(els, clean(own), optionLabels) || (options.length > 0 || type === 'radio' ? fromSettings(els) || textOnScreen(els, optionLabels) : '')
      || (mapFor(location.hostname)?.questions?.[els[0].getAttribute('name') ?? ''] ?? '');
    const label = asked || clean(naming);
    if (!label) return;
    const section = sectionFor(els[0], asked);
    // Counted for answered fields too, so the second beneficiary stays the second when the first is filled in.
    const same = `${plain(label)}|${/\b(contingent|secondary|backup)\b/i.test(`${section} ${label}`)}|${/beneficiar/i.test(`${section} ${label}`)}|${/\b(unowned|not own|sold)\b/i.test(section)}`;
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
    // "How much coverage does the policy provide?" is about a policy they already have.
    if (rule && detailTopic({ label, section, options })) rule = null;
    found.push({
      id, kind, rule, nth,
      label: redact(label, names).slice(0, MAX),
      section: redact(section, names),
      options: options.map((o) => redact(o, names).slice(0, multi ? 300 : 80)).filter(Boolean).slice(0, 30),
      blocked: type === 'password' || isBlocked(whole),
      ...(multi ? { multi } : {}),
      manual: (type === 'checkbox' && !multi) || label.length > MAX || differs,
      ...(differs ? { already: shown.trim() } : {}),
    });
  };

  const lists = tickLists();
  const listed = new Set(lists.flat());
  for (const boxes of lists) {
    if (boxes.some((b) => b.checked)) continue;
    const labels = boxes.flatMap((b) => [...(b.labels ?? [])]);
    add(boxes, '', labels, 'choice', boxes.map(tickText), boxes[0].name, 'checkbox', '', false, true);
  }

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
      if (listed.has(el as HTMLInputElement)) continue;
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
