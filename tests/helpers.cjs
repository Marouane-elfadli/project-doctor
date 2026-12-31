'use strict';
// Shared by the tests: throwaway projects, and fake secrets built at run time.
// No secret-looking text is ever written in this repository.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const ALNUM = LETTERS + 'abcdefghjkmnpqrstuvwxyz23456789';

// Always the same "random" text for the same seed, with digits and both cases.
function noise(length, seed = 7, alphabet = ALNUM) {
  let n = seed * 7919;
  let out = '';
  for (let i = 0; i < length; i++) {
    n = (n * 1103515245 + 12345) % 2147483648;
    out += alphabet[Math.floor(n / 65536) % alphabet.length];
  }
  return out;
}

const hex = (length, seed) => noise(length, seed, '0123456789abcdef');
const digits = (length, seed) => noise(length, seed, '123456789');

const FAKE = {
  aws: 'AK' + 'IA' + noise(16, 3, LETTERS + '234567'),
  github: 'gh' + 'p_' + noise(36, 5),
  githubFine: 'github' + '_pat_' + noise(70, 6),
  openai: 'sk' + '-proj-' + noise(48, 8),
  anthropic: 'sk' + '-ant-api03-' + noise(60, 9),
  google: 'AI' + 'za' + noise(35, 10),
  slack: 'xo' + 'xb-' + digits(11, 2) + '-' + noise(24, 11),
  stripe: 'sk' + '_live_' + noise(24, 12),
  huggingface: 'hf' + '_' + noise(34, 13),
  npm: 'np' + 'm_' + noise(36, 14),
  telegram: digits(9, 4) + ':A' + 'A' + noise(33, 15),
  privateKey: '-----BEGIN ' + 'PRIVATE KEY-----\n' + noise(64, 16) + '\n' + noise(64, 17) + '\n-----END ' + 'PRIVATE KEY-----',
  database: 'postgresql://shop:' + noise(14, 18) + '@db.shop-server.net:5432/shop',
  wallet: '0x' + hex(64, 19),
  password: 'Coffee' + noise(8, 20) + '7!',
};

// The secret part of a fake: what must never be printed.
const core = (value) => (value.match(/[A-Za-z0-9]{12,}/g) || [value]).sort((a, b) => b.length - a.length)[0];

const made = [];
function tempDir(name = 'doctor') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name + '-'));
  made.push(dir);
  return dir;
}
process.on('exit', () => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

function write(root, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

function git(root, ...args) {
  return execFileSync('git', ['-C', root, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
}

// project({ 'a.py': '...' })                     a plain folder
// project({ ... }, { commit: true })             a Git repository, everything committed
// project({ ... }, { commit: ['a.py'] })         only these files committed
function project(files, { commit, name } = {}) {
  const root = path.join(tempDir(), name || 'demo');
  fs.mkdirSync(root);
  write(root, files);
  if (commit) {
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '-f', '--', ...(commit === true ? ['.'] : commit));
    git(root, 'commit', '-q', '-m', 'first');
  }
  return root;
}

function notebook(cells) {
  return JSON.stringify({
    cells: cells.map((cell) => ({ cell_type: 'code', metadata: {}, execution_count: 1, outputs: [], ...cell })),
    metadata: { language_info: { name: 'python' } }, nbformat: 4, nbformat_minor: 5,
  }, null, 1);
}

module.exports = { FAKE, core, noise, tempDir, write, git, project, notebook };
