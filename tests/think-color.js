// Self-check for the thinking-block colour token: `node tests/think-color.js`
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const css = fs.readFileSync(path.join(__dirname, '..', 'ui', 'app.css'), 'utf8');

const expected = {
  'body[data-theme="light"]': '#646464',
  'body[data-theme="dark"]': '#949493',
  'body[data-palette="paper"]': '#6a5f4e',
  'body[data-palette="rose"]': '#775c65',
  'body[data-palette="ocean"]': '#506774',
  'body[data-palette="midnight"]': '#7f8ca6',
  'body[data-palette="forest"]': '#7f9b85',
  'body[data-palette="nord"]': '#9aa5b8',
  'body[data-palette="amethyst"]': '#948aa8',
  'body[data-palette="sunset"]': '#7e5f52',
  'body[data-palette="solarized-light"]': '#4c6871',
  'body[data-palette="solarized-dark"]': '#9dacae',
  'body[data-palette="gruvbox-light"]': '#685e56',
  'body[data-palette="gruvbox-dark"]': '#a89984',
  'body[data-palette="catppuccin-latte"]': '#5c5f77',
  'body[data-palette="catppuccin-mocha"]': '#a6adc8',
  'body[data-palette="dracula"]': '#9ea4c7',
  'body[data-palette="tokyo-night"]': '#949ec8',
  'body[data-palette="one-dark"]': '#a2a9b5',
  'body[data-palette="everforest"]': '#beb8a1',
};

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function blockFor(selector) {
  const re = new RegExp(escapeRe(selector) + '\\s*\\{([^}]*)\\}', 'g');
  const matches = [...css.matchAll(re)];
  assert.strictEqual(matches.length, 1, `${selector} block found exactly once`);
  return matches[0][1];
}

function token(body, name) {
  const re = new RegExp('--' + escapeRe(name) + '\\s*:\\s*([^;]+);', 'g');
  const matches = [...body.matchAll(re)];
  return matches.map((m) => m[1].trim());
}

function luminance(hex) {
  let h = hex.toLowerCase().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  assert.strictEqual(h.length, 6, `valid hex colour: ${hex}`);
  const channels = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

let count = 0;
for (const [selector, expectedThink] of Object.entries(expected)) {
  const body = blockFor(selector);
  const thinks = token(body, 'think');
  assert.strictEqual(thinks.length, 1, `${selector} has exactly one --think`);
  const think = thinks[0].toLowerCase();
  assert.strictEqual(think, expectedThink, `${selector} --think value`);

  const cards = token(body, 'card');
  const texts = token(body, 'text');
  assert.strictEqual(cards.length, 1, `${selector} has --card`);
  assert.strictEqual(texts.length, 1, `${selector} has --text`);
  assert.ok(contrast(think, cards[0]) >= 4.5,
    `${selector} --think has >= 4.5 contrast on --card`);
  assert.notStrictEqual(think, texts[0].toLowerCase(),
    `${selector} --think differs from --text`);

  const mutedLine = body.match(/--muted\s*:[^;]*;/);
  assert.ok(mutedLine, `${selector} has --muted`);
  const thinkLineIdx = body.search(/--think\s*:/);
  assert.ok(body.slice(0, thinkLineIdx).lastIndexOf(mutedLine[0]) > -1, `${selector} --think follows --muted`);
  const between = body.slice(body.indexOf(mutedLine[0]) + mutedLine[0].length, thinkLineIdx);
  assert.strictEqual(between.trim(), '', `${selector} --think immediately after --muted`);
  count++;
}

assert.strictEqual(count, 20, 'all 20 palette blocks covered');

const thoughtRule = css.match(/\.thought\s*\{([^}]*)\}/);
assert.ok(thoughtRule, '.thought rule exists');
assert.ok(/color\s*:\s*var\(--think\)\s*;/.test(thoughtRule[1]), '.thought uses var(--think)');
assert.ok(!/var\(--muted\)/.test(thoughtRule[1]), '.thought does not use var(--muted)');

const lightToolRule = css.match(
  /body\[data-theme="light"\]\s+\.tool\s+\.tname\s*,\s*body\[data-theme="light"\]\s+\.tool\s+\.glyph\s*\{([^}]*)\}/
);
assert.ok(lightToolRule, 'light theme .tool .tname/.glyph rule exists');
assert.ok(/color\s*:\s*var\(--think\)\s*;/.test(lightToolRule[1]), 'light theme tool rule uses var(--think)');
assert.ok(!/#000(?:000)?\b/i.test(lightToolRule[1]), 'light theme tool rule has no #000');

console.log('think-color ok');
