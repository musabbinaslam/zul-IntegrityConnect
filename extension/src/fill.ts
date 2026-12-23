// Runs inside the carrier page once the agent has clicked "Fill this application".
// It only fills empty fields, never submits anything, and reports what it did.
import type { Handoff } from '../../shared/types.ts';
import { mapFor, type CarrierMap } from './carriers.ts';
import { periodsIn, plain } from '../../shared/questions.ts';
import { CUSTOM, OPTION, PLACEHOLDER, describe, nearbyText, optionLabels, visible, type Control } from './dom.ts';
import { panel, watch } from './panel.ts';
import { KEY_LABEL, has, matchKey, pickOption, textValue, tobaccoFits, usedTobacco, type FieldInfo, type Key } from './match.ts';
import { registry, scanPage, onScreen } from './scan.ts';

export interface FillReport {
  filled: string[];
  /** Fields we recognised but left alone, with the reason. */
  skipped: string[];
  /** Which question each filled field was, so the agent can say "wrong". */
  ids: { id: string; key: Key; text?: string }[];
  /** Questions we recognised but did not fill, by id, with the reason. */
  left: Record<string, string>;
}

/** Sets a value the way typing would, so React and similar frameworks notice. */
function setValue(el: Control, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
    : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.dispatchEvent(new Event('blur', { bubbles: true }));
}

/** Blue: known. Amber: our best reading, for the agent to check. */
function mark(el: HTMLElement, check = false) {
  el.style.outline = `2px solid ${check ? '#c47a00' : '#1f5fd1'}`;
  el.style.outlineOffset = '1px';
  if (check) el.dataset.quoteCheck = '1';
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Clicks the way a person does: some dropdowns open on mouse-down, not on click. */
function press(el: HTMLElement) {
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  }
  el.click();
}

