import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = fileURLToPath(new URL('../bridge/host.mjs', import.meta.url));
const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

// An executable `claude` that runs the fake with this Node.
function fakeClaudeBin() {
  const dir = mkdtempSync(join(tmpdir(), 'earshot-test-'));
  const bin = join(dir, 'claude');
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  return bin;
}

// Starts the host and talks the native messaging protocol to it.
function startHost(claudeBin) {
  const child = spawn(process.execPath, [HOST], {
    env: { ...process.env, EARSHOT_CLAUDE_BIN: claudeBin, ANTHROPIC_API_KEY: 'sk-must-not-leak' },
  });
  const listeners = new Set();
  let inbox = Buffer.alloc(0);
  child.stdout.on('data', (chunk) => {
    inbox = Buffer.concat([inbox, chunk]);
    while (inbox.length >= 4) {
      const length = inbox.readUInt32LE(0);
      if (inbox.length < 4 + length) break;
      const message = JSON.parse(inbox.subarray(4, 4 + length).toString('utf8'));
      inbox = inbox.subarray(4 + length);
      listeners.forEach((fn) => fn(message));
    }
  });
  const send = (message) => {
    const body = Buffer.from(JSON.stringify(message));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(body.length);
    child.stdin.write(Buffer.concat([header, body]));
  };
  // Resolves with the final message for `id` and the text streamed before it.
  const request = (message, { cancelAfterMs } = {}) =>
    new Promise((resolve) => {
      let streamed = '';
      const onMessage = (m) => {
        if (m.id !== message.id) return;
        if (m.type === 'delta') streamed += m.text;
        else if (m.type !== 'status') {
          listeners.delete(onMessage);
          resolve({ ...m, streamed });
        }
      };
      listeners.add(onMessage);
      send(message);
      if (cancelAfterMs) setTimeout(() => send({ type: 'cancel', id: message.id }), cancelAfterMs);
    });
  const close = () => new Promise((resolve) => child.on('close', resolve) && child.stdin.end());
  return { request, close };
}

test('ping reports the Claude Code version', async () => {
  const host = startHost(fakeClaudeBin());
  const reply = await host.request({ type: 'ping', id: 'p1' });
  assert.equal(reply.type, 'pong');
  assert.equal(reply.version, '9.9.9 (Claude Code)');
  await host.close();
});

test('run streams the answer and passes the expected options', async () => {
  const host = startHost(fakeClaudeBin());
  const system = 'S'.repeat(70000); // long transcripts go through a file, not argv
  const reply = await host.request({
    type: 'run',
    id: 'r1',
    model: 'haiku',
    effort: 'low',
    system,
    prompt: 'hola ñandú',
  });
  assert.equal(reply.type, 'done');
  const seen = JSON.parse(reply.streamed);
  assert.equal(seen.prompt, 'hola ñandú');
  assert.equal(seen.systemLength, 70000);
  assert.equal(seen.model, 'haiku');
  assert.equal(seen.effort, 'low');
  assert.equal(seen.tools, '');
  assert.equal(seen.noSession, true);
  assert.equal(seen.apiKey, null, 'the API key must not reach Claude Code');
  await host.close();
});

test('unsafe model names and unknown efforts are dropped', async () => {
  const host = startHost(fakeClaudeBin());
  const reply = await host.request({
    type: 'run',
    id: 'r2',
    model: 'sonnet; rm -rf /',
    effort: 'turbo',
    system: '',
    prompt: 'x',
  });
  const seen = JSON.parse(reply.streamed);
  assert.equal(seen.model, null);
  assert.equal(seen.effort, null);
  await host.close();
});

test('errors from Claude Code are reported', async () => {
  const host = startHost(fakeClaudeBin());
  const reply = await host.request({ type: 'run', id: 'r3', system: '', prompt: 'FAIL' });
  assert.equal(reply.type, 'error');
  assert.match(reply.message, /Not logged in/);
  await host.close();
});

test('a cancelled run stops without an answer', async () => {
  const host = startHost(fakeClaudeBin());
  const reply = await host.request({ type: 'run', id: 'r4', system: '', prompt: 'SLOW' }, { cancelAfterMs: 300 });
  assert.equal(reply.type, 'error');
  assert.equal(reply.message, 'Cancelled');
  await host.close();
});

test('a missing claude binary is explained', async () => {
  const host = startHost('/nonexistent/claude');
  const reply = await host.request({ type: 'ping', id: 'p2' });
  assert.equal(reply.type, 'error');
  assert.match(reply.message, /Can't find/);
  await host.close();
});
