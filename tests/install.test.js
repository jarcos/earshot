// The bridge installer, run against a throwaway home folder.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const INSTALL = fileURLToPath(new URL('../bridge/install.sh', import.meta.url));
const DEFAULT_ID = 'ppinplgbilkmdcleedkndddgfealihai';
const MAC = process.platform === 'darwin';

const scratch = [];
const tempDir = (prefix) => scratch[scratch.push(mkdtempSync(join(tmpdir(), prefix))) - 1];
after(() => scratch.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

// Only this Node: a real `claude` installed next to it must not count.
const NODE_ONLY = tempDir('earshot-node-');
symlinkSync(process.execPath, join(NODE_ONLY, 'node'));

function sandbox() {
  const home = tempDir('earshot-home-');
  const bin = tempDir('earshot-bin-');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "9.9.9 (Claude Code)"\n', { mode: 0o755 });
  const env = { HOME: home, PATH: `${bin}:${NODE_ONLY}:/usr/bin:/bin` };
  const installDir = MAC
    ? join(home, 'Library/Application Support/Earshot/bridge')
    : join(home, '.local/share/earshot/bridge');
  const manifest = MAC
    ? join(home, 'Library/Application Support/Google/Chrome/NativeMessagingHosts/com.earshot.claude_bridge.json')
    : join(home, '.config/google-chrome/NativeMessagingHosts/com.earshot.claude_bridge.json');
  return { home, env, installDir, manifest };
}

function bash(args, { env }) {
  return new Promise((resolve) => {
    const child = spawn('bash', args, { env });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ code, out }));
    child.stdin.end();
  });
}

test('installs from a copy of the repository', async () => {
  const box = sandbox();
  const { code, out } = await bash([INSTALL], { env: box.env });
  assert.equal(code, 0, out);
  for (const file of ['host.mjs', 'uninstall.sh', 'run-host.sh'])
    assert.ok(existsSync(join(box.installDir, file)), file);
  const manifest = JSON.parse(readFileSync(box.manifest, 'utf8'));
  assert.deepEqual(manifest.allowed_origins, [`chrome-extension://${DEFAULT_ID}/`]);
  assert.equal(manifest.path, join(box.installDir, 'run-host.sh'));
  assert.match(readFileSync(join(box.installDir, 'run-host.sh'), 'utf8'), /EARSHOT_CLAUDE_BIN=".*\/claude"/);

  const removed = await bash([join(box.installDir, 'uninstall.sh')], { env: box.env });
  assert.equal(removed.code, 0, removed.out);
  assert.ok(!existsSync(box.installDir));
  assert.ok(!existsSync(box.manifest));
});

test('accepts another extension ID', async () => {
  const box = sandbox();
  const otherId = 'abcdefghijklmnopabcdefghijklmnop';
  const { code, out } = await bash([INSTALL, '--id', otherId], { env: box.env });
  assert.equal(code, 0, out);
  const manifest = JSON.parse(readFileSync(box.manifest, 'utf8'));
  assert.deepEqual(manifest.allowed_origins, [`chrome-extension://${otherId}/`]);
});

test('refuses bad input instead of guessing', async () => {
  const box = sandbox();
  for (const args of [['not-an-id'], ['--id'], ['--id', 'x; rm -rf ~'], ['--wat']]) {
    const { code, out } = await bash([INSTALL, ...args], { env: box.env });
    assert.notEqual(code, 0, `${args.join(' ')} should fail`);
    assert.match(out, /✗/);
  }
  assert.ok(!existsSync(box.installDir));
});

test('explains what is missing', async () => {
  const box = sandbox();
  const { code, out } = await bash([INSTALL], {
    env: { ...box.env, PATH: `${NODE_ONLY}:/usr/bin:/bin` },
  });
  assert.notEqual(code, 0);
  assert.match(out, /Claude Code \(the 'claude' command\) not found/);
});
