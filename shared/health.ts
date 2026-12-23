// Works out Yes or No for a carrier's health or lifestyle question from the history taken down once.
// It answers only when the history settles it. Anything doubtful goes to the agent.
import { norm } from '../extension/src/match.ts';
import { periodsIn, type HealthMeaning } from './questions.ts';

export interface HealthEntry {
  had: 'yes' | 'no' | '';
  /** The condition by name, separated by commas: "Heart attack, Pacemaker". */
  what: string;
  diagnosed: string; // YYYY-MM
  treated: string; // YYYY-MM, the last treatment or medicine
  current: 'yes' | 'no' | '';
}
export const emptyEntry: HealthEntry = { had: '', what: '', diagnosed: '', treated: '', current: '' };

interface Group {
  id: string;
  label: string;
  words: RegExp;
  /** Wordings that cover everything in the group: "cancer" covers any cancer, "lung cancer" does not. */
  all: RegExp;
  /** The kinds carriers ask about one by one. Ticked on our form. No commas in the names. */
  kinds: [string, RegExp][];
}

const none = /^$/;
/** The first match wins, so "lung cancer" is cancer and "cerebrovascular" is stroke. */
const GROUPS = [
  { id: 'cancer', label: 'Cancer, tumor, melanoma or leukemia', words: /\b(cancer\w*|tumou?rs?|melanoma|leukemia|lymphoma|\w*carcinoma|sarcoma|hodgkin\w*|malignan\w*)\b/,
    all: /^(any |internal |malignant )*(cancers?|tumou?rs?|malignanc(y|ies))$/,
    kinds: [['Cancer that spread or came back or is in several places', /\b(metasta\w*|recurr\w*|multiple sites?|spread)\b/], ['Basal cell skin cancer', /\bbasal cell\b/], ['Melanoma', /\bmelanoma\b/], ['Leukemia or lymphoma', /\b(leukemia|lymphoma|hodgkin\w*)\b/]] },
  { id: 'stroke', label: 'Stroke or mini-stroke (TIA)', words: /\b(strokes?|transient ischemic\w*|tia|cerebrovascular)\b/, all: /^cerebrovascular (disease|disorder)$/,
    kinds: [['Mini-stroke (TIA)', /\b(mini strokes?|transient ischemic\w*|tia)\b/], ['Stroke', /(?<!mini )\bstrokes?\b/]] },
  { id: 'heart', label: 'Any heart or circulation problem', words: /\b(heart\w*|cardi\w*|coronary|cad|chf|angina|angioplasty|stents?|bypass|arrhythmia|atrial|pacemaker|defibrillator|valves?|aneurysm|circulatory|vascular|peripheral|chest pain)\b/,
    all: /^(any )?(heart|cardiac|cardiovascular|heart or circulatory) (disease|disorder|condition|problem)s?$/,
    kinds: [['Heart attack', /\bheart attacks?|myocardial infarction\b/], ['Congestive heart failure or cardiomyopathy', /\b(heart failure|chf|cardiomyopathy)\b/], ['Irregular heartbeat or atrial fibrillation', /\b(irregular heart ?beat|atrial|arrhythmia)\b/],
      ['Coronary artery disease', /\b(coronary|cad)\b/], ['Angina', /\b(angina|chest pain)\b/], ['Heart surgery or stent or bypass', /\b(cardiac surgery|heart surgery|stents?|bypass|angioplasty|valves? (surgery|replac\w*|repair\w*))\b/], ['Pacemaker', /\bpacemaker\b/], ['Heart valve problem', /\bvalves?\b(?! (surgery|replac|repair))/],
      ['Defibrillator', /\bdefibrillator\b/], ['Peripheral artery disease', /\bperipheral\b/], ['Aneurysm', /\baneurysm\b/]] },
  { id: 'diabetes', label: 'Diabetes', words: /\b(diabet\w*|insulin)\b/, all: /^diabetes( mellitus)?$/, kinds: [] },
  { id: 'lung', label: 'Any lung or breathing problem, or oxygen use', words: /\b(copd|chronic obstructive|emphysema|bronchitis|asthma|pulmonary|lungs?|respiratory|oxygen|cystic( fibrosis)?)\b/,
    all: /^(any )?(chronic )?(lung|respiratory|pulmonary) (disease|disorder|condition)s?$/,
    kinds: [['COPD or emphysema or chronic bronchitis', /\b(copd|chronic obstructive|emphysema|bronchitis)\b/], ['Severe asthma', /\bsevere asthma\b/], ['Mild asthma', /\bmild asthma|^asthma$/], ['Oxygen use', /\boxygen\b/], ['Cystic or pulmonary fibrosis', /\b(cystic|pulmonary fibrosis)\b/]] },
  { id: 'kidney', label: 'Kidney disease or dialysis', words: /\b(kidney|renal|dialysis|nephr\w*)\b/, all: /^(chronic )?(kidney|renal) (disease|disorder)$/,
    kinds: [['Kidney failure or dialysis', /\b(kidney|renal)( renal)? failure|dialysis\b/]] },
  { id: 'liver', label: 'Liver disease, cirrhosis, hepatitis or pancreatitis', words: /\b(liver|cirrhosis|hepatitis|pancrea\w*)\b/, all: /^liver (disease|disorder)s?$/,
    kinds: [['Cirrhosis or liver failure', /\b(cirrhosis|liver failure)\b/], ['Hepatitis B or C', /\bhepatitis( [bc]\b|$)/], ['Hepatitis A', /\bhepatitis a\b/], ['Pancreatitis', /\bpancreatitis\b/]] },
  { id: 'hiv', label: 'HIV or AIDS', words: /\b(hiv|aids|immunodeficiency|immune deficiency)\b/, all: /\b(hiv|aids|immunodeficiency|immune deficiency)\b/, kinds: [] },
  { id: 'memory', label: "Alzheimer's, dementia or memory loss", words: /\b(alzheimer\w*|dementia|memory|cognitive|mental incapacity)\b/, all: none, kinds: [["Alzheimer's or dementia", /\b(alzheimer\w*|dementia|mental incapacity)\b/]] },
  { id: 'nerve', label: "Parkinson's, MS, ALS, muscular dystrophy, Huntington's, seizures or paralysis", words: /\b(parkinson\w*|multiple sclerosis|ms|als|amyotrophic\w*|motor neuron\w*|lou gehrig\w*|muscular dystrophy|huntington\w*|seizures?|epilepsy|paralysis)\b/, all: none,
    kinds: [["Parkinson's", /\bparkinson\w*\b/], ['Multiple sclerosis', /\b(multiple sclerosis|ms)\b/], ['ALS', /\b(als|amyotrophic\w*|motor neuron\w*|lou gehrig\w*)\b/], ['Muscular dystrophy', /\bmuscular dystrophy\b/], ["Huntington's", /\bhuntington\w*\b/],
      ['Febrile seizure only', /\bfebrile\b/], ['Seizures or epilepsy', /(?<!febrile )\bseizures?\b(?! due to fever)|\bepilepsy\b/], ['Paralysis', /\bparalysis\b/]] },
  { id: 'development', label: 'Cerebral palsy, Down syndrome or a developmental disability', words: /\b(cerebral palsy|down s? ?syndrome|developmental|intellectual)\b/, all: none,
    kinds: [['Cerebral palsy', /\bcerebral palsy\b/], ['Down syndrome', /\bdown\b/], ['Developmental or intellectual disability', /\b(developmental|intellectual)\b/]] },
  { id: 'blood', label: 'Sickle cell anemia or lupus', words: /\b(sickle cell|lupus|sle)\b/, all: none, kinds: [['Sickle cell anemia', /\bsickle cell\b/], ['Lupus', /\b(lupus|sle)\b/]] },
  { id: 'mental', label: 'Bipolar, schizophrenia, depression, an eating disorder or a suicide attempt', words: /\b(bipolar|schizo\w*|depress\w*|psych\w*|suicid\w*|eating disorder|mental (health|illness|disorder))\b/, all: /^mental (health |illness|disorder)(disorder|condition)?$/,
    kinds: [['Bipolar', /\bbipolar\b/], ['Schizophrenia', /\bschizo\w*\b/], ['Major depression', /\b(major )?depressi\w*\b/], ['Eating disorder', /\beating disorder\b/], ['Suicide attempt', /\bsuicid\w*\b/], ['Inpatient mental health treatment', /\binpatient\b/]] },
  { id: 'transplant', label: 'Organ transplant, or amputation from disease', words: /\b(transplant\w*|amputat\w*)\b/, all: none, kinds: [['Transplant', /\btransplant\w*\b/], ['Amputation', /\bamputat\w*\b/]] },
  { id: 'terminal', label: 'Terminal illness, or expected to live under 2 years', words: /\b(terminal\w*|life expectancy)\b/, all: none, kinds: [] },
  { id: 'care', label: 'In the last 2 years: in a hospital, nursing home or hospice, using a wheelchair, or needing daily help', words: /\b(hospital\w*|nursing (home|facility)|hospice|palliative|assisted living|home health|adult day care|bedridden|wheelchair|daily living|confined|long term care)\b/, all: none, kinds: [] },
  { id: 'tests', label: 'Tests, surgery or results still waiting', words: /\b(tests?|testing|surger(y|ies)|procedures?|biopsy)\b/, all: none, kinds: [] },
  // Lifestyle
  { id: 'drugs', label: 'Used illegal drugs, or misused prescription drugs', words: /\b(drugs?|substance|opioids?|opiates?|narcotics?|barbiturates?|amphetamines?|hallucinogens?|cocaine|heroin|marijuana|cannabis)\b/, all: /\b(drugs?|substance)\b/,
    kinds: [['Marijuana only', /\b(marijuana|cannabis)\b/], ['Other drugs', /\b(opioids?|opiates?|narcotics?|barbiturates?|amphetamines?|hallucinogens?|cocaine|heroin)\b/]] },
  { id: 'alcohol', label: 'Treated for alcohol use, or told to stop drinking', words: /\balcohol\w*\b/, all: /\balcohol\w*\b/, kinds: [] },
  { id: 'driving', label: 'Convicted of DUI or reckless driving', words: /\b(dui|dwi|owi|reckless driving|impaired|intoxicated|under the influence)\b/, all: /\b(dui|dwi|owi|reckless driving|impaired|intoxicated|influence)\b/, kinds: [] },
  { id: 'felony', label: 'Convicted of a felony, or charges pending', words: /\bfelon\w*\b/, all: /\bfelon\w*\b/, kinds: [] },
  { id: 'custody', label: 'In jail, or on probation or parole', words: /\b(incarcerat\w*|probation|parole|jail|prison)\b/, all: /\b(incarcerat\w*|probation|parole|jail|prison)\b/, kinds: [] },
] as const satisfies Group[];
export type HealthGroup = (typeof GROUPS)[number]['id'];
export type HealthHistory = Partial<Record<HealthGroup, HealthEntry>>;

