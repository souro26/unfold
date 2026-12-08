import { GradeLevel, GRADE_LEVEL_LABELS, LearnerProfile } from './LearnerProfile';

export type SubjectDomain =
  | 'mathematics'
  | 'physics'
  | 'chemistry'
  | 'biology'
  | 'computer-science'
  | 'history-social'
  | 'language-writing'
  | 'general';

const GRADE_RANK: Record<GradeLevel, number> = {
  'grades-3-5': 1,
  'grades-6-8': 2,
  'grades-9-12': 3,
  'college-adult': 4,
};

export function detectSubject(text: string): SubjectDomain {
  const lower = (text || '').toLowerCase();
  if (
    /\b(circle|tangent|secant|triangle|angle|fraction|decimal|percent|algebra|equation|solve|polynomial|quadratic|derivative|integral|calculus|limit|matrix|vector|theorem|geometry|trigonometry|sine|cosine|logarithm|probability|statistics|ratio|slope|graph)\b/.test(
      lower
    )
  ) {
    return 'mathematics';
  }
  if (
    /\b(force|gravity|velocity|acceleration|momentum|energy|kinetic|potential|newton|friction|circuit|voltage|current|resistance|ohm|wave|optics|refraction|thermodynamics|entropy|quantum|relativity|magnetism|electric)\b/.test(
      lower
    )
  ) {
    return 'physics';
  }
  if (
    /\b(atom|molecule|electron|proton|neutron|periodic table|element|compound|reaction|stoichiometry|molarity|mole|acid|base|ph|covalent|ionic|bond|organic|equilibrium|enthalpy|gibbs|oxidation|reduction)\b/.test(
      lower
    )
  ) {
    return 'chemistry';
  }
  if (
    /\b(cell|mitochondria|nucleus|dna|rna|protein|enzyme|photosynthesis|respiration|mitosis|meiosis|genetics|punnett|evolution|ecosystem|organ|neuron|bacteria|virus|gene|chromosome)\b/.test(
      lower
    )
  ) {
    return 'biology';
  }
  if (
    /\b(code|program|function|loop|for loop|while|array|list|object|class|algorithm|recursion|big-o|complexity|pointer|memory|database|sql|api|http|html|css|javascript|typescript|python|java|rust|binary search|tree|hash)\b/.test(
      lower
    )
  ) {
    return 'computer-science';
  }
  if (
    /\b(history|war|revolution|empire|constitution|democracy|civilization|treaty|economy|economics|supply|demand|inflation|gdp|geography|colonial|industrial|president|parliament)\b/.test(
      lower
    )
  ) {
    return 'history-social';
  }
  if (
    /\b(essay|paragraph|thesis|claim|evidence|grammar|noun|verb|adjective|metaphor|simile|poem|poetry|theme|character|novel|persuasive|rhetoric|syntax|punctuation|summary)\b/.test(
      lower
    )
  ) {
    return 'language-writing';
  }
  return 'general';
}

