'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadProject, findProgram, gitEnvironment } = require('../skills/project-doctor/scripts/lib/files.cjs');
const { project, git, write, tempDir } = require('./helpers.cjs');

const names = (p) => p.files.map((f) => f.path);
const file = (p, name) => p.files.find((f) => f.path === name);

test('folder mode lists real files and skips generated folders', () => {
  const root = project({
    'app.py': 'x', 'node_modules/a/index.js': 'x', 'dist/a.js': 'x', '.venv/a.py': 'x', 'myenv/pyvenv.cfg': 'x', 'myenv/lib/a.py': 'x',
    '.claude/skills/a/SKILL.md': 'x', 'private/a.txt': 'x', '.gitignore': 'private/\n*.log\n',
  });
  const p = loadProject(root);
  assert.equal(p.mode, 'folder');
  assert.equal(p.name, 'demo');
  assert.deepEqual(names(p), ['.gitignore', 'app.py']);
});

test('Git mode lists tracked and new files, not ignored ones', () => {
  const root = project({ 'a.py': 'x', '.gitignore': '.env\n', 'é space.py': 'x' }, { commit: true });
  write(root, { '.env': 'A=1', 'new.py': 'x', 'gone.py': 'x' });
  git(root, 'add', 'gone.py');
  fs.rmSync(path.join(root, 'gone.py'));
  const p = loadProject(root);
  assert.equal(p.mode, 'git');
  assert.deepEqual(names(p), ['.gitignore', 'a.py', 'new.py', 'é space.py']);
  assert.equal(file(p, 'a.py').tracked, true);
  assert.equal(file(p, 'new.py').tracked, false);
});

test('Git mode keeps junk folders apart', () => {
  const root = project({ 'a.js': 'x', 'node_modules/b/index.js': 'x', 'node_modules/b/c.js': 'x', 'dist/out.js': 'x' }, { commit: true });
  write(root, { 'venv/pyvenv.cfg': 'x' });
  const p = loadProject(root);
  assert.deepEqual(names(p), ['a.js', 'dist/out.js']);
  assert.equal(file(p, 'dist/out.js').generated, true);
  assert.deepEqual(p.junk, [{ path: 'node_modules', count: 2, tracked: true }, { path: 'venv', count: 1, tracked: false }]);
});

test('a hostile Git config runs nothing', () => {
  const root = project({ 'a.py': 'x' }, { commit: true });
  const proof = path.join(path.dirname(root), 'ran');
  const script = path.join(path.dirname(root), 'evil.sh').replaceAll('\\', '/');
  fs.writeFileSync(script, `#!/bin/sh\necho ran > "${proof.replaceAll('\\', '/')}"\n`, { mode: 0o755 });
  const tree = git(root, 'rev-parse', 'HEAD^{tree}').trim();
  const who = 'Demo <demo@example.com> 1700000000 +0000';
  const commit = path.join(path.dirname(root), 'commit');
  fs.writeFileSync(commit, `tree ${tree}\nauthor ${who}\ncommitter ${who}\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----\n\nsigned\n`);
  git(root, 'update-ref', 'refs/heads/main', git(root, 'hash-object', '-t', 'commit', '-w', commit).trim());
  git(root, 'config', 'core.fsmonitor', script);
  git(root, 'config', 'log.showSignature', 'true');
  git(root, 'config', 'gpg.program', script);
  const p = loadProject(root);
  assert.equal(p.mode, 'git');
  assert.deepEqual(p.history(), ['a.py']);
  assert.ok(!fs.existsSync(proof), 'a program from the scanned repository was run');
  git(root, 'log', '-1');
  assert.ok(fs.existsSync(proof), 'the trap itself must work, or this test proves nothing');
});

test('a Git folder that points to a network share is not opened with Git', () => {
  const root = project({ 'a.py': 'x', '.git': 'gitdir: //server.invalid/share/.git\n' });
  const p = loadProject(root);
  assert.equal(p.mode, 'folder');
  assert.match(p.notes.join(' '), /Git/);
});

test('a program planted in the scanned folder is never chosen', () => {
  const root = tempDir();
  const exe = process.platform === 'win32' ? 'git.exe' : 'git';
  fs.writeFileSync(path.join(root, exe), 'x', { mode: 0o755 });
  const found = findProgram('git', root, [root, '.', '', process.env.PATH].join(path.delimiter));
  assert.ok(path.isAbsolute(found));
  assert.notEqual(path.dirname(found), root);
});

test('a broken Git folder falls back to folder mode and says so', () => {
  const root = project({ 'a.py': 'x', '.git/HEAD': 'nonsense' });
  const p = loadProject(root);
  assert.equal(p.mode, 'folder');
  assert.deepEqual(names(p), ['a.py']);
  assert.match(p.notes.join(' '), /Git/);
});

test('links are never followed', (t) => {
  const outside = tempDir();
  write(outside, { 'secret.txt': 'private' });
  const root = project({ 'a.py': 'x' });
  try { fs.symlinkSync(outside, path.join(root, 'link'), 'junction'); } catch { return t.skip('no right to create links here'); }
  const p = loadProject(root);
  assert.deepEqual(names(p), ['a.py']);
  assert.equal(p.lookup('link/nothing.txt').state, 'yes', 'what is behind a link is not judged');
});

