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

export function fillPage(client: Handoff, carrierMap: CarrierMap | null = mapFor(location.hostname)): FillReport {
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

  const controls = [...document.querySelectorAll<Control>('input, select, textarea')].filter(
    (el) => !skip.has(el) && !el.disabled && !(el as HTMLInputElement).readOnly && visible(el),
  );

  // Text boxes and dropdowns.
  for (const el of controls) {
    if (el instanceof HTMLInputElement && (el.type === 'radio' || el.type === 'checkbox')) continue;
    const type = el instanceof HTMLSelectElement ? 'select' : el instanceof HTMLTextAreaElement ? 'text' : el.type;
    const info: FieldInfo = { text: describe(el), autocomplete: el.getAttribute('autocomplete') ?? '', type };
    const key = mapped.get(el) ?? matchKey(info);
    if (!key) continue;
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
    if (!key) continue;
    if (radios.some((r) => r.checked)) { note(key, false, 'already answered'); continue; }
    const options = radios.map((r) => ({ value: r.value, text: [...(r.labels ?? [])].map((l) => l.textContent ?? '').join(' ') || r.getAttribute('aria-label') || '' }));
    const index = pickOption(key, client, options);
    if (index === -1) { note(key, false, 'no matching choice'); continue; }
    radios[index].click();
    mark((radios[index].labels?.[0] as HTMLElement | undefined) ?? radios[index]);
    note(key, true);
  }

  return report;
}

// The popup injects this file and then calls the function by name.
(globalThis as unknown as { __quoteAutofill: typeof fillPage }).__quoteAutofill = fillPage;
