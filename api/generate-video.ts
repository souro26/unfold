/**
 * Unfold Scene Video & Media Generator API (Vercel Edge Function)
 *
 * Resolves real video clips or scene visuals for each teaching scene:
 * 1. Pollinations AI Video (Veo/Wan) if POLLINATIONS_API_KEY is configured
 * 2. Pexels HD Stock Video Clips if PEXELS_API_KEY is configured (free tier)
 * 3. Wikimedia Commons Video / High-Res Photo Search (100% free, zero-key fallback)
 */

import {
  buildCorsHeaders,
  getClientIp,
  getSessionSecret,
  hashIp,
  resolveAllowedOrigin,
  verifySessionToken,
} from './_lib/security';
import { SlidingWindowRateLimiter } from './_lib/rateLimit';

export const config = {
  runtime: 'edge',
};

const videoLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxPerWindow: 24,
  maxPerDay: 200,
});

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...headers,
    },
  });
}

async function searchPexelsVideo(query: string, apiKey: string): Promise<{ mediaType: 'video'; url: string; source: 'pexels' } | null> {
  try {
    const res = await fetch(
      `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&per_page=1&orientation=landscape`,
      { headers: { Authorization: apiKey } }
    );
    if (!res.ok) return null;
    const data: any = await res.json();
    const files: any[] = data?.videos?.[0]?.video_files || [];
    const mp4 =
      files.find((f) => f.file_type === 'video/mp4' && f.width >= 720 && f.width <= 1920) ||
      files.find((f) => f.file_type === 'video/mp4') ||
      files[0];
    if (mp4?.link) {
      return { mediaType: 'video', url: mp4.link, source: 'pexels' };
    }
  } catch {}
  return null;
}

async function searchWikimediaMedia(
  query: string
): Promise<{ mediaType: 'video' | 'image'; url: string; source: 'wikimedia' } | null> {
  try {
    // 1. Try Wikimedia Commons video files first (.webm)
    const videoSearch = `${query} filetype:video`;
    const vidRes = await fetch(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        videoSearch
      )}&gsrnamespace=6&gsrlimit=4&prop=imageinfo&iiprop=url|mime&format=json`
    );
    if (vidRes.ok) {
      const vidData: any = await vidRes.json();
      const pages = Object.values(vidData?.query?.pages || {}) as any[];
      for (const page of pages) {
        const info = page?.imageinfo?.[0];
        if (info?.url && typeof info.mime === 'string' && info.mime.startsWith('video/')) {
          return { mediaType: 'video', url: info.url, source: 'wikimedia' };
        }
      }
    }

    // 2. Fallback to high-res Wikimedia Commons photos/illustrations
    const imgRes = await fetch(
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
        query
      )}&gsrnamespace=6&gsrlimit=5&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1280&format=json`
    );
    if (imgRes.ok) {
      const imgData: any = await imgRes.json();
      const pages = Object.values(imgData?.query?.pages || {}) as any[];
      for (const page of pages) {
        const info = page?.imageinfo?.[0];
        const mime = String(info?.mime || '');
        if (
          info?.url &&
          (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp')
        ) {
          return {
            mediaType: 'image',
            url: info.thumburl || info.url,
            source: 'wikimedia',
          };
        }
      }
    }
  } catch {}
  return null;
}

export async function handleGenerateVideoRequest(request: Request): Promise<Response> {
  const env = (typeof process !== 'undefined' ? process.env : {}) as Record<string, string | undefined>;
  const allowedOrigin = resolveAllowedOrigin(request, env);
  const corsHeaders = buildCorsHeaders(allowedOrigin);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return jsonResponse(405, { error: { code: 'method_not_allowed', message: 'Method not allowed.' } }, corsHeaders);
  }

  const secret = getSessionSecret(env);
  if (!secret) {
    return jsonResponse(500, { error: { code: 'server_misconfigured', message: 'Missing SESSION_SECRET.' } }, corsHeaders);
  }

  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const verified = token ? await verifySessionToken(token, secret) : null;
  if (!verified) {
    return jsonResponse(401, { error: { code: 'unauthorized', message: 'Invalid or expired session token.' } }, corsHeaders);
  }

  const ipHash = await hashIp(getClientIp(request));
  const rl = videoLimiter.consume(`video:${ipHash}`);
  if (!rl.allowed) {
    return jsonResponse(429, { error: { code: 'rate_limited', message: 'Video rate limit exceeded.' } }, corsHeaders);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { error: { code: 'invalid_json', message: 'Invalid JSON body.' } }, corsHeaders);
  }

  const query = String(body?.query || body?.visualPrompt || '').trim().slice(0, 140);
  const visualPrompt = String(body?.visualPrompt || query).trim().slice(0, 260);
  if (!query) {
    return jsonResponse(400, { error: { code: 'missing_query', message: 'query is required.' } }, corsHeaders);
  }

  // Tier 1: Pollinations AI Video if configured
  const pollinationsKey = env.POLLINATIONS_API_KEY?.trim();
  if (pollinationsKey && visualPrompt) {
    try {
      const pUrl = `https://gen.pollinations.ai/video/${encodeURIComponent(visualPrompt)}`;
      const pRes = await fetch(pUrl, {
        headers: { Authorization: `Bearer ${pollinationsKey}` },
        signal: AbortSignal.timeout(25_000),
      });
      if (pRes.ok && pRes.headers.get('content-type')?.includes('video')) {
        const buf = await pRes.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const b64 = btoa(bin);
        return jsonResponse(
          200,
          { mediaType: 'video', url: `data:video/mp4;base64,${b64}`, source: 'pollinations' },
          corsHeaders
        );
      }
    } catch {}
  }

  // Tier 2: Pexels HD Stock Video (free tier)
  const pexelsKey = env.PEXELS_API_KEY?.trim();
  if (pexelsKey) {
    const pexelsHit = await searchPexelsVideo(query, pexelsKey);
    if (pexelsHit) {
      return jsonResponse(200, pexelsHit, corsHeaders);
    }
  }

  // Tier 3: Wikimedia Commons Video clips only (skip random real-world still photos so animated 3B1B stage shines)
  const wikiHit = await searchWikimediaMedia(query);
  if (wikiHit && wikiHit.mediaType === 'video') {
    return jsonResponse(200, wikiHit, corsHeaders);
  }

  return jsonResponse(200, { mediaType: 'none', url: '', source: 'none' }, corsHeaders);
}

export default function handler(request: Request): Promise<Response> {
  return handleGenerateVideoRequest(request);
}
