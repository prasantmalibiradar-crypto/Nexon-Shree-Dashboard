// Translation layer for the separate-language pages (kn/index.html, kn/watch.html).
// The app itself always renders English. This module watches the page and swaps each
// piece of text for its translation, so app logic, stored data and the English page are
// untouched. Lookup order for one text:
//   1. exact template: numbers become "#" ("12.4 V" -> "# V"), then filled back in order.
//      A translation may use {1}, {2}… to put numbers in a different order.
//   2. sentence by sentence, for longer text built from known sentences.
//   3. known multi-word phrases, month and day names, AM/PM inside the text.
// Names (Shree's Board, Nexon, Tata, Nexy, Car Scanner, Google Maps, PID codes…) are
// never translated: they are not in the dictionary and are masked in step 3.

const NUM = /\d+(?:[.,]\d+)*/g;
const SPACE = /\s+/g;
const PROTECT = ["Shree's Board", 'Car Scanner', 'Google Maps', 'Google Analytics', 'Google', 'Firebase', 'Realtime Database', 'IOS-Vlink', 'Android-Vlink', 'Vgate iCar Pro', 'Web Bluetooth', 'Bluetooth', 'Chrome', 'Android', 'Motorola', 'Anthropic', 'Claude', 'Nexon', 'Tata', 'Nexy', 'Revotorq', 'OpenStreetMap', 'Leaflet', 'github.io'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function template(s) {
  const nums = [];
  const t = s.replace(NUM, (m) => { nums.push(m); return '#'; });
  return { t, nums };
}

export function fill(tr, nums) {
  let i = 0;
  return tr.replace(/\{(\d+)\}|#/g, (m, k) => (k ? nums[k - 1] ?? '' : nums[i++] ?? ''));
}

export function makeTranslator(pairs, words = {}) {
  const map = new Map();
  for (const [en, tr] of pairs) if (en && tr) map.set(en.replace(SPACE, ' ').trim(), tr);
  // Phrases for step 3: several words, no numbers. Single words only come from `words`
  // (months, days), because a lone English word inside a sentence is often a name or unit.
  const phr = new Map();
  for (const [en, tr] of map) if (!en.includes('#') && !/[{}]/.test(tr) && /\s/.test(en) && en.length >= 6) phr.set(en, tr);
  for (const [en, tr] of Object.entries(words)) phr.set(en, tr);
  const keys = [...phr.keys()].sort((a, b) => b.length - a.length);
  const phraseRe = keys.length ? new RegExp(`(?<![A-Za-z])(${keys.map(esc).join('|')})(?![A-Za-z])`, 'g') : null;
  const protRe = new RegExp(`(${PROTECT.map(esc).join('|')})`, 'g');
  const cache = new Map();

  const exact = (s) => {
    const { t, nums } = template(s);
    let tr = map.get(t);
    if (tr == null && /:$/.test(t)) { const b = map.get(t.slice(0, -1)); if (b != null) tr = b + ':'; }
    return tr == null ? null : fill(tr, nums);
  };

  const phrases = (s) => {
    if (!phraseRe) return s;
    const kept = [];
    const masked = s.replace(protRe, (m) => { kept.push(m); return `\u0001${kept.length - 1}\u0001`; });
    const out = masked.replace(phraseRe, (m) => phr.get(m) ?? m);
    return out.replace(/\u0001(\d+)\u0001/g, (m, i) => kept[i]);
  };

  function core(s) {
    const hit = exact(s);
    if (hit != null) return phrases(hit);
    // Step 2: split after sentence ends and colons, translate the parts that are known.
    const parts = s.split(/(?<=[.!?:])\s+/);
    if (parts.length > 1) {
      const out = parts.map((p) => phrases(exact(p) ?? p));
      return out.join(' ');
    }
    return phrases(s);
  }

  return function translate(text) {
    if (!text || !/[A-Za-z]{2}/.test(text)) return null;
    if (cache.has(text)) return cache.get(text);
    const lead = text.match(/^\s*/)[0];
    const trail = text.match(/\s*$/)[0];
    const s = text.replace(SPACE, ' ').trim();
    const out = core(s);
    const res = out === s ? null : lead + out + trail;
    if (cache.size > 5000) cache.clear();
    cache.set(text, res);
    return res;
  };
}

const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT']);

// Translates the page now and keeps translating whatever the app renders later.
export function translatePage(translate, root = document.body) {
  const skip = (el) => !el || SKIP.has(el.nodeName) || !!el.closest?.('[data-noi18n],pre,code,textarea');
  const doText = (n) => {
    if (skip(n.parentElement)) return;
    const t = translate(n.nodeValue);
    if (t != null && t !== n.nodeValue) n.nodeValue = t;
  };
  const doAttrs = (el) => {
    if (skip(el)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (!v) continue;
      const t = translate(v);
      if (t != null && t !== v) el.setAttribute(a, t);
    }
  };
  const walk = (node) => {
    if (node.nodeType === 3) return doText(node);
    if (node.nodeType !== 1 || skip(node)) return;
    doAttrs(node);
    const w = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? doText(n) : doAttrs(n);
  };
  walk(root);
  const t = translate(document.title);
  if (t) document.title = t;
  const mo = new MutationObserver((recs) => {
    for (const r of recs) {
      if (r.type === 'characterData') doText(r.target);
      else if (r.type === 'attributes') doAttrs(r.target);
      else r.addedNodes.forEach(walk);
    }
  });
  mo.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  return mo;
}
