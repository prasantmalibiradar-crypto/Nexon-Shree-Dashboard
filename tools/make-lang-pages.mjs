// Makes the Kannada pages (kn/index.html, kn/watch.html) from the English ones, so the
// two versions never drift apart. Run after changing index.html or watch.html:
//   node tools/make-lang-pages.mjs
// tests/i18n.test.mjs fails if the committed kn/ pages are out of date.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const FONT = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Kannada:wght@400;700&display=swap">';

export function toKannada(html) {
  let out = html
    .replace('<html lang="en">', '<html lang="kn">')
    .replace(/(href|src)="(?!https?:|#|\.\.\/)([^"]+)"/g, '$1="../$2"')
    .replace('<link rel="manifest" href="../manifest.webmanifest">', '<link rel="manifest" href="manifest.webmanifest">')
    .replace(/(<link rel="stylesheet" href="\.\.\/css\/app\.css">)/, `${FONT}\n$1`)
    .replace(/<script type="module" src="\.\.\/js\/(app|watch)\.js"><\/script>/, '<script type="module" src="../js/kn.js"></script>\n$&');
  // Language switch: the English page links to kn/, the Kannada page links back.
  out = out.replace('<a class="pill lang" id="langlink" href="../kn/" lang="kn" data-noi18n>ಕನ್ನಡ</a>', '<a class="pill lang" id="langlink" href="../" lang="en" data-noi18n>English</a>');
  return out;
}

export function pages() {
  return ['index.html', 'watch.html'].map((f) => [`kn/${f}`, toKannada(readFileSync(root + f, 'utf8'))]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(root + 'kn', { recursive: true });
  for (const [f, html] of pages()) { writeFileSync(root + f, html); console.log('wrote', f); }
}