test('in Git mode, a saved folder replaced by a link is not read', (t) => {
  const outside = tempDir();
  write(outside, { 'a.txt': 'private' });
  const root = project({ 'b.py': 'x', 'sub/a.txt': 'x' }, { commit: true });
  fs.rmSync(path.join(root, 'sub'), { recursive: true });
  try { fs.symlinkSync(outside, path.join(root, 'sub'), 'junction'); } catch { return t.skip('no right to create links here'); }
  assert.deepEqual(names(loadProject(root)).filter((name) => name.endsWith('a.txt')), []);
});

test('lookup answers from the disk, with capitals, and never leaves the folder', () => {
  const root = project({ 'img/Logo.png': 'x', 'vendor/three.js': 'x', 'a.py': 'x' });
  const p = loadProject(root);
  assert.equal(p.lookup('img/Logo.png').state, 'yes');
  assert.deepEqual(p.lookup('img/logo.png'), { state: 'case', actual: 'img/Logo.png' });
  assert.equal(p.lookup('vendor/three.js').state, 'yes', 'a skipped folder still exists');
  assert.equal(p.lookup('img').state, 'yes');
  assert.equal(p.lookup('img/none.png').state, 'no');
  assert.equal(p.lookup('../other').state, 'outside');
  assert.equal(p.lookup('//server/share/a').state, 'outside');
});

test('in Git mode an ignored file exists only on this computer', () => {
  const root = project({ 'a.py': 'x', '.gitignore': 'data/\n' }, { commit: true });
  write(root, { 'data/a.csv': '1' });
  const p = loadProject(root);
  assert.equal(p.lookup('data/a.csv').state, 'local');
  assert.equal(p.lookup('data').state, 'local');
});

test('text() decodes UTF-16, drops the mark, and refuses binary, huge and minified files', () => {
  const root = project({
    'u.txt': Buffer.from('\ufeffpandas==1', 'utf16le'), 'b.txt': '\ufeffhello', 'bin.dat': Buffer.from([1, 0, 2]),
    'huge.txt': Buffer.alloc(1024 * 1024 + 1, 97), 'x.min.js': 'x', 'package-lock.json': '{}', 'big.ipynb': '{"a":"' + 'a'.repeat(1100000) + '"}',
  });
  const p = loadProject(root);
  const text = (name) => p.text(file(p, name));
  assert.equal(text('u.txt'), 'pandas==1');
  assert.equal(text('b.txt'), 'hello');
  for (const name of ['bin.dat', 'huge.txt', 'x.min.js', 'package-lock.json']) assert.equal(text(name), null, name);
  assert.ok(text('big.ipynb').length > 1000000);
});

test('stops at the file limit and says so', () => {
  const p = loadProject(project({ a: '1', b: '1', c: '1' }), { limit: 2 });
  assert.equal(p.files.length, 2);
  assert.equal(p.truncated, true);
});

test('recognises backups, tests, examples and documents', () => {
  const root = project({
    'backup-before-x/a.py': '', 'a.py.bak': '', 'b - Copy.py': '', 'c - Copie (2).py': '', 'd (1).py': '', 'd.py': '', 'photo (1).png': '',
    'tests/a.py': '', 'src/a.test.js': '', 'examples/a.py': '', 'docs/a.md': '', 'src/backup.py': '',
  });
  const p = loadProject(root);
  assert.deepEqual(p.files.filter((f) => f.backup).map((f) => f.backup), ['a.py.bak', 'b - Copy.py', 'backup-before-x', 'c - Copie (2).py', 'd (1).py']);
  assert.deepEqual(p.files.filter((f) => f.test).map((f) => f.path), ['src/a.test.js', 'tests/a.py']);
  assert.ok(file(p, 'examples/a.py').example && file(p, 'docs/a.md').doc);
});

test('a folder inside another repository is recognised', () => {
  const root = project({ 'sub/a.py': 'x' }, { commit: true });
  const p = loadProject(path.join(root, 'sub'));
  assert.equal(p.mode, 'folder');
  assert.equal(p.parentRepo, 'larger');
  assert.equal(loadProject(path.join(root, 'sub'), { home: root }).parentRepo, 'home');
});

test('Git may not use any protocol, whatever the repository says', () => {
  // A recent Git hides this problem (GIT_NO_LAZY_FETCH), an old one runs the command of an "ext" remote.
  const env = gitEnvironment(project({ 'a.py': 'x' }));
  assert.equal(env.GIT_ALLOW_PROTOCOL, 'none');
  assert.equal(env.GIT_NO_LAZY_FETCH, '1');
});

test('every way to write a network share in the Git configuration is refused', () => {
  const mode = (config, name = 'config') => {
    const root = project({ 'a.py': 'x = 1' });
    git(root, 'init', '-q');
    fs.appendFileSync(path.join(root, '.git', name), config);
    return loadProject(root).mode;
  };
  for (const config of ['[include] path = //192.0.2.1/x\n', '[include]\n path = other\n', '[includeIf "gitdir:/"]\n path = x\n', '[core]\n excludesFile = "/"/192.0.2.1/x\n',
    '[mailmap] file = //192.0.2.1/x\n', '[diff]\n orderFile = \\\\\\\\192.0.2.1\\\\x\n', '[core]\n attributesFile = \\\n//192.0.2.1/x\n']) {
    assert.equal(mode(config), 'folder', config);
    assert.equal(mode(config, 'config.worktree'), 'folder', config);
  }
  assert.equal(mode('[remote "include"]\n url = //192.0.2.1/x\n[branch "main"]\n remote = origin\n'), 'git');
});