const LIFE: readonly HealthGroup[] = ['drugs', 'alcohol', 'driving', 'felony', 'custody'];
const listed = GROUPS.map(({ id, label, kinds }) => ({ id, label: label as string, kinds: (kinds as readonly [string, RegExp][]).map(([name]) => name) }));
export const HEALTH_GROUPS = listed.filter((g) => !LIFE.includes(g.id));
export const LIFE_GROUPS = listed.filter((g) => LIFE.includes(g.id));
/** These two are asked as they stand, with no dates. */
export const UNDATED: readonly HealthGroup[] = ['care', 'tests'];

const byId = (id: HealthGroup) => GROUPS.find((g) => g.id === id)! as Group;
export const groupOf = (condition: string): HealthGroup | null => GROUPS.find((g) => g.words.test(norm(condition)))?.id ?? null;
/** "In the last 2 years" is all we asked about these, so a No says nothing about earlier. */
const ASKED_MONTHS: Partial<Record<HealthGroup, number>> = { care: 24 };

const monthsAgo = (month: string, today: Date) => (today.getFullYear() - Number(month.slice(0, 4))) * 12 + today.getMonth() + 1 - Number(month.slice(5));
export const namesOf = (what: string) => what.split(/[,;]/).map((w) => w.trim()).filter(Boolean);

