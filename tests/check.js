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
assert(py.includes('<pre><code>'), 'code fence rendered');

const inline = md('use `fn main(a, 3)` here');
assert(inline.includes('<code class="ic">'), 'inline code rendered');
assert(inline.includes('<span class="t-k">fn</span>'), 'inline keyword highlighted');
assert(inline.includes('<span class="t-n">3</span>'), 'inline number highlighted');

const misc = md('- یک آیتم\n- second\n**bold** and [link](https://example.com)');
assert(misc.includes('<ul>') && misc.includes('<li>'), 'list rendered');
assert(misc.includes('<strong>bold</strong>'), 'bold rendered');
assert(misc.includes('<a href="https://example.com">link</a>'), 'link rendered');

// HTML must be escaped, never injected
const evil = md('<script>alert(1)</script> & "x"');
assert(!evil.includes('<script>'), 'raw html escaped');
assert(evil.includes('&lt;script&gt;'), 'escaped html kept');

console.log('ok');
