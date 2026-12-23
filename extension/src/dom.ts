// Small helpers for reading a carrier page, shared by scanning and filling.
export type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

/** The words that belong to one button. Some pages also point the question's own label at the first button; that is left out. */
export const optionLabels = (r: HTMLInputElement) => {
  const all = [...(r.labels ?? [])];
  return all.length < 2 ? all : all.filter((l) => l.contains(r) || (l.textContent ?? '').trim().length <= 25);
};

export function nearbyText(el: HTMLElement): string {
  const prev = el.previousElementSibling ?? el.parentElement?.previousElementSibling;
  const text = prev?.textContent?.trim() ?? '';
  return text.length <= 60 ? text : '';
}

export function describe(el: Control, groupLabel = ''): string {
  const labels = [...(el.labels ?? [])].map((l) => l.textContent ?? '');
  const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/)
    .map((id) => (id ? document.getElementById(id)?.textContent ?? '' : ''));
  const legend = el.closest('fieldset')?.querySelector('legend')?.textContent ?? '';
  const named = [...labels, ...labelledBy, el.getAttribute('aria-label') ?? ''].join(' ').trim();
  return [legend, groupLabel, named || nearbyText(el), el.name, el.id, el.getAttribute('placeholder') ?? ''].join(' ');
}

// Dropdowns built from buttons and lists instead of a real <select>.
export const CUSTOM = '[role="combobox"], [aria-haspopup="listbox"], button[aria-haspopup="true"], button[aria-haspopup="menu"]';
export const OPTION = '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="listbox"] li';
export const PLACEHOLDER = /^(select|choose|please select|pick|none|--+)?( an?| one| your)?( option)?[\s.:…-]*$/i;
