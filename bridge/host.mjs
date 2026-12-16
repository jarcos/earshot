#!/usr/bin/env node
// Earshot ⇄ Claude Code bridge (a Chrome native messaging host).
//
// Chrome starts this process when the extension connects. Each request runs the
// official `claude` CLI in print mode (`claude -p`) with your own Claude Code
// login and streams the reply back. This file never reads or stores your
// credentials: Claude Code handles them as usual.
//
// Protocol (JSON, each message prefixed with its 32-bit little-endian length):
//   in : {type:'ping', id} | {type:'run', id, model, effort, system, prompt} | {type:'cancel', id}
//   out: {id, type:'pong', version} | {id, type:'delta', text} | {id, type:'status', message}
//        {id, type:'done', text} | {id, type:'error', message}

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLAUDE = process.env.EARSHOT_CLAUDE_BIN || 'claude';
const TIMEOUT_MS = 3 * 60 * 1000;
const MAX_MESSAGE_BYTES = 8 * 1024 * 1024; // the extension sends well under this
const MODEL = /^[a-z0-9][a-z0-9.-]*$/i;
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

// A private, empty working folder: no project settings or CLAUDE.md get picked up,
// and the transcripts written for each run are readable by this user only.
const WORKDIR = mkdtempSync(join(tmpdir(), 'earshot-'));
const running = new Map(); // request id -> child process

// ----------------------------------------------------------------- framing --
function send(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([header, body]));
}

let inbox = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  inbox = Buffer.concat([inbox, chunk]);
  while (inbox.length >= 4) {
    const length = inbox.readUInt32LE(0);
    if (length > MAX_MESSAGE_BYTES) {
      console.error(`Message too large (${length} bytes); closing.`);
      shutdown();
      return;
    }
    if (inbox.length < 4 + length) break;
    const raw = inbox.subarray(4, 4 + length).toString('utf8');
    inbox = inbox.subarray(4 + length);
    try {
      handle(JSON.parse(raw));
    } catch (err) {
      console.error('Bad message:', err.message);
    }
  }
});
process.stdin.on('end', shutdown);
process.on('SIGTERM', shutdown);

function shutdown() {
  for (const child of running.values()) child.kill('SIGTERM');
  rmSync(WORKDIR, { recursive: true, force: true });
  process.exit(0);
}

// ---------------------------------------------------------------- requests --
function handle(message) {
  const { type, id } = message || {};
  if (typeof id !== 'string') return;
  if (type === 'ping') ping(id);
  else if (type === 'run') run(message);
  else if (type === 'cancel') {
    running.get(id)?.kill('SIGINT');
    running.delete(id);
  }
}

// Make sure Claude Code uses your subscription login, not an API key that happens to be set.
function childEnv() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return env;
}

function describeSpawnError(err) {
  if (err.code === 'ENOENT') return `Can't find "${CLAUDE}". Install Claude Code and run bridge/install.sh again.`;
  return `Couldn't run Claude Code: ${err.message}`;
}

function ping(id) {
  const child = spawn(CLAUDE, ['--version'], { cwd: WORKDIR, env: childEnv() });
  let out = '';
  let failed = false;
  child.stdout.on('data', (d) => (out += d));
  child.on('error', (err) => {
    failed = true;
    send({ id, type: 'error', message: describeSpawnError(err) });
  });
  child.on('close', (code) => {
    if (failed) return;
    if (code === 0) send({ id, type: 'pong', version: out.trim() });
    else send({ id, type: 'error', message: `claude --version exited with code ${code}` });
  });
}

function run({ id, model, effort, system, prompt }) {
  const systemFile = join(WORKDIR, `system-${id.replace(/[^\w-]/g, '')}-${Date.now()}.txt`);
  writeFileSync(systemFile, String(system || ''), { encoding: 'utf8', mode: 0o600 });

  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--tools',
    '', // no tools: it only reads the transcript and answers
    '--strict-mcp-config', // don't start your MCP servers
    '--disable-slash-commands',
    '--no-session-persistence', // keep these runs out of your session history
    '--system-prompt-file',
    systemFile,
  ];
  if (typeof model === 'string' && MODEL.test(model)) args.push('--model', model);
  if (EFFORTS.has(effort)) args.push('--effort', effort);

  const child = spawn(CLAUDE, args, { cwd: WORKDIR, env: childEnv() });
  running.set(id, child);

  let finished = false;
  let streamed = '';
  let stderr = '';
  let pendingLine = '';

  const timer = setTimeout(() => {
    child.kill('SIGTERM');
    finish({ type: 'error', message: 'Claude Code took too long to answer.' });
  }, TIMEOUT_MS);

  function finish(message) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    running.delete(id);
    rmSync(systemFile, { force: true });
    send({ id, ...message });
  }

  function onEvent(line) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (event.type === 'stream_event' && !event.parent_tool_use_id) {
      const e = event.event || {};
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) {
        streamed += e.delta.text;
        send({ id, type: 'delta', text: e.delta.text });
      }
    } else if (event.type === 'system' && event.subtype === 'api_retry') {
      send({ id, type: 'status', message: `Retrying (${event.attempt}/${event.max_retries})…` });
    } else if (event.type === 'result') {
      if (event.is_error)
        finish({ type: 'error', message: `Claude Code: ${event.result || event.subtype || 'error'}` });
      else finish({ type: 'done', text: streamed ? '' : String(event.result || '') });
    }
  }

  child.on('error', (err) => finish({ type: 'error', message: describeSpawnError(err) }));
  child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-2000)));
  child.stdout.on('data', (chunk) => {
    pendingLine += chunk;
    let newline;
    while ((newline = pendingLine.indexOf('\n')) >= 0) {
      const line = pendingLine.slice(0, newline).trim();
      pendingLine = pendingLine.slice(newline + 1);
      if (line) onEvent(line);
    }
  });
  child.on('close', (code, signal) => {
    if (finished) return;
    if (signal === 'SIGINT' || signal === 'SIGTERM') {
      finish({ type: 'error', message: 'Cancelled' });
      return;
    }
    const detail = stderr.trim().split('\n').slice(-3).join(' ');
    finish({ type: 'error', message: `Claude Code ended without an answer (code ${code}). ${detail}`.trim() });
  });

  child.stdin.on('error', () => {}); // the CLI may exit before reading everything
  child.stdin.end(String(prompt || ''));
}
