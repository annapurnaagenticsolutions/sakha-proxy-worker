const GROQ_CHAT_COMPLETIONS_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_ALLOWED_ORIGINS = ['https://annapurnaagenticsolutions.github.io'];
const ALLOWED_MODELS = new Set(['llama-3.3-70b-versatile']);
const MAX_BODY_BYTES = 120_000;
const MAX_MESSAGES = 24;
const MAX_CONTENT_CHARS = 4_000;
const MAX_TOKENS = 700;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 20_000;

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const corsHeaders = getCorsHeaders(origin, env);

    if (request.method === 'OPTIONS') {
      return handleOptions(request, corsHeaders);
    }

    if (!corsHeaders) {
      return jsonError('Origin not allowed.', 403);
    }

    if (request.method !== 'POST') {
      return jsonError('Method not allowed.', 405, corsHeaders);
    }

    if (!env.GROQ_API_KEY) {
      return jsonError('API key not configured.', 500, corsHeaders);
    }

    const contentType = request.headers.get('Content-Type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return jsonError('Content-Type must be application/json.', 415, corsHeaders);
    }

    const contentLength = parseContentLength(request.headers.get('Content-Length'));
    if (contentLength !== null && contentLength > MAX_BODY_BYTES) {
      return jsonError('Request body too large.', 413, corsHeaders);
    }

    let payload;
    try {
      payload = await readJsonBody(request, MAX_BODY_BYTES);
    } catch (error) {
      return jsonError(error.publicMessage || 'Invalid JSON body.', error.status || 400, corsHeaders);
    }

    const validationError = validatePayload(payload);
    if (validationError) {
      return jsonError(validationError, 400, corsHeaders);
    }

    const groqPayload = {
      model: payload.model,
      messages: payload.messages,
      temperature: clampNumber(payload.temperature, 0, 1, 0.7),
      max_tokens: clampNumber(payload.max_tokens, 1, MAX_TOKENS, MAX_TOKENS),
      response_format: { type: 'json_object' },
    };

    const requestId = crypto.randomUUID();
    const timeoutMs = clampNumber(env.UPSTREAM_TIMEOUT_MS, 1_000, 60_000, DEFAULT_UPSTREAM_TIMEOUT_MS);
    const abortController = new AbortController();
    const timeoutId = setTimeout(() => abortController.abort(), timeoutMs);

    let response;
    try {
      response = await fetch(GROQ_CHAT_COMPLETIONS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + env.GROQ_API_KEY,
          'X-Request-Id': requestId,
        },
        body: JSON.stringify(groqPayload),
        signal: abortController.signal,
      });
    } catch (error) {
      const isTimeout = error && error.name === 'AbortError';
      console.warn(JSON.stringify({ event: 'groq_fetch_failed', requestId, isTimeout }));
      return jsonError(isTimeout ? 'Upstream request timed out.' : 'Upstream request failed.', isTimeout ? 504 : 502, corsHeaders);
    } finally {
      clearTimeout(timeoutId);
    }

    const headers = new Headers({ ...SECURITY_HEADERS, ...corsHeaders });
    headers.set('Content-Type', response.headers.get('Content-Type') || 'application/json');
    headers.set('X-Request-Id', requestId);

    return new Response(response.body, {
      status: response.status,
      headers,
    });
  },
};

function handleOptions(request, corsHeaders) {
  if (!corsHeaders) {
    return new Response(null, { status: 403, headers: SECURITY_HEADERS });
  }

  const requestedMethod = request.headers.get('Access-Control-Request-Method');
  if (requestedMethod && requestedMethod !== 'POST') {
    return new Response(null, { status: 405, headers: { ...SECURITY_HEADERS, ...corsHeaders } });
  }

  return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...corsHeaders } });
}

function getCorsHeaders(origin, env) {
  if (!getAllowedOrigins(env).has(origin)) {
    return null;
  }

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function getAllowedOrigins(env) {
  const allowed = new Set(DEFAULT_ALLOWED_ORIGINS);
  const configuredOrigins = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  configuredOrigins.forEach((origin) => allowed.add(origin));
  return allowed;
}

function parseContentLength(value) {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

async function readJsonBody(request, maxBytes) {
  if (!request.body) {
    throw publicError('Invalid JSON body.', 400);
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch (_) {
          // Reader may already be closed.
        }
        throw publicError('Request body too large.', 413);
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bodyBytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bodyBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return JSON.parse(new TextDecoder().decode(bodyBytes));
  } catch (_) {
    throw publicError('Invalid JSON body.', 400);
  }
}

function publicError(publicMessage, status) {
  const error = new Error(publicMessage);
  error.publicMessage = publicMessage;
  error.status = status;
  return error;
}

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'Request body must be an object.';
  }

  if (!ALLOWED_MODELS.has(payload.model)) {
    return 'Model not allowed.';
  }

  if (!Array.isArray(payload.messages) || payload.messages.length === 0 || payload.messages.length > MAX_MESSAGES) {
    return 'messages must contain 1-' + MAX_MESSAGES + ' items.';
  }

  for (const message of payload.messages) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return 'Every message must be an object.';
    }

    if (!['system', 'user', 'assistant'].includes(message.role)) {
      return 'Unsupported message role.';
    }

    if (typeof message.content !== 'string' || message.content.length === 0 || message.content.length > MAX_CONTENT_CHARS) {
      return 'Message content must be a non-empty string under ' + MAX_CONTENT_CHARS + ' characters.';
    }
  }

  return null;
}

function clampNumber(value, min, max, fallback) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, numberValue));
}

function jsonError(message, status, headers = {}) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      ...headers,
      'Content-Type': 'application/json',
    },
  });
}
