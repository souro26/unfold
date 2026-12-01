import type { BlackboardStep } from './blackboard';

export interface Message {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  streaming?: boolean;
  image_base64?: string;
  image_ref?: string;
  blackboard_steps?: BlackboardStep[];
}

export interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  created_at: number;
  updated_at: number;
}
