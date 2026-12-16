import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../extension/lib/markdown.js';

test('escapes HTML so model output cannot inject markup', () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)> **bold** <script>x</script>');
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('<strong>bold</strong>'));
});

test('only http(s) links become anchors', () => {
  assert.match(
    renderMarkdown('[ok](https://example.com)'),
    /<a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">ok<\/a>/
  );
  const js = renderMarkdown('[bad](javascript:alert(1))');
  assert.ok(!js.includes('<a'));
  const quoted = renderMarkdown('[x](https://e.com/"onmouseover="alert(1))');
  assert.ok(!/href="[^"]*"onmouseover/.test(quoted), 'quotes cannot break out of href');
});

test('renders lists, headings, quotes and code', () => {
  const html = renderMarkdown('## Title\n- one\n- two\n\n1. first\n\n> quoted\n\n```\n<b>raw</b>\n```\nuse `a<b`');
  assert.match(html, /<h4>Title<\/h4>/);
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(html, /<ol><li>first<\/li><\/ol>/);
  assert.match(html, /<blockquote>quoted<\/blockquote>/);
  assert.match(html, /<pre><code>&lt;b&gt;raw&lt;\/b&gt;<\/code><\/pre>/);
  assert.match(html, /<code>a&lt;b<\/code>/);
});

test('inline code is not formatted inside', () => {
  assert.match(renderMarkdown('`**not bold**`'), /<code>\*\*not bold\*\*<\/code>/);
});
