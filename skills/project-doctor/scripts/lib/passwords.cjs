'use strict';
// Passwords and keys without a known shape. Only their name or their place tells what they are,
// so the reports always say "please check". Every repetition has a limit, so a hostile file cannot make this slow.
const { findSecrets, isPlaceholder, isWeak } = require('./secrets.cjs');
const { PUBLIC_NAME } = require('./private.cjs');
const { LONG_LINE } = require('./source.cjs');

const NAME = /(?:password|passwd|pwd|passphrase|mot_?de_?passe|mdp|secret|(?:api|secret|access|account|auth|private|encryption)[_-]?key|token)(?:[_-]?(?:\d{1,3}|prod|dev|value|default))?$/i;
const SHORT_NAME = /(?:^|[^A-Za-z])(?:pass|Pass|PASS)$|[a-z]Pass$|(?:db|sql|user|admin|root|mail|smtp|ftp)_?pass$/; // $pass, smtpPass, DB_PASS, but not "bypass"
const isPasswordName = (name) => (NAME.test(name) || SHORT_NAME.test(name)) && !PUBLIC_NAME.test(name);

// Addresses, paths, calls, versions, file names, constants, marks of other tools (@name@, #{name}).
const OTHER_VALUE = /^(?:https?:|\.{0,2}[\\/]|[<{[]|#\{)|\}\}|^\d+(?:\.\d+)+$|%\(|\w\(.*\)|\\[nrt]|^[\w./-]+\.(?:json|txt|pem|key|py|js|php|xml|env|ya?ml)$|^@[\w.]+@$|^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const MESSAGE = /requi[rs]|obligat|invalid|incorrect|missing|manquant|minimum|caract|charact|oubli|forgot/i;
const LABEL = /mot[-_]?de[-_]?passe|passwor[dt]/i;

// "bert-base-uncased-v2", "auth/token2", "3600000": the name of something or a duration, not a random key.
function isPlainName(value) {
  const parts = value.split(/[-_/.:]+/);
  return /^\d+$/.test(value) || (parts.length > 1 && parts.every((part) => /^(?:[a-z]+(?:\d{1,3}[a-z]{0,8})?|[A-Z][a-z]+\d{0,3}|[A-Z]{2,12}|v?\d{1,4})$/.test(part)));
}

function looksLikePassword(name, value) {
  return isPasswordName(name) && /\d|[!@#%^&*+=?~]/.test(value) && !isPlaceholder(value) && !OTHER_VALUE.test(value) && !MESSAGE.test(value)
    && (/\d/.test(value) || !LABEL.test(value)) && !(/token[^.]*$/i.test(name) && isPlainName(value));
}

// Does the text just before a name open a list of messages? errors.password, labels = { password: ... }
const IN_MESSAGES = /(?:err(?:or)?s?|messages?|msgs?|labels?|hints?|placeholders?)\w{0,20}\s{0,3}(?:[.[]\s{0,3}["']?|(?:=|:|\()\s{0,3}\{[^{};]{0,200})$/i;
function isInMessages(text, at) {
  const before = text.slice(Math.max(0, at - 200), at);
  return IN_MESSAGES.test(before.slice(before.lastIndexOf('\n') + 1));
}

// Each form gives the name and the value of a match. call: the value is given to a function.
// sure: its place alone says that it is a password.
const NAMED = {
  find: /([A-Za-z_$][\w$.-]{0,60})["'\]]{0,2}\s{0,3}(?::[ \t]{0,3}\w{1,20}[ \t]{0,3})?(?::=|=>|=|:)\s{0,3}([rbuf]{0,2})(["'`])([^"'`\s]{8,200})\3/gi,
  read: ([, name, prefix, , value]) => (/f/i.test(prefix) && value.includes('{') ? null : { name, value }),
};
const IN_CODE = [
  NAMED,
  { find: /\bdefine\s{0,3}\(\s{0,3}(["'])(\w{1,60})\1\s{0,3},\s{0,3}(["'])([^"'\s]{6,200})\3/gi, read: ([, , name, , value]) => ({ name, value }) },
  { // mysqli_connect(host, user, "password")
    find: /\b(mysqli?_connect|new\s{1,3}(?:mysqli|PDO)|DriverManager\.getConnection|(?:pymysql|MySQLdb)\.connect)\s{0,3}\((?:[^,()]{1,300},){2}\s{0,20}(["'])([^"'\s]{4,200})\2/gi,
    read: ([, name, , value]) => ({ name, value, call: true, sure: true }),
  },
  { find: /\.login\s{0,3}\([^,()]{1,200},\s{0,20}(["'])([^"'\s]{8,200})\1\s{0,20}\)/g, read: ([, , value]) => ({ name: 'login', value, call: true, like: 'password' }) },
  { // "Server=.;User Id=sa;Password=..." and "dbname=shop user=sara password=..."
    find: /["'](?=[^"'\n]{0,300}\b(?:server|data source|host|user(?: id)?|uid|database|initial catalog|dbname)\s{0,3}=)(?:[^"'\n]{0,400}?[;?&\s])?(password|pwd)\s{0,3}=\s{0,3}([^;&"'\s<>]{6,200})/gi,
    read: ([, name, value]) => ({ name, value }),
  },
];
const IN_CONFIG = [{ find: /[;?&]\s{0,3}(password|pwd)\s{0,3}=\s{0,3}([^;&"'\s<>]{6,200})/gi, read: ([, name, value]) => ({ name, value }) }];
const IN_XML = [
  { find: /\b(?:name|key)\s{0,3}=\s{0,3}["']([\w.:-]{1,100})["']\s{1,20}value\s{0,3}=\s{0,3}["']([^"'<>\s]{6,200})["']/gi, read: ([, name, value]) => ({ name, value }) },
  { find: /<([\w.:-]{1,60})(?:\s{1,3}(?:name|key)\s{0,3}=\s{0,3}["']([\w.:-]{1,100})["'])?\s{0,3}>\s{0,20}([^<>\s]{6,200})\s{0,20}<\//gi, read: ([, tag, name, value]) => ({ name: name || tag, value }) },
];

const CONFIG_EXTENSION = /^(?:properties|ya?ml|ini|cfg|conf|cnf|config|env|envrc)$/;
const isConfigFile = ({ base, ext }) => CONFIG_EXTENSION.test(ext) || /^(?:Dockerfile|Containerfile)|^\.(?:npmrc|pypirc|my\.cnf|envrc|flaskenv)$/.test(base);
// messages_fr.properties, fr.yml, strings.xml: the words of the screen, not settings.
const isTranslation = ({ base, path }) => /(?:^|\/)(?:locales?|i18n|lang|translations)\//i.test(path) || /^(?:messages|labels|i18n|translations?|strings)\w{0,40}\.|^(?:ar|de|en|es|fr|it|ja|ko|nl|pl|pt|ru|tr|zh)(?:[-_][a-z]{2})?\.(?:ya?ml|properties|json|xml)$/i.test(base);

// One line of a configuration file: "name = value", "name: value", "- NAME=value" or "ENV NAME value".
// In YAML, *name, &name, !name and | are not values.
function readConfigLine(raw) {
  const line = raw.trim();
  if (line.length > LONG_LINE || /^(?:[#;!]|\/\/|--)/.test(line)) return [];
  const docker = /^(?:ENV|ARG)\s(.*)$/.exec(line)?.[1].trim();
  if (docker?.includes('=')) return [...docker.matchAll(/([A-Za-z_]\w{0,60})=([^\s"']{6,200})(?!\S)/g)].map(([, name, value]) => ({ name, value }));
  const [, name, rest] = (docker ? /^(\w{1,61})\s(.*)$/.exec(docker) : /^(?:-\s{1,10})?(?:(?:export|set)\s{1,10})?["']?([A-Za-z_$][\w.$-]{0,100})["']?\s{0,20}[=:]\s{0,20}(.*)$/.exec(line)) || [];
  const first = /^[^\s"']{6,201}/.exec(rest || '')?.[0];
  if (!first || /^[*&!|>][\w:+-]*$/.test(first) || !/^["']?,?(?:\s*$|\s+[#;])/.test(rest.slice(first.length))) return [];
  return [{ name, value: first.replace(/[,;]$/, '') }];
}

// Every password of a text: { index, value, where }. where: "variable db_password" or "in mysqli_connect()".
function findPasswords(text, file) {
  if (!/pass|pwd|secret|key|token|mdp|connect|mysqli|PDO|login/i.test(text) || isTranslation(file)) return [];
  const found = [];
  const keep = (whole, index, { name, value, like = name, sure, call }) => {
    const isOne = sure ? !isPlaceholder(value) && !isWeak(value) && !OTHER_VALUE.test(value) : looksLikePassword(like, value);
    if (isOne && !findSecrets(whole).length) found.push({ index, value, where: call ? `in ${name}()` : `variable ${name}` }); // a known shape is already reported with its exact kind
  };
  const config = isConfigFile(file);
  for (const form of [...IN_CODE, ...(config ? IN_CONFIG : []), ...(/^(?:xml|config)$/.test(file.ext) ? IN_XML : [])]) {
    for (const match of text.matchAll(form.find)) {
      const pair = form.read(match);
      if (!pair) continue;
      if (form === NAMED && isInMessages(text, match.index + pair.name.lastIndexOf('.') + 1)) continue;
      keep(match[0], match.index, pair);
    }
  }
  if (config) {
    let index = 0;
    for (const raw of text.split('\n')) {
      for (const pair of readConfigLine(raw)) keep(raw, index, pair);
      index += raw.length + 1;
    }
  }
  return found;
}

module.exports = { findPasswords, isConfigFile };
