'use strict';
// For every rule: one sick project where it must speak, and healthy look-alikes where it must stay silent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { diagnose } = require('../skills/project-doctor/scripts/lib/diagnose.cjs');
const { RULES } = require('../skills/project-doctor/scripts/lib/rules.cjs');
const { FAKE, noise, project, notebook, git, write } = require('./helpers.cjs');

const CODE = Array.from({ length: 60 }, (_, i) => `value_${i} = ${i}`).join('\n') + '\n';
const pkg = (extra) => JSON.stringify({ name: 'demo', private: true, ...extra }, null, 2);
const find = (result, id) => result.findings.find((finding) => finding.id === id);

// sick: files. at: the expected first place. quiet: a list of file sets that must not trigger the rule.
const CASES = {
  'secret-in-code': {
    sick: { 'src/app.py': `import os\nTOKEN = "${FAKE.github}"\n` }, severity: 'critical', at: { file: 'src/app.py', line: 2 },
    quiet: [{ '.env': `TOKEN=${FAKE.github}` }, { 'a.py': 'TOKEN = os.environ["TOKEN"]' }, { 'a.py': `SHA = "${FAKE.wallet}"` }],
  },
  'password-in-code': {
    sick: { 'db.py': `x = 1\ndb_password = "${FAKE.password}"\n` }, severity: 'important', at: { file: 'db.py', line: 2 }, confidence: 'likely',
    quiet: [
      { 'a.py': 'password = "changeme123"\npassword_field = "abc12345"\ntoken = "access_token"\ntoken_url = "https://a.b/c1234"\nUSER_PASSWORD = "1.2.840.113556"\nmax_tokens = "10000000"' },
      { 'a.js': 'const a = { password: "Mot de passe 1", secret: `${process.env.A}123`, csrfToken: "abcdef1234", token: "MY_TOKEN_2" }' },
      { 'tests/a.py': `password = "${FAKE.password}"` }, { 'README.md': `password = "${FAKE.password}"` },
    ],
  },
  'env-committed': {
    commit: true, sick: { '.env': `PORT=3000\nAPI_KEY=${noise(20, 40)}\n` }, severity: 'critical', at: { file: '.env', line: 2 },
    quiet: [{ '.env.example': 'API_KEY=your-key\n' }, { '.env.production': 'VITE_API_URL=https://api.shop.net\n' }],
  },
  'key-file-committed': {
    commit: true, sick: { 'deploy/id_rsa': FAKE.privateKey }, severity: 'critical', at: { file: 'deploy/id_rsa' },
    quiet: [{ 'cert.pem': '-----BEGIN CERTIFICATE-----\nabc\n' }, { 'id_rsa.pub': 'ssh-rsa AAAA' }, { 'app/debug.keystore': 'x' }],
  },
  'private-file': {
    sick: { '.env': `PORT=3000\nAPI_KEY=${noise(20, 40)}\n` }, severity: 'important', at: { file: '.env', line: 2 }, // more in private.test.cjs
    quiet: [{ '.env': 'PORT=3000\nAPI_KEY=\n' }, { '.env.example': 'API_KEY=your-key\n' }],
  },
  'merge-conflict': {
    sick: { 'a.py': 'x = 1\n<<<<<<< HEAD\nx = 2\n=======\nx = 3\n>>>>>>> other\n' }, severity: 'critical', at: { file: 'a.py', line: 2 },
    quiet: [{ 'notes.md': '<<<<<<< HEAD\n=======\n>>>>>>> other\n' }, { 'a.py': 'a = "<<<<<<< x"\n' }],
  },
  'broken-syntax': {
    sick: { 'config.json': '{\n  "a": 1,\n  "b": oops\n}' }, severity: 'important', at: { file: 'config.json', line: 3 },
    quiet: [
      { 'tsconfig.json': '{ // comment\n "a": 1, }' }, { 'data.json': '{"a":1}\n{"a":2}' },
      { 'a.js': 'import a from "./b.js";\nexport default a;\nawait a();', 'b.js': '' }, { 'c.js': 'const a = <div>hello</div>;' },
      { 'd.js': '#!/usr/bin/env node\nreturn 1;' }, { 'e.js': 'var x = {{ value }};' }, { 'm.json': 'version https://git-lfs.github.com/spec/v1\noid sha256:1' },
    ],
  },
  'personal-path': {
    sick: { 'a.py': '# C:/Users/jane/x\nP = "C:/Users/jane/shop/data.csv"\n' }, severity: 'important', at: { file: 'a.py', line: 2 },
    quiet: [
      { 'a.py': '"""Usage: C:/Users/jane/x"""\n# /home/jane/x\nA = "C:/Users/user/x"\nB = "C:/Program Files/x"\nC = "https://a.b/home/jane/x"' },
      { 'README.md': 'C:\\Users\\jane\\x' }, { 'data.json': '{"path": "C:/Users/jane/x"}' }, { 'Dockerfile': 'WORKDIR /home/service/app/' },
      { 'a.js': 'const example = "C:\\\\Path\\\\To\\\\python.exe"; const ci = "C:/Users/runneradmin/x/";' },
      { 'routes.js': 'app.get("/home/products/list", go)' }, { 'a.js': 'const r = "D:\\\\d+";' },
      { 'a.py': "@app.route('/home/livres/liste')\ndef a(): pass\nurlpatterns = [path('/home/shop/cart', v)]\nclient.get('/home/shop/cart')\nrouter.add_url_rule('/home/a/b', x)" },
      { 'a.js': "router.push('/home/products/list.html')" }, { 'a.py': 'add_argument("--data", help="ex: /home/etudiant/projet/data.csv")' },
      { 'a.html': '<img src="https://a.b/C:/Users/jane/x.png"><a href="C:/path/to/file.html"><pre>&lt;img src="C:\\Users\\jane\\a.png"&gt;</pre><input placeholder="C:\\Users\\jane\\a.png">' },
    ],
  },
  'missing-import-file': {
    sick: { 'a.js': 'import a from "./ok.js";\nimport b from "./gone.js";\n', 'ok.js': '' }, severity: 'important', at: { file: 'a.js', line: 2 },
    quiet: [
      { 'a.ts': 'import a from "./b.js"; import c from "./dir"; import d from "./s.css?raw"; const e = require("./x" + y);', 'b.ts': '', 'dir/index.ts': '', 's.css': '' },
      { 'index.html': '<a href="/home.html"></a><img src="{{ logo }}.png"><script src="https://x.y/a.js"></script><img src="img/a.png"><!-- <img src="no.png"> -->', 'public/img/a.png': '' },
      { 'pkg/a.py': 'from .b import c\nfrom ..top import d', 'pkg/b.py': '', 'top.py': '' }, { 'a.js': 'try { require("./optional") } catch {}' },
      { 'a.js': 'import "./vendor/three.js"', 'vendor/three.js': '' }, { 'bootstrap-3.4.1/js/npm.js': 'require("../../js/modal.js")' },
      { 'a.html': '<pre>&lt;img src="x.png"&gt; and &lt;a href=\'y.html\'&gt;</pre><p title="it\'s">src="z.png"</p><textarea><img src="t.png"></textarea>' },
    ],
  },
  'missing-data-file': {
    sick: { 'a.py': 'import json\ndf = open("sales.csv")\n' }, severity: 'important', at: { file: 'a.py', line: 2 }, confidence: 'likely',
    quiet: [
      { 'a.py': 'open("out.txt", "w")\nopen("out.txt")\nopen(f"{x}.csv")\nopen("https://a.b/c.csv")\nopen("d/%s.csv" % x)' },
      { 'a.py': 'open("data/sales.csv")', 'data/sales.csv': '1' }, { 'a.py': 'open("sales.csv")', 'README.md': 'Download sales.csv from the site.' },
      { 'a.py': 'np.load("npz/ESH.npz")', 'b.py': 'np.savez(f"npz/{name}.npz", a)' },
      { 'a.py': 'try:\n    open("cache.json")\nexcept OSError:\n    pass' }, { 'src/a.py': 'open("data/sales.csv")', 'data/sales.csv': '1' },
      { 'a.py': 'f = open("log.txt", encoding="utf8", mode="w")\ng = open("b.txt", newline="", mode = "a+", encoding="utf8")' },
    ],
  },
  'notebook-error': {
    sick: { 'a.ipynb': notebook([{ source: 'x = 1' }, { source: 'y\nz', outputs: [{ output_type: 'error', ename: 'NameError', evalue: 'z', traceback: ['----> 2 z'] }] }]) },
    severity: 'important', at: { file: 'a.ipynb', cell: 2, line: 2 }, quiet: [{ 'a.ipynb': notebook([{ source: 'x = 1' }]) }],
  },
  'no-dependency-file': {
    sick: { 'a.py': 'import os\nimport cv2\n' }, severity: 'important', at: { file: 'a.py', line: 2 },
    quiet: [{ 'a.py': 'import os, json, helper', 'helper.py': '' }, { 'a.py': 'import cv2', 'requirements.txt': 'opencv-python==4' }, { 'a.js': 'const fs = require("fs"); import("node:path")' }],
  },
  'undeclared-import': {
    sick: { 'a.py': 'import numpy\nfrom sklearn.svm import SVC\n', 'requirements.txt': 'numpy==2\n' }, severity: 'important', at: { file: 'a.py', line: 2 },
    quiet: [
      { 'a.py': 'import yaml, cv2, flask_cors, google.cloud\nfrom PIL import Image', 'requirements.txt': 'PyYAML==6\nopencv-python-headless==4\nFlask_Cors==4\npillow[extra]>=10 # images\n' },
      { 'a.py': '"""\nimport nothing\n"""\ntry:\n    import ujson\nexcept ImportError:\n    ujson = None', 'requirements.txt': 'numpy==2' },
      { 'a.py': 'import sys\nif sys.version_info < (3, 11):\n    import tomli\nif TYPE_CHECKING:\n    from pandas import DataFrame', 'requirements.txt': 'numpy==2' },
      { 'plugin.js': 'if (typeof define === "function" && define.amd) define(["jquery"], f); else f(require("jquery"));', 'package.json': pkg() },
      { 'a.js': `try {\n${'  // why this one is optional\n'.repeat(12)}  require("supports-color");\n} catch {}`, 'package.json': pkg() },
      { 'a.ts': 'import a from "@/lib/a"; import b from "~/b"; import c from "node:fs"; import d from "lib/d"; import type { E } from "estree"; import f from "@scope/pkg/deep"; import g from "demo"',
        'tsconfig.json': '{ // paths\n "compilerOptions": { "paths": { "lib/*": ["./lib/*"] } } }', 'package.json': pkg({ dependencies: { '@scope/pkg': '1.0.0' }, devDependencies: { '@types/estree': '1.0.0' } }) },
      { 'web/a.js': 'import * as T from "three"', 'web/index.html': '<script type="importmap">{"imports":{"three":"/three.js"}}</script>', 'package.json': pkg() },
      { 'a.py': 'from wtforms import StringField\nfrom flask_wtf import FlaskForm', 'requirements.txt': 'Flask-WTF==1.2.1\n' },
      { 'a.ipynb': notebook([{ source: '!pip install -q shap\nimport shap\nfrom IPython.display import display' }]), 'requirements.txt': 'numpy==2' },
    ],
  },
  'local-path-requirement': {
    sick: { 'requirements.txt': 'numpy==2\npandas @ file:///C:/work/pandas.whl\n' }, severity: 'important', at: { file: 'requirements.txt', line: 2 },
    quiet: [{ 'requirements.txt': 'a @ https://a.b/c.whl\n-e .\nnumpy==2' }],
  },
  'unpinned-dependencies': {
    sick: { 'requirements.txt': 'numpy\npandas\nflask==3\n' }, severity: 'minor', at: { file: 'requirements.txt', line: 1 },
    quiet: [{ 'requirements.txt': 'numpy==2\npandas>=2\nflask\n' }, { 'package.json': pkg({ dependencies: { a: '*' } }), 'package-lock.json': '{}' }],
  },
  lockfile: {
    sick: { 'package.json': pkg({ dependencies: { a: '1.0.0' } }) }, severity: 'minor', at: { file: 'package.json' },
    quiet: [{ 'package.json': pkg() }, { 'package.json': pkg(), 'yarn.lock': '', 'app/package.json': pkg({ dependencies: { a: '1.0.0' } }) }],
  },
  'no-tests': {
    sick: { 'a.py': CODE, 'b.py': CODE, 'c.py': '' }, severity: 'important',
    quiet: [{ 'a.py': CODE, 'b.py': CODE }, { 'a.py': CODE, 'b.py': CODE, 'c.py': '', 'tests/test_a.py': 'x' }, { 'a.ipynb': notebook([{ source: CODE }]) }],
  },
  'focused-test': {
    sick: { 'a.test.js': '// it.only(\nit("a", f);\nit.only("b", f);\n' }, severity: 'important', at: { file: 'a.test.js', line: 3 },
    quiet: [{ 'a.test.js': 'it("a.only(", f); model.fit(x)' }],
  },
  'no-test-command': {
    sick: { 'a.test.js': '', 'package.json': pkg({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) }, severity: 'minor', at: { file: 'package.json' },
    quiet: [{ 'a.test.js': '', 'package.json': pkg({ scripts: { test: 'node --test' } }) }, { 'package.json': pkg() }],
  },
  'no-readme': { sick: { 'a.py': '' }, severity: 'important', quiet: [{ 'docs/readme.md': 'x' }, { 'LISEZMOI.txt': 'x' }] },
  'thin-readme': {
    sick: { 'README.md': '# Demo\n' }, severity: 'minor', at: { file: 'README.md' },
    quiet: [{ 'README.md': '# Demo\n' + 'A small shop for coffee lovers. '.repeat(10) + '\n```\nnpm start\n```' }],
  },
  'broken-link': { // a picture from one computer: see "a page or a README" below
    sick: { 'README.md': '# Demo\n\n[ok](a.md) [bad](docs/Guide.md)\n', 'a.md': '', 'docs/guide.md': '' }, severity: 'important', at: { file: 'README.md', line: 3 },
    quiet: [{ 'README.md': '```\n[a](b.md)\n```\n`[a](c.md)` [x](https://a.b) [y](#top) [z](../../issues) [e](my%20file.md "title") [![i](i.png)](LICENSE)', 'my file.md': '', 'i.png': '', LICENSE: '' }, { 'README.md': '[your file](C:/path/to/file.csv) [x](C:\\Users\\user\\a.png)' }],
  },
  'env-undocumented': {
    sick: { 'a.py': 'import os\nkey = os.environ["SHOP_KEY"]\n' }, severity: 'minor', at: { file: 'a.py', line: 2 }, confidence: 'likely',
    quiet: [
      { 'a.py': 'os.environ["SHOP_KEY"]', '.env.example': 'SHOP_KEY=' }, { 'a.py': 'os.getenv("SHOP_KEY", "x")\nos.environ["HOME"]\nos.environ["B"] = "1"\nos.environ["B"]' },
      { 'a.js': 'const a = process.env.SHOP_KEY || "x"; const p = process.env.PORT;\nconst t = [process.env.TERM, process.env.HTTPS_PROXY, process.env.JAVA_HOME];' }, { 'a.js': 'const a = process.env.SHOP_KEY', 'README.md': 'Set SHOP_KEY first.' },
    ],
  },
  'no-license': { commit: true, sick: { 'a.py': '' }, severity: 'minor', quiet: [{ LICENCE: 'x' }, { 'package.json': pkg() }] },
  'junk-committed': {
    commit: true, sick: { 'a.js': '', 'node_modules/b/i.js': '' }, severity: 'important', at: { file: 'node_modules' }, quiet: [{ 'a.js': '' }],
  },
  'leftover-copies': { sick: { 'a.py': '', 'a - Copy.py': '', 'backup-old/a.py': '' }, severity: 'minor', at: { file: 'a - Copy.py' }, total: 2, quiet: [{ 'backup.py': '', 'photo (1).png': '' }] },
};

for (const [id, { sick, commit, severity, at, quiet, confidence = 'sure', total }] of Object.entries(CASES)) {
  test(`${id}: speaks`, () => {
    const finding = find(diagnose(project(sick, { commit })), id);
    assert.ok(finding, 'the problem was not found');
    assert.equal(finding.severity, severity);
    assert.equal(finding.confidence, confidence);
    if (total) assert.equal(finding.total, total);
    for (const [key, value] of Object.entries(at || {})) assert.equal(finding.places[0][key], value, `place ${key}`);
  });
  test(`${id}: stays silent on healthy look-alikes`, () => {
    for (const files of quiet) {
      const finding = find(diagnose(project(files, { commit })), id);
      assert.equal(finding && JSON.stringify(finding.places), undefined, Object.keys(files).join(', '));
    }
  });
}

test('secret-in-history: speaks for a removed .env, not for one still there', () => {
  const root = project({ 'a.py': 'x', '.env': 'A=1' }, { commit: true });
  assert.equal(find(diagnose(root), 'secret-in-history'), undefined);
  git(root, 'rm', '-q', '--cached', '.env');
  git(root, 'commit', '-q', '-m', 'remove');
  const finding = find(diagnose(root), 'secret-in-history');
  assert.equal(finding.severity, 'important');
  assert.equal(finding.places[0].file, '.env');
});

test('gitignore-gaps: speaks for an unprotected .env, not for an ignored one', () => {
  const root = project({ 'a.py': 'x' }, { commit: true });
  write(root, { '.env': 'KEY=1', 'node_modules/a/i.js': '' });
  assert.deepEqual(find(diagnose(root), 'gitignore-gaps').places.map((p) => p.file), ['.env', 'node_modules']);
  write(root, { '.gitignore': '.env\nnode_modules/\n' });
  assert.equal(find(diagnose(root), 'gitignore-gaps'), undefined);
});

test('no-ci: speaks only with a remote and tests', () => {
  const root = project({ 'a.test.js': '' }, { commit: true });
  assert.equal(find(diagnose(root), 'no-ci'), undefined);
  git(root, 'remote', 'add', 'origin', 'https://github.com/demo/demo.git');
  assert.equal(find(diagnose(root), 'no-ci').severity, 'minor');
  write(root, { '.github/workflows/a.yml': 'on: push' });
  assert.equal(find(diagnose(root), 'no-ci'), undefined);
});

test('huge-file: 50 MB is important, 100 MB is critical, Git LFS is fine', () => {
  const root = project({ 'a.py': '', 'model.pt': '' });
  fs.truncateSync(path.join(root, 'model.pt'), 60 * 1024 * 1024);
  assert.equal(find(diagnose(root), 'huge-file').severity, 'important');
  fs.truncateSync(path.join(root, 'model.pt'), 101 * 1024 * 1024);
  assert.equal(find(diagnose(root), 'huge-file').severity, 'critical');
  write(root, { '.gitattributes': '*.pt filter=lfs diff=lfs merge=lfs -text\n' });
  assert.equal(find(diagnose(root), 'huge-file'), undefined);
});

test('no-own-git: serious when Git commands would act on the home folder', () => {
  const root = project({ 'sub/a.py': 'x' }, { commit: true });
  const sub = path.join(root, 'sub');
  assert.equal(find(diagnose(sub, { home: root }), 'no-own-git').severity, 'important');
  const larger = diagnose(sub);
  assert.equal(find(larger, 'no-own-git'), undefined);
  assert.match(larger.notes.join(' '), /larger repository/);
});

test('every rule has a test here, a reason and a fix', () => {
  const elsewhere = ['secret-in-history', 'gitignore-gaps', 'no-ci', 'huge-file', 'no-own-git'];
  assert.deepEqual(Object.keys(RULES).sort(), [...Object.keys(CASES), ...elsewhere].sort());
  assert.equal(Object.keys(RULES).length, 31);
  for (const [id, rule] of Object.entries(RULES)) for (const key of ['category', 'title', 'why', 'fix']) assert.ok(rule[key], `${id}.${key}`);
});

test('.env values are read with their quotes, comments and signs', () => {
  const lines = ['# KEY=abc', 'PORT=3000 # KEY', "A_KEY='q#w8e\"rty1' # note", 'EMPTY_KEY=', 'B_TOKEN=qwe7#rty1', 'C_KEY=your-key'];
  const finding = find(diagnose(project({ '.env': lines.join('\n') }, { commit: true })), 'env-committed');
  assert.deepEqual(finding.places, [{ file: '.env', line: 3, note: 'contains A_KEY, B_TOKEN' }]);
});

test('details that change the severity', () => {
  const one = (files, id, options) => find(diagnose(project(files, options)), id);
  assert.equal(one({ 'tests/a.py': `T = "${FAKE.github}"` }, 'secret-in-code').severity, 'minor');
  for (const file of ['README.md', 'docs/setup.md', 'notes.txt']) assert.equal(one({ [file]: `Use ${FAKE.github} to log in` }, 'secret-in-code').severity, 'critical', file);
  assert.equal(one({ 'README.md': `Use gh${'p_'}${'x'.repeat(36)} to log in` }, 'secret-in-code'), undefined);
  assert.equal(one({ 'tests/README.md': FAKE.github }, 'secret-in-code').severity, 'minor');
  assert.equal(one({ 'a.py': `U = "mysql://shop:${noise(12, 31)}@localhost/shop"` }, 'secret-in-code').severity, 'important');
  assert.equal(one({ 'a.js': `const c = { apiKey: "${FAKE.google}",\n authDomain: "demo.firebaseapp.com" }` }, 'secret-in-code').severity, 'minor');
  assert.equal(one({ '.env': 'PORT=3000' }, 'env-committed', { commit: true }).severity, 'important');
  assert.equal(one({ 'package.json': '{ "a": 1, }' }, 'broken-syntax').severity, 'critical');
  assert.equal(one({ 'a.ipynb': '{ broken' }, 'broken-syntax').severity, 'critical');
  assert.equal(one({ 'docs/a.md': '[x](none.md)' }, 'broken-link').severity, 'minor');
  assert.equal(one({ 'README-old-notes.md': '[x](none.md)' }, 'broken-link').severity, 'minor');
  assert.equal(one({ 'app/README.fr.md': '[x](none.md)' }, 'broken-link').severity, 'important');
  assert.equal(one({ 'a.py': 'import numpy', 'requirements.txt': 'pandas==2' }, 'undeclared-import').severity, 'minor');
  assert.equal(one({ 'a.js': 'require("b")', 'package.json': pkg(), 'package-lock.json': '{"packages":{"node_modules/b":{}}}' }, 'undeclared-import').severity, 'minor');
  const stopped = notebook([{ source: 'x', outputs: [{ output_type: 'error', ename: 'KeyboardInterrupt', traceback: [] }] }]);
  assert.equal(one({ 'a.ipynb': stopped }, 'notebook-error').severity, 'minor');
});

test('secrets are found in notebooks, saved outputs and backup copies too', () => {
  const root = project({
    'a.ipynb': notebook([{ source: `k = "${FAKE.openai}"` }, { source: 'print(k)', outputs: [{ output_type: 'stream', text: [`${FAKE.google}\n`] }] }]),
    'backup-x/a.py': `k = "${FAKE.aws}"`,
  });
  const places = find(diagnose(root), 'secret-in-code').places;
  assert.deepEqual(places.map((p) => [p.file, p.cell]), [['a.ipynb', 1], ['a.ipynb', 2], ['backup-x/a.py', undefined]]);
});

test('missing packages: both languages are in the fix, and each package once per file', () => {
  const files = { 'a.py': 'import cv2\nfrom sklearn import svm\nfrom sklearn import tree', 'a.js': 'import x from "left-pad"' };
  const finding = find(diagnose(project(files)), 'no-dependency-file');
  assert.match(finding.fix, /requirements\.txt with opencv-python, scikit-learn/);
  assert.match(finding.fix, /package\.json with left-pad/);
  assert.deepEqual(finding.places.map((p) => [p.file, p.line, p.note]), [['a.js', 1, 'left-pad'], ['a.py', 1, 'opencv-python'], ['a.py', 2, 'scikit-learn']]);
  const listed = find(diagnose(project({ ...files, 'requirements.txt': 'numpy==2', 'package.json': '{"name":"x","dependencies":{"b":"1"}}' })), 'undeclared-import');
  assert.equal(listed.total, 3);
  assert.match(listed.fix, /left-pad.*opencv-python.*scikit-learn|opencv-python.*scikit-learn.*left-pad/);
});

test('packages installed by a notebook are kept in the list to write', () => {
  const cells = [{ source: '!pip install -q -U pip shap==0.46 "lime>=0.2" xgboost>=2 git+https://github.com/a/b --index-url https://a.b/simple > /dev/null 2>&1\n%conda install -c conda-forge rdkit -y; ls done\nimport shap\nimport pandas as pd' }];
  const finding = find(diagnose(project({ 'a.ipynb': notebook(cells) })), 'no-dependency-file');
  assert.match(finding.fix, /requirements\.txt with lime, pandas, rdkit, shap, xgboost\./);
  assert.deepEqual(finding.places.map((place) => place.note), ['pandas'], 'only what is not installed is a problem');
  assert.equal(find(diagnose(project({ 'a.ipynb': notebook([{ source: '!pip install shap\nimport shap' }]) })), 'no-dependency-file'), undefined);
});

test('a page or a README that shows a picture from one computer', () => {
  const page = ['<!doctype html>', '<img src="C:\\Users\\jane\\site\\menu.jpg">', '<a href="file:///C:/Users/jane/cv.pdf">CV</a>', "<img src='D:/photos/a.jpg'>", '<video poster=C:\\Users\\jane\\a.png></video>', '<div style="background:url(C:/Users/jane/b.png)"></div>', '<img src="file:///home/jane/c.png">'];
  const result = diagnose(project({ 'index.html': page.join('\n'), 'README.md': '# Demo\n\n![menu](C:\\Users\\jane\\Desktop\\menu.png)\n[ok](https://a.b/c.png)' }));
  assert.deepEqual(find(result, 'personal-path').places.map((place) => place.line), [2, 3, 4, 5, 6, 7]);
  assert.deepEqual(find(result, 'broken-link').places.map((place) => [place.file, place.line]), [['README.md', 3]]);
  assert.ok(!JSON.stringify(result).includes('jane'));
});

test('names that every JavaScript object owns are ordinary names', () => {
  for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
    const files = { 'a.py': `from ${name} import x\nimport ${name}`, 'a.js': `const a = require('${name}');\nprocess.env.${name};`, [name]: 'x', [`b.${name}`]: 'x', [`.env.${name}`]: 'A=1', 'package.json': pkg({ dependencies: { [name]: '1.0.0' } }) };
    const result = diagnose(project(files));
    assert.deepEqual(result.project.stack, ['JavaScript', 'Python'], name);
    assert.doesNotMatch(JSON.stringify(result), /native code|\[object/, name);
  }
});

test('a missing package is shown with the name to install', () => {
  const finding = find(diagnose(project({ 'a.py': 'import cv2\nfrom sklearn import svm' })), 'no-dependency-file');
  assert.match(finding.fix, /opencv-python/);
  assert.match(finding.fix, /scikit-learn/);
});
