// Small self-check for the markdown renderer: `node tests/check.js`
const fs = require('fs');
const path = require('path');
const assert = require('assert');

global.window = {};
eval(fs.readFileSync(path.join(__dirname, '..', 'ui', 'markdown.js'), 'utf8'));

const md = window.renderMarkdown;

const py = md('سلام\n\n```python\ndef f(x):\n    return "hi" # note\n```\n');
assert(py.includes('<span class="t-k">def</span>'), 'keyword highlighted');
assert(py.includes('<span class="t-k">return</span>'), 'second keyword highlighted');
assert(py.includes('<span class="t-s">"hi"</span>'), 'string highlighted');
assert(py.includes('<span class="t-c"># note</span>'), 'comment highlighted');
assert(py.includes('<pre dir="ltr"><code dir="ltr">'), 'code fence rendered');

const inline = md('use `fn main(a, 3)` here');
assert(inline.includes('<code class="ic" dir="ltr">'), 'inline code rendered');
assert(inline.includes('<span class="t-k">fn</span>'), 'inline keyword highlighted');
assert(inline.includes('<span class="t-n">3</span>'), 'inline number highlighted');

const misc = md('- یک آیتم\n- second\n**bold** and [link](https://example.com)');
assert(misc.includes('<ul>') && misc.includes('<li>'), 'list rendered');
assert(misc.includes('<strong>bold</strong>'), 'bold rendered');
assert(misc.includes('<a href="https://example.com">link</a>'), 'link rendered');

const html = md('```html\n<label class="set-row">\n  <span>Code font</span>\n  <select id="set-mono"></select>\n</label>\n```\n');
assert(html.includes('<span class="t-k">label</span>'), 'html tag coloured');
assert(html.includes('<span class="t-f">class</span>'), 'html attribute coloured');
assert(html.includes('<span class="t-s">"set-row"</span>'), 'html attribute value coloured');
assert(html.includes('<span class="t-f">id</span>'), 'second attribute coloured');

const css = md('```css\n.btn:hover { color: #3a3d44; margin: 4px; }\n```\n');
assert(css.includes('<span class="t-f">color</span>'), 'css property coloured');
assert(css.includes('<span class="t-n">#3a3d44</span>'), 'css hex value coloured');

// HTML must be escaped, never injected
const evil = md('<script>alert(1)</script> & "x"');
assert(!evil.includes('<script>'), 'raw html escaped');
assert(evil.includes('&lt;script&gt;'), 'escaped html kept');

console.log('ok');
