'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { diagnose } = require('../skills/project-doctor/scripts/lib/diagnose.cjs');
const { scoreOf } = require('../skills/project-doctor/scripts/lib/score.cjs');
const { FAKE, core, project } = require('./helpers.cjs');

const finding = (category, severity) => ({ category, severity });
const total = (findings, applicable = {}) => scoreOf(findings, applicable);

test('the score takes 20, 8 and 3 points, once per kind of problem', () => {
  assert.deepEqual([total([]).score, total([]).grade, total([]).verdict], [100, 'A', 'Healthy']);
  assert.equal(total([finding('runs', 'important'), finding('docs', 'minor')]).score, 89);
});

test('a category never loses more than its weight', () => {
  const result = total(Array.from({ length: 5 }, () => finding('docs', 'important')));
  assert.equal(result.score, 90);
  assert.equal(result.categories.find((c) => c.id === 'docs').lost, 10);
});

test('a critical problem caps the score', () => {
  assert.equal(total([finding('secrets', 'critical')]).score, 40);
  assert.equal(total([finding('runs', 'critical')]).score, 60);
});

test('grades follow the score', () => {
  const grade = (n) => total(Array.from({ length: n }, (_, i) => finding(['runs', 'secrets', 'dependencies', 'tests', 'docs', 'tidy'][i % 6], 'important'))).grade;
  assert.deepEqual([1, 2, 4, 6, 12].map(grade), ['A', 'B', 'C', 'D', 'E']);
});

test('a category that does not apply loses nothing', () => {
  const result = total([], { tests: false });
  assert.equal(result.categories.find((c) => c.id === 'tests').applicable, false);
  assert.equal(result.score, 100);
});

test('the result has the promised shape', () => {
  const result = diagnose(project({ 'a.py': 'import cv2' }, { name: 'coffee' }));
  assert.deepEqual(Object.keys(result), ['tool', 'version', 'date', 'project', 'score', 'grade', 'verdict', 'categories', 'findings', 'healthy', 'notes', 'hidden']);
  assert.deepEqual(result.project, { name: 'coffee', mode: 'folder', stack: ['Python'], files: 1, truncated: false });
  assert.deepEqual(Object.keys(result.findings[0]), ['id', 'category', 'severity', 'confidence', 'title', 'why', 'fix', 'total', 'places']);
  assert.equal(result.categories.reduce((sum, c) => sum + c.weight, 0), 100);
});

test('an empty folder has no result', () => {
  assert.equal(diagnose(project({})), null);
});

test('the most serious problems come first', () => {
  const result = diagnose(project({ 'a.py': `import cv2\nK = "${FAKE.github}"`, 'b - Copy.py': '' }));
  const order = { critical: 0, important: 1, minor: 2 };
  const levels = result.findings.map((f) => order[f.severity]);
  assert.deepEqual(levels, [...levels].sort());
});

test('.projectdoctorignore hides results, counts them, and does not invent good news', () => {
  const files = { 'a.py': `K = "${FAKE.github}"\nimport cv2`, 'old/b.py': `K = "${FAKE.github}"`, 'README.md': 'x' };
  const open = diagnose(project(files));
  assert.equal(open.hidden, 0);
  const some = diagnose(project({ ...files, '.projectdoctorignore': '# mine\nold/\nthin-readme\nsecret-in-code a.py\n' }));
  assert.equal(some.findings.some((f) => f.id === 'secret-in-code' || f.id === 'thin-readme'), false);
  assert.equal(some.hidden, 3);
  assert.ok(!some.healthy.some((line) => /secret/i.test(line)));
});

test('no secret, no personal folder and no terminal code leaves the program', () => {
  const secrets = Object.values(FAKE);
  const files = { 'src/all.py': secrets.map((value, i) => `v${i} = """${value}"""`).join('\n') + `\npassword = "${FAKE.password}"\nprivate_key = "${FAKE.wallet}"\nopen("C:/Users/jane/a.csv")` };
  files[`${FAKE.github}.py`] = 'import x';
  files['README.md'] = `[a](${FAKE.stripe}.md)`;
  files['package.json'] = `{ "a": "${FAKE.npm}" oops }`;
  const text = JSON.stringify(diagnose(project(files)));
  for (const [name, value] of Object.entries(FAKE)) assert.ok(!text.includes(core(value)), name);
  assert.ok(!/jane/i.test(text));
});

test('only the password of a database address is masked elsewhere', () => {
  const result = diagnose(project({ 'postgresql-shop.py': `U = "${FAKE.database}"\nimport cv2` }));
  assert.equal(result.findings[0].places[0].file, 'postgresql-shop.py');
});

test('problems of the same level follow the order of the categories', () => {
  const ids = diagnose(project({ 'a.py': `import cv2\nopen("C:/Users/jane/a.csv")\ndb_password = "${FAKE.password}"` })).findings.map((f) => f.id);
  assert.deepEqual(ids.slice(0, 4), ['password-in-code', 'personal-path', 'no-dependency-file', 'no-readme']);
});

