// Stands in for the `claude` CLI in tests: speaks the same stream-json events as
// `claude -p`, and fakes `claude auth status` / `claude auth login`.
// FAKE_AUTH = in | out | old picks what `auth status` says; FAKE_LOGIN = ok | fail | hang.
// With FAKE_STATE_DIR set, signing in is remembered there (for browser tests).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (args[0] === '--version') {
  console.log('9.9.9 (Claude Code)');
  process.exit(0);
}

if (args[0] === 'auth') {
  if (process.env.FAKE_AUTH === 'old') {
    console.error("error: unknown command 'auth'");
    process.exit(1);
  }
  const marker = process.env.FAKE_STATE_DIR && join(process.env.FAKE_STATE_DIR, 'logged-in');
  if (args[1] === 'status') {
    const loggedIn = marker ? existsSync(marker) : process.env.FAKE_AUTH !== 'out';
    const status = loggedIn
      ? {
          loggedIn,
          authMethod: 'claude.ai',
          email: 'ana@example.com',
          subscriptionType: 'max',
          orgId: 'org-should-not-reach-the-panel',
          configDirectory: '/home/ana/.claude',
        }
      : { loggedIn, authMethod: 'none' };
    console.log(JSON.stringify(status, null, 2));
    process.exit(loggedIn ? 0 : 1);
  }
  if (args[1] === 'login') {
    if (process.env.ANTHROPIC_API_KEY) {
      console.error('the API key reached Claude Code');
      process.exit(3);
    }
    process.stdout.write(`Opening browser to sign in… (${args.slice(2).join(' ')})\n`);
    process.stdout.write('See https://example.com/not-anthropic for help.\n');
    // Split across writes on purpose: the bridge must not pass on half a link.
    process.stdout.write("If the browser didn't open, visit:\nhttps://claude.com/cai/oauth/auth");
    await wait(50);
    process.stdout.write('orize?code=true&state=abc\nPaste code here if prompted > ');
    if (process.env.FAKE_LOGIN === 'hang') await wait(60_000);
    await wait(Number(process.env.FAKE_LOGIN_MS) || 200);
    if (process.env.FAKE_LOGIN === 'fail') {
      console.error('\nOAuth error: access_denied');
      process.exit(1);
    }
    if (marker) writeFileSync(marker, '');
    console.log('\nLogin successful.');
    process.exit(0);
  }
}

const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const system = readFileSync(option('--system-prompt-file'), 'utf8');
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\n');

let prompt = '';
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', async () => {
  emit({ type: 'system', subtype: 'init' });
  if (prompt.includes('FAIL')) {
    emit({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' });
    return;
  }
  if (prompt.includes('SLOW')) await wait(5000);
  const reply = JSON.stringify({
    prompt,
    systemLength: system.length,
    model: option('--model'),
    effort: option('--effort'),
    tools: option('--tools'),
    noSession: args.includes('--no-session-persistence'),
    apiKey: process.env.ANTHROPIC_API_KEY ?? null,
  });
  for (const piece of reply.match(/[\s\S]{1,10}/g)) {
    emit({
      type: 'stream_event',
      parent_tool_use_id: null,
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: piece } },
    });
  }
  emit({ type: 'result', subtype: 'success', is_error: false, result: reply });
});