/** Types into a search box without leaving it, which would close its list. */
function type(el: HTMLInputElement, text: string) {
  el.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

type Choice = { value: string; text: string };
async function fillCustom(el: HTMLElement, pick: (options: Choice[]) => number, typed = ''): Promise<'filled' | string> {
  const before = new Set(document.querySelectorAll(OPTION));
  press(el);
  // A search box shows its choices only once something is typed.
  if (typed && el instanceof HTMLInputElement) type(el, typed);
  let options: HTMLElement[] = [];
  for (let i = 0; i < 10 && options.length === 0; i++) {
    await wait(100);
    const owned = el.getAttribute('aria-controls') ?? el.getAttribute('aria-owns');
    const scope = (owned && document.getElementById(owned)) || document;
    options = [...scope.querySelectorAll<HTMLElement>(OPTION)].filter((o) => visible(o) && (scope !== document || !before.has(o) || o.closest('[role="listbox"], [role="menu"]')));
  }
  const close = () => {
    if (el.getAttribute('aria-expanded') === 'true') press(el);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  };
  const undo = () => { if (typed && el instanceof HTMLInputElement) setValue(el, ''); close(); };
  if (options.length === 0) { undo(); return 'could not open the list'; }
  const index = pick(options.map((o) => ({ value: o.getAttribute('data-value') ?? '', text: o.textContent?.trim() ?? '' })));
  if (index === -1) { undo(); return 'no matching choice in the list'; }
  press(options[index]);
  await wait(150);
  return 'filled';
}

/** Marks a question that must not be filled. */
export const LEAVE = 'leave';

/** The words beside a radio button. */
const optionText = (r: HTMLInputElement) =>
  optionLabels(r).map((l) => l.textContent ?? '').join(' ').trim() || r.getAttribute('aria-label') || (r.nextSibling?.textContent ?? '').trim();

/** Why this client's details cannot answer the question, or null when they can. */
function cannot(key: Key, client: Handoff, asked: string): string | null {
  if (!has(key, client)) return key.startsWith('dob') ? 'this quote was made by age, so there is no date of birth' : 'not on this quote';
  if (key === 'tobacco' && !tobaccoFits(client, periodsIn(asked), asked)) return 'it asks about a different period than you answered';
  return null;
}
/** The tobacco answer for the period this question asks about. */
const asOf = (key: Key, client: Handoff, asked: string): Handoff =>
  key === 'tobacco' ? { ...client, tobacco: usedTobacco(client, periodsIn(asked), asked) === true } : client;

/** The place of the choice that says the same as one of these spellings, the best spelling first. */
function pickValue(values: string[], options: Choice[], search = false): number {
  for (const wanted of values.map(plain)) {
    const index = options.findIndex((o) => plain(o.text) === wanted || (o.value !== '' && plain(o.value) === wanted));
    if (index !== -1) return index;
  }
  // "Retired" finds "Retired person" in a searched list, but only when nothing else fits.
  if (search && values[0].length >= 4) {
    const close = options.flatMap((o, i) => (plain(o.text).startsWith(plain(values[0])) || (plain(o.text).length >= 5 && plain(values[0]).startsWith(plain(o.text))) ? [i] : []));
    if (close.length === 1) return close[0];
  }
  // "Yes, I do" and "No (skip to section 4)" still are a yes and a no.
  return /^(yes|no)$/i.test(values[0]) ? options.findIndex((o) => new RegExp(`^\\s*${values[0]}\\b`, 'i').test(o.text)) : -1;
}

/** Puts one answer into one question. `replace` changes an answer that is already there. Says "filled", or why not. */
export async function put(id: string, values: string[], check: boolean, replace = false): Promise<string> {
  const els = registry.kept.get(id) ?? [];
  const first = els[0];
  if (!first?.isConnected) return 'the page has changed, fill it again';
  if (first instanceof HTMLInputElement && first.type === 'radio') {
    const radios = els as HTMLInputElement[];
    if (!replace && radios.some((r) => r.checked)) return 'already answered';
    const index = pickValue(values, radios.map((r) => ({ value: r.value, text: optionText(r) })));
    if (index === -1) return 'no matching choice';
    radios[index].click();
    if (!radios[index].checked) return 'the page did not take the answer';
    for (const r of radios) for (const el of [r, ...(r.labels ?? [])]) el.style.outline = '';
    mark(optionLabels(radios[index])[0] ?? radios[index], check);
    return 'filled';
  }
  if (first instanceof HTMLSelectElement) {
    if (!replace && first.selectedIndex > 0 && first.value) return 'already has a value';
    const index = pickValue(values, [...first.options].map((o) => ({ value: o.value, text: o.text })));
    if (index === -1) return 'no matching choice in the list';
    setValue(first, first.options[index].value);
  } else if (first.matches(CUSTOM)) {
    const outcome = await fillCustom(first, (options) => pickValue(values, options, first instanceof HTMLInputElement), first instanceof HTMLInputElement ? values[0] : '');
    if (outcome !== 'filled') return outcome;
  } else {
    const box = first as HTMLInputElement;
    if (!replace && box.value.trim()) return 'already has a value';
    // A date box wants 1965-08-15; a short phone box has no room for dashes.
    const fits = values.filter((v) => (box.type === 'date' ? /^\d{4}-\d{2}-\d{2}$/.test(v) : box.type === 'number' ? /^[\d.]+$/.test(v) : true) && (box.maxLength <= 0 || v.length <= box.maxLength));
    if (!fits.length) return 'not sure what format it wants';
    setValue(box, fits[0]);
    if (!box.value) return 'the page did not take the answer';
  }
  mark(first, check);
  return 'filled';
}

/** Ticks the right boxes of a "select all that apply" list. */
export function tick(id: string, indexes: number[]): string {
  const boxes = (registry.kept.get(id) ?? []) as HTMLInputElement[];
  if (!boxes[0]?.isConnected) return 'the page has changed, fill it again';
  if (boxes.some((b) => b.checked)) return 'already answered';
  for (const i of indexes) if (!boxes[i].checked) boxes[i].click();
  if (!indexes.every((i) => boxes[i].checked)) return 'the page did not take the answer';
  for (const i of indexes) mark(boxes[i].labels?.[0] ?? boxes[i], true);
  return 'filled';
}

/** Empties a field we filled with the wrong thing. Buttons cannot be un-pressed, so those are changed instead. */
export function clearField(id: string) {
  const el = registry.kept.get(id)?.[0] ?? null;
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    for (const box of registry.kept.get(id) as HTMLInputElement[]) {
      if (box.checked) box.click();
      for (const l of [box, ...(box.labels ?? [])]) l.style.outline = '';
    }
    return;
  }
  if (el instanceof HTMLSelectElement) setValue(el, el.options[0]?.value ?? '');
  else if (el && !el.matches(CUSTOM) && (el as HTMLInputElement).type !== 'radio') setValue(el as Control, '');
  if (el) el.style.outline = '';
}

/** Whether these questions are still on the page as we left it. */
export const alive = (ids: string[]) => { const here = new Set(onScreen()); return ids.filter((id) => here.has(id)); };

