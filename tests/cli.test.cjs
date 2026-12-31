'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { readOptions } = require('../skills/project-doctor/scripts/project-doctor.cjs');
const { makeSickProject } = require('./make-sick-project.cjs');
const { FAKE, core, noise, project, tempDir } = require('./helpers.cjs');

const CLI = path.join(__dirname, '..', 'skills', 'project-doctor', 'scripts', 'project-doctor.cjs');
const run = (args, options = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: os.tmpdir(), ...options });
const sick = makeSickProject(path.join(tempDir(), 'coffee shop'));

function snapshot(root) {
  const seen = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const { size, mtimeMs } = fs.statSync(full);
      seen.push([path.relative(root, full), entry.isDirectory() ? 0 : size, mtimeMs]);
      if (entry.isDirectory()) visit(full);
    }
  };
  visit(root);
  return seen;
}

test('options are read as written', () => {
  assert.deepEqual(readOptions([]), { folder: '.' });
  assert.deepEqual(readOptions(['app', '--json']), { folder: 'app', json: true });
  assert.deepEqual(readOptions(['--html', 'app']), { folder: 'app', html: true });
  assert.deepEqual(readOptions(['--html', 'out.html', '--badge', 'b.svg']), { folder: '.', html: 'out.html', badge: 'b.svg' });
  assert.deepEqual(readOptions(['--html=out.html', '--fail-under=80']), { folder: '.', html: 'out.html', failUnder: 80 });
  assert.deepEqual(readOptions(['--open', '--no-color']), { folder: '.', open: true, noColor: true });
});

test('a folder can have the name of anything, even of a JavaScript property', () => {
  for (const folder of ['constructor', 'toString', '__proto__']) assert.deepEqual(readOptions([folder]), { folder });
});

test('the Windows quote trap is understood', () => {
  assert.deepEqual(readOptions(['C:\\My Folder" --json']), { folder: 'C:\\My Folder', json: true });
  assert.deepEqual(readOptions(['C:\\My Folder"', '--fail-under', '50']), { folder: 'C:\\My Folder', failUnder: 50 });
});

test('mistakes are explained, with exit code 2', () => {
  for (const [args, words] of [
    [['--jsn'], /--jsn/], [['a', 'b'], /one folder/], [['--fail-under'], /number/], [['--fail-under', '200'], /0 to 100/], [['--html=out.txt'], /\.html/],
    [[path.join(os.tmpdir(), 'not-there-at-all')], /does not exist/], [[CLI], /file, not a folder/], [[project({})], /nothing to check/i],
  ]) {
    const { status, stderr, stdout } = run(args);
    assert.equal(status, 2, args.join(' '));
    assert.match(stderr, words);
    assert.doesNotMatch(stderr, /\bat .*:\d+:\d+/, 'no stack trace');
    assert.equal(stdout, '');
  }
});

test('--help and --version', () => {
  assert.match(run(['--help']).stdout, /npx --allow-git=root github:Marouane-elfadli\/project-doctor/);
  assert.equal(run(['--version']).stdout.trim(), '1.0.0');
});

test('the same sentence presents the tool everywhere', () => {
  const root = path.join(__dirname, '..');
  const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  const line = "Will your project run on your teacher's PC? A health score, the problems and the fixes for any project.";
  assert.equal(read('package.json').description, line);
  assert.equal(read('.claude-plugin/plugin.json').description, line);
  assert.equal(read('.claude-plugin/marketplace.json').plugins[0].description, line);
  assert.ok(run(['--help']).stdout.includes(line));
});

test('the text report is short and complete', () => {
  const { status, stdout, stderr } = run([sick]);
  assert.equal(status, 0);
  assert.equal(stderr, '');
  assert.match(stdout, /coffee shop\s+\d+\/100/);
  assert.match(stdout, /src\/orders\.py:7/);
  assert.match(stdout, /static check/);
  assert.ok(stdout.split('\n').length <= 65, `${stdout.split('\n').length} lines`);
  assert.ok(!stdout.includes('\u001b'), 'no colour in a file or a pipe');
});

