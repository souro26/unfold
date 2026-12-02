import { invoke } from '@tauri-apps/api/core';
import { Settings, ScreenCaptureRequest, ScreenCaptureResponse, VisionRequest, VisionResponse } from '../types';
import {
  UNFOLD_SYSTEM_PROMPT,
  UNFOLD_VISION_SYSTEM_PROMPT,
  buildAdaptiveSystemPrompt,
} from './prompts';
import { loadLearnerProfile } from './LearnerProfile';
import { StreamClient, StreamChatMessage } from './StreamClient';

export async function setClickThrough(enabled: boolean): Promise<boolean> {
  try {
    return await invoke<boolean>('set_click_through', { enabled });
  } catch {
    return false;
  }
}

export async function toggleOverlay(): Promise<void> {
  try {
    await invoke('toggle_overlay');
  } catch {}
}

const SETTINGS_STORAGE_KEY = 'unfold_settings';

export async function getSettings(): Promise<Settings> {
  try {
    const s = await invoke<Settings>('get_settings');
    if (s) {
      try { localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(s)); } catch {}
      return s;
    }
  } catch (err) {
    // Running in browser or IPC unavailable
  }

  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}

  return {
    llm_provider: 'nvidia',
    api_key: null,
    model: 'nvidia/nemotron-3.5-bolt-e4b',
    temperature: 0.7,
    max_tokens: 4096,
  };
}

export async function saveSettings(settings: Settings): Promise<void> {
  // 1. Persist to local storage immediately
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch (err) {
    console.error('Failed to save settings to localStorage:', err);
  }

  // 2. Invoke backend IPC with fallback between save_settings and update_settings
  try {
    await invoke('save_settings', { settings });
  } catch (err) {
    try {
      await invoke('update_settings', { settings });
    } catch (innerErr) {
      // Running in browser, local storage save was already successful
    }
  }
}

export interface ChatHistoryItem {
  role: string;
  content: string;
}

export interface SendMessageStreamOptions {
  signal?: AbortSignal;
  onTextDelta?: (delta: string, accumulated: string) => void;
  imageDimensions?: { width: number; height: number };
}

export async function sendMessage(
  prompt: string,
  conversationId?: string,
  imageBase64?: string,
  history?: ChatHistoryItem[],
  streamOptions?: SendMessageStreamOptions
): Promise<string> {
  const isTauri = typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
  if (isTauri) {
    const settings = await getSettings();
    const isLocalProvider =
      settings.llm_provider === 'ollama' ||
      settings.llm_provider === 'llama_cpp' ||
      settings.llm_provider === 'local';

    if (isLocalProvider) {
      const response = await invoke<string>('send_message', {
        prompt,
        conversation_id: conversationId,
        image_base64: imageBase64,
        history,
        request: {
          prompt,
          conversation_id: conversationId,
          image_base64: imageBase64,
          history,
        },
      });
      if (response) {
        streamOptions?.onTextDelta?.(response, response);
      }
      return response;
    }
  }

  // Web & Cloud Desktop Path: Route through authenticated server-side SSE proxy.
  // Never reads or transmits raw provider API keys from browser storage.
  return await sendProxyStreamingMessage(prompt, imageBase64, history, streamOptions);
}

async function sendProxyStreamingMessage(
  prompt: string,
  imageBase64?: string,
  history?: ChatHistoryItem[],
  streamOptions?: SendMessageStreamOptions
): Promise<string> {
  const settings = await getSettings();
  const hasImage = Boolean(imageBase64 && imageBase64.length > 50);
  const baseSystemPrompt =
    settings.system_prompt?.trim() || (hasImage ? UNFOLD_VISION_SYSTEM_PROMPT : UNFOLD_SYSTEM_PROMPT);
  const systemPrompt = buildAdaptiveSystemPrompt(baseSystemPrompt, loadLearnerProfile());

  const messages: StreamChatMessage[] = [];
  if (history && history.length > 0) {
    for (const item of history) {
      if ((item.role === 'user' || item.role === 'assistant') && item.content?.trim()) {
        messages.push({ role: item.role, content: item.content });
      }
    }
  }

  const dimNote = streamOptions?.imageDimensions
    ? ` (image dimensions: ${streamOptions.imageDimensions.width}x${streamOptions.imageDimensions.height} pixels)`
    : '';

  const userContent: StreamChatMessage['content'] = hasImage
    ? [
        {
          type: 'image',
          source: {
            type: 'base64',
            media_type: 'image/jpeg',
            data: imageBase64!,
          },
        },
        {
          type: 'text',
          text: `[SCREEN OBSERVATION CONTEXT${dimNote}]\nCarefully analyze what is on the user's screen (code, UI layout, diagrams, text, or errors).\n\nUser Question:\n${prompt}`,
        },
      ]
    : prompt;

  messages.push({ role: 'user', content: userContent });

  return await StreamClient.getInstance().streamChat(
    {
      model: 'claude-sonnet-4-6',
      system: systemPrompt,
      messages,
      max_tokens: 2048,
      temperature: settings.temperature ?? 0.7,
    },
    {
      signal: streamOptions?.signal,
      onTextDelta: streamOptions?.onTextDelta,
    }
  );
}

export async function captureScreen(request?: ScreenCaptureRequest): Promise<ScreenCaptureResponse> {
  return await invoke<ScreenCaptureResponse>('capture_screen', {
    request: request || {
      region: { x: 0, y: 0, width: 0, height: 0 },
      include_cursor: false,
    },
  });
}

export async function captureScreenWithVision(
  request: ScreenCaptureRequest,
  visionRequest: VisionRequest
): Promise<VisionResponse> {
  return await invoke<VisionResponse>('capture_screen_with_vision', {
    request,
    vision_request: visionRequest,
  });
}

export async function writeLogFile(filename: string, content: string): Promise<string> {
  try {
    return await invoke<string>('write_log_file', { filename, content });
  } catch (err) {
    console.warn(`[IPC writeLogFile fallback] Unable to write ${filename} via Tauri IPC:`, err);
    try {
      localStorage.setItem(`unfold_log_${filename}`, content);
    } catch {}
    return `localStorage://unfold_log_${filename}`;
  }
}

export async function appendLogFile(filename: string, content: string): Promise<string> {
  try {
    return await invoke<string>('append_log_file', { filename, content });
  } catch (err) {
    console.warn(`[IPC appendLogFile fallback] Unable to append to ${filename} via Tauri IPC:`, err);
    try {
      const prev = localStorage.getItem(`unfold_log_${filename}`) || '';
      localStorage.setItem(`unfold_log_${filename}`, prev + content);
    } catch {}
    return `localStorage://unfold_log_${filename}`;
  }
}

export async function getLogsDirectory(): Promise<string> {
  try {
    return await invoke<string>('get_logs_directory');
  } catch (err) {
    return 'logs/';
  }
}
