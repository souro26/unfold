/**
 * Converts LaTeX-style math notation into:
 * 1) Plain, human-readable Unicode (`latexToReadable`) for canvas/subtitles/plain text.
 * 2) Natural spoken English (`latexToSpoken`) for TTS voice narration.
 *
 * Adapted from Jasondaou1/AI-Tutor's `core/math_format.py` safety net.
 */

const SYMBOL_MAP: Record<string, string> = {
  '\\cap': '∩',
  '\\cup': '∪',
  '\\emptyset': '∅',
  '\\varnothing': '∅',
  '\\in': '∈',
  '\\notin': '∉',
  '\\ni': '∋',
  '\\subseteq': '⊆',
  '\\subset': '⊂',
  '\\supseteq': '⊇',
  '\\supset': '⊃',
  '\\forall': '∀',
  '\\exists': '∃',
  '\\nexists': '∄',
  '\\rightarrow': '→',
  '\\to': '→',
  '\\leftarrow': '←',
  '\\Rightarrow': '⇒',
  '\\Leftarrow': '⇐',
  '\\leftrightarrow': '↔',
  '\\iff': '⇔',
  '\\leq': '≤',
  '\\le': '≤',
  '\\geq': '≥',
  '\\ge': '≥',
  '\\neq': '≠',
  '\\ne': '≠',
  '\\approx': '≈',
  '\\equiv': '≡',
  '\\sim': '∼',
  '\\infty': '∞',
  '\\partial': '∂',
  '\\nabla': '∇',
  '\\sum': '∑',
  '\\prod': '∏',
  '\\int': '∫',
  '\\oint': '∮',
  '\\sqrt': '√',
  '\\pm': '±',
  '\\mp': '∓',
  '\\times': '×',
  '\\div': '÷',
  '\\cdot': '·',
  '\\circ': '∘',
  '\\ldots': '…',
  '\\cdots': '⋯',
  '\\therefore': '∴',
  '\\because': '∵',
  '\\propto': '∝',
  '\\perp': '⊥',
  '\\parallel': '∥',
  '\\angle': '∠',
  '\\degree': '°',
  '\\alpha': 'α',
  '\\beta': 'β',
  '\\gamma': 'γ',
  '\\delta': 'δ',
  '\\varepsilon': 'ε',
  '\\epsilon': 'ε',
  '\\zeta': 'ζ',
  '\\eta': 'η',
  '\\theta': 'θ',
  '\\iota': 'ι',
  '\\kappa': 'κ',
  '\\lambda': 'λ',
  '\\mu': 'μ',
  '\\nu': 'ν',
  '\\xi': 'ξ',
  '\\pi': 'π',
  '\\rho': 'ρ',
  '\\sigma': 'σ',
  '\\tau': 'τ',
  '\\upsilon': 'υ',
  '\\phi': 'φ',
  '\\chi': 'χ',
  '\\psi': 'ψ',
  '\\omega': 'ω',
  '\\Gamma': 'Γ',
  '\\Delta': 'Δ',
  '\\Theta': 'Θ',
  '\\Lambda': 'Λ',
  '\\Xi': 'Ξ',
  '\\Pi': 'Π',
  '\\Sigma': 'Σ',
  '\\Phi': 'Φ',
  '\\Psi': 'Ψ',
  '\\Omega': 'Ω',
};

const SORTED_SYMBOL_ENTRIES = Object.entries(SYMBOL_MAP).sort(
  (a, b) => b[0].length - a[0].length
);

const SUPERSCRIPT: Record<string, string> = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', 'n': 'ⁿ', 'i': 'ⁱ',
};

const SUBSCRIPT: Record<string, string> = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', 'a': 'ₐ', 'e': 'ₑ', 'x': 'ₓ',
};