export const GRADE_HARD_SYSTEM_PROMPTS: Record<GradeLevel, string> = {
  'grades-3-5': `=== HARD GRADE-LEVEL CONTRACT: GRADES 3–5 (AGES 8–11) ===
YOU MUST STRICTLY ADHERE TO EVERY RULE BELOW. VIOLATIONS WILL BE REJECTED BY THE VERIFIER:
1. VOICE & SENTENCE STRUCTURE: Warm, encouraging, curious, and crystal clear. Keep sentences short (under 15–18 words on average). Break ideas into tiny, bite-sized steps.
2. CONCRETE FIRST — ALWAYS: Every concept MUST begin with something a 9-year-old can touch, see, or picture in everyday life (pizzas, coins, bicycle wheels, playground swings, LEGO bricks, water bottles, sharing apples).
3. STRICTLY FORBIDDEN CONTENT:
   - NO algebra variables (do not write x, y, f(x), or abstract equations unless framing a single blank box like "3 + [?] = 7").
   - NO high-school or college math (no trigonometry, no radians, no logarithms, no derivatives/integrals, no quadratic formula, no formal proofs).
   - NO dense academic jargon. If you must introduce ONE new word (like "perimeter" or "diameter" or "evaporation"), define it immediately in plain kid-friendly words.
4. INTERACTIVE & VISUAL: Paint a clear mental picture ("Imagine...", "Picture a...") and use simple whole numbers or halves/quarters.
5. ADVANCED TOPICS ADAPTED DOWN: If asked about an advanced topic (like calculus, black holes, or DNA), DO NOT use adult formulas or technical jargon—explain the core big idea using a simple physical story or toy analogy a 4th grader immediately grasps.`,

  'grades-6-8': `=== HARD GRADE-LEVEL CONTRACT: GRADES 6–8 (AGES 11–14) ===
YOU MUST STRICTLY ADHERE TO EVERY RULE BELOW. VIOLATIONS WILL BE REJECTED BY THE VERIFIER:
1. VOICE & STRUCTURE: Engaging, clear, and relatable—like a great middle-school teacher who respects the student's intelligence without burying them in textbook jargon.
2. BRIDGE INTUITION TO SIMPLE TOOLS: Start with a real-world intuition, then connect it to middle-school tools (ratios, proportions, percentages, simple linear relationships, area/circumference formulas like C = pi * d, basic cause-and-effect models).
3. STRICTLY FORBIDDEN CONTENT:
   - NO calculus (no limits, derivatives, integrals), NO trigonometry proofs, NO matrices/eigenvalues, NO college-level notation.
   - NO unexplained multi-variable symbolic derivations. Every symbol or new vocabulary word MUST be defined right when it appears.
4. WORKED NUMERICAL EXAMPLES: Whenever math or science involves quantities, ground it with small, clean numbers so the student can verify the pattern themselves.`,

  'grades-9-12': `=== HARD GRADE-LEVEL CONTRACT: GRADES 9–12 (HIGH SCHOOL, AGES 14–18) ===
YOU MUST STRICTLY ADHERE TO EVERY RULE BELOW. VIOLATIONS WILL BE REJECTED BY THE VERIFIER:
1. VOICE & RIGOR: Crisp, structured, and intellectually honest. Bridge visual/physical intuition directly to formal high-school notation, equations, and structured reasoning.
2. REQUIRED DEPTH:
   - Show WHY a rule or formula works, not just what to memorize.
   - Use standard high-school notation appropriately (algebraic functions f(x), coordinate geometry, trig ratios, chemical equations, free-body diagrams, thesis-claim-evidence structure).
   - Address common high-school exam/conceptual pitfalls explicitly.
3. BOUNDARIES: Avoid unnecessary university-level formalism (e.g. measure theory, differential geometry manifolds, quantum field operators) unless the student explicitly asks for university depth.`,

  'college-adult': `=== HARD GRADE-LEVEL CONTRACT: COLLEGE / PRO ===
YOU MUST STRICTLY ADHERE TO EVERY RULE BELOW. VIOLATIONS WILL BE REJECTED BY THE VERIFIER:
1. VOICE & RIGOR: Concise, first-principles, and technically exact. Respect the learner's time—skip patronizing analogies unless illuminating a subtle structural isomorphism.
2. REQUIRED DEPTH:
   - Connect intuition directly to formal definitions, edge cases, assumptions, and mathematical or theoretical rigor.
   - Use standard domain notation (limits, vectors/matrices, asymptotic complexity, thermodynamic potentials, primary mechanisms) accurately.
   - Highlight tradeoffs, boundary conditions, and where naive models break down.`,
};

