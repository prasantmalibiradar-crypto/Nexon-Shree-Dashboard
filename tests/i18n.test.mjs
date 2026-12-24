import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { template, fill, makeTranslator } from '../js/i18n.js';
import { KN, KN_WORDS } from '../js/i18n-kn.js';
import { pages } from '../tools/make-lang-pages.mjs';
import { answer, topicsFor } from '../js/assistant.js';

assert.deepEqual(template('12.4 V at 1,935 rpm'), { t: '# V at # rpm', nums: ['12.4', '1,935'] });
assert.equal(fill('{2} rpm ಮೇಲೆ {1} ನಿಮಿಷ', ['3', '3000']), '3000 rpm ಮೇಲೆ 3 ನಿಮಿಷ');
assert.equal(fill('# km/L · ₹#', ['14.2', '7']), '14.2 km/L · ₹7');

// Every dictionary entry keeps the same number of numbers as its English key.
for (const [en, tr] of KN) {
  const want = (en.match(/#/g) || []).length;
  const seq = (tr.match(/#/g) || []).length; const idx = new Set(tr.match(/\{\d\}/g) || []).size;
  assert.ok(seq + idx === want || (want > 0 && seq + idx === 0 && false), `numbers kept: ${en}`);
  assert.ok(!/^\s|\s$/.test(tr), `no stray spaces: ${en}`);
}

const t = makeTranslator(KN, KN_WORDS);
assert.equal(t('Settings'), 'ಸೆಟ್ಟಿಂಗ್‌ಗಳು');
assert.equal(t('  Fuel drank this trip\n'), '  ಈ ಪ್ರಯಾಣದಲ್ಲಿ ಕುಡಿದ ಇಂಧನ\n', 'keeps surrounding spaces');
assert.equal(t('Average about 14.2 km/L (estimated)'), 'ಸರಾಸರಿ ಸುಮಾರು 14.2 km/L (ಅಂದಾಜು)');
assert.equal(t('5 min above 80 km/h'), '80 km/h ಮೇಲೆ 5 ನಿಮಿಷ', 'numbers can change order');
assert.equal(t('Last updated 9:05:33 AM'), 'ಕೊನೆಯ ಅಪ್‌ಡೇಟ್ 9:05:33 ಪೂರ್ವಾಹ್ನ', 'AM inside a translation');
assert.equal(t('Dec 21, 2026, 9:05 PM'), 'ಡಿಸೆಂ 21, 2026, 9:05 ಅಪರಾಹ್ನ', 'dates from the browser');
assert.equal(t('Nexon'), null, 'names stay English');
assert.equal(t('P1101'), null);
assert.equal(t('14.2 V'), null, 'units and numbers stay');
assert.equal(t('ಸೆಟ್ಟಿಂಗ್‌ಗಳು'), null, 'Kannada is left alone, so the page never loops');
assert.match(t('Seen in Car Scanner. Currently under-reading (P1101).'), /Car Scanner/, 'names kept inside text');
// Unknown sentence next to a known one: the known one is still translated.
assert.match(t('Something new here. Get it checked at a Tata service centre.'), /Tata ಸರ್ವಿಸ್ ಸೆಂಟರ್‌ನಲ್ಲಿ ಪರೀಕ್ಷಿಸಿ\./);

// Committed kn/ pages match the generator (run: node tools/make-lang-pages.mjs).
const root = new URL('../', import.meta.url);
for (const [f, html] of pages()) assert.equal(readFileSync(new URL(f, root), 'utf8'), html, `${f} is up to date`);
const kn = readFileSync(new URL('kn/index.html', root), 'utf8');
assert.ok(kn.indexOf('js/kn.js') < kn.indexOf('js/app.js'), 'translation loads before the app');
assert.match(kn, /lang="kn"/); assert.match(kn, /href="\.\.\/"[^>]*>English</);

// Kannada questions in Ask reach the same rule-based topics, and the safety notes still fire.
assert.ok(topicsFor('ಬ್ಯಾಟರಿ ಚಾರ್ಜ್ ಆಗುತ್ತಿದೆಯೇ?').includes('battery'));
assert.ok(topicsFor('ನನ್ನ ಮೈಲೇಜ್ ಏಕೆ ಕಡಿಮೆ?').includes('economy'));
assert.ok(topicsFor('ಟರ್ಬೊ ಸರಿಯಾಗಿದೆಯೇ?').includes('boost'));
assert.ok(topicsFor('ನನ್ನ ಕಾರು ಸರಿಯಾಗಿದೆಯೇ?').length >= 6, 'overall question gets everything');
assert.match(answer('ದೋಷ ಕೋಡ್ ಅಳಿಸಬಹುದೇ?', []).notes.join(' '), /never clears codes/);
assert.match(answer('ಇಮೊಬಿಲೈಸರ್ ಬೈಪಾಸ್', []).notes.join(' '), /read-only/);
assert.match(answer('ಎಂಜಿನ್‌ನಿಂದ ಹೊಗೆ ಬರುತ್ತಿದೆ', []).notes.join(' '), /safety-related/);
console.log('i18n tests passed');
assert.equal(t('Battery: Charging looks normal'), 'ಬ್ಯಾಟರಿ: ಚಾರ್ಜಿಂಗ್ ಸಾಮಾನ್ಯವಾಗಿದೆ', 'label before a colon');