/**
 * Whether what the client had is what is asked: true, false (they had something else in the group), or null when unclear.
 * `partly` means only some of what they had is asked about, so one date cannot be pinned on it.
 */
function covers(group: Group, conditions: string[], exceptions: string[], what: string): { hit: boolean | null; partly: boolean } {
  const names = namesOf(what);
  const matching = (text: string) => group.kinds.filter(([, words]) => words.test(norm(text))).map(([kind]) => kind);
  const had = names.map((name) => ({ name, kinds: matching(name) }));
  let open = names.length === 0 && group.kinds.length > 0;
  let asked = had.filter((h) => {
    const words = norm(h.name).split(' ');
    return conditions.some((c) => {
      const text = norm(c);
      return group.all.test(text) || text.split(' ').every((w) => words.includes(w)) || matching(c).some((k) => h.kinds.includes(k));
    });
  });
  // Something typed in by hand, or a condition we have no box for, cannot be ruled out.
  if (asked.length === 0) {
    if (names.length === 0 && conditions.some((c) => group.all.test(norm(c)))) return { hit: exceptions.length ? null : true, partly: false };
    open ||= had.some((h) => h.kinds.length === 0) || conditions.some((c) => matching(c).length === 0);
    return { hit: open ? null : false, partly: false };
  }
  if (exceptions.length) {
    const excluded = exceptions.map(matching);
    const about = exceptions.filter((e) => groupOf(e) === group.id || excluded.flat().length);
    // An age, a cause or a severity we never asked about could change the answer.
    if (about.some((_, i) => excluded[i].length === 0) || about.length < exceptions.length) return { hit: null, partly: false };
    if (asked.some((h) => h.kinds.length === 0 && group.kinds.length > 0)) return { hit: null, partly: false };
    asked = asked.filter((h) => !h.kinds.every((k) => excluded.flat().includes(k)));
    if (asked.length === 0) return { hit: false, partly: false };
  }
  return { hit: true, partly: asked.length < had.length };
}

