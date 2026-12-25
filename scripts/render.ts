import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

// The wildcard route also handles asset requests. Inline everything so a
// browser can display the page without making a second request to the Worker.
const styles = readFileSync('src/page.css', 'utf8');
const oak = readFileSync('src/oak.svg', 'utf8');
const script = readFileSync('dist/client.js', 'utf8').trim();

if (!script || /<\/script/i.test(script)) {
  throw new Error('Expected a non-empty script without a closing script tag');
}

const slots = {
  STYLES: '<style>' + styles + '</style>',
  OAK: oak,
  CLIENT: '<script>' + script + '</script>',
};

let page = readFileSync('src/page.html', 'utf8');

for (const [name, content] of Object.entries(slots)) {
  const marker = '<!-- ' + name + ' -->';
  if (page.split(marker).length !== 2) {
    throw new Error('Expected exactly one ' + marker + ' in src/page.html');
  }

  // A callback keeps dollar signs in the compiled code literal.
  page = page.replace(marker, () => content);
}

// The browser hashes every byte between the script tags, including whitespace.
const scriptHash = createHash('sha256').update(script).digest('base64');

writeFileSync(
  'dist/page.js',
  [
    'export const page = ' + JSON.stringify(page) + ';',
    'export const scriptHash = ' + JSON.stringify(scriptHash) + ';',
    '',
  ].join('\n'),
);
