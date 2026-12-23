// Works out Yes or No for a carrier's health question from the history the agent took down once.
// It answers only when the history settles it. Anything doubtful goes to the agent.
import { norm } from '../extension/src/match.ts';
import { periodsIn, type HealthMeaning } from './questions.ts';

export interface HealthEntry {
  had: 'yes' | 'no' | '';
  /** The condition by name, for example "heart attack, stent". */
  what: string;
  diagnosed: string; // YYYY-MM
  treated: string; // YYYY-MM, the last treatment or medicine
  current: 'yes' | 'no' | '';
}
export const emptyEntry: HealthEntry = { had: '', what: '', diagnosed: '', treated: '', current: '' };

/** The first match wins, so "lung cancer" is cancer and "cerebrovascular" is stroke. */
const GROUPS = [
  ['cancer', 'Cancer, tumor, melanoma or leukemia', /\b(cancer\w*|tumou?rs?|melanoma|leukemia|lymphoma|\w*carcinoma|sarcoma|hodgkin\w*|malignan\w*)\b/],
  ['stroke', 'Stroke or mini-stroke (TIA)', /\b(strokes?|transient ischemic\w*|tia|cerebrovascular)\b/],
  ['heart', 'Heart attack, heart disease, stent, bypass or pacemaker', /\b(heart|cardi\w*|coronary|angina|angioplasty|stents?|bypass|arrhythmia|atrial|pacemaker|defibrillator|valve|aneurysm|circulatory|vascular|peripheral arter\w*)\b/],
  ['diabetes', 'Diabetes', /\b(diabet\w*|insulin)\b/],
  ['lung', 'COPD, emphysema, asthma, other lung disease or oxygen use', /\b(copd|chronic obstructive|emphysema|bronchitis|asthma|pulmonary|lungs?|respiratory|oxygen|cystic fibrosis)\b/],
  ['kidney', 'Kidney disease or dialysis', /\b(kidney|renal|dialysis|nephr\w*)\b/],
  ['liver', 'Liver disease, cirrhosis or hepatitis', /\b(liver|cirrhosis|hepatitis)\b/],
  ['hiv', 'HIV or AIDS', /\b(hiv|aids|immunodeficiency|immune deficiency)\b/],
  ['memory', "Alzheimer's, dementia or memory loss", /\b(alzheimer\w*|dementia|memory|cognitive)\b/],
  ['nerve', "Parkinson's, MS, ALS, seizures or paralysis", /\b(parkinson\w*|multiple sclerosis|als|amyotrophic\w*|lou gehrig\w*|muscular dystrophy|huntington\w*|seizures?|epilepsy|paralysis)\b/],
  ['mental', 'Bipolar, schizophrenia or major depression', /\b(bipolar|schizo\w*|depress\w*|psych\w*|suicid\w*)\b/],
  ['drugs', 'Alcohol or drug abuse', /\b(alcohol\w*|drugs?|substance|opioids?|narcotics?|cocaine|heroin)\b/],
  ['transplant', 'Organ transplant or amputation from disease', /\b(transplant\w*|amputat\w*)\b/],
  ['terminal', 'Terminal illness, or expected to live under 2 years', /\b(terminal\w*|life expectancy)\b/],
  ['care', 'In a hospital, nursing home or hospice, or needing daily help, in the last 2 years', /\b(hospital\w*|nursing (home|facility)|hospice|assisted living|home health|bedridden|wheelchair|daily living|confined|long term care)\b/],
  ['tests', 'Tests, surgery or treatment advised but not done yet', /\b(tests?|testing|surger(y|ies)|procedures?|biopsy)\b/],
] as const;
export type HealthGroup = (typeof GROUPS)[number][0];
export const HEALTH_GROUPS: { id: HealthGroup; label: string }[] = GROUPS.map(([id, label]) => ({ id, label }));
export type HealthHistory = Partial<Record<HealthGroup, HealthEntry>>;