export interface HealthAnswer {
  answer: 'Yes' | 'No';
  because: string;
}

export function healthAnswer(m: HealthMeaning | undefined | null, text: string, history: HealthHistory, today = new Date()): HealthAnswer | null {
  const words = norm(text);
  if (!m || m.conditions.length === 0 || m.period === 'unclear' || periodsIn(text).length > 1) return null;
  if (/\b(famil(y|ies)|parents?|siblings?|mother|father|brother|sister)\b/.test(words)) return null;
  const action = norm(m.action);
  const had = /\b(diagnos\w*|treat\w*|had|have|been|medicat\w*|prescrib\w*|taken|used?|using|suffer\w*|confined|receiv\w*|attempt\w*|convict\w*|hospitali\w*|advis\w*|indicated)\b/.test(action);
  const advisedOnly = /\b(advis\w*|recommend\w*|pending|schedul\w*|await\w*)\b/.test(action) && !/\b(diagnos\w*|treat(ed|ment for)|discontinue|counsel\w*)\b/.test(action)
    && m.conditions.some((c) => ['tests', 'care', null].includes(groupOf(c)));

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
    const rest = words.replace(/\b(prescription|prescribed) drugs?\b/g, '');
    for (const g of GROUPS) if (g.id !== 'tests' && !(g.id === 'drugs' && groups.size > 0) && g.words.test(rest)) groups.add(g.id);
  }

  const labels: string[] = [];
  let open = false;
  for (const id of groups) {
    const entry = history[id];
    const group = byId(id);
    if (!entry?.had) { open = true; continue; }
    if (entry.had === 'no') {
      const asked = ASKED_MONTHS[id];
      if (asked && m.period !== 'current' && !(m.period === 'months' && m.months! <= asked)) open = true;
      labels.push(group.label);
      continue;
    }
    if (UNDATED.includes(id)) { open = true; continue; }

    // The client had something in this group. Is it what is asked, and in the period asked?
    const { hit, partly } = covers(group, m.conditions.filter((c) => groupOf(c) === id), m.exceptions, entry.what);
    const name = entry.what || group.label;
    if (hit === false) { labels.push(`${name} is not on this list`); continue; }
    const life = LIFE.includes(id);
    const dates = [...(life || /\bdiagnos/.test(action) ? [entry.diagnosed] : []), ...(life || /\b(treat|medicat|prescrib|taken|receiv|attempt|surgery)/.test(action) ? [entry.treated] : [])];
    const now = entry.current === 'yes' && (life || /\b(treat|medicat|prescrib|taken|receiv)/.test(action));
    const inside = m.period === 'ever' ? true
      : m.period === 'months' ? now || dates.some((d) => d && monthsAgo(d, today) < m.months!)
      : now;
    if (inside && hit && !(partly && m.period !== 'ever')) {
      return { answer: 'Yes', because: `${name}${entry.current === 'yes' ? ', still going on' : entry.treated ? `, last in ${entry.treated}` : ''}` };
    }
    const allOlder = m.period === 'months' && entry.current === 'no' && dates.length > 0
      && [entry.diagnosed, entry.treated].every((d) => d && monthsAgo(d, today) > m.months!);
    if (allOlder) labels.push(`${name} was longer ago`);
    else if (m.period === 'current' && entry.current === 'no') labels.push(`${name} is over`);
    else open = true;
  }
  return open || groups.size === 0 ? null : { answer: 'No', because: labels.join('; ') };
}