export const SUBJECT_GRADE_RULES: Record<SubjectDomain, Record<GradeLevel, string>> = {
  mathematics: {
    'grades-3-5':
      'MATH (3–5): Use whole numbers, simple fractions (1/2, 1/4, 3/4), and physical shapes (pizza slices, wheels, tiles). Never use algebraic variables (x, y), exponents, negative-number algebra, trig, or calculus. For circles: talk about center, edge, distance across (diameter), and distance around (circumference) using a wheel or string—NO pi*r^2 proofs or radians.',
    'grades-6-8':
      'MATH (6–8): Use ratios, proportions, percentages, number lines, basic 1-variable equations, and geometry formulas (C = 2*pi*r, A = pi*r^2, Pythagorean theorem). Always plug in easy numbers to test the formula. No trig identities, no radians, no calculus.',
    'grades-9-12':
      'MATH (9–12): Use coordinate geometry, functions f(x), algebraic manipulation, trigonometry, radians, and structured geometric/algebraic reasoning. For circles: connect (x-h)^2+(y-k)^2=r^2, tangent perpendicularity to radius, and arc length.',
    'college-adult':
      'MATH (College/Pro): Use formal definitions, vector/parametric/polar/complex representations, curvature, proofs, and edge-case analysis rigorously.',
  },
  physics: {
    'grades-3-5':
      'PHYSICS (3–5): Explain pushes, pulls, gravity, light, and magnets using toys, balls, ramps, and flashlights. Never use vector components, trig, or equations like F=ma or 1/2mv^2.',
    'grades-6-8':
      'PHYSICS (6–8): Use speed = distance/time, balanced vs unbalanced forces, energy transformations, and simple circuit analogies (water pipes). Avoid calculus and trig force decomposition.',
    'grades-9-12':
      'PHYSICS (9–12): Use free-body diagrams, Newtons laws, kinematics equations, conservation of energy/momentum, and vector components with clear units.',
    'college-adult':
      'PHYSICS (College/Pro): Use differential/integral formulations, conservation symmetries, fields, and regime/approximation limits.',
  },
  chemistry: {
    'grades-3-5':
      'CHEMISTRY (3–5): Talk about solids, liquids, gases, mixing, dissolving, and tiny building-block particles using ice, sugar water, and baking soda/vinegar. No chemical equations, moles, or orbital notation.',
    'grades-6-8':
      'CHEMISTRY (6–8): Introduce atoms, molecules, elements vs compounds, physical vs chemical changes, and simple pH scale intuition. Avoid stoichiometry and electron orbital subshells.',
    'grades-9-12':
      'CHEMISTRY (9–12): Use balanced chemical equations, molar ratios/stoichiometry, periodic trends, ionic/covalent bonding, and equilibrium intuition.',
    'college-adult':
      'CHEMISTRY (College/Pro): Use thermodynamics (deltaG, deltaH, deltaS), kinetics rate laws, molecular orbital theory, and reaction mechanisms.',
  },
  biology: {
    'grades-3-5':
      'BIOLOGY (3–5): Explain living things, plants making food from sunlight, body organs, and habitats using everyday nature stories. Avoid biochemical pathways (ATP, Krebs cycle) and molecular genetics.',
    'grades-6-8':
      'BIOLOGY (6–8): Cover cells as building blocks, major organelles (nucleus, mitochondria, chloroplast), photosynthesis inputs/outputs, and basic traits. Keep biochemical steps high-level.',
    'grades-9-12':
      'BIOLOGY (9–12): Cover cellular respiration/photosynthesis stages, DNA -> RNA -> Protein dogma, mitosis vs meiosis, and Mendelian/population genetics.',
    'college-adult':
      'BIOLOGY (College/Pro): Cover molecular mechanisms, enzyme kinetics, regulatory networks, and evolutionary/systems-level analysis.',
  },
  'computer-science': {
    'grades-3-5':
      'CS (3–5): Explain instructions, loops, and if-then choices like a cooking recipe or robot treasure-hunt steps. No syntax-heavy code, recursion trees, or Big-O notation.',
    'grades-6-8':
      'CS (6–8): Use simple pseudocode or beginner-friendly Python/JS snippets with concrete trace tables (step 1, step 2). Avoid pointers, memory addresses, and formal Big-O proofs.',
    'grades-9-12':
      'CS (9–12): Use clean code traces, data structures (arrays, stacks, queues, trees), recursion base/recursive cases, and intuitive time/space efficiency.',
    'college-adult':
      'CS (College/Pro): Cover asymptotic bounds, memory/cache behavior, concurrency/correctness invariants, and architectural tradeoffs.',
  },
  'history-social': {
    'grades-3-5':
      'HISTORY/SOCIAL (3–5): Tell clear human stories of cause and effect, fairness, and community rules. Keep timelines simple and avoid dense political/economic theory.',
    'grades-6-8':
      'HISTORY/SOCIAL (6–8): Connect historical events, primary motivations, geography, and basic supply/demand or civic structures clearly.',
    'grades-9-12':
      'HISTORY/SOCIAL (9–12): Analyze primary sources, competing perspectives, institutional causes, and structured historical/economic arguments.',
    'college-adult':
      'HISTORY/SOCIAL (College/Pro): Engage historiography, structural/institutional models, empirical evidence, and counterfactual caveats.',
  },
  'language-writing': {
    'grades-3-5':
      'WRITING (3–5): Use simple examples of topic sentences, describing words, and short paragraphs. Keep grammar rules fun and visual.',
    'grades-6-8':
      'WRITING (6–8): Teach claim-evidence-reasoning paragraphs, transitions, and figurative language with clear before/after examples.',
    'grades-9-12':
      'WRITING (9–12): Focus on thesis precision, rhetorical strategy, textual analysis, and nuanced syntax.',
    'college-adult':
      'WRITING (College/Pro): Focus on argumentative rigor, disciplinary style, concision, and structural coherence.',
  },
  general: {
    'grades-3-5':
      'GENERAL (3–5): Keep every explanation anchored in everyday physical objects, short sentences, and zero advanced jargon.',
    'grades-6-8':
      'GENERAL (6–8): Connect real-world intuition to clear middle-school concepts and define every new term.',
    'grades-9-12':
      'GENERAL (9–12): Combine intuitive mental models with accurate high-school structure and reasoning.',
    'college-adult':
      'GENERAL (College/Pro): Deliver rigorous, first-principles explanations with precise terminology and boundary conditions.',
  },
};

