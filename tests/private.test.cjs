'use strict';
// Private files: .env and key files. Without Git the danger is the zip, with Git it is the next commit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { diagnose } = require('../skills/project-doctor/scripts/lib/diagnose.cjs');
const { renderHtml } = require('../skills/project-doctor/scripts/lib/html.cjs');
const { renderText } = require('../skills/project-doctor/scripts/lib/report.cjs');
const { FAKE, core, git, noise, project, write } = require('./helpers.cjs');

const ENV = `PORT=3000\nOPENAI_API_KEY=${FAKE.openai}\nDB_PASSWORD=${FAKE.password}\n`;
const ACCOUNT = JSON.stringify({ type: 'service_account', private_key: `${FAKE.privateKey}\n` }, null, 2);
const RSA = FAKE.privateKey.replaceAll('PRIVATE', 'RSA PRIVATE');
const KEY_FILES = {
  'serviceAccountKey.json': ACCOUNT, id_rsa: FAKE.privateKey, 'server.pem': RSA, 'keys/site.key': RSA, 'app.p12': 'x',
  'aws.ppk': `PuTTY-User-Key-File-3: ssh-rsa\nPrivate-Lines: 2\n${noise(64, 60)}\n`,
};
const NO_SECRET = /No secret key or password was found in the files/;
const find = (result, id) => result.findings.find((finding) => finding.id === id);
const files = (result, id) => (find(result, id)?.places || []).map((place) => place.file);

test('without Git, a .env with real values must not be sent, and the words do not talk about Git', () => {
  const result = diagnose(project({ 'app.py': 'print(1)', '.env': ENV }));
  const finding = find(result, 'private-file');
  assert.equal(finding.severity, 'important');
  assert.deepEqual(finding.places, [{ file: '.env', line: 2, note: 'contains OPENAI_API_KEY, DB_PASSWORD' }]);
  const words = [finding.title, finding.why, finding.fix, finding.places[0].note].join(' ');
  assert.match(words, /send|zip/);
  assert.doesNotMatch(words, /\bgit/i);
  assert.doesNotMatch(result.healthy.join(' '), NO_SECRET);
  for (const output of [JSON.stringify(result), renderHtml(result), renderText(result)]) assert.ok(!output.includes(core(FAKE.openai)) && !output.includes(core(FAKE.password)));
});

test('without Git, every kind of key file is reported', () => {
  for (const [name, content] of Object.entries(KEY_FILES)) {
    const result = diagnose(project({ 'app.py': 'print(1)', [name]: content }));
    assert.equal(find(result, 'private-file')?.severity, 'important', name);
    assert.deepEqual(files(result, 'private-file'), [name]);
    assert.doesNotMatch(result.healthy.join(' '), NO_SECRET, name);
  }
});

test('without Git, a .gitignore protects nothing: what it names is reported too', () => {
  const root = project({ 'app.py': 'print(1)', '.gitignore': '.env\nsecrets/\nconfig.php\n', '.env': ENV, 'secrets/serviceAccountKey.json': ACCOUNT, 'config.php': `<?php $db_password = "${FAKE.password}";` });
  const result = diagnose(root);
  assert.deepEqual(files(result, 'private-file'), ['.env', 'secrets/serviceAccountKey.json']);
  assert.deepEqual(files(result, 'password-in-code'), ['config.php']);
});

test('a service key alone in a key file, or in a comment of a .env, is not forgotten', () => {
  assert.deepEqual(files(diagnose(project({ 'app.py': 'x', 'openai.key': FAKE.openai })), 'secret-in-code'), ['openai.key']);
  const finding = find(diagnose(project({ 'app.py': 'x', '.env': `PORT=1\n# OPENAI_API_KEY=${FAKE.openai}\n` })), 'private-file');
  assert.deepEqual(finding.places, [{ file: '.env', line: 2, note: 'contains AI service key' }]);
});

test('without Git, copies of a .env are reported too', () => {
  assert.deepEqual(files(diagnose(project({ 'app.py': 'x', '.env.old': ENV, 'backup-1/.env': ENV })), 'private-file'), ['.env.old', 'backup-1/.env']);
});

test('without Git, harmless look-alikes stay silent and the good news is said', () => {
  for (const quiet of [
    { '.env': 'PORT=3000\nAPI_KEY=\nDB_PASSWORD=changeme\nTOKEN=${TOKEN}\n' }, { '.env.example': 'API_KEY=your-key\n' }, { 'cert.pem': '-----BEGIN CERTIFICATE-----\nabc\n' },
    { '.env': 'TOKEN_URL=https://a.b/c1\nTOKEN_EXPIRES_IN=3600000\nJWT_KEY_PATH=./keys/jwt.pem\nSECRET_NAME=shop-secret\nAPI_KEY=votre_cle_ici\nMAX_TOKENS=100000\n' },
    { 'id_rsa.pub': 'ssh-rsa AAAA' }, { 'debug.keystore': 'x' }, { 'talk.key': Buffer.from([80, 75, 3, 4, 0, 0]) }, { 'data.json': '{"type":"service_account"}' },
  ]) {
    const result = diagnose(project({ 'app.py': 'print(1)', ...quiet }));
    assert.deepEqual(files(result, 'private-file'), [], Object.keys(quiet)[0]);
    assert.match(result.healthy.join(' '), NO_SECRET, Object.keys(quiet)[0]);
  }
});

