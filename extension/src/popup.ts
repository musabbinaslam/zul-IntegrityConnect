import type { Handoff } from '../../shared/types.ts';
import type { FillReport } from './fill.ts';

const $ = (id: string) => document.getElementById(id)!;

function show(client: Handoff | null) {
  $('empty').hidden = client !== null;
  $('ready').hidden = client === null;
  if (!client) return;
  $('client').textContent = `${client.firstName} ${client.lastName}`.trim() || 'Unnamed client';
  $('plan').textContent = client.plan ? `${client.plan.carrier}, ${client.plan.name}` : '';
}

function showResult(report: FillReport | null, error = '') {
  const box = $('result');
  box.replaceChildren();
  const line = (text: string, cls = '') => {
    const p = document.createElement('p');
    p.textContent = text;
    p.className = cls;
    box.append(p);
  };
  if (!report) return line(error, 'error');
  if (report.filled.length === 0) line('Nothing on this page matched. Make sure the application form is open.', 'error');
  else line(`Filled ${report.filled.length}: ${report.filled.join(', ')}. Check every field before you submit.`);
  if (report.skipped.length > 0) {
    line('Left alone:', 'muted');
    const list = document.createElement('ul');
    list.className = 'muted';
    for (const item of report.skipped) list.append(Object.assign(document.createElement('li'), { textContent: item }));
    box.append(list);
  }
}

async function fill(client: Handoff) {
  const button = $('fill') as HTMLButtonElement;
  button.disabled = true;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('no tab');
    const target = { tabId: tab.id, allFrames: true };
    await chrome.scripting.executeScript({ target, files: ['dist/fill.js'] });
    const results = await chrome.scripting.executeScript({
      target,
      args: [client],
      func: (c) => (globalThis as unknown as { __quoteAutofill: (c: unknown) => FillReport }).__quoteAutofill(c),
    });
    // The form may be in the page itself or in a frame: merge what each one reports.
    const merged: FillReport = { filled: [], skipped: [] };
    for (const { result } of results) {
      if (!result) continue;
      merged.filled.push(...result.filled.filter((x) => !merged.filled.includes(x)));
      merged.skipped.push(...result.skipped.filter((x) => !merged.skipped.includes(x)));
    }
    merged.skipped = merged.skipped.filter((s) => !merged.filled.includes(s.split(':')[0]));
    showResult(merged);
  } catch {
    showResult(null, 'This page cannot be filled. Open the carrier application in a normal tab and try again.');
  } finally {
    button.disabled = false;
  }
}

chrome.runtime.sendMessage({ type: 'get' }, (response: { client: Handoff | null }) => {
  const client = response?.client ?? null;
  show(client);
  if (!client) return;
  $('fill').addEventListener('click', () => fill(client));
  $('clear').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'clear' }, () => show(null)));
});
