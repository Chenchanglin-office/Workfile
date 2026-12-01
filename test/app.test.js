import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import { createWeatherChatServer } from '../src/app.js';

async function startServer() {
  const server = createWeatherChatServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

async function closeServer(server) {
  server.close();
  await once(server, 'close');
}

test('serves health, static assets and the chat UI with security headers', async () => {
  const { server, base } = await startServer();
  try {
    const health = await fetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    const healthPayload = await health.json();
    assert.equal(healthPayload.ok, true);
    assert.equal(healthPayload.status, 'ok');
    assert.equal(healthPayload.service, 'Weather Chat');
    assert.equal(healthPayload.source, 'Open-Meteo');

    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    assert.match(await page.text(), /Weather Chat/);

    const styles = await fetch(`${base}/styles.css`);
    assert.equal(styles.status, 200);
    assert.match(styles.headers.get('content-type'), /text\/css/);

    const script = await fetch(`${base}/app.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);

    const head = await fetch(`${base}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } finally {
    await closeServer(server);
  }
});

test('answers simple chat messages and rejects malformed requests', async () => {
  const { server, base } = await startServer();
  try {
    const greeting = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: '你好' }),
    });
    assert.equal(greeting.status, 200);
    const payload = await greeting.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.card, null);
    assert.match(payload.reply, /Weather Chat/);
    assert.match(payload.requestId, /^[0-9a-f-]{36}$/);

    const mediaType = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
    });
    assert.equal(mediaType.status, 415);

    const emptyMessage = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: '   ' }),
    });
    assert.equal(emptyMessage.status, 400);
    const emptyPayload = await emptyMessage.json();
    assert.equal(emptyPayload.error.code, 'EMPTY_MESSAGE');
    assert.ok(emptyPayload.error.requestId);

    const wrongMethod = await fetch(`${base}/api/chat`, { method: 'GET' });
    assert.equal(wrongMethod.status, 405);
    const wrongMethodPayload = await wrongMethod.json();
    assert.equal(wrongMethodPayload.error.code, 'METHOD_NOT_ALLOWED');
    assert.ok(wrongMethodPayload.error.requestId);
  } finally {
    await closeServer(server);
  }
});

test('exposes loopback developer logs and accepts client error reports', async () => {
  const { server, base } = await startServer();
  try {
    const report = await fetch(`${base}/api/developer/client-error`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message: 'test client error',
        stack: 'Error: test',
        source: 'public/app.js',
        line: 10,
        column: 2,
        url: `${base}/`,
      }),
    });
    assert.equal(report.status, 202);

    const logs = await fetch(`${base}/api/developer/logs?limit=10`);
    assert.equal(logs.status, 200);
    const payload = await logs.json();
    assert.equal(payload.ok, true);
    assert.ok(Array.isArray(payload.logs));
    assert.ok(payload.logs.some((entry) => entry.event === 'client_error'));
    assert.match(payload.logFile, /app-\d{4}-\d{2}-\d{2}\.log$/);
  } finally {
    await closeServer(server);
  }
});

test('rejects unknown API and traversal-like static paths', async () => {
  const { server, base } = await startServer();
  try {
    const api = await fetch(`${base}/api/nope`);
    assert.equal(api.status, 404);
    assert.equal((await api.json()).error.code, 'NOT_FOUND');

    const traversal = await fetch(`${base}/%2e%2e/package.json`);
    assert.equal(traversal.status, 404);
  } finally {
    await closeServer(server);
  }
});
