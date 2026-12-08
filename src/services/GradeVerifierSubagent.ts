import { GRADE_LEVEL_LABELS, LearnerProfile, TEACHING_STYLE_LABELS } from './LearnerProfile';
import {
  findDeterministicGradeViolations,
  formatGradeHardSystemPrompt,
  formatTeachingModeHardPrompt,
} from './GradeCurriculum';
import { StreamClient } from './StreamClient';

export interface GradeVerificationResult {
  passed: boolean;
  violations: string[];
  finalResponse: string;
  verifiedBySubagent: boolean;
}

const MAX_VERIFIER_PASSES = 2;

/**
 * Internal Pedagogical & Grade-Level Verification Subagent.
 * Combines deterministic readability/notation pre-filters (Flesch-Kincaid,
 * forbidden symbols, Socratic check) with a bounded LLM Critic-Refiner loop
 * BEFORE showing the final response to the user.
 */
export async function verifyResponseWithSubagent(params: {
  prompt: string;
  draftResponse: string;
  profile: LearnerProfile;
  signal?: AbortSignal;
}): Promise<GradeVerificationResult> {
  const { prompt, draftResponse, profile, signal } = params;
  let currentDraft = (draftResponse || '').trim();
  if (!currentDraft) {
    return { passed: true, violations: [], finalResponse: draftResponse, verifiedBySubagent: false };
  }

  const gradeLabel = GRADE_LEVEL_LABELS[profile.gradeLevel];
  const modeLabel = TEACHING_STYLE_LABELS[profile.teachingStyle];
  const hardContract = formatGradeHardSystemPrompt(profile, prompt);
  const hardModeContract = formatTeachingModeHardPrompt(profile, prompt);
  const allViolations: string[] = [];
  let anyRewrite = false;
  let verifiedBySubagent = false;

  for (let pass = 1; pass <= MAX_VERIFIER_PASSES; pass++) {
    const preFilterViolations = findDeterministicGradeViolations(currentDraft, profile);

    const verifierSystemPrompt = `You are Unfold's INTERNAL PEDAGOGICAL & GRADE-LEVEL VERIFICATION SUBAGENT.
Your job is to audit a drafted tutor response BEFORE it is shown to the student, and ensure 100% compliance with BOTH the target grade level (${gradeLabel}) AND the selected teaching mode (${modeLabel}).

${hardContract}

${hardModeContract}

EVALUATION RUBRIC (4 DIMENSIONS):
1. GRADE & READABILITY FIT: Does vocabulary, sentence length, and math/science notation strictly obey the ${gradeLabel} contract above?
2. TEACHING MODE FIT (${modeLabel.toUpperCase()}): ${
      profile.teachingStyle === 'socratic'
        ? 'NO direct/final answers, NO walls of text. Must be 2–3 short lines MAX (under 65 words) + ONE short guiding question (?).'
        : 'Does it explain step-by-step from first principles with a concrete example and a concise check-for-understanding question?'
    }
3. FACTUAL ACCURACY: Is the underlying explanation mathematically and conceptually accurate?
4. PRESERVATION: Keep any [POINT:...] or [FOCUS:...] coordinate tags verbatim if present.

OUTPUT FORMAT (ONLY VALID JSON):
- If compliant: {"pass": true, "violations": []}
- If non-compliant: {"pass": false, "violations": ["short reason"], "revisedResponse": "complete rewritten response strictly following both the ${gradeLabel} and ${modeLabel} contracts"}`;

    const preCheckNote =
      preFilterViolations.length > 0
        ? `\n\nAUTOMATED PRE-CHECK VIOLATIONS DETECTED (MUST BE FIXED):\n- ${preFilterViolations.join('\n- ')}`
        : '';

    const userAuditPayload = `STUDENT PROMPT:\n${prompt.slice(0, 1200)}\n\nDRAFTED RESPONSE TO AUDIT (PASS ${pass}/${MAX_VERIFIER_PASSES}):\n${currentDraft.slice(0, 3500)}${preCheckNote}`;

    try {
      const rawVerdict = await StreamClient.getInstance().streamChat(
        {
          system: verifierSystemPrompt,
          messages: [{ role: 'user', content: userAuditPayload }],
          max_tokens: 1600,
          temperature: 0.2,
        },
        { signal }
      );

      verifiedBySubagent = true;
      const parsed = parseVerifierJson(rawVerdict);

      if (parsed && parsed.pass === false && typeof parsed.revisedResponse === 'string' && parsed.revisedResponse.trim()) {
        anyRewrite = true;
        if (Array.isArray(parsed.violations)) {
          allViolations.push(...parsed.violations.map(String));
        } else {
          allViolations.push(...preFilterViolations);
        }
        currentDraft = parsed.revisedResponse.trim();

        // If deterministic pre-filter now passes on the rewritten draft, stop early.
        if (findDeterministicGradeViolations(currentDraft, profile).length === 0) {
          break;
        }
        continue;
      }

      // If LLM approved AND deterministic pre-filter passed, we are done.
      if (preFilterViolations.length === 0) {
        return {
          passed: !anyRewrite,
          violations: allViolations,
          finalResponse: currentDraft,
          verifiedBySubagent: true,
        };
      }

      // Otherwise record pre-filter violations and allow pass 2 if available.
      allViolations.push(...preFilterViolations);
      break;
    } catch (err: any) {
      if (err?.code === 'aborted' || signal?.aborted) {
        throw err;
      }
      return {
        passed: !anyRewrite,
        violations: allViolations,
        finalResponse: currentDraft,
        verifiedBySubagent,
      };
    }
  }

  return {
    passed: !anyRewrite,
    violations: allViolations,
    finalResponse: currentDraft,
    verifiedBySubagent,
  };
}

function parseVerifierJson(
  raw: string
): { pass?: boolean; violations?: unknown[]; revisedResponse?: string } | null {
  const text = (raw || '').trim();
  if (!text) return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}