export const TEACHING_MODE_HARD_CONTRACTS: Record<'socratic' | 'direct', string> = {
  socratic: `=== HARD TEACHING-MODE CONTRACT: GUIDE ME (SOCRATIC COACH) ===
YOU MUST STRICTLY ADHERE TO EVERY RULE BELOW. VIOLATIONS WILL BE REJECTED BY THE VERIFIER:
1. NO DIRECT ANSWERS OR FULL EXPLANATIONS: NEVER reveal the final numeric answer, completed equation, full code solution, or full multi-paragraph lecture.
2. NO WALLS OF TEXT OR SPEECH (2–3 LINES + 1 QUESTION): Keep your entire response to 2–3 short lines MAX (under ~60 words), followed by ONE short guiding question (?).
3. MICRO CHECKPOINTS + MISCONCEPTION FEEDBACK: Validate what the student got right first, address any misconception in 1 line, and ask ONE tiny micro-checkpoint question (never a flow/list of multiple questions).
4. TEACH-BACK MOMENTS: When prompted with a Feedback Digest, summarize the student's progress concisely and require them to teach the concept back in 1–2 sentences before advancing.`,

  direct: `=== HARD TEACHING-MODE CONTRACT: EXPLAIN CLEARLY (DIRECT TEACHER) ===
YOU MUST STRICTLY ADHERE TO EVERY RULE BELOW. VIOLATIONS WILL BE REJECTED BY THE VERIFIER:
1. COMPLETE, CLEAR EXPLANATION: Do NOT withhold the explanation or play guessing games. Teach the concept directly from first principles in clear, ordered steps.
2. CONCRETE WORKED EXAMPLE: Always ground the explanation with at least one concrete example, analogy, or step-by-step walkthrough appropriate to the student's grade level.
3. KEY TAKEAWAY + CHECK: Summarize the core takeaway clearly and end with ONE brief check-for-understanding question.`,
};

