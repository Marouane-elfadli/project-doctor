'use strict';
// Reads source text: strings, comments, notebook cells, script blocks, JSON errors.
// Everything here moves forward through the text once, so a hostile file cannot make it slow.

const LONG_LINE = 5000;
const JS = new Set(['js', 'cjs', 'mjs', 'jsx', 'ts', 'tsx', 'mts', 'cts']);
const PAGES = new Set(['html', 'htm', 'vue', 'svelte', 'astro']);

const blank = (text) => text.replace(/[^\n]/g, ' ');
const withoutLongLines = (text) => text.split('\n').map((line) => (line.length > LONG_LINE ? ' '.repeat(line.length) : line)).join('\n');

// lineCounter(text)(offset) gives the line number, starting at 1.
function lineCounter(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) low = middle; else high = middle - 1;
    }
    return low + 1;
  };
}

// Offset of the quote that closes a one-line string, or -1.
function closingQuote(text, from, quote) {
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === quote) return i;
    else if (c === '\n') return -1;
  }
  return -1;
}

// Can a regular expression start here, or is this / a division?
function regexCanStart(text, at) {
  return /(?:^|[=(,:[!&|?{};+*%~^-]|\b(?:return|typeof|case|in|of|do|else|void|delete|await|yield))\s*$/.test(text.slice(Math.max(0, at - 30), at));
}

// Offset just after the regular expression that starts at `at`, or -1 if it does not end on this line.
function regexEnd(text, at) {
  let inClass = false;
  for (let i = at + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '\n') return -1;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return i + 1;
  }
  return -1;
}

// Returns { code, strings }. code has the same length as text, with comments and strings
// replaced by spaces. strings holds { value, start, end, prefix, triple }.
function lex(text, lang) {
  const strings = [];
  const out = [];
  let done = 0;
  const next = lang === 'py' ? /#|"""|'''|["']/g : /\/\/|\/\*|["'`/{}]/g;
  const cut = (from, to) => {
    out.push(text.slice(done, from), blank(text.slice(from, to)));
    done = to;
    next.lastIndex = to;
  };
  const endOr = (found, extra) => (found === -1 ? text.length : found + extra);

  // A template string, from its opening quote or from the } that ends an inserted value.
  const inserted = [];
  const template = (at) => {
    for (let i = at + 1; i < text.length; i++) {
      if (text[i] === '\\') i++;
      else if (text[i] === '`') {
        if (text[at] === '`') strings.push({ value: text.slice(at + 1, i), start: at, end: i + 1, prefix: '', triple: false });
        return cut(at, i + 1);
      } else if (text[i] === '$' && text[i + 1] === '{') {
        inserted.push(0);
        return cut(at, i + 2);
      }
    }
    return cut(at, text.length);
  };

  // Once a quote or a regular expression is known not to close on this line, do not search again.
  const openUntil = {};
  const skipLine = (token, at) => { openUntil[token] = endOr(text.indexOf('\n', at), 0); };
  for (let m = next.exec(text); m; m = next.exec(text)) {
    const at = m.index;
    const token = m[0];
    if (at < openUntil[token]) continue;
    if (token === '#' || token === '//') cut(at, endOr(text.indexOf('\n', at), 0));
    else if (token === '/*') cut(at, endOr(text.indexOf('*/', at + 2), 2));
    else if (token.length === 3) {
      let end = text.indexOf(token, at + 3);
      while (end > 0 && text[end - 1] === '\\' && text[end - 2] !== '\\') end = text.indexOf(token, end + 1);
      strings.push({ value: text.slice(at + 3, end === -1 ? text.length : end), start: at, end: endOr(end, 3), prefix: '', triple: true });
      cut(at, endOr(end, 3));
    } else if (token === '"' || token === "'") {
      const end = closingQuote(text, at + 1, token);
      if (end === -1) { skipLine(token, at); continue; } // an apostrophe, not a string
      const prefix = lang === 'py' ? /(?<!\w)[rbuf]{0,2}$/i.exec(text.slice(Math.max(0, at - 3), at))?.[0] || '' : '';
      strings.push({ value: text.slice(at + 1, end), start: at - prefix.length, end: end + 1, prefix: prefix.toLowerCase(), triple: false });
      cut(at - prefix.length, end + 1);
    } else if (token === '`') template(at);
    else if (token === '/') {
      if (!regexCanStart(text, at)) continue;
      const end = regexEnd(text, at);
      if (end === -1) skipLine(token, at); else cut(at, end);
    } else if (inserted.length) {
      const top = inserted.length - 1;
      if (token === '{') inserted[top]++;
      else if (inserted[top] > 0) inserted[top]--;
      else { inserted.pop(); template(at); }
    }
  }
  out.push(text.slice(done));
  return { code: out.join(''), strings };
}

function unit(text, lang, cell) {
  let lexed;
  let counter;
  const read = () => (lexed ||= lex(text, lang));
  return {
    text, lang, cell,
    get code() { return read().code; },
    get strings() { return read().strings; },
    line(offset) { return (counter ||= lineCounter(text))(offset); },
  };
}

// Splits a page into its script blocks and the rest, both at the same offsets. What is typed in a text box is neither.
function splitPage(text) {
  const lower = text.toLowerCase();
  const open = /<script\b([^>]{0,500})>|<textarea\b[^>]{0,500}(?<!\/)>|<!--/g;
  let anyBoxEnd = true;
  let scripts = '';
  let page = '';
  for (let m = open.exec(lower); m; m = open.exec(lower)) {
    const start = m.index + m[0].length;
    const isBox = m[0].startsWith('<textarea');
    if (isBox && !anyBoxEnd) continue;
    const close = lower.indexOf(m[0] === '<!--' ? '-->' : isBox ? '</textarea' : '</script', start);
    if (isBox && close === -1) { anyBoxEnd = false; continue; }
    const end = close === -1 ? text.length : close;
    page += text.slice(page.length, start) + blank(text.slice(start, end));
    open.lastIndex = end;
    if (!m[0].startsWith('<script')) continue;
    const isCode = !/\btype\s*=/.test(m[1]) || /type\s*=\s*["']?(?:module|text\/javascript|text\/babel|application\/javascript)/.test(m[1]);
    scripts += blank(text.slice(scripts.length, start)) + (isCode ? text.slice(start, end) : blank(text.slice(start, end)));
  }
  return { scripts: scripts + blank(text.slice(scripts.length)), page: page + text.slice(page.length) };
}
const pageOnly = (text) => splitPage(text).page;

const isText = (value) => typeof value === 'string';
const joined = (source) => (Array.isArray(source) ? source.filter(isText).join('') : isText(source) ? source : '');

// The packages of "!pip install a b>=2" and "%conda install -c channel a", without the options, the
// addresses and what the shell does next.
const OPTION_WITH_VALUE = /^(?:-[cefirtn]|--(?:channel|constraint|editable|extra-index-url|file|find-links|index-url|name|prefix|python-version|requirement|target|trusted-host))$/;
const INSTALLERS = new Set(['pip', 'setuptools', 'wheel', 'python']);
function installedBy(line) {
  const command = /^\s*[!%].{0,80}?\b(?:pip3?|conda|mamba)\s+install\s+(.{1,500})/.exec(line);
  if (!command) return [];
  const words = command[1].split(/&&|[;|]|\s#|\s\d?>/)[0].split(/\s+/).map((word) => word.replace(/^["']|["']$/g, ''));
  return words.filter((word, i) => /^[A-Za-z0-9]/.test(word) && !/:\/\/|\.(?:txt|ya?ml|whl)$/.test(word) && !OPTION_WITH_VALUE.test(words[i - 1]))
    .map((word) => /^[\w.-]+/.exec(word)[0]).filter((name) => !INSTALLERS.has(name));
}

function readNotebook(text) {
  const result = { units: [], texts: [], errors: [], installed: [], isNotebook: true, isBroken: false };
  let book;
  try { book = JSON.parse(text); } catch { return { ...result, isBroken: true }; }
  const cells = book?.cells || book?.worksheets?.[0]?.cells;
  if (!Array.isArray(cells)) return result;
  const language = [book.metadata?.language_info?.name, book.metadata?.kernelspec?.language, 'python'].find((name) => name && isText(name));
  cells.forEach((cell, index) => {
    const number = index + 1;
    const source = joined(cell?.source ?? cell?.input);
    result.texts.push({ text: source, cell: number });
    for (const output of Array.isArray(cell?.outputs) ? cell.outputs : []) {
      if (output?.output_type === 'error') {
        const trace = joined(output.traceback).replace(/\u001b\[[\d;]*m/g, '');
        result.errors.push({ cell: number, name: isText(output.ename) ? output.ename : 'Error', line: Number(/-> (\d{1,6})/.exec(trace)?.[1]) || null });
      }
      const shown = [output?.text, output?.evalue, output?.data?.['text/plain'], output?.data?.['text/html']].map(joined).filter(Boolean);
      if (shown.length) result.texts.push({ text: shown.join('\n'), cell: number, output: true });
    }
    if (cell?.cell_type !== 'code' || !/^i?python/i.test(language)) return;
    if (/^\s*%%(?!time|capture|prun)/.test(source)) return;
    const lines = source.split('\n');
    for (const line of lines) result.installed.push(...installedBy(line));
    result.units.push(unit(withoutLongLines(lines.map((line) => (/^\s*[!%]/.test(line) ? ' '.repeat(line.length) : line)).join('\n')), 'py', number));
  });
  return result;
}

// units: code to analyse. texts: everything a person can read in the file (used for secrets).
function unitsOf(file, text) {
  if (file.ext === 'ipynb') return readNotebook(text);
  const lang = file.ext === 'py' ? 'py' : JS.has(file.ext) || PAGES.has(file.ext) ? 'js' : null;
  const code = PAGES.has(file.ext) ? splitPage(text).scripts : text;
  return { units: lang ? [unit(withoutLongLines(code), lang)] : [], texts: [{ text }], errors: [], installed: [], isNotebook: false };
}

// Offset of the first thing that is not valid JSON.
function jsonErrorAt(text) {
  const token = /\s*(?:([{}[\],:])|("[^"\\\u0000-\u001f]*(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})[^"\\\u0000-\u001f]*)*")|(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)(?![\w.]))/y;
  const space = /\s*/y;
  const open = [];
  let want = 'value';
  for (;;) {
    space.lastIndex = token.lastIndex;
    space.exec(text);
    const at = space.lastIndex;
    const from = token.lastIndex;
    const m = token.exec(text);
    if (!m || token.lastIndex === from) return at;
    const [, mark, string] = m;
    const inObject = open.at(-1) === '{';
    if (mark === '}' || mark === ']') {
      const fits = mark === '}' ? inObject && (want === 'keyOrEnd' || want === 'comma') : open.at(-1) === '[' && (want === 'valueOrEnd' || want === 'comma');
      if (!fits) return at;
      open.pop();
      want = 'comma';
    } else if (mark === ',') {
      if (want !== 'comma' || !open.length) return at;
      want = inObject ? 'key' : 'value';
    } else if (mark === ':') {
      if (want !== 'colon') return at;
      want = 'value';
    } else if (want === 'key' || want === 'keyOrEnd') {
      if (!string) return at;
      want = 'colon';
    } else if (want !== 'value' && want !== 'valueOrEnd') return at;
    else if (mark) {
      open.push(mark);
      want = mark === '{' ? 'keyOrEnd' : 'valueOrEnd';
    } else want = 'comma';
  }
}

const parses = (text) => { try { JSON.parse(text); return true; } catch { return false; } };

// Comments, trailing commas, NaN, or one JSON value per line: other tools do read these.
function isRelaxedJson(text) {
  const lines = text.split('\n').filter((line) => line.trim());
  if (lines.length > 1 && lines.slice(0, 20).every(parses)) return true;
  const { code, strings } = lex(text, 'js');
  const chars = code.replace(/-?\b(?:NaN|Infinity)\b/g, (word) => '0'.padEnd(word.length)).split('');
  const commas = [];
  for (let i = code.indexOf(','); i !== -1; i = code.indexOf(',', i + 1)) commas.push(i);
  for (const { start, end } of strings) for (let i = start; i < end; i++) chars[i] = text[i];
  for (const comma of commas) {
    let i = comma + 1;
    while (/\s/.test(chars[i] || '')) i++;
    if (chars[i] === '}' || chars[i] === ']') chars[comma] = ' ';
  }
  return parses(chars.join(''));
}

// null when the JSON is valid, else { line, tolerable }.
function jsonProblem(text) {
  if (parses(text)) return null;
  const at = Math.min(jsonErrorAt(text), Math.max(0, text.length));
  return { line: lineCounter(text)(at), tolerable: text.trim() !== '' && isRelaxedJson(text) };
}

// Is this Python line inside a try, an except, or a check of the version or the system?
function isOptional(lines, at) {
  const indent = (line) => line.length - line.trimStart().length;
  const guards = (line) => /^\s*(?:try|except)\b/.test(line) || (/^\s*(?:el)?if\b/.test(line) && /\b(?:TYPE_CHECKING|version_info|platform|os\.name)\b/.test(line));
  if (guards(lines[at])) return true;
  let depth = indent(lines[at]);
  for (let i = at - 1; i >= Math.max(0, at - 200) && depth > 0; i--) {
    if (!lines[i].trim() || indent(lines[i]) >= depth) continue;
    if (guards(lines[i])) return true;
    depth = indent(lines[i]);
  }
  return false;
}

module.exports = { lex, lineCounter, jsonProblem, unitsOf, pageOnly, isOptional, JS, PAGES, LONG_LINE };
