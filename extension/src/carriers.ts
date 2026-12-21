// Exact field mappings for carrier sites where the general matching is not enough.
//
// To add one: open the carrier's application page, right-click a field, choose Inspect,
// and note something that identifies it (its id or name). Then add an entry like:
//
//   {
//     host: 'apply.examplecarrier.com',
//     fields: {
//       '#txtInsFName': 'firstName',
//       'input[name="ins_dob"]': 'dob',
//       'select[name="ins_st"]': 'state',
//     },
//     skip: ['#txtOwnerState'],
//   }
//
// A mapped field always wins over the general matching. "skip" fields are never touched.
import type { Key } from './match.ts';

export interface CarrierMap {
  /** Hostname, matched exactly or as a parent domain. */
  host: string;
  fields: Record<string, Key>;
  skip?: string[];
}

export const CARRIER_MAPS: CarrierMap[] = [];

export function mapFor(hostname: string, maps: CarrierMap[] = CARRIER_MAPS): CarrierMap | null {
  return maps.find((m) => hostname === m.host || hostname.endsWith(`.${m.host}`)) ?? null;
}
