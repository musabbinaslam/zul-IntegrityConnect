// Checks a medical profile sent by the browser before it is stored.
import type { DirectoryEntry, Medical, Prescription } from '../shared/types.ts';

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value.trim() : null;

function entries(value: unknown): DirectoryEntry[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const out: DirectoryEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const raw = item as Record<string, unknown>;
    const entry = {
      npi: text(raw.npi, 10),
      name: text(raw.name, 200),
      detail: text(raw.detail, 200),
      address: text(raw.address, 300),
      phone: text(raw.phone, 30),
    };
    if (Object.values(entry).some((v) => v === null)) return null;
    if (!/^\d{10}$/.test(entry.npi!) || !entry.name) return null;
    if (out.some((e) => e.npi === entry.npi)) continue;
    out.push(entry as DirectoryEntry);
  }
  return out;
}

/** Returns the cleaned profile, or a message saying what is wrong. */
export function parseMedical(body: unknown): Medical | string {
  if (!body || typeof body !== 'object') return 'Missing medical profile.';
  const raw = body as Record<string, unknown>;
  const zip = text(raw.zip, 5);
  if (zip === null || !/^(\d{5})?$/.test(zip)) return 'Enter a 5-digit ZIP code.';

  if (!Array.isArray(raw.prescriptions) || raw.prescriptions.length > 50) return 'The prescriptions are not valid.';
  const prescriptions: Prescription[] = [];
  for (const item of raw.prescriptions) {
    if (!item || typeof item !== 'object') return 'The prescriptions are not valid.';
    const p = item as Record<string, unknown>;
    const name = text(p.name, 200);
    const strength = text(p.strength, 100);
    const frequency = text(p.frequency, 100);
    if (!name || strength === null || frequency === null) return 'The prescriptions are not valid.';
    prescriptions.push({ name, strength, frequency });
  }

  const providers = entries(raw.providers);
  const pharmacies = entries(raw.pharmacies);
  if (!providers) return 'The providers are not valid.';
  if (!pharmacies) return 'The pharmacies are not valid.';
  // Mail-order pharmacies are not in the directory by location, so they are kept by name.
  const online: string[] = [];
  if (raw.onlinePharmacies !== undefined) {
    if (!Array.isArray(raw.onlinePharmacies) || raw.onlinePharmacies.length > 10) return 'The online pharmacies are not valid.';
    for (const item of raw.onlinePharmacies) {
      const name = text(item, 200);
      if (!name) return 'The online pharmacies are not valid.';
      if (!online.includes(name)) online.push(name);
    }
  }
  return { zip, prescriptions, providers, pharmacies, ...(online.length ? { onlinePharmacies: online } : {}) };
}
