// Self-check for the session colour classifier: `node tests/color.js`
const fs = require('fs');
const path = require('path');
const assert = require('assert');

global.window = {};
eval(fs.readFileSync(path.join(__dirname, '..', 'ui', 'session-color.js'), 'utf8'));

const sc = window.sessionColor;
const hue = (c) => c && c.match(/hsl\((\d+)/)[1];
assert.strictEqual(hue(sc('🚀 deploy server')), '30', 'emoji -> row 1');
assert.strictEqual(hue(sc('🐍 fix the bug')), '210', 'emoji -> row 7');
assert.strictEqual(hue(sc('مالی قرارداد تعرفه')), '120', 'Persian topic word -> row 4');
assert.strictEqual(hue(sc('✍️ draft the article')), '270', 'emoji -> row 9');
assert.strictEqual(hue(sc('📊 sales query')), '240', 'emoji -> row 8');
assert.strictEqual(hue(sc('zzz')), hue(sc('zzz')), 'fallback colour is stable');
assert.strictEqual(sc('New chat'), null, 'untitled chat has no colour');
// Custom topic words from Settings override the defaults for that colour.
assert.strictEqual(hue(sc('🐍 یادداشت سفر', { 7: 'سفر, سفرنامه' })), '210', 'custom word on row 7');
assert.strictEqual(hue(sc('یادداشت سفر', { 7: 'سفر' })), '210', 'custom word only, emoji gone');
assert.strictEqual(hue(sc('سفرنامه', { 7: 'سفر' })), '210', 'custom word matches');
console.log('color ok');
