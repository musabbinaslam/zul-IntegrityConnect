// Runs inside the carrier page when the agent clicks "Fill this page".
// It only fills empty fields, never submits anything, and reports what it did.
import type { Handoff } from '../../shared/types.ts';
import { mapFor, type CarrierMap } from './carriers.ts';
import { KEY_LABEL, matchKey, pickOption, textValue, type FieldInfo, type Key } from './match.ts';

export interface FillReport {
  filled: string[];
  /** Fields we recognised but left alone, with the reason. */
  skipped: string[];
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

function nearbyText(el: HTMLElement): string {
  const prev = el.previousElementSibling ?? el.parentElement?.previousElementSibling;
  const text = prev?.textContent?.trim() ?? '';
  return text.length <= 60 ? text : '';
}

function describe(el: Control, groupLabel = ''): string {
  const labels = [...(el.labels ?? [])].map((l) => l.textContent ?? '');
  const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/)
    .map((id) => (id ? document.getElementById(id)?.textContent ?? '' : ''));
  const legend = el.closest('fieldset')?.querySelector('legend')?.textContent ?? '';
  const named = [...labels, ...labelledBy, el.getAttribute('aria-label') ?? ''].join(' ').trim();
  return [legend, groupLabel, named || nearbyText(el), el.name, el.id, el.getAttribute('placeholder') ?? ''].join(' ');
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

function mark(el: HTMLElement) {
  el.style.outline = '2px solid #1f5fd1';
  el.style.outlineOffset = '1px';
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Clicks the way a person does: some dropdowns open on mouse-down, not on click. */
function press(el: HTMLElement) {
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  }
  el.click();
}

// Dropdowns built from buttons and lists instead of a real <select>.
const CUSTOM = '[role="combobox"], [aria-haspopup="listbox"], button[aria-haspopup="true"], button[aria-haspopup="menu"]';
const OPTION = '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="listbox"] li';
const PLACEHOLDER = /^(select|choose|please select|pick|none|--+)?( an?| one| your)?( option)?[\s.:…-]*$/i;

async function fillCustom(el: HTMLElement, key: Key, client: Handoff): Promise<'filled' | string> {
  const before = new Set(document.querySelectorAll(OPTION));
  press(el);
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
  if (options.length === 0) { close(); return 'could not open the list'; }
  const index = pickOption(key, client, options.map((o) => ({ value: o.getAttribute('data-value') ?? '', text: o.textContent?.trim() ?? '' })));
  if (index === -1) { close(); return 'no matching choice in the list'; }
  press(options[index]);
  await wait(150);
  return 'filled';
}

export async function fillPage(client: Handoff, carrierMap: CarrierMap | null = mapFor(location.hostname)): Promise<FillReport> {
  const report: FillReport = { filled: [], skipped: [] };
  const done = new Set<string>();
  const note = (key: Key, filled: boolean, why = '') => {
    const label = KEY_LABEL[key];
    if (filled) {
      if (!done.has(label)) report.filled.push(label);
      done.add(label);
    } else if (!report.skipped.some((s) => s.startsWith(label))) report.skipped.push(`${label}: ${why}`);
  };

  const mapped = new Map<Element, Key>();
  const skip = new Set<Element>();
  for (const [selector, key] of Object.entries(carrierMap?.fields ?? {})) {
    document.querySelectorAll(selector).forEach((el) => mapped.set(el, key));
  }
  for (const selector of carrierMap?.skip ?? []) document.querySelectorAll(selector).forEach((el) => skip.add(el));

  // Some fields only unlock after others are filled (a product list that waits for the state), so look again.
  const tried = new Set<Element>();
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    const controls = [...document.querySelectorAll<Control>('input, select, textarea')].filter(
      (el) => !skip.has(el) && !el.disabled && !(el as HTMLInputElement).readOnly && visible(el),
    );

    // Text boxes and dropdowns.
    for (const el of controls) {
      if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) continue;
      const type = el instanceof HTMLSelectElement ? 'select' : el instanceof HTMLTextAreaElement ? 'text' : el.type;
      const info: FieldInfo = { text: describe(el), autocomplete: el.getAttribute('autocomplete') ?? '', type };
      const key = mapped.get(el) ?? matchKey(info);
      if (!key || tried.has(el)) continue;
      if (el.matches(CUSTOM)) continue; // handled below as a custom dropdown
      tried.add(el);
      if (el instanceof HTMLSelectElement) {
        if (el.selectedIndex > 0 && el.value) { note(key, false, 'already has a value'); continue; }
        const index = pickOption(key, client, [...el.options].map((o) => ({ value: o.value, text: o.text })));
        if (index === -1) { note(key, false, 'no matching choice in the list'); continue; }
        setValue(el, el.options[index].value);
      } else {
        if (el.value.trim()) { note(key, false, 'already has a value'); continue; }
        const value = textValue(key, client, info);
        if (value === null) { note(key, false, 'not sure what format it wants'); continue; }
        setValue(el, value);
      }
      mark(el);
      note(key, true);
      changed = true;
    }

    // Dropdowns that are not real <select> elements.
    for (const el of document.querySelectorAll<HTMLElement>(CUSTOM)) {
      if (tried.has(el) || skip.has(el) || el instanceof HTMLSelectElement || !visible(el)) continue;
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
      if (shown && !PLACEHOLDER.test(shown) && byText !== key) { note(key, false, 'already has a value'); continue; }
      const outcome = await fillCustom(el, key, client);
      if (outcome === 'filled') { mark(el); note(key, true); changed = true; }
      else note(key, false, outcome);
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
      const key = radios.map((r) => mapped.get(r)).find(Boolean) ?? matchKey(info);
      if (!key || tried.has(first)) continue;
      tried.add(first);
      if (radios.some((r) => r.checked)) { note(key, false, 'already answered'); continue; }
      const options = radios.map((r) => ({ value: r.value, text: [...(r.labels ?? [])].map((l) => l.textContent ?? '').join(' ') || r.getAttribute('aria-label') || '' }));
      const index = pickOption(key, client, options);
      if (index === -1) { note(key, false, 'no matching choice'); continue; }
      radios[index].click();
      changed = true;
      mark((radios[index].labels?.[0] as HTMLElement | undefined) ?? radios[index]);
      note(key, true);
    }

    if (!changed) break;
    await wait(500);
  }

  // A field skipped on one pass and filled on a later one counts as filled.
  report.skipped = report.skipped.filter((s) => !done.has(s.split(':')[0]));
  return report;
}

// The popup injects this file and then calls the function by name.
(globalThis as unknown as { __quoteAutofill: typeof fillPage }).__quoteAutofill = fillPage;