export const groupOf = (condition: string): HealthGroup | null => GROUPS.find(([, , words]) => words.test(norm(condition)))?.[0] ?? null;
/** "In the last 2 years" is all we asked about these, so a No says nothing about earlier. */
const ASKED_MONTHS: Partial<Record<HealthGroup, number>> = { care: 24 };

const monthsAgo = (month: string, today: Date) => (today.getFullYear() - Number(month.slice(0, 4))) * 12 + today.getMonth() + 1 - Number(month.slice(5));

export interface HealthAnswer {
  answer: 'Yes' | 'No';
  because: string;
}

export function healthAnswer(m: HealthMeaning | undefined, text: string, history: HealthHistory, today = new Date()): HealthAnswer | null {
  const words = norm(text);
  if (!m || m.conditions.length === 0 || m.period === 'unclear' || periodsIn(text).length > 1) return null;
  if (/\b(famil(y|ies)|parents?|siblings?|mother|father|brother|sister)\b/.test(words)) return null;
  const action = norm(m.action);
  const had = /\b(diagnos\w*|treat\w*|had|have|been|medicat\w*|prescrib\w*|taken|used|suffer\w*|confined|receiv\w*)\b/.test(action);
  const advisedOnly = /\b(advis\w*|recommend\w*|pending|schedul\w*|await\w*)\b/.test(action) && !/\b(diagnos\w*|treat(ed|ment for))\b/.test(action);

  const groups = new Set<HealthGroup>();
  if (advisedOnly) groups.add('tests');
  else {
    if (!had) return null;
    for (const condition of m.conditions) {
      const group = groupOf(condition);
      if (!group) return null; // we never asked the client about this one
      groups.add(group);
    }
    // A condition the page names but the reading left out still has to be covered.
    for (const [id, , pattern] of GROUPS) if (id !== 'tests' && pattern.test(words.replace(/\b(prescription|prescribed) drugs?\b/g, ''))) groups.add(id);
  }

  const labels: string[] = [];
  let open = false;
  for (const id of groups) {
    const entry = history[id];
    const label = HEALTH_GROUPS.find((g) => g.id === id)!.label;
    if (!entry?.had) { open = true; continue; }
    if (entry.had === 'no') {
      const asked = ASKED_MONTHS[id];
      if (asked && m.period !== 'current' && !(m.period === 'months' && m.months! <= asked)) open = true;
      labels.push(label);
      continue;
    }
    if (id === 'tests' || id === 'care') { open = true; continue; }

    // The client had something in this group. Is it what is asked, and in the period asked?
    const names = entry.what.split(/[,;]/).map((w) => norm(w).split(' ').filter(Boolean)).filter((w) => w.length);
    const named = m.conditions.some((c) => groupOf(c) === id && names.some((n) => norm(c).split(' ').every((w) => n.includes(w))));
    const dates = [...(/\bdiagnos/.test(action) ? [entry.diagnosed] : []), ...(/\b(treat|medicat|prescrib|taken|receiv)/.test(action) ? [entry.treated] : [])];
    const treatedNow = entry.current === 'yes' && /\b(treat|medicat|prescrib|taken|receiv)/.test(action);
    const inside = m.period === 'ever' ? true
      : m.period === 'months' ? treatedNow || dates.some((d) => d && monthsAgo(d, today) < m.months!)
      : treatedNow;
    if (inside && named && m.exceptions.length === 0) {
      return { answer: 'Yes', because: `${entry.what}${entry.current === 'yes' ? ', treated now' : entry.treated ? `, last treated ${entry.treated}` : ''}` };
    }
    const allOlder = m.period === 'months' && entry.current === 'no' && dates.length > 0
      && [entry.diagnosed, entry.treated].every((d) => d && monthsAgo(d, today) > m.months!);
    if (!allOlder) open = true;
    else labels.push(`${entry.what || label} was longer ago`);
  }
  return open || groups.size === 0 ? null : { answer: 'No', because: labels.join('; ') };
}
