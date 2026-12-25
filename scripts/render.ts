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

// Only this small, fixed set of public files can be served on the timer host.
const timer: Record<string, [string, string]> = {};
for (const file of [
  'index.html',
  'style.css',
  'app.webmanifest',
  '192.png',
  '512.png',
  'apple.png',
]) {
  const type = file.endsWith('.png')
    ? 'image/png'
    : file.endsWith('.html')
      ? 'text/html'
      : file.endsWith('.css')
        ? 'text/css'
        : 'application/manifest+json';
  timer[file === 'index.html' ? '/' : '/' + file] = [
    type,
    readFileSync('src/run/' + file, type === 'image/png' ? 'base64' : 'utf8'),
  ];
}
const cues = ['run', 'walk', 'done'].map((name) => {
  const wav = readFileSync('src/run/' + name + '.wav');
  if (
    wav.toString('ascii', 36, 40) !== 'data' ||
    wav.readUInt32LE(24) !== 16000 ||
    wav.readUInt16LE(22) !== 1 ||
    wav.readUInt16LE(34) !== 16
  )
    throw new Error('Expected mono PCM16 at 16 kHz');
  return wav.subarray(44).toString('base64');
});
for (const name of ['timer', 'pair', 'playback', 'scan']) {
  timer['/' + name + '.js'] = [
    'text/javascript',
    readFileSync('dist/run/' + name + '.js', 'utf8'),
  ];
}
timer['/qr.js'] = [
  'text/javascript',
  '/*' +
    readFileSync('node_modules/uqr/LICENSE', 'utf8') +
    '*/\n' +
    readFileSync(new URL(import.meta.resolve('uqr')), 'utf8'),
];
// Wrap the shipped UMD decoder as a local ES module, loaded only on scan.
timer['/decode.js'] = [
  'text/javascript',
  '/*' +
    readFileSync('node_modules/jsqr/LICENSE', 'utf8') +
    '*/\n' +
    'const module = {exports: {}}, exports = module.exports;\n' +
    readFileSync(new URL(import.meta.resolve('jsqr')), 'utf8') +
    '\nexport default module.exports;\n',
];
timer['/app.js'] = [
  'text/javascript',
  'const cues = ' + JSON.stringify(cues) + ';\n' + readFileSync('dist/run/app.js', 'utf8'),
];
const revision = createHash('sha256').update(JSON.stringify(timer)).digest('hex').slice(0, 16);
timer['/sw.js'] = [
  'text/javascript',
  'const cacheName = "tempo-' +
    revision +
    '";\nconst files = ' +
    JSON.stringify(Object.keys(timer)) +
    ';\n' +
    readFileSync('src/run/sw.js', 'utf8'),
];
writeFileSync(
  'dist/run-assets.js',
  'export const assets = ' +
    JSON.stringify(timer) +
    ';\n' +
    'for(const asset of Object.values(assets)) if(asset[0]==="image/png") asset[1]=Uint8Array.from(atob(asset[1]), c=>c.charCodeAt(0));\n',
);
