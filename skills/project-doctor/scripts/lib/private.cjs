'use strict';
// Private files: .env files, key files, and what they really hold.
const { findSecrets, isPlaceholder, isWeak } = require('./secrets.cjs');

const KEY_FILE = /^id_(?:rsa|dsa|ecdsa|ed25519)$|\.(?:pem|key|ppk|p12|pfx|jks|keystore)$/i;
const SECRET_NAME = /pass|pwd|secret|key|token|mdp|credential|mnemonic/i;
const ABOUT_A_SECRET = /_(?:url|uri|file|path|dir|name|length|algorithm|ttl|expir\w*)$|^max_/i; // TOKEN_URL, KEY_PATH, TOKEN_EXPIRES_IN
const PUBLIC_NAME = /public|anon|publishable|site[_-]?key|csrf|(?:next|page|cancel|pad|eos|bos|sep|unk|cls|mask|special|stop)[_-]?token$/i;

const isEnvTemplate = (base) => /^\.env.*[.-](?:example|sample|template|dist|defaults?|schema)$|^(?:example|sample)\.env$/i.test(base);
const isEnv = (base) => /^\.env(?:\.[\w.-]+)?$/i.test(base) && !isEnvTemplate(base);

// Names that are worth opening even when .gitignore hides the file: the content decides.
const MAYBE_PRIVATE = /(?:account|adminsdk|credential|secret|settings|config|passw|token|key)[\w .()-]{0,60}\.(?:json|[cm]?js|ts|py|php|toml|ya?ml|ini|cfg|conf|config|properties|xml|env|txt)$|-[0-9a-f]{10,12}\.json$/i;
const isPrivateName = (base) => isEnv(base) || KEY_FILE.test(base) || MAYBE_PRIVATE.test(base);

// The value of a .env line: up to the closing quote, or up to a comment.
function envValue(raw) {
  const value = raw.trim();
  const closing = /^["']/.test(value) ? value.indexOf(value[0], 1) : -1;
  return closing > 0 ? value.slice(1, closing) : value.split(' #')[0].trim();
}

// The real secrets of a .env file: { name, value, line }. A key in a comment is still a key.
function envSecrets(text) {
  return text.split('\n').flatMap((raw, index) => {
    const line = index + 1;
    const at = raw.indexOf('=');
    const name = at > 0 ? raw.slice(0, at).trim().replace(/^export\s+/, '') : '';
    const value = envValue(raw.slice(at + 1));
    const [known] = findSecrets(raw);
    if (!/^[A-Za-z_]\w*$/.test(name)) return known ? [{ name: known.kind, value: known.value, line }] : [];
    const isNamed = SECRET_NAME.test(name) && !PUBLIC_NAME.test(name) && !ABOUT_A_SECRET.test(name) && value.length >= 6 && !isPlaceholder(value);
    return known || isNamed ? [{ name, value, line }] : [];
  });
}

// Is it a real private key, and not a certificate, a public key or a drawing that ends in .key?
function isKeyFile({ base, ext }, text) {
  if (/\.(?:p12|pfx|jks|keystore)$/i.test(base)) return base !== 'debug.keystore';
  if (KEY_FILE.test(base)) return /PRIVATE KEY(?: BLOCK)?-----|^PuTTY-User-Key-File/.test(text || '');
  return ext === 'json' && /"private_key"\s*:\s*"-----BEGIN/.test(text || '');
}

// Values to hide wherever they appear. A common or very short word would only blur the report.
const worthHiding = (value) => value.length >= 6 && !isWeak(value) && (value.length >= 8 || /[^a-z]/.test(value));

module.exports = { isEnv, isEnvTemplate, isPrivateName, isKeyFile, envSecrets, worthHiding, PUBLIC_NAME };
