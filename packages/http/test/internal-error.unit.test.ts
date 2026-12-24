// An unexpected failure becomes a generic 500 with a correlation ID in a header. The body never carries the failure's text,
// and the hook receives the error object so it can decide what to log (the hook is tested in apps/api/test/error-log).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createServer } from '../src/server.ts';
import type { Route, ServerConfig } from '../src/server.ts';

const LEAKY = 'password authentication failed for user "postgres" at postgres://u:hunter2@db.example.test/ select * from passengers';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const routes: Route[] = [
  { method: 'GET', path: '/boom', auth: 'public', handler: () => { throw new Error(LEAKY); } },
  { method: 'GET', path: '/bad-status', auth: 'public', handler: () => ({ status: 999 }) },
  { method: 'GET', path: '/ok', auth: 'public', handler: () => ({ status: 200, body: { ok: true } }) },
];

async function withServer(config: Partial<ServerConfig>, run: (base: string) => Promise<void>): Promise<void> {
  const server = createServer({
    allowedOrigins: ['https://app.example.test'],
    https: false,
    maxBodyBytes: 1024,
    rateLimit: { limit: 1000, windowSeconds: 60 },
    sessionCookieName: 'go_session',
    ...config,
  }, routes);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('unexpected failures', () => {
  test('a thrown error becomes a generic 500 whose body and headers carry no failure text', async () => {
    const seen: Array<{ requestId: string; error: unknown }> = [];
    await withServer({ onInternalError: (event) => seen.push(event) }, async (base) => {
      const response = await fetch(`${base}/boom`);
      const text = await response.text();
      assert.equal(response.status, 500);
      assert.equal(text, '{"error":"internal_error"}');
      assert.doesNotMatch(text, /hunter2|passengers|postgres/);
      const requestId = response.headers.get('x-request-id') ?? '';
      assert.match(requestId, UUID);
      assert.equal(seen.length, 1);
      assert.equal(seen[0]?.requestId, requestId, 'the hook and the client share one correlation ID');
      assert.ok(seen[0]?.error instanceof Error);
    });
  });

  test('an invalid route status is also a generic 500, reported to the hook with no error object', async () => {
    const seen: Array<{ requestId: string; error: unknown }> = [];
    await withServer({ onInternalError: (event) => seen.push(event) }, async (base) => {
      const response = await fetch(`${base}/bad-status`);
      assert.equal(response.status, 500);
      assert.equal(await response.text(), '{"error":"internal_error"}');
      assert.equal(seen[0]?.error, undefined);
    });
  });

  test('a failing hook does not change the response', async () => {
    await withServer({ onInternalError: () => { throw new Error('sink down'); } }, async (base) => {
      const response = await fetch(`${base}/boom`);
      assert.equal(response.status, 500);
      assert.equal(await response.text(), '{"error":"internal_error"}');
    });
  });

  test('successful and normal responses carry no correlation header and do not call the hook', async () => {
    const seen: unknown[] = [];
    await withServer({ onInternalError: (event) => seen.push(event) }, async (base) => {
      const response = await fetch(`${base}/ok`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('x-request-id'), null);
      assert.equal(seen.length, 0);
    });
  });
});