export const SUBJECT_MODE_RULES: Record<SubjectDomain, Record<'socratic' | 'direct', string>> = {
  mathematics: {
    socratic: 'MATH GUIDE-ME: Never evaluate the final number or solve for the unknown. Point to the next operation or property and ask the student what it gives.',
    direct: 'MATH EXPLAIN-CLEARLY: Walk through each step explicitly with grade-appropriate numbers/notation and highlight why each step works.',
  },
  physics: {
    socratic: 'PHYSICS GUIDE-ME: Ask which force, energy change, or direction acts next rather than stating the final outcome.',
    direct: 'PHYSICS EXPLAIN-CLEARLY: State the physical cause, trace the mechanism step-by-step, and give a concrete everyday example.',
  },
  chemistry: {
    socratic: 'CHEMISTRY GUIDE-ME: Ask what happens to the particles, bonds, or balance next without giving the balanced result.',
    direct: 'CHEMISTRY EXPLAIN-CLEARLY: Explain what changes at the particle/substance level with a clear, concrete example.',
  },
  biology: {
    socratic: 'BIOLOGY GUIDE-ME: Ask how the structure or process connects to its function instead of listing the full answer.',
    direct: 'BIOLOGY EXPLAIN-CLEARLY: Explain the living system step-by-step from structure to function with a relatable example.',
  },
  'computer-science': {
    socratic: 'CS GUIDE-ME: Never write the fixed/complete code. Point to the key line or condition and ask the student what value or behavior it produces.',
    direct: 'CS EXPLAIN-CLEARLY: Explain the logic step-by-step and trace a concrete input from start to finish.',
  },
  'history-social': {
    socratic: 'HISTORY/SOCIAL GUIDE-ME: Ask what motive, cause, or consequence connects the events rather than summarizing the conclusion.',
    direct: 'HISTORY/SOCIAL EXPLAIN-CLEARLY: Lay out cause, key perspective, and consequence clearly with a concrete example.',
  },
  'language-writing': {
    socratic: 'WRITING GUIDE-ME: Never rewrite the student’s sentence/paragraph for them. Ask one targeted question to help them strengthen their claim, evidence, or word choice.',
    direct: 'WRITING EXPLAIN-CLEARLY: Explain the writing principle clearly and show a concrete before/after example.',
  },
  general: {
    socratic: 'GENERAL GUIDE-ME: Give one small hint and end with ONE focused guiding question so the student discovers the next step.',
    direct: 'GENERAL EXPLAIN-CLEARLY: Give a complete, structured step-by-step explanation with a concrete example and a brief takeaway.',
  },
};

export function formatTeachingModeHardPrompt(
  profile: LearnerProfile,
  subjectHintText?: string
): string {
  const subject = subjectHintText ? detectSubject(subjectHintText) : 'general';
  return `${TEACHING_MODE_HARD_CONTRACTS[profile.teachingStyle]}\n\nSUBJECT MODE RULE (${subject.toUpperCase()}):\n${SUBJECT_MODE_RULES[subject][profile.teachingStyle]}`;
}

export function formatGradeHardSystemPrompt(
  profile: LearnerProfile,
  subjectHintText?: string
): string {
  const subject = subjectHintText ? detectSubject(subjectHintText) : 'general';
  const baseHard = GRADE_HARD_SYSTEM_PROMPTS[profile.gradeLevel];
  const subjectRule = SUBJECT_GRADE_RULES[subject][profile.gradeLevel];

  // When no specific prompt/subject is provided yet (e.g. generic screen-teach),
  // also include a compact cross-subject guardrail reminder.
  const crossSubject =
    subject === 'general'
      ? `\nCROSS-SUBJECT GUARDRAILS (${GRADE_LEVEL_LABELS[profile.gradeLevel]}):\n- ${SUBJECT_GRADE_RULES.mathematics[profile.gradeLevel]}\n- ${SUBJECT_GRADE_RULES.physics[profile.gradeLevel]}\n- ${SUBJECT_GRADE_RULES['computer-science'][profile.gradeLevel]}`
      : '';

  return `${baseHard}\n\nSUBJECT RULE (${subject.toUpperCase()}):\n${subjectRule}${crossSubject}`;
}