const SPOKEN_UNICODE_MAP: Array<[string, string]> = [
  ['∩', ' intersect '],
  ['∪', ' union '],
  ['∅', ' empty set '],
  ['∈', ' in '],
  ['∉', ' not in '],
  ['⊆', ' is a subset of '],
  ['⊂', ' is a proper subset of '],
  ['⊇', ' is a superset of '],
  ['∀', ' for all '],
  ['∃', ' there exists '],
  ['≤', ' less than or equal to '],
  ['≥', ' greater than or equal to '],
  ['≠', ' not equal to '],
  ['≈', ' approximately equal to '],
  ['≡', ' equivalent to '],
  ['⇒', ' implies '],
  ['⇔', ' if and only if '],
  ['→', ' to '],
  ['∞', ' infinity '],
  ['±', ' plus or minus '],
  ['×', ' times '],
  ['÷', ' divided by '],
  ['⊥', ' perpendicular to '],
  ['∥', ' parallel to '],
  ['∠', ' angle '],
  ['°', ' degrees'],
  ['π', ' pi '],
  ['θ', ' theta '],
  ['α', ' alpha '],
  ['β', ' beta '],
  ['γ', ' gamma '],
  ['δ', ' delta '],
  ['Δ', ' delta '],
  ['λ', ' lambda '],
  ['μ', ' mu '],
  ['σ', ' sigma '],
  ['Σ', ' sum '],
  ['ω', ' omega '],
  ['Ω', ' omega '],
  ['²', ' squared'],
  ['³', ' cubed'],
];

function convertSuperscripts(text: string): string {
  return text.replace(/\^\{([^{}]+)\}|\^(\w)/g, (_, braced: string, single: string) => {
    const body = braced || single || '';
    return Array.from(body)
      .map((c) => SUPERSCRIPT[c] ?? c)
      .join('');
  });
}

function convertSubscripts(text: string): string {
  return text.replace(/_\{([^{}]+)\}|_(\w)/g, (_, braced: string, single: string) => {
    const body = braced || single || '';
    return Array.from(body)
      .map((c) => SUBSCRIPT[c] ?? c)
      .join('');
  });
}

function convertFractions(text: string): string {
  const pattern = /\\frac\{([^{}]+)\}\{([^{}]+)\}/g;
  let out = text;
  for (let i = 0; i < 5; i++) {
    if (!pattern.test(out)) break;
    pattern.lastIndex = 0;
    out = out.replace(pattern, '($1/$2)');
  }
  return out;
}

function convertSqrt(text: string): string {
  return text.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
}

/**
 * Best-effort conversion of LaTeX math markup into clean Unicode text
 * suitable for canvas labels, subtitles, and plain-text displays.
 */
export function latexToReadable(text: string): string {
  if (!text || (!text.includes('\\') && !text.includes('$'))) {
    return text;
  }

  let out = text;

  // Strip math delimiters: $$...$$, $...$, \[...\], \(...\)
  out = out.replace(/\$\$([\s\S]+?)\$\$/g, '$1');
  out = out.replace(/\$([\s\S]+?)\$/g, '$1');
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, '$1');
  out = out.replace(/\\\(([\s\S]+?)\\\)/g, '$1');

  out = convertFractions(out);
  out = convertSqrt(out);

  for (const [tex, sym] of SORTED_SYMBOL_ENTRIES) {
    out = out.split(tex).join(sym);
  }

  out = convertSuperscripts(out);
  out = convertSubscripts(out);

  // Clean up leftover braces and unmapped backslash commands
  out = out.replace(/\{([^{}]*)\}/g, '$1');
  out = out.replace(/\\([a-zA-Z]+)/g, '$1');

  return out;
}

/**
 * Converts LaTeX and Unicode math notation into natural spoken English for TTS.
 */
export function latexToSpoken(text: string): string {
  if (!text) return text;

  let out = text;

  // Spoken fractions and roots before Unicode conversion
  const fracPattern = /\\frac\{([^{}]+)\}\{([^{}]+)\}/g;
  for (let i = 0; i < 5; i++) {
    if (!fracPattern.test(out)) break;
    fracPattern.lastIndex = 0;
    out = out.replace(fracPattern, ' $1 over $2 ');
  }
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, ' square root of $1 ');

  out = latexToReadable(out);
  out = out.replace(/√\(([^)]+)\)/g, ' square root of $1 ');
  out = out.replace(/√(\w+)/g, ' square root of $1 ');

  for (const [sym, spoken] of SPOKEN_UNICODE_MAP) {
    if (out.includes(sym)) {
      out = out.split(sym).join(spoken);
    }
  }

  return out.replace(/\s+/g, ' ').trim();
}
