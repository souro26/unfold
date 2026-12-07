import { BlackboardStep } from '../types';

/**
 * Produces a spoken voiceover that is genuinely separate from the on-screen
 * `explanation` text — describing what is visually drawn on the canvas.
 */
export function buildDistinctVoiceover(step: BlackboardStep): string {
  const onScreen = (step.explanation || '').trim();
  const explicitNarration = (step.narration || '').trim();

  if (explicitNarration && explicitNarration.toLowerCase() !== onScreen.toLowerCase()) {
    return explicitNarration;
  }

  const elements = step.elements || [];
  const counts = {
    circles: 0,
    lines: 0,
    arrows: 0,
    curves: 0,
    axes: 0,
    boxes: 0,
  };
  const labels: string[] = [];

  for (const el of elements) {
    if (el.type === 'circle') counts.circles++;
    else if (el.type === 'line') counts.lines++;
    else if (el.type === 'arrow') counts.arrows++;
    else if (el.type === 'plot' || el.type === 'path') counts.curves++;
    else if (el.type === 'axes') counts.axes++;
    else if (el.type === 'rect') counts.boxes++;

    if (el.type === 'text' && el.text?.trim()) {
      const clean = el.text.trim();
      if (clean.length <= 28 && labels.length < 4) {
        labels.push(clean);
      }
    }
  }

  const visualParts: string[] = [];
  if (counts.axes > 0) visualParts.push('the coordinate grid');
  if (counts.circles > 0) visualParts.push(counts.circles === 1 ? 'a circle' : `${counts.circles} circles`);
  if (counts.curves > 0) visualParts.push('the curve');
  if (counts.lines > 0) visualParts.push(counts.lines === 1 ? 'a straight line' : `${counts.lines} lines`);
  if (counts.arrows > 0) visualParts.push(counts.arrows === 1 ? 'a directional arrow' : `${counts.arrows} directional arrows`);
  if (counts.boxes > 0) visualParts.push(counts.boxes === 1 ? 'a highlighted block' : `${counts.boxes} blocks`);

  const titleCue = step.title?.trim() || `step ${step.step || 1}`;
  const sceneIntro =
    visualParts.length > 0
      ? `Watch the board as we draw ${visualParts.join(', ')} for ${titleCue}.`
      : `Take a look at the visual stage for ${titleCue}.`;

  const labelCue =
    labels.length > 0
      ? ` Pay attention to ${labels.map((l) => `"${l}"`).join(' and ')} on the diagram.`
      : '';

  const takeawayCue = step.takeaway?.trim()
    ? ` Keep in mind: ${step.takeaway.trim()}`
    : ` Follow how each piece connects visually as the animation unfolds.`;

  return `${sceneIntro}${labelCue}${takeawayCue}`.trim();
}