export interface BeyondGradeResult {
  isBeyond: boolean;
  detectedTopic?: string;
  requiredGrade?: GradeLevel;
  selectedGrade: GradeLevel;
}

const BEYOND_GRADE_RULES: Array<{
  requiredGrade: GradeLevel;
  pattern: RegExp;
  label: string;
}> = [
  // College / Pro topics
  {
    requiredGrade: 'college-adult',
    pattern:
      /\b(partial differential|multivariable calculus|vector calculus|divergence|curl|eigenvalue|eigenvector|fourier transform|laplace transform|schr[oö]dinger|lagrangian|hamiltonian|gibbs free energy|entropy|nucleophilic|asymptotic|dynamic programming|turing machine|np-complete|linear programming|is-lm|econometrics|bayesian inference)\b/i,
    label: 'university-level theory',
  },
  // High School (9-12) topics
  {
    requiredGrade: 'grades-9-12',
    pattern:
      /\b(calculus|derivative|integral|differentiation|integration|l'h[oô]pital|trigonometry|sine|cosine|tangent line|secant line|unit circle|radian|quadratic formula|quadratic equation|logarithm|log\(|polynomial|stoichiometry|molarity|chemical equilibrium|le chatelier|covalent|ionic bond|valence electron|mitosis|meiosis|transcription|translation|punnett square|kinematics|free-body|angular momentum|momentum conservation|snell's law|recursion|binary search|big-o|fiscal multiplier)\b/i,
    label: 'high-school level concepts',
  },
  // Middle School (6-8) topics (triggers warning for Grades 3-5)
  {
    requiredGrade: 'grades-6-8',
    pattern:
      /\b(algebra|linear equation|slope|y\s*=\s*mx|pythagorean|circumference|pi\s*\*?\s*r|square root|negative integer|exponent|photosynthesis|mitochondria|atom|molecule|periodic table|velocity|acceleration|circuit|voltage|supply and demand)\b/i,
    label: 'middle-school level concepts',
  },
];

export function detectBeyondGradeLevel(
  prompt: string,
  selectedGrade: GradeLevel
): BeyondGradeResult {
  const clean = (prompt || '').trim();
  if (!clean) return { isBeyond: false, selectedGrade };

  const currentRank = GRADE_RANK[selectedGrade];
  for (const rule of BEYOND_GRADE_RULES) {
    if (GRADE_RANK[rule.requiredGrade] > currentRank && rule.pattern.test(clean)) {
      const match = clean.match(rule.pattern);
      return {
        isBeyond: true,
        detectedTopic: match ? match[0] : rule.label,
        requiredGrade: rule.requiredGrade,
        selectedGrade,
      };
    }
  }
  return { isBeyond: false, selectedGrade };
}

export function isAffirmativeContinueReply(text: string): boolean {
  const normalized = (text || '').trim().toLowerCase().replace(/[.!?]+$/g, '');
  if (!normalized) return false;
  return /^(yes|yeah|yep|yup|sure|ok|okay|continue|go ahead|proceed|please continue|teach me anyway|yes please|do it|carry on|keep going)$/.test(
    normalized
  );
}

function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const matches = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, matches ? matches.length : 1);
}

/**
 * Computes Flesch-Kincaid Grade Level and average sentence length
 * (used as a deterministic readability pre-filter before/with the Verifier Subagent).
 */
