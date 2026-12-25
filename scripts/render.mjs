import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const template = readFileSync('src/page.html', 'utf8');
const script = readFileSync('dist/client.js', 'utf8').trim();
const slot = '<!--CLIENT-->';
if (template.split(slot).length !== 2 || !script || /<\/script/i.test(script)) {
  throw new Error('Expected one insertion point and a safe inline script');
}
const page = template.replace(slot, () => script);
const hash = createHash('sha256').update(script).digest('base64');
writeFileSync('dist/page.js', [
  'export const page = ' + JSON.stringify(page) + ';',
  'export const scriptHash = ' + JSON.stringify(hash) + ';',
  '',
].join('\n'));