test('a folder with a space and a final backslash works', { skip: process.platform !== 'win32' }, () => {
  assert.equal(run([`${sick}\\`, '--json']).status, 0);
  const typed = spawnSync('cmd.exe', ['/d', '/s', '/c', `""${process.execPath}" "${CLI}" "${sick}\\" --json"`], { encoding: 'utf8', windowsVerbatimArguments: true, cwd: os.tmpdir() });
  assert.equal(typed.status, 0, typed.stderr);
  assert.equal(JSON.parse(typed.stdout).project.name, 'coffee shop');
});

test('a git.exe planted in the scanned folder is not run', { skip: process.platform !== 'win32' }, () => {
  const root = project({ 'a.py': 'x' }, { commit: true });
  fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'where.exe'), path.join(root, 'git.exe'));
  const env = { ...process.env };
  delete env.NoDefaultCurrentDirectoryInExePath; // some terminals set this protection, most do not
  assert.equal(JSON.parse(run(['.', '--json'], { cwd: root, env }).stdout).project.mode, 'git');
});

test('--fail-under decides the exit code', () => {
  assert.equal(run([sick, '--fail-under', '95']).status, 1);
  assert.equal(run([sick, '--fail-under', '0']).status, 0);
});

test('no output holds a secret, a personal folder or the full path', () => {
  const dir = tempDir();
  const html = path.join(dir, 'r.html');
  const outputs = [run([sick]).stdout, run([sick, '--json']).stdout, run([sick, '--badge']).stdout];
  assert.equal(run([sick, '--html', html]).status, 0);
  outputs.push(fs.readFileSync(html, 'utf8'));
  for (const text of outputs) {
    assert.ok(text.length > 100);
    for (const secret of [FAKE.stripe, FAKE.password, noise(24, 50)]) assert.ok(!text.includes(core(secret)));
    assert.ok(!/julie/i.test(text));
    assert.ok(!text.includes(path.dirname(sick)) && !text.includes(os.userInfo().username + path.sep));
  }
});

test('the scanned project is not changed', () => {
  const before = snapshot(sick);
  run([sick]);
  run([sick, '--json']);
  assert.deepEqual(snapshot(sick), before);
});

test('--html without a file writes in the temporary folder and says where', () => {
  const { stdout } = run([project({ 'a.py': 'x' }, { name: 'html place' }), '--html']);
  const file = /\S.*html-place-health\.html/.exec(stdout)[0].replace(/^.*?(?=[A-Za-z]:\\|\/)/, '');
  assert.equal(path.dirname(path.dirname(file)), path.resolve(os.tmpdir()));
  fs.rmSync(file);
});

test('a page or picture that is not ours is never overwritten', () => {
  const dir = tempDir();
  for (const [flag, name] of [['--html', 'index.html'], ['--badge', 'logo.svg']]) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, 'my own work');
    const { status, stderr } = run([sick, flag, file]);
    assert.equal(status, 2);
    assert.match(stderr, /already exists/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'my own work');
    fs.rmSync(file);
    assert.equal(run([sick, flag, file]).status, 0);
    assert.equal(run([sick, flag, file]).status, 0, 'our own file can be refreshed');
  }
  assert.equal(run([sick, '--html', path.join(dir, 'none', 'a.html')]).status, 2);
});

test('--badge prints a picture, or saves it and gives the Markdown line', () => {
  assert.match(run([sick, '--badge']).stdout, /^<svg [\s\S]*<title>project health: \d+\/100<\/title>[\s\S]*<\/svg>\s*$/);
  const file = path.join(tempDir(), 'health.svg');
  assert.match(run([sick, '--badge', file]).stdout, /\[!\[project health\]\(health\.svg\)\]\(https:\/\/github\.com\/Marouane-elfadli\/project-doctor\)/);
});