test('with Git, an ignored private file is no problem, but the report says it is there', () => {
  const root = project({ 'app.py': 'x', '.gitignore': '.env\nkeys/\n' }, { commit: true });
  write(root, { '.env': ENV });
  const one = diagnose(root);
  assert.ok(!one.findings.some(({ category, id }) => category === 'secrets' || id === 'gitignore-gaps'), JSON.stringify(one.findings.map(({ id }) => id)));
  assert.doesNotMatch(one.healthy.join('\n'), NO_SECRET);
  assert.match(one.healthy.join('\n'), /The files that Git keeps hold no known secret key or password\./);
  assert.match(one.healthy.join('\n'), /Git ignores \.env, which holds private keys or passwords\. Do not include it if you zip the folder\./);
  write(root, { 'keys/server.pem': RSA });
  assert.match(diagnose(root).healthy.join('\n'), /Git ignores \.env and keys\/server\.pem, which hold .* Do not include them if you zip/);
});

test('without Git, the good news never talks about Git, even when the reading was cut short', () => {
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`d${i}/a.txt`, 'x']));
  const { healthy, notes } = diagnose(project({ 'app.py': 'x', ...many }), { limit: 2 });
  assert.match(notes.join(' '), /only the first 2 files/);
  assert.doesNotMatch(healthy.join(' '), /Git/);
});

test('with Git, an ignored .env without any secret changes nothing', () => {
  const root = project({ 'app.py': 'x', '.gitignore': '.env\n' }, { commit: true });
  write(root, { '.env': 'PORT=3000\n' });
  const { healthy } = diagnose(root);
  assert.match(healthy.join('\n'), NO_SECRET);
  assert.doesNotMatch(healthy.join('\n'), /zip/);
});

test('with Git, a key file that is neither saved nor ignored is reported', () => {
  for (const [name, content] of Object.entries(KEY_FILES)) {
    const root = project({ 'app.py': 'x' }, { commit: true });
    write(root, { [name]: content });
    const result = diagnose(root);
    assert.equal(find(result, 'gitignore-gaps')?.severity, 'important', name);
    assert.deepEqual(files(result, 'gitignore-gaps'), [name]);
    assert.doesNotMatch(result.healthy.join(' '), NO_SECRET, name);
  }
  const root = project({ 'app.py': 'x' }, { commit: true });
  write(root, { 'cert.pem': '-----BEGIN CERTIFICATE-----\nabc\n', 'data.json': '{"a":1}' });
  assert.equal(find(diagnose(root), 'gitignore-gaps'), undefined);
});

test('with Git, saved copies and deleted key files are reported', () => {
  const old = project({ 'a.py': 'x', 'serviceAccountKey.json': ACCOUNT }, { commit: true });
  git(old, 'rm', '-q', 'serviceAccountKey.json');
  git(old, 'commit', '-q', '-m', 'remove');
  assert.deepEqual(files(diagnose(old), 'secret-in-history'), ['serviceAccountKey.json']);
  assert.deepEqual(files(diagnose(project({ 'a.py': 'x', '.env.bak': ENV, 'id_rsa': FAKE.privateKey }, { commit: true })), 'env-committed'), ['.env.bak']);
});

test('a common word used as a password is not masked in the explanations', () => {
  const result = diagnose(project({ '.env': 'DB_PASSWORD=password\n' }, { commit: true }));
  assert.match(find(result, 'env-committed').fix, /change every key and password/);
  const shop = diagnose(project({ 'coffee.py': 'open("C:/Users/jane/a")', '.env': 'DB_PASSWORD=coffee\n' }, { name: 'coffee-shop' }));
  assert.equal(shop.project.name, 'coffee-shop');
  assert.deepEqual(files(shop, 'personal-path'), ['coffee.py']);
});

test('a folder that cannot be opened is announced', (t) => {
  const root = project({ 'app.py': 'open("closed/a.csv")', 'closed/a.csv': '1' });
  const real = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (dir, ...rest) => {
    if (path.basename(String(dir)) === 'closed') throw Object.assign(new Error('no'), { code: 'EPERM' });
    return real(dir, ...rest);
  });
  const result = diagnose(root);
  assert.match(result.notes.join(' '), /1 folder could not be opened, so its files were not checked: closed\./);
  assert.equal(find(result, 'missing-data-file'), undefined, 'nothing can be said about a file in it');
  t.mock.reset();
  assert.doesNotMatch(diagnose(root).notes.join(' '), /could not be opened/);
});
