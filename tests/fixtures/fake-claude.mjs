// Stands in for the `claude` CLI in tests: speaks the same stream-json events as `claude -p`.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('9.9.9 (Claude Code)');
  process.exit(0);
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
  if (prompt.includes('SLOW')) await new Promise((r) => setTimeout(r, 5000));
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
