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

export interface BlackboardStep {
  step: number;
  title: string;
  explanation: string;
  code?: string;
  /** Short 2-4 word search query for real video/photo footage (Flick/Latted style) */
  videoQuery?: string;
  /** Descriptive prompt for generative AI video */
  visualPrompt?: string;
  /** Short on-screen formula or key phrase overlay */
  captionHighlight?: string;
  /** Resolved video or image URL for this scene */
  mediaUrl?: string;
  mediaType?: 'video' | 'image' | 'none';
  takeaway?: string;
  elements: DrawingElement[];
  reasoning?: DeepReasoningMetadata | string;
  camera?: CameraKeyframe;
}
