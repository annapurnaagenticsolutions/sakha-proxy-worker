import assert from 'node:assert/strict';
import worker from '../src/worker.js';

const allowedOrigin = 'https://annapurnaagenticsolutions.github.io';
const env = { GROQ_API_KEY: 'test-key', UPSTREAM_TIMEOUT_MS: '20' };
const originalFetch = globalThis.fetch;

function validPayload(overrides = {}) {
  return {
    model: 'llama-3.3-70b-versatile',
    messages: [{ role: 'user', content: 'Explain boiling water.' }],
    ...overrides,
  };
}

function post(body, headers = {}) {
  return new Request('https://sakha-proxy.test/', {
    method: 'POST',
    headers: {
      Origin: allowedOrigin,
      'Content-Type': 'application/json',
      ...headers,
    },
    body,
  });
}

async function run(name, fn) {
  try {
    await fn();
    console.log('ok - ' + name);
  } catch (error) {
    console.error('not ok - ' + name);
    throw error;
  }
}

await run('allows static GitHub Pages origin', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

  const response = await worker.fetch(post(JSON.stringify(validPayload())), env);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), allowedOrigin);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.ok(response.headers.get('X-Request-Id'));
});

await run('rejects disallowed origin', async () => {
  const request = post(JSON.stringify(validPayload()), { Origin: 'https://evil.example' });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 403);
});

await run('allows extra dev origin only when configured', async () => {
  globalThis.fetch = async () => new Response('{}', { status: 200 });
  const request = post(JSON.stringify(validPayload()), { Origin: 'http://localhost:8080' });
  const response = await worker.fetch(request, { ...env, ALLOWED_ORIGINS: 'http://localhost:8080' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:8080');
});

await run('rejects unsupported model', async () => {
  const response = await worker.fetch(post(JSON.stringify(validPayload({ model: 'not-allowed' }))), env);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Model not allowed.' });
});

await run('rejects oversized body even before upstream fetch', async () => {
  const largeContent = 'x'.repeat(121_000);
  const response = await worker.fetch(post(JSON.stringify(validPayload({ messages: [{ role: 'user', content: largeContent }] }))), env);
  assert.equal(response.status, 413);
});

await run('returns 504 when upstream times out', async () => {
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

  const response = await worker.fetch(post(JSON.stringify(validPayload())), { ...env, UPSTREAM_TIMEOUT_MS: '1' });
  assert.equal(response.status, 504);
});

await run('returns 204 for allowed preflight', async () => {
  const request = new Request('https://sakha-proxy.test/', {
    method: 'OPTIONS',
    headers: {
      Origin: allowedOrigin,
      'Access-Control-Request-Method': 'POST',
    },
  });
  const response = await worker.fetch(request, env);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), allowedOrigin);
});

globalThis.fetch = originalFetch;
