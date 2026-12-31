'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { lex, lineCounter, jsonProblem, unitsOf, isOptional } = require('../skills/project-doctor/scripts/lib/source.cjs');
const { notebook } = require('./helpers.cjs');

const values = (text, lang) => lex(text, lang).strings.map((s) => s.value);

test('JavaScript: strings are listed, comments are blanked, offsets do not move', () => {
  const text = 'const a = "one"; // "no"\n/* \'no\' */ const b = `two`; const r = /"/g; const c = \'three\';';
  const { code } = lex(text, 'js');
  assert.deepEqual(values(text, 'js'), ['one', 'two', 'three']);
  assert.equal(code.length, text.length);
  assert.equal(code.split('\n').length, 2);
  assert.ok(!/no|one|two/.test(code));
});

test('JavaScript: an apostrophe in page text does not hide the next line', () => {
  assert.deepEqual(values("<p>Don't</p>\nimport x from './x'", 'js'), ['./x']);
});

test('JavaScript: code inside a template is still read', () => {
  assert.deepEqual(values('const a = `x ${f("in")} y ${`deep`}`; g("after")', 'js'), ['in', 'deep', 'after']);
});

test('Python: comments and docstrings are separated from real strings', () => {
  const text = '"""doc \'x\' """\n# "no"\na = r"one"\nb = \'two\' # no\nc = f"three"';
  const { strings, code } = lex(text, 'py');
  assert.deepEqual(strings.filter((s) => !s.triple).map((s) => s.value), ['one', 'two', 'three']);
  assert.equal(strings.at(-1).prefix, 'f');
  assert.equal(code.length, text.length);
  assert.ok(!code.includes('no'));
});

test('lineCounter gives the line of an offset', () => {
  const line = lineCounter('a\nbb\nccc');
  assert.deepEqual([0, 1, 2, 5, 7].map(line), [1, 1, 2, 3, 3]);
});

test('jsonProblem gives the line where the JSON breaks', () => {
  assert.equal(jsonProblem('{\n "a": 1,\n "b": [1, 2]\n}'), null);
  assert.equal(jsonProblem('{\n "a": 1,\n "b": oops\n}').line, 3);
  assert.equal(jsonProblem('{\n "a": 1\n "b": 2\n}').line, 3);
  assert.equal(jsonProblem('{\n "a": 1,\n}').line, 3);
  assert.equal(jsonProblem('{\n "a": [1, 2\n').line, 3);
  assert.equal(jsonProblem('').line, 1);
});

test('jsonProblem tells comments and trailing commas from broken files', () => {
  assert.equal(jsonProblem('{\n // why\n "a": 1, /* b */\n}').tolerable, true);
  assert.equal(jsonProblem('{"a":1}\n{"a":2}\n').tolerable, true);
  assert.equal(jsonProblem('{"a": NaN, "b": -Infinity}').tolerable, true);
  assert.equal(jsonProblem('{"a": "// text" oops}').tolerable, false);
});

test('a notebook becomes one unit per code cell, with its number', () => {
  const text = notebook([
    { cell_type: 'markdown', source: ['# Title'] },
    { source: ['%matplotlib inline\n', '!pip install shap==1 "lime>=0.2"\n', 'import shap'] },
    { source: ['%%bash\n', 'ls'] },
  ]);
  const { units, installed } = unitsOf({ ext: 'ipynb' }, text);
  assert.deepEqual(units.map((u) => [u.cell, u.lang]), [[2, 'py']]);
  assert.match(units[0].text, /^ +\n +\nimport shap$/);
  assert.deepEqual(installed, ['shap', 'lime']);
  const other = notebook([{ source: '!pip install -r requirements.txt && pip install a\n!python -m pip install -i https://a.b/simple b c>=2 #d\n!conda install -c conda-forge e -y | tail -1' }]);
  assert.deepEqual(unitsOf({ ext: 'ipynb' }, other).installed, ['b', 'c', 'e']);
});

test('only the script part of a page is read as code', () => {
  const text = "<p>import no from './no'</p>\n<script type=\"module\">\nimport a from './a.js'\n</script>\n<script type=\"text/template\">import b from './b'</script>";
  const { units } = unitsOf({ ext: 'html' }, text);
  assert.deepEqual(units[0].strings.map((s) => s.value), ['./a.js']);
  assert.equal(units[0].line(units[0].strings[0].start), 3);
});

test('a text box holds no code, but it does not hide the script after it', () => {
  const read = (text) => unitsOf({ ext: 'vue' }, text).units[0].strings.map((s) => s.value);
  const script = '<script>import a from "./a.js"</script>';
  for (const box of ['<textarea v-model="x" />', '<textarea>', '<textarea></textarea>']) assert.deepEqual(read(`${box}${script}`), ['./a.js'], box);
  assert.deepEqual(read(`<textarea v-model="x" />${script}<textarea></textarea>`), ['./a.js']);
  assert.deepEqual(read(`<textarea>${script}</textarea>`), []);
});

test('isOptional sees a try or a version check around a line', () => {
  const lines = ['try:', '    import a', 'except ImportError:', '    a = None', 'import b'];
  assert.equal(isOptional(lines, 1), true);
  assert.equal(isOptional(lines, 4), false);
  assert.equal(isOptional(['try: import a', 'except ImportError: pass'], 0), true);
  assert.equal(isOptional(['if TYPE_CHECKING:', '    import a'], 1), true);
  assert.equal(isOptional(['if ready:', '    import a'], 1), false);
});

test('stays fast on hostile code', () => {
  const started = Date.now();
  for (const piece of ['=/[', "'\\", '`${', '/*', '"""', '{', '(/', "'a"]) {
    const text = piece.repeat(Math.floor(400000 / piece.length));
    lex(text, 'js');
    lex(text, 'py');
    jsonProblem(text);
  }
  assert.ok(Date.now() - started < 4000, `took ${Date.now() - started} ms`);
});