test('a hostile project cannot make the scan slow', () => {
  const many = (line, count) => Array.from({ length: count }, (_, i) => line.replaceAll('#', i)).join('\n');
  const files = {
    'README.md': many('[a](b#.md)', 60000), 'a.html': many('<img src="i#.png">', 45000), 'a.py': many('open("d/f#.csv")', 45000), 'b.py': many('import m#', 60000),
    '.env': `A=${' '.repeat(900000)}"x"`, 'pyproject.toml': '\n'.repeat(900000), 'deep.py': `if x:\n${many('    import n#', 50000)}`, 'dots.py': many(`from ${'.'.repeat(4900)}`, 190),
    'if.py': `${many(`if ${'platform '.repeat(500)}`, 200)}\n    import z`, 'try.js': 'try{require("a");'.repeat(50000), 'keys.js': many('t_token="zq#abc123"', 40000),
    'c.js': many('f(process.env.V#)', 45000), 'd.js': many('require("./m#")', 45000), 'e.js': many('t#_token="abc123de"', 35000), 'f.cjs': '('.repeat(900000), 'g.json': '['.repeat(900000),
    'h.md': '](a'.repeat(300000), 'big.pt': '', '.gitattributes': `${'*a'.repeat(90)}b filter=lfs\n`,
  };
  for (let i = 0; i < 1500; i++) files[`d/${'a'.repeat(60)}${i}.txt`] = '';
  const root = project(files, { commit: ['.env'] });
  fs.appendFileSync(path.join(root, '.git', 'config'), '\n'.repeat(900000));
  fs.renameSync(path.join(root, 'big.pt'), path.join(root, `${'a'.repeat(100)}.pt`));
  fs.truncateSync(path.join(root, `${'a'.repeat(100)}.pt`), 51 * 1024 * 1024);
  const started = Date.now();
  const result = diagnose(root);
  assert.ok(Date.now() - started < 30000, `took ${Date.now() - started} ms`);
  assert.ok(result.findings.every((f) => f.places.length <= 50));
});

test('one strange file does not stop the scan', () => {
  const nested = '['.repeat(50000) + ']'.repeat(50000);
  const strange = `{"cells":[{"cell_type":"code","source":${nested},"outputs":[{"output_type":"error","ename":${nested}}]}],"metadata":{"language_info":{"name":${nested}}}}`;
  const result = diagnose(project({ 'a.ipynb': strange, 'b.py': `K = "${FAKE.github}"`, 'package.json': '{"name":[1],"scripts":null,"dependencies":[2]}', 'c.json': 'null' }));
  assert.ok(result.findings.some((f) => f.id === 'secret-in-code'));
});

test('files that were too big to read are announced', () => {
  const result = diagnose(project({ 'a.csv': 'a'.repeat(1100000), 'b.py': 'x', 'c.png': 'a'.repeat(1100000) }));
  assert.match(result.notes.join(' '), /1 text file over 1 MB was not read/);
});

test('the good news never contradicts the problems', () => {
  const { notebook } = require('./helpers.cjs');
  const lines = (files, options) => diagnose(project(files, options)).healthy.join('\n');
  const failed = notebook([{ source: 'x', outputs: [{ output_type: 'error', ename: 'NameError', traceback: [] }] }]);
  assert.doesNotMatch(lines({ 'a.py': 'import os\nopen("gone.csv")' }), /No missing project file/);
  assert.match(lines({ 'a.py': 'import os\nopen("here.csv")', 'here.csv': '1' }), /No missing project file/);
  assert.doesNotMatch(lines({ 'a.ipynb': failed }), /notebook/);
  assert.match(lines({ 'a.ipynb': failed, 'b.json': '{}' }), /^No broken JSON file was found\.$/m);
  assert.doesNotMatch(lines({ 'a.ipynb': '{ broken', 'b.ipynb': notebook([{ source: 'x' }]) }), /notebook/);
  const git = lines({ 'a.py': 'x', '.env': `API_KEY=${FAKE.github}`, '.gitignore': '*.log' }, { commit: true });
  assert.doesNotMatch(git, /Git keeps only useful files/);
  assert.match(lines({ 'a.py': 'x' }, { commit: true }), /Git keeps only useful files/);
});

test('the good news is written in correct English', () => {
  const { notebook } = require('./helpers.cjs');
  const files = { 'a.json': '{}', 'b.js': '', 'c.ipynb': notebook([{ source: 'x = 1' }]) };
  assert.ok(diagnose(project(files)).healthy.includes('No broken JSON, JavaScript or notebook file was found.'));
  delete files['b.js'];
  assert.ok(diagnose(project(files)).healthy.includes('No broken JSON or notebook file was found.'));
});

test('a key in the name of a file or a folder is masked in every output', () => {
  const { renderHtml } = require('../skills/project-doctor/scripts/lib/html.cjs');
  const { renderText } = require('../skills/project-doctor/scripts/lib/report.cjs');
  const files = Object.fromEntries(['aws', 'github', 'openai', 'google', 'stripe', 'huggingface', 'npm'].flatMap((kind) => [[`key=${FAKE[kind]}.py`, 'open("C:/Users/jane/a")'], [`${FAKE[kind]}_old/.env`, 'A=1']]));
  const root = project({ 'a.py': 'x', '.gitignore': '*.pem\n', ...files }, { commit: true, name: `shop=${FAKE.aws}` });
  fs.writeFileSync(path.join(root, `k=${FAKE.aws}.pem`), FAKE.privateKey);
  const result = diagnose(root);
  assert.match(result.healthy.join(' '), /Git ignores k=AKIA•••/);
  for (const output of [JSON.stringify(result), renderHtml(result), renderText(result)]) {
    for (const kind of ['aws', 'github', 'openai', 'google', 'stripe', 'huggingface', 'npm']) assert.ok(!output.includes(core(FAKE[kind])), kind);
  }
});

test('healthy lines are only said for things that were checked', () => {
  const lines = diagnose(project({ 'a.txt': 'hello' })).healthy.join('\n');
  assert.doesNotMatch(lines, /test|notebook|import|package/i);
});
