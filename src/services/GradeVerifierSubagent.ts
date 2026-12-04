import { GRADE_LEVEL_LABELS, LearnerProfile } from './LearnerProfile';
import { formatGradeHardSystemPrompt } from './GradeCurriculum';
import { StreamClient } from './StreamClient';

export interface GradeVerificationResult {
  passed: boolean;
  violations: string[];
  finalResponse: string;
  verifiedBySubagent: boolean;
}

/**
 * Internal Subagent that audits a drafted AI response against the active grade
 * and subject hard system prompt BEFORE showing the final response to the user.
 */
export async function verifyResponseWithSubagent(params: {
  prompt: string;
  draftResponse: string;
  profile: LearnerProfile;
  signal?: AbortSignal;
}): Promise<GradeVerificationResult> {
  const { prompt, draftResponse, profile, signal } = params;
  const trimmedDraft = (draftResponse || '').trim();
  if (!trimmedDraft) {
    return { passed: true, violations: [], finalResponse: draftResponse, verifiedBySubagent: false };
  }

  const gradeLabel = GRADE_LEVEL_LABELS[profile.gradeLevel];
  const hardContract = formatGradeHardSystemPrompt(profile, prompt);

  const verifierSystemPrompt = `You are Unfold's INTERNAL GRADE-LEVEL VERIFICATION SUBAGENT.
Your ONLY job is to audit a drafted tutor response BEFORE it is shown to the student, and ensure 100% compliance with the target grade level (${gradeLabel}).

${hardContract}

AUDIT INSTRUCTIONS:
1. Read the student's prompt and the drafted response.
2. Check if the drafted response violates ANY rule above (for example: using algebra/trig/calculus/heavy jargon for Grades 3–5, skipping concrete everyday analogies, using calculus/trig for Grades 6–8, or being patronizing/imprecise for College/Pro).
3. Also preserve any [POINT:...] or [FOCUS:...] coordinate tags verbatim if present in the draft.
4. Output ONLY valid JSON in one of these two shapes:
   - If compliant: {"pass": true, "violations": []}
   - If non-compliant: {"pass": false, "violations": ["short reason"], "revisedResponse": "complete rewritten response strictly following the ${gradeLabel} contract"}`;

  const userAuditPayload = `STUDENT PROMPT:\n${prompt.slice(0, 1200)}\n\nDRAFTED RESPONSE TO AUDIT:\n${trimmedDraft.slice(0, 3500)}`;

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

    const parsed = parseVerifierJson(rawVerdict);
    if (!parsed) {
      return {
        passed: true,
        violations: [],
        finalResponse: trimmedDraft,
        verifiedBySubagent: true,
      };
    }

    if (parsed.pass === false && typeof parsed.revisedResponse === 'string' && parsed.revisedResponse.trim()) {
      return {
        passed: false,
        violations: Array.isArray(parsed.violations) ? parsed.violations.map(String) : ['Grade-level mismatch'],
        finalResponse: parsed.revisedResponse.trim(),
        verifiedBySubagent: true,
      };
    }

    return {
      passed: true,
      violations: Array.isArray(parsed.violations) ? parsed.violations.map(String) : [],
      finalResponse: trimmedDraft,
      verifiedBySubagent: true,
    };
  } catch (err: any) {
    if (err?.code === 'aborted' || signal?.aborted) {
      throw err;
    }
    // Fail-open so a transient verifier error never blocks the student from seeing their lesson
    return {
      passed: true,
      violations: [],
      finalResponse: trimmedDraft,
      verifiedBySubagent: false,
    };
  }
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