/** Brings a question into view. */
export function showField(id: string) {
  const el = registry.kept.get(id)?.[0];
  if (!el?.isConnected) return;
  (visible(el) ? el : el.parentElement ?? el).scrollIntoView({ block: 'center' });
  el.focus({ preventScroll: true });
}
/** Everything marked amber has been checked. */
export function calm() {
  for (const el of document.querySelectorAll<HTMLElement>('[style*="outline"]')) if (el.dataset.quoteCheck) { delete el.dataset.quoteCheck; mark(el); }
}

/**
 * `check` lists the questions whose meaning nobody has confirmed yet; they are filled but marked for checking.
 * `meanings` says what each scanned question asks for. LEAVE means leave it alone; a question it does not list
 * falls back to our own rules. (Not null: Chrome drops null values on the way into the page.)
 */
export async function fillPage(client: Handoff, meanings: Record<string, Key | typeof LEAVE> = {}, check: string[] = [], carrierMap: CarrierMap | null = mapFor(location.hostname)): Promise<FillReport> {
  const report: FillReport = { filled: [], skipped: [], ids: [], left: {} };
  const done = new Set<string>();
  const note = (key: Key, filled: boolean, why = '', el?: Element) => {
    const id = el && registry.ids.get(el);
    if (id && !filled) report.left[id] = why;
    const label = KEY_LABEL[key];
    if (filled) {
      if (!done.has(label)) report.filled.push(label);
      done.add(label);
    } else if (!report.skipped.some((s) => s.startsWith(label))) report.skipped.push(`${label}: ${why}`);
  };

  const mapped = new Map<Element, Key>();
  const skip = new Set<Element>();
  const filledId = (el: Element, key: Key, text?: string) => {
    const id = registry.ids.get(el);
    if (id) report.ids.push({ id, key, ...(text ? { text } : {}) });
  };

  // Some fields only unlock after others are filled (a product list that waits for the state), so look again.
  const tried = new Set<Element>();
  const questions = new Map<Element, string>();
  // When the popup does the lookups, a field that unlocks halfway through waits for the next round.
  const lookedUp = Object.keys(meanings).length > 0;
  const waits = (el: Element) => lookedUp && !mapped.has(el);
  // Decides every unanswered question on the page before any of it is filled.
  const decide = () => {
    for (const q of scanPage(client)) {
      // A question that turned up while filling waits for its own lookup when the popup is doing the lookups.
      const key = q.blocked || q.manual ? LEAVE : (meanings[q.id] ?? (lookedUp ? null : q.rule) ?? LEAVE);
      for (const el of registry.items.get(q.id) ?? []) {
        questions.set(el, ` ${q.section} ${q.label}`);
        if (key === LEAVE) skip.add(el);
        else mapped.set(el, key);
      }
    }
    for (const [selector, key] of Object.entries(carrierMap?.fields ?? {})) {
      document.querySelectorAll(selector).forEach((el) => { mapped.set(el, key); skip.delete(el); });
    }
    for (const selector of carrierMap?.skip ?? []) document.querySelectorAll(selector).forEach((el) => skip.add(el));
  };
  const unsure = new Set(check);
  const doubtful = (el: Element) => unsure.has(registry.ids.get(el) ?? '');
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    decide();
    const controls = [...document.querySelectorAll<Control>('input, select, textarea')].filter(
      (el) => !skip.has(el) && !el.disabled && !(el as HTMLInputElement).readOnly && visible(el),
    );

    // Text boxes and dropdowns.
    for (const el of controls) {
      if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) continue;
      const type = el instanceof HTMLSelectElement ? 'select' : el instanceof HTMLTextAreaElement ? 'text' : el.type;
      const info: FieldInfo = { text: describe(el), autocomplete: el.getAttribute('autocomplete') ?? '', type };
      const key = mapped.get(el) ?? matchKey(info);
      if (!key || tried.has(el) || waits(el)) continue;
      if (el.matches(CUSTOM)) continue; // handled below as a custom dropdown
      tried.add(el);
      const missing = cannot(key, client, info.text + (questions.get(el) ?? ''));
      if (missing) { note(key, false, missing, el); continue; }
      if (el instanceof HTMLSelectElement) {
        if (el.selectedIndex > 0 && el.value) { note(key, false, 'already has a value', el); continue; }
        const index = pickOption(key, asOf(key, client, info.text + (questions.get(el) ?? '')), [...el.options].map((o) => ({ value: o.value, text: o.text })));
        if (index === -1) { note(key, false, 'no matching choice in the list', el); continue; }
        setValue(el, el.options[index].value);
      } else {
        if (el.value.trim()) { note(key, false, 'already has a value', el); continue; }
        const value = textValue(key, client, info);
        if (value === null) { note(key, false, 'not sure what format it wants', el); continue; }
        setValue(el, value);
      }
      mark(el, doubtful(el));
      note(key, true);
      filledId(el, key);
      changed = true;
    }

    // Dropdowns that are not real <select> elements.
    for (const el of document.querySelectorAll<HTMLElement>(CUSTOM)) {
      if (tried.has(el) || waits(el) || skip.has(el) || el instanceof HTMLSelectElement || !visible(el)) continue;
      if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const shown = el instanceof HTMLInputElement ? el.value : (el.textContent ?? '').trim();
      const labelledBy = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id ? document.getElementById(id)?.textContent ?? '' : ''));
      const named = [el.getAttribute('aria-label') ?? '', ...labelledBy, el.getAttribute('placeholder') ?? '', el.id, el.getAttribute('name') ?? ''].join(' ');
      const byName = matchKey({ text: named, type: 'select' });
      const byText = shown.length <= 40 ? matchKey({ text: shown, type: 'select' }) : null;
      const key = mapped.get(el) ?? byName ?? byText ?? matchKey({ text: nearbyText(el), type: 'select' });
      if (!key) continue;
      tried.add(el);
      // Text that is neither a prompt nor the field's own name is a choice someone already made.
      if (shown && !PLACEHOLDER.test(shown) && byText !== key) { note(key, false, 'already has a value', el); continue; }
      const missing = cannot(key, client, `${named} ${nearbyText(el)}`);
      if (missing) { note(key, false, missing, el); continue; }
      const outcome = await fillCustom(el, (options) => pickOption(key, asOf(key, client, `${named} ${nearbyText(el)}`), options));
      if (outcome === 'filled') { mark(el, doubtful(el)); note(key, true); filledId(el, key); changed = true; }
      else note(key, false, outcome, el);
    }

    // Radio groups: one decision per group.
    const groups = new Map<string, HTMLInputElement[]>();
    for (const el of controls) {
      if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
        const id = `${el.form ? [...document.forms].indexOf(el.form) : -1}:${el.name}`;
        groups.set(id, [...(groups.get(id) ?? []), el]);
      }
    }
    for (const radios of groups.values()) {
      const first = radios[0];
      const container = first.closest('fieldset, [role="radiogroup"]');
      const groupLabel =
        container?.getAttribute('aria-label') ??
        (container?.getAttribute('aria-labelledby') ? document.getElementById(container.getAttribute('aria-labelledby')!)?.textContent : '') ??
        '';
      const legend = first.closest('fieldset')?.querySelector('legend')?.textContent ?? '';
      const info: FieldInfo = { text: `${legend} ${groupLabel} ${first.name}`, type: 'radio' };
      const asked = info.text + (questions.get(first) ?? '');
      const key = radios.map((r) => mapped.get(r)).find(Boolean) ?? matchKey(info);
      if (!key || tried.has(first)) continue;
      tried.add(first);
      if (radios.some((r) => r.checked)) { note(key, false, 'already answered', first); continue; }
      const missing = cannot(key, client, asked);
      if (missing) { note(key, false, missing, first); continue; }
      const options = radios.map((r) => ({ value: r.value, text: optionText(r) }));
      const index = pickOption(key, asOf(key, client, asked), options);
      if (index === -1) { note(key, false, 'no matching choice', first); continue; }
      radios[index].click();
      changed = true;
      mark(optionLabels(radios[index])[0] ?? radios[index], doubtful(first));
      note(key, true);
      filledId(first, key, options[index].text);
    }

    if (!changed) break;
    await wait(500);
  }

  // A field skipped on one pass and filled on a later one counts as filled.
  report.skipped = report.skipped.filter((s) => !done.has(s.split(':')[0]));
  return report;
}

// The popup injects this file and then calls these by name.
Object.assign(globalThis, { __quoteAutofill: fillPage, __quoteScan: scanPage, __quotePut: put, __quoteTick: tick, __quoteClear: clearField, __quoteAlive: alive, __quoteDoc: registry.doc, __quoteShow: showField, __quoteCalm: calm, __quoteWatch: watch, __quotePanel: panel });