// ---- Reading short, plain wordings without the AI ----

const EXCEPT = /\b(?:excluding|except(?: for)?|other than|not due to|not including)\b\s*([^,;()]+)/gi;
/** Words left over once a list is cut up that name no condition of their own. */
const FILLER = /^(an?|any|the|or|and|other|organ|bone marrow|stem cell|disease|disorder|condition|severe|chronic|failure|conviction|guilty plea|services?|facility|examples( may)? include|including|residing|receiving|on|in|requiring|recipient|result of|treatment|developmental|convulsions)( (disease|disorder|condition))?$/;

/** The conditions in one choice of a "select all that apply" list, or null when it names one we never ask about. */
export function conditionsIn(choice: string): { conditions: string[]; exceptions: string[] } | null {
  const exceptions = [...choice.matchAll(EXCEPT)].map((x) => x[1].trim());
  const rest = choice.replace(/\((a|the) [^)]*\)/gi, ' ').replace(EXCEPT, ' ');
  const pieces = rest.split(/[,;()/]|\band\/or\b|\bor\b|\band\b/i).map((p) => norm(p)).filter(Boolean)
    // In a list of operations, "valve" is the operation, not the condition.
    .map((p) => (p === 'valve' && /\bsurgery\b/i.test(choice) ? 'valve surgery' : p));
  const conditions = pieces.filter((p) => groupOf(p));
  return conditions.length > 0 && pieces.every((p) => groupOf(p) || FILLER.test(p)) ? { conditions, exceptions } : null;
}

/** The time a question covers, when it says so plainly. */
export function periodOf(text: string): Pick<HealthMeaning, 'period' | 'months'> {
  const periods = periodsIn(text);
  if (periods.length === 1) return { period: 'months', months: periods[0] };
  const words = norm(text);
  return { period: periods.length ? 'unclear' : /\bever\b/.test(words) ? 'ever' : /\b(currently|now)\b/.test(words) ? 'current' : 'unclear', months: null };
}

export const isNone = (choice: string) => /^none( of (the above|these|the following))?\.?$/i.test(choice.trim());

/** Which choices of a "select all that apply" list to tick, and which ones the history does not settle. */
export function tickList(question: string, choices: string[], history: HealthHistory, today = new Date()): { tick: number[]; unsure: string[]; because: string[] } {
  const tick: number[] = [];
  const unsure: string[] = [];
  const because: string[] = [];
  choices.forEach((choice, i) => {
    if (isNone(choice)) return;
    const read = conditionsIn(choice);
    const known = read && healthAnswer({ ...read, action: 'diagnosed or treated or receiving', ...periodOf(question) }, `${question} ${choice}`, history, today);
    if (!known) unsure.push(choice);
    else if (known.answer === 'Yes') { tick.push(i); because.push(known.because); }
  });
  const last = choices.findIndex(isNone);
  if (tick.length === 0 && unsure.length === 0 && last !== -1) tick.push(last);
  return { tick, unsure, because };
}

/** Driving, felony and custody questions always read the same way, so the AI is not needed for them. */
export function lifeAnswer(text: string, history: HealthHistory, today = new Date()): HealthAnswer | null {
  const conditions = (['driving', 'felony', 'custody'] as const).filter((id) => byId(id).words.test(norm(text))).map((id) => ({ driving: 'dui', felony: 'felony', custody: 'probation' })[id]);
  return healthAnswer({ conditions, action: 'convicted', exceptions: [], ...periodOf(text) }, text, history, today);
}
