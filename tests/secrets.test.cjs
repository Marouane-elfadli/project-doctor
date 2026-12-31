'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { findSecrets, isPlaceholder, scrub } = require('../skills/project-doctor/scripts/lib/secrets.cjs');
const { FAKE, core, noise } = require('./helpers.cjs');

const SHAPED = ['aws', 'github', 'githubFine', 'openai', 'anthropic', 'google', 'slack', 'stripe', 'huggingface', 'npm', 'telegram', 'privateKey', 'database'];

for (const kind of SHAPED) {
  test(`finds and masks a ${kind} secret`, () => {
    const text = `first line\nvalue = "${FAKE[kind]}"\n`;
    const found = findSecrets(text);
    assert.equal(found.length, 1);
    assert.equal(text.slice(0, found[0].index).split('\n').length, 2);
    assert.ok(!scrub(text).includes(core(FAKE[kind])), 'the secret must be masked');
  });
}

// What can stand just before or just after a key, in code, in an address or in a file name.
const BEFORE = ['', ' ', '=', '/', '+', '_', '-', ':', '.', ',', ';', '@', '#', '|', '(', '[', '{', '<', '>', '"', "'", '`', '?key=', '&k=', '\\n', '\\t', '%3D', '%2f', 'KEY=', 'my_key_'];
const AFTER = ['', ' ', '=', '/', '.', ',', ';', '&x=1', '#', '|', ')', ']', '}', '<', '>', '"', "'", '`', '\\n', '.py', ' (1).txt'];

test('a key is found and masked whatever stands around it', () => {
  for (const kind of SHAPED) {
    for (const before of BEFORE) for (const after of AFTER) {
      const text = before + FAKE[kind] + after;
      assert.ok(findSecrets(text).length >= 1, `${kind} not found between ${JSON.stringify(before)} and ${JSON.stringify(after)}`);
      assert.ok(!scrub(text).includes(core(FAKE[kind])), `${kind} not masked between ${JSON.stringify(before)} and ${JSON.stringify(after)}`);
    }
  }
});

test('masking is wider than detection: a key glued to other letters is hidden too', () => {
  for (const kind of SHAPED.filter((name) => !['privateKey', 'database'].includes(name))) {
    for (const text of [`X9${FAKE[kind]}`, `${FAKE[kind]}_old-Version2`, `${FAKE[kind]}Z`]) assert.ok(!scrub(text).includes(core(FAKE[kind])), `${kind}: ${text.replace(core(FAKE[kind]), '...')}`);
  }
  assert.equal(scrub('task-management-interface-component-Version2.py'), 'task-management-interface-component-Version2.py');
  assert.equal(scrub('data/BANAKIA2024.csv, desk-1234-Large-Table-Photo.png'), 'data/BANAKIA2024.csv, desk-1234-Large-Table-Photo.png');
});

test('a private key protected by a passphrase is found too', () => {
  const [begin, ...rest] = FAKE.privateKey.split('\n');
  assert.equal(findSecrets([begin, 'Proc-Type: 4,ENCRYPTED', 'DEK-Info: AES-128-CBC,0123456789ABCDEF', '', ...rest].join('\n')).length, 1);
});

test('keeps only the public prefix of a masked key', () => {
  assert.equal(scrub(FAKE.github), 'gh' + 'p_•••');
});

test('finds a wallet key only when the name says it is private', () => {
  assert.equal(findSecrets(`PRIVATE_KEY = "${FAKE.wallet}"`).length, 1);
  assert.equal(findSecrets(`SHA256 = "${FAKE.wallet}"`).length, 0);
});

test('ignores placeholders and look-alikes', () => {
  const quiet = [
    'AK' + 'IAIOSFODNN7EXAMPLE',
    'gh' + 'p_' + 'x'.repeat(36),
    'sk' + '-your-key-goes-here-please-1234',
    'sk' + '-1234567890abcdef1234567890ABCDEF',
    'class="sk-toggleable__content-arrow sk-estimator-doc-link-fitted"',
    'task-management-interface-component-Version2',
    'postgresql://user:password@db.server.net/shop',
    'postgresql://user:${DB_PASSWORD}@db.server.net/shop',
    'mysql://root:root@localhost/shop',
    'postgresql+psycopg2://scott:tiger@192.168.0.10/test',
    'if (text.includes("-----BEGIN ' + 'PRIVATE KEY-----")) parse(text)',
    'postgres://myuser:mypassword@db.server.net/shop',
  ];
  for (const text of quiet) assert.equal(findSecrets(text).length, 0, text);
});

test('marks a database on this computer as local', () => {
  assert.equal(findSecrets(`mysql://shop:${noise(12, 30)}@localhost/shop`)[0].local, true);
  assert.equal(findSecrets(FAKE.database)[0].local, false);
});

test('recognises placeholder values', () => {
  for (const value of ['changeme', 'your-api-key', '<token>', '${TOKEN}', '********', 'aaaaaaaaaa', 'my-example-key1']) assert.ok(isPlaceholder(value), value);
  assert.ok(!isPlaceholder(FAKE.password));
});

test('hides personal folders but keeps the paths of the project', () => {
  assert.equal(scrub('C:\\Users\\Jane Doe\\shop\\a.py'), 'C:\\Users\\…\\shop\\a.py');
  assert.equal(scrub('C:/Users/jane/shop'), 'C:/Users/…/shop');
  assert.equal(scrub('/home/jane/shop'), '/home/…/shop');
  assert.equal(scrub('/Users/jane/shop'), '/Users/…/shop');
  assert.equal(scrub('/c/Users/jane/shop'), '/c/Users/…/shop');
  assert.equal(scrub('src/home/index.js'), 'src/home/index.js');
  assert.equal(scrub('app/Users/list.js'), 'app/Users/list.js');
});

test('removes terminal codes, even inside a secret', () => {
  const ESC = String.fromCharCode(27);
  assert.equal(scrub(`${ESC}[31mred\u202Ename\n.py`), '[31mredname .py');
  const split = FAKE.github.slice(0, 12) + '\u200B' + FAKE.github.slice(12);
  assert.ok(!scrub(split).includes(FAKE.github.slice(12)));
});

test('masks extra values that were found during the scan', () => {
  assert.equal(scrub(`bad ${FAKE.password}.txt`, [FAKE.password]), 'bad •••.txt');
});

test('a long secret that contains a short one is masked whole', () => {
  const [short, long] = ['Zebra2026', 'my-Zebra2026-shop'];
  for (const known of [[short, long], [long, short]]) assert.equal(scrub(`bad ${long}.txt`, known), 'bad •••.txt');
});

test('look-alikes with the same letters in small are not tokens', () => {
  assert.equal(findSecrets(`${'123456789'}:aa${noise(33, 15)}`).length, 0);
  assert.ok(!scrub(`Xsk-notes-about-the-old-keys-sk-${'0123456789abcdef'.repeat(2)}`).includes('0123456789abcdef'));
});

test('stays fast on hostile text', () => {
  const started = Date.now();
  for (const piece of ['sk-', 'postgres://a:', '-----BEGIN ', '1234567890:', 'AIza', 'private_key="', '\\n%3D', 'AKIA', 'xsk-A1a', '12345678', 'Proc-Type: 4,ENCRYPTED\nDEK-Info: ', 'C:\\Users\\', '/home/']) {
    const text = piece.repeat(Math.floor(500000 / piece.length));
    findSecrets(text);
    scrub(text);
  }
  assert.ok(Date.now() - started < 4000, `took ${Date.now() - started} ms`);
});
