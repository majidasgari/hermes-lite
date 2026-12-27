// Tiny markdown -> HTML renderer with code syntax colouring.
// Fences, headings, lists, bold/italic, inline code, links.
// Every line becomes its own block so the per-line direction rule stays simple.
(() => {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const KW = {
    py: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield None True False self',
    rust: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while Some None Ok Err',
    js: 'async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield',
    sh: 'if then else elif fi for while do done case esac in function return local export readonly echo cd rm mv cp cat grep sed awk sudo apt curl git',
    json: 'true false null',
    sql: 'select from where insert into values update set delete create table drop alter join left right inner outer on group by order limit as and or not is null in like',
    go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false',
    c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while class public private protected virtual override bool nullptr true false fn let mut impl trait use pub new delete try catch namespace template typename using',
    conf: 'true false null yes no on off',
    rb: 'def end class module if elsif else unless while do return require include extend true false nil self attr_accessor',
  };
  KW.all = [KW.py, KW.rust, KW.js, KW.go, KW.c].join(' ');

  const FAMILY = {
    python: 'py', py: 'py', rust: 'rust', rs: 'rust', javascript: 'js', js: 'js', jsx: 'js', ts: 'js',
    tsx: 'js', typescript: 'js', mjs: 'js', cjs: 'js', java: 'c', kotlin: 'c', kt: 'c', c: 'c', cpp: 'c',
    cc: 'c', 'c++': 'c', h: 'c', hpp: 'c', cs: 'c', go: 'go', swift: 'c', dart: 'c',
    ruby: 'rb', rb: 'rb',
    json: 'json', jsonc: 'json', bash: 'sh', sh: 'sh', zsh: 'sh', shell: 'sh', console: 'sh',
    sql: 'sql', css: 'css', scss: 'css', sass: 'css', less: 'css',
    html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', svelte: 'markup',
    toml: 'conf', yaml: 'conf', yml: 'conf', ini: 'conf', cfg: 'conf', conf: 'conf', env: 'conf',
    properties: 'conf', lock: 'conf', dockerfile: 'conf', makefile: 'conf', 'cmakelists.txt': 'conf',
    service: 'conf', desktop: 'conf', gitignore: 'conf', dockerignore: 'conf',
  };

  function commentRx(family) {
    if (family === 'py' || family === 'sh' || family === 'conf' || family === 'rb') return '#[^\\n]*';
    if (family === 'json') return '\\x00';
    if (family === 'sql') return '--[^\\n]*';
    if (family === 'markup') return '<!--[\\s\\S]*?-->';
    if (family === 'css' || family === 'rust' || family === 'js' || family === 'go' || family === 'c')
      return '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
    return '#[^\\n]*|\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
  }

  function highlightMarkup(code) {
    const rx = /(<!--[\s\S]*?-->)|(<\/?)([A-Za-z][\w:.-]*)|([A-Za-z_:@][\w:.-]*)(\s*=)(\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s>]+)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = rx.exec(code))) {
      if (m[0] === '') {
        rx.lastIndex++;
        continue;
      }
      if (m.index > last) out += esc(code.slice(last, m.index));
      if (m[1] !== undefined) out += '<span class="t-c">' + esc(m[1]) + '</span>';
      else if (m[2] !== undefined) out += esc(m[2]) + '<span class="t-k">' + esc(m[3]) + '</span>';
      else if (m[4] !== undefined)
        out += '<span class="t-f">' + esc(m[4]) + '</span>' + esc(m[5] + m[6]) + '<span class="t-s">' + esc(m[7]) + '</span>';
      else if (m[8] !== undefined) out += '<span class="t-s">' + esc(m[8]) + '</span>';
      last = rx.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  function highlightCss(code) {
    const rx = /(\/\*[\s\S]*?\*\/)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(@[A-Za-z-]+)|([A-Za-z-]+)(?=\s*:)|(#[0-9a-fA-F]{3,8}|\b\d+(?:\.\d+)?(?:px|em|rem|%|s|ms|vh|vw|fr|deg)?\b)/g;
    let out = '';
    let last = 0;
    let m;
    while ((m = rx.exec(code))) {
      if (m[0] === '') {
        rx.lastIndex++;
        continue;
      }
      if (m.index > last) out += esc(code.slice(last, m.index));
      if (m[1] !== undefined) out += '<span class="t-c">' + esc(m[1]) + '</span>';
      else if (m[2] !== undefined) out += '<span class="t-s">' + esc(m[2]) + '</span>';
      else if (m[3] !== undefined) out += '<span class="t-k">' + esc(m[3]) + '</span>';
      else if (m[4] !== undefined) out += '<span class="t-f">' + esc(m[4]) + '</span>';
      else if (m[5] !== undefined) out += '<span class="t-n">' + esc(m[5]) + '</span>';
      last = rx.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  // Colour a code string into HTML spans. `family` may be null/undefined (inline or unknown language).
  function highlight(code, family) {
    if (family === 'markup') return highlightMarkup(code);
    if (family === 'css') return highlightCss(code);
    const fam = family || 'all';
    const kw = new Set((KW[fam] || KW.all).split(' ').filter(Boolean));
    const rx = new RegExp(
      '(' + commentRx(fam === 'all' ? 'unknown' : fam) + ')' +
      '|("(?:[^"\\\\\\n]|\\\\.)*"|\'(?:[^\'\\\\\\n]|\\\\.)*\'|`(?:[^`\\\\]|\\\\.)*`)' +
      '|\\b(\\d[\\d_]*(?:\\.\\d+)?)\\b' +
      '|([A-Za-z_$][A-Za-z0-9_$]*)',
      'g'
    );
    let out = '';
    let last = 0;
    let m;
    while ((m = rx.exec(code))) {
      if (!m[0]) { rx.lastIndex++; continue; }
      if (m.index > last) out += esc(code.slice(last, m.index));
      const tok = m[0];
      if (m[1] !== undefined) out += '<span class="t-c">' + esc(tok) + '</span>';
      else if (m[2] !== undefined) out += '<span class="t-s">' + esc(tok) + '</span>';
      else if (m[3] !== undefined) out += '<span class="t-n">' + esc(tok) + '</span>';
      else if (kw.has(tok)) out += '<span class="t-k">' + esc(tok) + '</span>';
      else if (code[rx.lastIndex] === '(') out += '<span class="t-f">' + esc(tok) + '</span>';
      else out += esc(tok);
      last = rx.lastIndex;
    }
    out += esc(code.slice(last));
    return out;
  }

  const codeBlock = (code, family) =>
    '<div class="md-code"><button class="code-copy" type="button" aria-label="Copy">' +
    '<svg width="14" height="14" viewBox="0 0 16 16"><rect x="5" y="5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/>' +
    '<path d="M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>' +
    '</button><pre dir="ltr"><code dir="ltr">' + highlight(code, family) + '</code></pre></div>';

  window.highlightCode = highlight;
  // Extension -> highlighter family (for the preview pane's file browser).
  window.codeFamily = (ext) => FAMILY[String(ext || '').toLowerCase()] || null;

  function inline(raw) {
    return raw
      .split(/(`[^`]+`)/g)
      .map((part) => {
        if (part.length > 1 && part[0] === '`' && part[part.length - 1] === '`') {
          return '<code class="ic" dir="ltr">' + highlight(part.slice(1, -1), null) + '</code>';
        }
        return esc(part)
          .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
          .replace(/(^|[^*\w])\*([^*\n]+)\*/g, '$1<em>$2</em>')
          .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => {
            const a = alt.replace(/"/g, '&quot;');
            if (/^(https?:\/\/|data:image\/)/i.test(src)) return `<img class="md-img" src="${src}" alt="${a}">`;
            return `<img class="md-img" data-local="${src.replace(/^file:\/\//, '')}" alt="${a}">`;
          })
          .replace(/\[([^\]]+)\]\(((?:https?|file):\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
      })
      .join('');
  }

  window.renderMarkdown = (src) => {
    const out = [];
    let inCode = false;
    let code = [];
    let family = null;
    let inList = false;
    const closeList = () => {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
    };

    const lines = String(src)
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => {
        // Hermes media delivery: a standalone MEDIA:/abs/path.png line is an image.
        const m = line.trim().match(/^MEDIA:(\S+\.(?:png|jpe?g|gif|webp|bmp|svg))\s*$/i);
        return m ? '![](' + m[1] + ')' : line;
      });
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const fence = raw.match(/^\s*```(\S*)/);
      if (fence) {
        if (inCode) {
          out.push(codeBlock(code.join('\n'), family));
          inCode = false;
          code = [];
          family = null;
        } else {
          closeList();
          inCode = true;
          code = [];
          family = FAMILY[(fence[1] || '').toLowerCase()] || null;
        }
        continue;
      }
      if (inCode) {
        code.push(raw);
        continue;
      }
      // Hermes output file: a standalone MEDIA:<path> delivery line becomes a clickable file chip
      // (images already turned into an inline image above).
      const media = raw.trim().match(/^MEDIA:\s*(.+?)\s*$/);
      if (media) {
        const mp = media[1].replace(/^([`"'])([\s\S]*)\1$/, '$2');
        closeList();
        out.push(
          '<div class="md-file" role="button" tabindex="0" data-media="' +
            esc(mp).replace(/"/g, '&quot;') +
            '"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 1.8h5l3.2 3.2v9.2H4z"/><path d="M9 1.8V5h3.2"/></svg><span class="md-file-name" dir="auto">' +
            esc(mp.split('/').pop() || mp) +
            '</span></div>'
        );
        continue;
      }
      // GFM pipe table: header row followed by a |---| separator; cells get their own dir.
      if (raw.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
        closeList();
        const cells = (row) =>
          row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        out.push('<table><thead><tr>' + cells(raw).map((c) => '<th>' + inline(c) + '</th>').join('') + '</tr></thead><tbody>');
        i++;
        while (i + 1 < lines.length && lines[i + 1].trim() && lines[i + 1].includes('|')) {
          i++;
          out.push('<tr>' + cells(lines[i]).map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>');
        }
        out.push('</tbody></table>');
        continue;
      }
      const h = raw.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        closeList();
        out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
        continue;
      }
      const li = raw.match(/^\s*[-*]\s+(.*)$/);
      if (li) {
        if (!inList) {
          out.push('<ul>');
          inList = true;
        }
        out.push('<li>' + inline(li[1]) + '</li>');
        continue;
      }
      closeList();
      if (!raw.trim()) continue;
      out.push('<p>' + inline(raw) + '</p>');
    }
    closeList();
    if (inCode) out.push(codeBlock(code.join('\n'), family));
    return out.join('\n');
  };
})();
