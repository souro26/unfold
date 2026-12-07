export type DrawingTool =
  | 'select'
  | 'pen'
  | 'line'
  | 'rect'
  | 'circle'
  | 'arrow'
  | 'text'
  | 'eraser'
  | 'path'
  | 'axes'
  | 'plot'
  | 'morph';

export interface Point {
  x: number;
  y: number;
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
}

export interface ElementAnimation {
  motion: 'pulse' | 'scalePulse' | 'float' | 'slide' | 'orbit' | 'rotate';
  dx?: number;
  dy?: number;
  orbitCenter?: Point;
  orbitRadius?: number;
  angleDeg?: number;
  speed?: number;
}

export interface DrawingElement {
  id: string;
  type: DrawingTool;
  color: string;
  strokeWidth: number;
  points?: Point[];
  start?: Point;
  end?: Point;
  text?: string;
  width?: number;
  height?: number;
  radius?: number;
  d?: string;
  fill?: string;
  fillStyle?: 'hachure' | 'solid' | 'zigzag' | 'cross-hatch' | 'dots' | 'dashed';
  roughness?: number;
  animate?: ElementAnimation;
  // Manim-style mathematical primitives
  expr?: string;
  xMin?: number;
  xMax?: number;
  yMin?: number;
  yMax?: number;
  showLabels?: boolean;
  animateTangent?: { tMin?: number; tMax?: number; speed?: number };
  fillArea?: { fromX?: number; toX?: number; color?: string };
  fromPoints?: Point[];
  toPoints?: Point[];
}

export interface CameraKeyframe {
  focus?: Point;
  zoom?: number;
}

export interface DeepReasoningMetadata {
  pedagogicalStrategy?: string;
  spatialArchitecture?: string;
  mentalModel?: string;
  colorPalette?: string;
  rawJson?: string;
}

export type VisualProp =
  | { kind: 'emoji'; icon: string; count?: number; label?: string }
  | { kind: 'fraction'; numerator: number; denominator: number; icon?: string; label?: string }
  | { kind: 'shape'; shape: 'circle' | 'square' | 'rectangle' | 'triangle' | 'pentagon'; label?: string; color?: string }
  | { kind: 'operator'; symbol: string }
  | { kind: 'badge'; text: string; color?: string };

export interface BlackboardStep {
  step: number;
  title: string;
  explanation: string;
  /** Separate conversational voiceover describing what appears on screen (never reads explanation verbatim) */
  narration?: string;
  code?: string;
  /** Short 2-4 word search query for real video/photo footage (Flick/Latted style) */
  videoQuery?: string;
  /** Descriptive prompt for generative AI video */
  visualPrompt?: string;
  /** Short on-screen formula or key phrase overlay */
  captionHighlight?: string;
  /** Structured 3Blue1Brown-style animated props for this scene (apples, pizza slices, shapes, operators) */
  visualProps?: VisualProp[];
  /** Resolved video or image URL for this scene */
  mediaUrl?: string;
  mediaType?: 'video' | 'image' | 'none';
  takeaway?: string;
  elements: DrawingElement[];
  reasoning?: DeepReasoningMetadata | string;
  camera?: CameraKeyframe;
}
