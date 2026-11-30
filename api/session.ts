import {
  buildCorsHeaders,
  createSessionToken,
  getClientIp,
  getSessionSecret,
  hashIp,
  resolveAllowedOrigin,
  timingSafeEqualStrings,
} from './_lib/security';
import { SlidingWindowRateLimiter } from './_lib/rateLimit';

export const config = {
  runtime: 'edge',
};

const defaultSessionLimiter = new SlidingWindowRateLimiter({
  windowMs: 60_000,
  maxPerWindow: 20,
  maxPerDay: 200,
});

export async function handleSessionRequest(
  request: Request,
  env: Record<string, string | undefined> = process.env,
  limiter: SlidingWindowRateLimiter = defaultSessionLimiter
): Promise<Response> {
  const originCheck = resolveAllowedOrigin(request, env);
  const corsHeaders = buildCorsHeaders(originCheck.origin);

  if (request.method === 'OPTIONS') {
    if (!originCheck.allowed) {
      return new Response(null, { status: 403 });
    }
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (!originCheck.allowed) {
    return jsonError(403, 'forbidden_origin', 'Origin not allowed.', corsHeaders);
  }

  if (request.method !== 'POST') {
    return jsonError(405, 'method_not_allowed', 'Method not allowed.', corsHeaders);
  }

  const clientIp = getClientIp(request);
  const ipHash = await hashIp(clientIp);
  const rl = limiter.check(`session:${ipHash}`);
  if (!rl.allowed) {
    return jsonError(429, 'rate_limited', 'Too many session requests. Please wait.', {
      ...corsHeaders,
      'Retry-After': String(rl.retryAfterSeconds),
    });
  }

  let body: { accessCode?: string } = {};
  try {
    const raw = await request.text();
    if (raw.trim()) {
      if (raw.length > 4096) {
        return jsonError(413, 'payload_too_large', 'Session request too large.', corsHeaders);
      }
      body = JSON.parse(raw);
    }
  } catch {
    return jsonError(400, 'invalid_json', 'Invalid JSON body.', corsHeaders);
  }

  const requiredAccessCode = env.UNFOLD_ACCESS_CODE?.trim();
  if (requiredAccessCode) {
    const provided = typeof body.accessCode === 'string' ? body.accessCode.trim() : '';
    if (!provided || !timingSafeEqualStrings(provided, requiredAccessCode)) {
      return jsonError(401, 'unauthorized', 'Valid access code required.', corsHeaders);
    }
  }

  let secret: string;
  try {
    secret = getSessionSecret(env);
  } catch {
    return jsonError(500, 'server_misconfigured', 'Session signing is not configured.', corsHeaders);
  }

  const sidBytes = new Uint8Array(12);
  crypto.getRandomValues(sidBytes);
  const sid = Array.from(sidBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const { token, expiresAt } = await createSessionToken({ sid, ipHash }, secret, 900);

  return new Response(JSON.stringify({ token, expiresAt, sid }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...corsHeaders,
    },
  });
}

function jsonError(
  status: number,
  code: string,
  message: string,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

export default function handler(request: Request): Promise<Response> {
  return handleSessionRequest(request);
}
