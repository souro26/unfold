import { describe, it, expect, vi, beforeEach } from 'vitest';
import { VideoSceneRenderer } from '../src/services/VideoSceneRenderer';
import { StreamClient } from '../src/services/StreamClient';
import { buildDistinctVoiceover } from '../src/utils/narration';
import { AgentOrchestrator } from '../src/services/AgentOrchestrator';
import { BlackboardStep } from '../src/types';

describe('Video Rendering & Separate Voiceover Narration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('VideoSceneRenderer never calls stock-footage /api/generate-video for lesson steps', () => {
    const mediaSpy = vi.spyOn(StreamClient.getInstance(), 'generateSceneMedia');
    const renderer = new VideoSceneRenderer();

    const steps: BlackboardStep[] = [
      {
        step: 1,
        title: 'Tangent to a Circle',
        explanation: 'A tangent touches a circle at exactly one point.',
        videoQuery: 'bicycle wheel tangent circle',
        elements: [
          { id: 'c1', type: 'circle', start: { x: 450, y: 280 }, radius: 120, color: '#00f0ff', strokeWidth: 3 },
        ],
      },
    ];

    renderer.preloadSteps(steps);
    expect(mediaSpy).not.toHaveBeenCalled();
  });

  it('buildDistinctVoiceover uses separate narration when provided and distinct', () => {
    const step: BlackboardStep = {
      step: 1,
      title: 'The Tangent Line',
      explanation: 'A tangent line touches the circle at one point P.',
      narration: 'Watch the glowing cyan line glide up and kiss the rim at point P without ever crossing inside.',
      elements: [],
    };

    const spoken = buildDistinctVoiceover(step);
    expect(spoken).toBe(step.narration);
    expect(spoken).not.toBe(step.explanation);
  });

  it('buildDistinctVoiceover synthesizes visual commentary separate from displayed explanation when narration is missing or identical', () => {
    const step: BlackboardStep = {
      step: 2,
      title: 'Perpendicular Radius',
      explanation: 'The tangent is perpendicular to the radius at point P.',
      narration: 'The tangent is perpendicular to the radius at point P.',
      elements: [
        { id: 'c1', type: 'circle', start: { x: 450, y: 280 }, radius: 110, color: '#00f0ff', strokeWidth: 3 },
        { id: 'l1', type: 'line', start: { x: 300, y: 170 }, end: { x: 600, y: 170 }, color: '#50fa7b', strokeWidth: 3 },
        { id: 't1', type: 'text', start: { x: 450, y: 150 }, text: 'Point P (90°)', color: '#f8f8f2', strokeWidth: 1 },
      ],
    };

    const spoken = buildDistinctVoiceover(step);
    expect(spoken).not.toBe(step.explanation);
    expect(spoken).toContain('circle');
    expect(spoken).toContain('straight line');
    expect(spoken).toContain('Point P (90°)');
  });

  it('fractions blueprint uses animated visualProps fraction pies instead of generic boxes', () => {
    const orchestrator = AgentOrchestrator.getInstance();
    const pedagogy = orchestrator.deconstructPedagogy('how adding fractions with different denominators works');
    const blueprint = orchestrator.architectSpatialBlueprint(pedagogy);

    const allProps = blueprint.stepBlueprints.flatMap((s) => s.visualProps || []);
    const fractionLabels = allProps
      .filter((p) => p.kind === 'fraction')
      .map((p: any) => p.label || `${p.numerator}/${p.denominator}`)
      .join(' ');
    expect(fractionLabels).toContain('1/2');
    expect(fractionLabels).toContain('1/3');
    expect(fractionLabels).toContain('5/6');
    expect(blueprint.stepBlueprints.every((s) => s.elements.length === 0)).toBe(true);
  });

  it('tangent blueprint produces circle and tangent geometry elements with zero bicycle emojis', () => {
    const orchestrator = AgentOrchestrator.getInstance();
    const pedagogy = orchestrator.deconstructPedagogy('Explain what a tangent line to a circle is');
    const blueprint = orchestrator.architectSpatialBlueprint(pedagogy);

    const allElements = blueprint.stepBlueprints.flatMap((s) => s.elements);
    expect(allElements.some((e) => e.type === 'circle')).toBe(true);
    expect(allElements.some((e) => e.type === 'line')).toBe(true);
    const hasVisualEmoji = blueprint.stepBlueprints.some((s) =>
      (s.visualProps || []).some((p) => p.kind === 'emoji')
    );
    expect(hasVisualEmoji).toBe(false);
  });
});
