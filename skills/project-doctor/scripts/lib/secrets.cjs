'use strict';
// Secret patterns, and scrub(): every text that leaves the program goes through it.

const MASK = '•••';

// Where a key can start: after anything but a letter or a digit. In "\nsk-..." and "%3Dsk-...", what
// stands before the key ends with a letter, but it is not part of a word.
const ESCAPED = String.raw`(?<=\\[nrt])|(?<=%[0-9A-Fa-f]{2})`;
const START = String.raw`(?:(?<![A-Za-z0-9])|${ESCAPED})`;
const key = (source) => new RegExp(START + source, 'g');

// re finds a key. mask hides it, and must accept everything that re accepts and more: a key glued to
// other letters is not reported, but it is never shown. Without mask, re does both.
// valid() removes look-alikes. keep is the public prefix that may be shown.
const SHAPES = [
  {
    kind: 'private key',
    re: /-----BEGIN (?:[A-Z0-9]{1,12} ){0,3}PRIVATE KEY(?: BLOCK)?-----(?:[\\nr\s"']{0,10}Proc-Type: ?4,ENCRYPTED[\\nr\s"',+]{0,20}DEK-Info: ?[A-Z0-9]{1,12}(?:-[A-Z0-9]{1,12}){0,4},)?[^-]{0,8000}/g,
    keep: 0,
    valid: hasKeyMaterial,
  },
  {
    kind: 'database address with its password',
    re: key(String.raw`(?:postgres(?:ql)?|mysql|mariadb|mongodb|rediss?|amqps?|mssql)(?:\+\w{1,20})?:\/\/[^\s:/@'"${'`'}]{0,100}:[^\s@/'"${'`'}]{1,200}@[^\s/:'"${'`'}?,]{1,200}`),
    keep: 0,
    valid: hasRealDatabasePassword,
  },
  { kind: 'AWS key', re: key('(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])'), mask: /(?:AKIA|ASIA)[0-9A-Z]{16,}/g, keep: 4 },
  { kind: 'GitHub token', re: /gh[pousr]_[A-Za-z0-9]{36,}/g, keep: 4 },
  { kind: 'GitHub token', re: /github_pat_\w{60,}/g, keep: 11 },
  // "task-..." and "desk-..." are words: here the mask also stops at a small letter.
  { kind: 'AI service key', re: key(String.raw`sk-[\w-]{20,}`), mask: new RegExp(String.raw`(?:(?<![a-z])|${ESCAPED})sk-[\w-]{20,}`, 'g'), keep: 3, valid: looksLikeAiKey },
  { kind: 'Google key', re: key(String.raw`AIza[\w-]{35}`), mask: /AIza[\w-]{35,}/g, keep: 4 },
  { kind: 'Slack token', re: /xox[baprs]-[0-9A-Za-z-]{10,}/g, keep: 5 },
  { kind: 'Stripe live key', re: /[sr]k_live_[0-9A-Za-z]{20,}/g, keep: 8 },
  { kind: 'Hugging Face token', re: key('hf_[A-Za-z0-9]{30,}'), mask: /hf_[A-Za-z0-9]{30,}/g, keep: 3 },
  { kind: 'npm token', re: key('npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])'), mask: /npm_[A-Za-z0-9]{36,}/g, keep: 4 },
  { kind: 'Telegram bot token', re: /(?<!\d)\d{8,10}(?::|%3[Aa])AA[\w-]{33}/g, mask: /\d{8,10}(?::|%3[Aa])AA[\w-]{33,}/g, keep: 0 },
  {
    kind: 'wallet private key',
    re: /private[_-]?key["']?\s{0,5}[:=]\s{0,5}["'`]?(?:0x)?[0-9a-f]{64}(?![0-9a-f])/gi,
    mask: /private[_-]?key["']?\s{0,5}[:=]\s{0,5}["'`]?(?:0x)?[0-9a-f]{64,}/gi,
    keep: 0,
    valid: (text) => !WELL_KNOWN_WALLETS.test(text),
  },
];

// Public development wallets printed by Hardhat, Anvil and Ganache.
const WELL_KNOWN_WALLETS = /ac0974bec39a17e3|59c6995e998f97a5|5de4111afa1a4b94|4f3edf983ac636a6/i;
const QUICK = /AKIA|ASIA|gh[pousr]_|github_pat_|sk-|AIza|xox|k_live_|hf_|npm_|(?::|%3A)AA|PRIVATE KEY|:\/\/|private[_-]?key/i;
const PLACEHOLDER = /example|sample|change[-_ ]?me|change[-_ ]?(?:this|it)|your|votre|remplac|x{4}|test|dummy|fake|placeholder|replace|redacted|insert|todo|\*{3}|\.{3}|•|<[^>]*>|\$\{|\{\{|%\w+%|^\$|123456789|abcdefgh/i;
const WEAK = /^(?:(?:my|db|the|some)[-_]?)?(?:pass(?:word)?|passwd|pwd|mot_?de_?passe|mdp|secret|root|admin|user|guest|postgres|mysql|mongo|redis|rabbitmq|tiger|123456?|\w)$/i;

function isPlaceholder(value) {
  return PLACEHOLDER.test(value) || /^(.)\1*$/.test(value);
}

// "root", "password", "mypassword": words that everybody uses, not a secret to protect.
const isWeak = (value) => WEAK.test(value);

function looksLikeAiKey(text) {
  return (/\d/.test(text) && /[A-Z]/.test(text) && /[a-z]/.test(text.slice(3))) || /sk-(?:or-v1-)?[0-9a-f]{32,}(?![\w-])/.test(text);
}

function hasKeyMaterial(text) {
  const body = text.replace(/^-----BEGIN [^-]*-----/, '').replace(/\\[nr]|\s|["'+,]/g, '');
  return /^(?:Proc-Type.{0,80}?)?[A-Za-z0-9/=]{40}/.test(body);
}

function databaseParts(text) {
  const [, user, password, host] = /:\/\/([^:]*):([^@]*)@(.*)$/.exec(text);
  return { user, password, local: /^(?:localhost|127\.|0\.0\.0\.0|\[?::1|host\.docker\.internal|[\w-]+$)/i.test(host) };
}

function hasRealDatabasePassword(text) {
  const { user, password } = databaseParts(text);
  return !/[{}$<>%()]/.test(password.replace(/%[0-9a-f]{2}/gi, '')) && !isWeak(password) && password !== user && !isPlaceholder(password);
}

// Every secret with a known shape: { kind, index, value, local, parts }.
// parts: the texts that must never be shown, wherever they appear.
function findSecrets(text) {
  if (!QUICK.test(text)) return [];
  const found = [];
  for (const { kind, re, valid } of SHAPES) {
    for (const match of text.matchAll(re)) {
      const value = match[0];
      if (kind !== 'private key' && kind !== 'database address with its password' && isPlaceholder(value)) continue;
      if (valid && !valid(value)) continue;
      const database = kind.startsWith('database') ? databaseParts(value) : null;
      const parts = database ? [database.password] : kind.includes('private key') ? value.match(/[A-Za-z0-9+/=]{20,}/g) || [] : [];
      found.push({ kind, value, index: match.index, local: Boolean(database?.local), parts: [value, ...parts].filter((part) => part.length >= 6) });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

// Terminal codes, invisible characters and text-direction tricks.
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;
const HOME_WINDOWS = /([A-Za-z]:[\\/]{1,2}Users[\\/]{1,2})[^\\/"'<>|:*?]{1,100}/gi;
const HOME_UNIX = /(?<![\w.-])((?:\/mnt)?(?:\/[a-z])?\/(?:Users|home)\/)[^\s/"'<>:]{1,100}/g;

// Makes a text safe to show. known: secret values found during the scan.
function scrub(value, known = []) {
  let text = String(value).replace(INVISIBLE, (c) => (c === '\n' || c === '\r' || c === '\t' ? ' ' : ''));
  for (const secret of [...known].sort((a, b) => b.length - a.length)) text = text.split(secret).join(MASK);
  for (const { re, mask = re, keep, valid } of SHAPES) {
    text = text.replace(mask, (match) => (valid && !valid(match) ? match : match.slice(0, keep) + MASK));
  }
  return text.replace(HOME_WINDOWS, '$1…').replace(HOME_UNIX, '$1…');
}

module.exports = { findSecrets, isPlaceholder, isWeak, scrub, MASK };
