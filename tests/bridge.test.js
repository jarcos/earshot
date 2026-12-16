import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST = fileURLToPath(new URL('../bridge/host.mjs', import.meta.url));
const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));

const scratch = [];
after(() => scratch.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

// An executable `claude` that runs the fake with this Node.
function fakeClaudeBin() {
  const dir = mkdtempSync(join(tmpdir(), 'earshot-test-'));
  scratch.push(dir);
  const bin = join(dir, 'claude');
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
  return bin;
}

// Starts the host and talks the native messaging protocol to it.
function startHost(claudeBin, env = {}) {
  const child = spawn(process.execPath, [HOST], {
    env: { ...process.env, EARSHOT_CLAUDE_BIN: claudeBin, ANTHROPIC_API_KEY: 'sk-must-not-leak', ...env },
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
  // Resolves with the final message for `id`, the text streamed before it and any sign-in links.
  const request = (message, { cancelAfterMs } = {}) =>
    new Promise((resolve) => {
      let streamed = '';
      const urls = [];
      const onMessage = (m) => {
        if (m.id !== message.id) return;
        if (m.type === 'delta') streamed += m.text;
        else if (m.type === 'login-url') urls.push(m.url);
        else if (m.type !== 'status') {
          listeners.delete(onMessage);
          resolve({ ...m, streamed, urls });
        }
      };
      listeners.add(onMessage);
      send(message);
      if (cancelAfterMs) setTimeout(() => send({ type: 'cancel', id: message.id }), cancelAfterMs);
    });
  const close = () => new Promise((resolve) => child.on('close', resolve) && child.stdin.end());
  return { request, close };
}

test('ping reports the Claude Code version and who is signed in, and nothing else', async () => {
  const host = startHost(fakeClaudeBin());
  const reply = await host.request({ type: 'ping', id: 'p1' });
  assert.equal(reply.type, 'pong');
  assert.equal(reply.protocol, 2);
  assert.equal(reply.version, '9.9.9 (Claude Code)');
  assert.deepEqual(reply.auth, { loggedIn: true, method: 'claude.ai', email: 'ana@example.com', plan: 'max' });
  await host.close();
});

test('ping says when Claude Code is signed out', async () => {
  const host = startHost(fakeClaudeBin(), { FAKE_AUTH: 'out' });
  const reply = await host.request({ type: 'ping', id: 'p3' });
  assert.equal(reply.type, 'pong');
  assert.equal(reply.auth.loggedIn, false);
  await host.close();
});

test('ping still works with a Claude Code that has no `auth status`', async () => {
  const host = startHost(fakeClaudeBin(), { FAKE_AUTH: 'old' });
  const reply = await host.request({ type: 'ping', id: 'p4' });
  assert.equal(reply.type, 'pong');
  assert.equal(reply.auth, null);
  await host.close();
});

test("login runs Claude Code's own sign-in and passes on only the Anthropic link", async () => {
  const host = startHost(fakeClaudeBin());
  const reply = await host.request({ type: 'login', id: 'l1' });
  assert.equal(reply.type, 'done', reply.message);
  assert.deepEqual(reply.urls, ['https://claude.com/cai/oauth/authorize?code=true&state=abc']);
  await host.close();
});

test('a failed sign-in is reported without the link', async () => {
  const host = startHost(fakeClaudeBin(), { FAKE_LOGIN: 'fail' });
  const reply = await host.request({ type: 'login', id: 'l2' });
  assert.equal(reply.type, 'error');
  assert.match(reply.message, /couldn't sign in \(code 1\).*access_denied/);
  assert.doesNotMatch(reply.message, /https:/);
  await host.close();
});

test('a sign-in can be cancelled', async () => {
  const host = startHost(fakeClaudeBin(), { FAKE_LOGIN: 'hang' });
  const reply = await host.request({ type: 'login', id: 'l3' }, { cancelAfterMs: 400 });
  assert.equal(reply.type, 'error');
  assert.equal(reply.message, 'Cancelled');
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
  assert.equal(reply.code, 'claude-missing');
  assert.match(reply.message, /Can't find/);
  await host.close();
});
