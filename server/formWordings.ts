// Common wordings of simple questions, taken from comparing 15 carriers' public final expense applications.
// They are a starting point only: the first time one is met on a live page, the agent is asked to check it.
// Health questions are left out on purpose, because their exact time periods and exceptions decide the answer.
import { plain, type Topic } from '../shared/questions.ts';

const WORDINGS: Partial<Record<Topic, string[]>> = {
  coverage: ['Coverage', 'Amount applied for', 'Amount of coverage applied for', 'Plan amount', 'Benefit', 'Initial face amount', 'Specified amount'],
  sex: ['M/F'],
  middleName: ['Middle name', 'Middle initial', 'MI', 'M.I.'],
  email: ['Email', 'E-mail', 'Email address', 'E-mail address'],
  phone: ['Phone', 'Phone number', 'Telephone', 'Telephone number', 'Home phone', 'Cell phone', 'Mobile phone', 'Daytime phone', 'Best time to call'],
  address: ['Address', 'Street address', 'Street', 'Mailing address', 'Residence address', 'Home address', 'City', 'Apt', 'County'],
  zip: ['Zip', 'Zip code'],
  birthplace: ['Place of birth', 'State of birth', 'Birth state', 'Country of birth', 'Birthplace', 'State/country of birth'],
  citizenship: ['Are you a U.S. citizen?', 'U.S. citizen', 'Are you a US citizen or permanent legal resident?', 'Citizenship', 'Country of citizenship'],
  maritalStatus: ['Marital status'],
  occupation: ['Occupation', 'Annual income', 'Household income', 'Employer'],
  paymentFrequency: ['Payment frequency', 'Payment mode', 'Premium mode', 'Billing mode', 'Mode', 'Billing frequency'],
  paymentDay: ['Payment day', 'Draft day', 'Draft date', 'Requested draft date', 'Preferred draft day', 'Preferred payment date'],
  riders: ['Riders', 'Optional riders', 'Optional benefits', 'Accidental death benefit rider', 'Child rider', 'Children\'s insurance rider'],
  premiumLoan: ['Automatic premium loan', 'APL', 'Automatic premium loan provision'],
  startDate: ['Requested effective date', 'Effective date', 'Policy date', 'Requested policy date'],
  beneficiary: ['Primary beneficiary', 'Beneficiary', 'Beneficiary name', 'Primary beneficiary name', 'Relationship to insured', 'Relationship to proposed insured', 'Beneficiary relationship', 'Percentage', 'Share %'],
  backupBeneficiary: ['Contingent beneficiary', 'Contingent beneficiary name', 'Secondary beneficiary'],
  owner: ['Owner', 'Owner name', 'Policy owner', 'Is the proposed insured the owner?', 'Owner if other than proposed insured'],
  payor: ['Payor', 'Payor name', 'Premium payor'],
  existingInsurance: [
    'Do you have any existing life insurance or annuity contracts?', 'Do you have existing life insurance or annuities?',
    'Does the proposed insured have any existing life insurance or annuity contracts?', 'Existing life insurance or annuities in force?',
  ],
  replacement: [
    'Will this policy replace any existing life insurance or annuity?', 'Will this insurance replace or change any existing life insurance or annuity?',
    'Is this policy intended to replace existing insurance?', 'Reason for replacing',
  ],
  existingCompany: ['Company', 'Company name', 'Insurance company', 'Name of company', 'Insurer'],
  existingNumber: ['Policy number', 'Policy no.', 'Contract number'],
  existingDate: ['Year issued', 'Issue date', 'Date issued'],
  doctor: ['Primary care physician', 'Personal physician', 'Physician name', 'Doctor name'],
};

const byWording = new Map<string, Topic>();
for (const [topic, list] of Object.entries(WORDINGS)) for (const wording of list) byWording.set(plain(wording), topic as Topic);

export const topicFromForms = (label: string): Topic | null => byWording.get(plain(label)) ?? null;
