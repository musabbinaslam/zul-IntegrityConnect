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
  /** The full question behind a field's code name, used only when it cannot be read off the page. */
  questions?: Record<string, string>;
}

export const CARRIER_MAPS: CarrierMap[] = [
  {
    host: 'lifeinsurance.transamerica.com',
    fields: {},
    // Copied from the application by an agent, December 2026.
    questions: {
      current_ins: 'Do you have any existing or pending life insurance or annuities?',
      current_ins_not_owned: 'Are there any life insurance policies on your life that you do not own, including but not limited to any that you have sold or settled?',
      current_ins_agent: '[To be completed by the Producer] Does the Proposed Insured have existing life insurance policies or annuity contracts with the company or any other company?',
      drug_abuse_yes_no: 'In the past 7 years, have you used narcotics, barbiturates, amphetamines, hallucinogens, heroin, opiates, cocaine, or any habit forming drugs (other than marijuana), except as prescribed by a member of the medical profession?',
      substance_abuse: 'In the past 5 years, have you received or been advised to seek medical treatment or counseling for the use of, or been advised to discontinue the use of alcohol by a member of the medical profession?',
      employment_type_restricted: 'Are you employed by any of the following businesses: cannabis or marijuana; casino (in a managerial or ownership capacity); virtual currencies or precious metals; or any foreign company involved with oil, gas, coal, nuclear, or armaments for defense purposes?',
      driving_conviction: 'In the past 2 years, have you been convicted of or pleaded no contest to reckless driving or operating a vehicle while impaired (DWI/OWI/DUI)?',
      felony_charges: 'In the past 10 years, have you been convicted of or pleaded no contest to a felony or do you have such charges currently pending against you?',
    },
  },
];

export function mapFor(hostname: string, maps: CarrierMap[] = CARRIER_MAPS): CarrierMap | null {
  return maps.find((m) => hostname === m.host || hostname.endsWith(`.${m.host}`)) ?? null;
}