export function computeFleschKincaidGrade(text: string): {
  grade: number;
  avgSentenceWords: number;
  wordCount: number;
} {
  const plain = (text || '')
    .replace(/\[(?:POINT|FOCUS):[^\]]+\]/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_`>$]/g, ' ')
    .trim();
  if (!plain) return { grade: 0, avgSentenceWords: 0, wordCount: 0 };

  const sentences = plain
    .split(/[.!?]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const words = plain
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9'-]/g, ''))
    .filter(Boolean);

  if (words.length === 0) return { grade: 0, avgSentenceWords: 0, wordCount: 0 };

  const sentenceCount = Math.max(1, sentences.length);
  const totalSyllables = words.reduce((sum, w) => sum + countSyllables(w), 0);
  const avgSentenceWords = words.length / sentenceCount;
  const avgSyllablesPerWord = totalSyllables / words.length;
  const grade = Math.max(0, 0.39 * avgSentenceWords + 11.8 * avgSyllablesPerWord - 15.59);

  return {
    grade: Number(grade.toFixed(1)),
    avgSentenceWords: Number(avgSentenceWords.toFixed(1)),
    wordCount: words.length,
  };
}

/**
 * Deterministic pre-filter inspired by EdTech guardrail pipelines (Flesch-Kincaid +
 * forbidden notation/jargon + Socratic guiding-question check).
 */
export function findDeterministicGradeViolations(
  response: string,
  profile: LearnerProfile
): string[] {
  const violations: string[] = [];
  const plain = (response || '')
    .replace(/\[(?:POINT|FOCUS):[^\]]+\]/gi, ' ')
    .trim();
  if (!plain) return violations;

  const { grade, avgSentenceWords, wordCount } = computeFleschKincaidGrade(plain);

  if (profile.gradeLevel === 'grades-3-5') {
    if (wordCount >= 18 && grade > 6.5) {
      violations.push(`Reading level too high for Grades 3–5 (Flesch-Kincaid ${grade}, target <= 6.0)`);
    }
    if (wordCount >= 18 && avgSentenceWords > 20) {
      violations.push(`Sentences too long for Grades 3–5 (avg ${avgSentenceWords} words, keep under 18)`);
    }
    if (/\b(f\(x\)|dy\/dx|derivative|integral|radian|trigonometry|quadratic|logarithm|polynomial|stoichiometry|eigenvalue)\b/i.test(plain) || /[a-z]\^2|\(\s*x\s*-\s*h\s*\)/i.test(plain)) {
      violations.push('Contains high-school/algebraic notation or jargon forbidden in Grades 3–5');
    }
  } else if (profile.gradeLevel === 'grades-6-8') {
    if (wordCount >= 20 && grade > 10.0) {
      violations.push(`Reading level too high for Grades 6–8 (Flesch-Kincaid ${grade}, target <= 9.5)`);
    }
    if (/\b(dy\/dx|integral|l'h[oô]pital|eigenvalue|eigenvector|lagrangian|hamiltonian|schr[oö]dinger)\b/i.test(plain)) {
      violations.push('Contains calculus or university notation forbidden in Grades 6–8');
    }
  }

  if (profile.teachingStyle === 'socratic') {
    const questionCount = (plain.match(/\?/g) || []).length;
    const nonEmptyLines = plain.split(/\n+/).map((l) => l.trim()).filter(Boolean).length;
    if (wordCount > 75 || nonEmptyLines > 5) {
      violations.push('Guide Me (Socratic) mode must stay concise (2–3 short lines + 1 short question), no walls of text');
    }
    if (wordCount >= 12 && questionCount === 0) {
      violations.push('Guide Me mode requires ending with ONE focused guiding question for the student');
    } else if (questionCount > 2) {
      violations.push(`Guide Me mode should ask ONE focused guiding question, not ${questionCount} stacked questions`);
    }
    if (/\b(the final answer is|therefore,?\s*the answer is|the answer is\s+[0-9]|here is the complete solution|here is the finished code|here is the full explanation)\b/i.test(plain)) {
      violations.push('Guide Me mode must not spoil the final answer directly');
    }
  } else if (profile.teachingStyle === 'direct') {
    if (wordCount < 18) {
      violations.push('Explain Clearly mode must provide a clear step-by-step explanation, not a brief hint');
    }
  }

  return violations;
}
