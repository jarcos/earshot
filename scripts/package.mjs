// Zips the extension folder into dist/earshot-<version>.zip (for releases or the Chrome Web Store).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
const out = `${root}dist/earshot-${version}.zip`;

mkdirSync(`${root}dist`, { recursive: true });
rmSync(out, { force: true });
execFileSync('zip', ['-r', '-q', out, '.', '-x', '.*'], { cwd: `${root}extension`, stdio: 'inherit' });
console.log(`Created ${out}`);
