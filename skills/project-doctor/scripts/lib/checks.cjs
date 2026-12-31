'use strict';
// Runs the checks. Each file is read once; what several files must agree on is kept in "facts".
const path = require('node:path');
const vm = require('node:vm');
const { findSecrets } = require('./secrets.cjs');
const { findPasswords, isConfigFile } = require('./passwords.cjs');
const { isEnv, isEnvTemplate, isKeyFile, envSecrets, worthHiding } = require('./private.cjs');
const { unitsOf, pageOnly, lineCounter, jsonProblem, isOptional, JS, PAGES, LONG_LINE } = require('./source.cjs');
const { checkDependencies, dirOf, parentsOf } = require('./dependencies.cjs');
const { DOCS } = require('./files.cjs');

const RANK = { critical: 3, important: 2, minor: 1 };
const words = (text) => new Set(text.split(' '));

const PROGRAM = words('py js cjs mjs jsx ts tsx mts cts vue svelte astro java kt c cc cpp cs go rs rb php swift scala r jl dart lua');
const OTHER_CODE = words('h hpp m sh bash zsh bat cmd ps1 psm1 sql yml yaml toml ini cfg conf cnf config env properties xml gradle css scss sol');
const CONFIG_JSON = /^(?:package|manifest|launch|tasks|settings|appsettings|firebase|vercel|netlify|credentials|secrets?|tsconfig|jsconfig)[\w.-]*\.json$|config[\w.-]*\.json$/i;
const TEMPLATE = /\{\{|\{%|<%/;
const NOT_LOCAL = 'exists only on your computer: Git ignores it';

// README, README.md, README.fr.md, README_zh-CN.md, LISEZMOI.txt
const isReadmeName = (base) => /^(?:readme|lisez-?moi)(?:[._-][a-z]{2}(?:[-_][a-z]{2,4})?)?(?:\.(?:md|mdx|markdown|rst|txt|adoc|org|html))?$/i.test(base);

// ---------- Secrets ----------

// .env and key files. Saved in Git, they are in every copy. Not saved and not ignored, the next commit takes
// them. Without Git, the danger is to send the folder. Returns true when the file holds a real secret.
function checkPrivateFile({ file, text, p, add, known, ignored }) {
  const env = isEnv(file.base);
  const secrets = env ? envSecrets(text || '') : [];
  for (const { value } of secrets) if (worthHiding(value)) known.add(value);
  if (env) for (const { parts } of findSecrets(text || '')) for (const part of parts) known.add(part);
  const holds = env ? secrets.length > 0 : isKeyFile(file, text);
  const place = { file: file.path, line: secrets[0]?.line, note: env ? `contains ${secrets.slice(0, 5).map(({ name }) => name).join(', ')}` : undefined };
  const level = file.test || file.example ? 'minor' : 'important';
  if (file.tracked) {
    if (holds) add(env ? 'env-committed' : 'key-file-committed', 'critical', place);
    else if (env && !/\.(?:production|development|staging|test)$/.test(file.base)) add('env-committed', 'important', { file: file.path, note: 'no secret found in it today' });
  } else if (p.mode === 'git' && !ignored) {
    if (env || holds) add('gitignore-gaps', env ? 'important' : level, { file: file.path });
  } else if (holds) add('private-file', level, place);
  return holds;
}

function checkSecrets({ file, texts, add, known }) {
  if (isEnv(file.base)) return; // checkPrivateFile reports it
  for (const { text, cell, output } of texts) {
    let line;
    for (const { kind, index, local, parts } of findSecrets(text)) {
      for (const part of parts) known.add(part);
      if (kind === 'private key' && isKeyFile(file, text)) continue; // checkPrivateFile again
      line ||= lineCounter(text);
      const around = text.slice(Math.max(0, index - 1500), index + 1500);
      const firebase = kind === 'Google key' && /authDomain|messagingSenderId|mobilesdk_app_id/.test(around);
      const severity = file.test || file.example || firebase ? 'minor' : local ? 'important' : 'critical';
      const note = kind + (output ? ', in the saved output' : '') + (firebase ? ' (Firebase web key: public by design, but limit it to your site)' : local ? ' on this computer' : '');
      add('secret-in-code', severity, { file: file.path, line: line(index), cell, note });
    }
  }
}

const isPlainCode = (file) => OTHER_CODE.has(file.ext) || PROGRAM.has(file.ext) || isConfigFile(file) || isEnvTemplate(file.base)
  || (file.ext === 'json' ? CONFIG_JSON.test(file.base) : /^(?:Dockerfile|Makefile|Jenkinsfile)/.test(file.base));

// Everything private in one file: private files, keys with a known shape, passwords.
function checkEverySecret({ file, text, parts: { units, texts, isNotebook }, p, add, known, ignored }) {
  const holds = checkPrivateFile({ file, text, p, add, known, ignored });
  if (text === null) return holds;
  checkSecrets({ file, texts, add, known });
  if (file.backup || file.generated || file.test || file.example || DOCS.has(file.ext)) return holds;
  const sources = units.length || isNotebook ? units : isPlainCode(file) ? [{ text, line: lineCounter(text) }] : [];
  for (const source of sources) {
    for (const { index, value, where } of findPasswords(source.text, file)) {
      if (worthHiding(value)) known.add(value);
      add('password-in-code', 'important', { file: file.path, line: source.line(index), cell: source.cell, note: where });
    }
  }
  return holds;
}

// ---------- Runs elsewhere ----------

const PARSED = { __proto__: null, json: 'JSON', ipynb: 'notebook', js: 'JavaScript', cjs: 'JavaScript' };
const JS_NOT_BROKEN = /module|import|export|await|reserved word|Unexpected token '<'|Illegal return|[Oo]ctal/;

function checkSyntax(file, text, add) {
  if (/^version https:\/\/git-lfs/.test(text)) return;
  const place = (line) => ({ file: file.path, line });
  if (file.ext === 'ipynb' || file.ext === 'json') {
    const problem = jsonProblem(text);
    if (!problem) return;
    const strict = file.ext === 'ipynb' || file.base === 'package.json';
    if (strict) add('broken-syntax', 'critical', place(problem.line));
    else if (!problem.tolerable && !TEMPLATE.test(text)) add('broken-syntax', 'important', place(problem.line));
  } else if ((file.ext === 'js' || file.ext === 'cjs') && !TEMPLATE.test(text) && !/@flow\b/.test(text)) {
    try {
      new vm.Script(text, { filename: 'file.js' }); // compiles, never runs
    } catch (error) {
      const line = Number(/^file\.js:(\d+)/.exec(error?.stack || '')?.[1]) || undefined;
      const decorator = /^\s*@\w/.test(text.split('\n')[line - 1] || '');
      if (error instanceof SyntaxError && !JS_NOT_BROKEN.test(error.message) && !decorator) add('broken-syntax', 'important', place(line));
    }
  }
}

const ANYBODY = words('user users you username yourname your_name your-name name me runner node app jovyan ubuntu vscode public default pi example test admin root vagrant runneradmin circleci travis hadoop spark airflow ec2-user someone xxx foo');
const HOME_FOLDERS = [
  /(?:^|[^A-Za-z0-9])[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}([^\\/"'`<>|:*?\r\n,;)]{1,60})/i,
  /(?<![\w.:~)}\]$%*-])(?:\/mnt)?(?:\/[a-z])?\/Users\/([A-Za-z][\w.-]{0,40})\//,
];
const LINUX_HOME = /(?<![\w.:~)}\]$%*-])\/home\/([A-Za-z][\w.-]{0,40})\/([^"'`\s]*)/;
const DRIVE = /^[A-Z]:(?:\\{1,2}|\/)(?![Pp]rogram|[Pp]ath|[Ee]x[ea]mp|[Ww]indows|[Uu]sers|msys|mingw|cygwin)\w[\w .()&-]+/;

function isPersonalPath(text, isWeb) {
  if (/\b(?:ex|e\.g|exemple|example)\s{0,2}[.:]\s{0,3}(?:[A-Za-z]:[\\/]|\/)/i.test(text)) return false; // help="ex: /home/..."
  const someone = (name) => !ANYBODY.has(name.trim().toLowerCase()) && !/^[%${[.]|\.\.\./.test(name);
  if (HOME_FOLDERS.some((shape) => { const m = shape.exec(text); return m && someone(m[1]); })) return true;
  const linux = LINUX_HOME.exec(text);
  // On a web site, "/home/products/list" is a page, not a folder.
  if (linux && someone(linux[1]) && (!isWeb || /\.(?!(?:html?|aspx?|jsp)$)\w{1,5}$|^(?:Documents|Desktop|Downloads|projects?|code|dev|repos|git)\b/.test(linux[2]))) return true;
  return /(?<!\w)\/content\/drive\/\w/.test(text);
}

// @app.route('/home/books/list'), path('/home/...'), client.get('/home/...'): addresses of a web site.
const ROUTE = /(?:\.(?:route|get|post|put|patch|delete|websocket|add_url_rule|add_api_route)|(?<![\w.])(?:path|re_path|url|redirect))\s{0,3}\(\s{0,20}$/;

function checkPersonalPaths({ file, unit, text, line, add }) {
  if (/^(?:Dockerfile|docker-compose|compose|devcontainer)/i.test(file.base)) return;
  const isWeb = JS.has(file.ext) || PAGES.has(file.ext) || file.ext === 'php';
  if (unit) {
    for (const { value, start, triple } of unit.strings) {
      if (triple || (value[0] === '/' && ROUTE.test(unit.code.slice(Math.max(0, start - 40), start)))) continue;
      if (isPersonalPath(value, isWeb) || DRIVE.test(value)) add('personal-path', 'important', { file: file.path, line: line(start), cell: unit.cell });
    }
    return;
  }
  text.split('\n').forEach((raw, index) => {
    if (raw.length > LONG_LINE || /^\s*(?:#|\/\/|\/?\*|--|;|%|::|REM\b|<!--)/i.test(raw)) return;
    const quoted = /["'`]([A-Z]:[\\/][^"'`]{2,})["'`]/.exec(raw);
    if (isPersonalPath(raw, isWeb) || (quoted && DRIVE.test(quoted[1]))) add('personal-path', 'important', { file: file.path, line: index + 1 });
  });
}

const EXTENSIONS = ['', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.d.ts', '.json', '.vue', '.svelte', '.astro', '.css', '.scss', '.node', '.wasm', '.css.ts',
  '.native.js', '.ios.js', '.android.js', '.web.js', '.native.tsx', '.ios.tsx', '.android.tsx', '.web.tsx',
  '/index.js', '/index.ts', '/index.tsx', '/index.jsx', '/index.mjs', '/index.cjs', '/index.vue', '/package.json'];
const REBUILT = /(?:^|\/)(?:node_modules|dist|build|out|target|coverage|generated|__generated__|\.next|\.nuxt|\.svelte-kit)(?:\/|$)/;

// The best answer among several possible paths: null when one is there, else a note for the reader.
function missingNote(p, wanted, candidates) {
  const answers = candidates.map((candidate) => p.lookup(candidate));
  if (answers.some(({ state }) => state === 'yes' || state === 'outside')) return null;
  const renamed = answers.find(({ state }) => state === 'case');
  if (renamed) return `${wanted}: the real name is ${renamed.actual}`;
  return answers.some(({ state }) => state === 'local') ? `${wanted} ${NOT_LOCAL}` : wanted;
}

// Is this offset inside a try block that is still open? Then the package is optional.
function inJsTry(code, at) {
  const before = code.slice(Math.max(0, at - 1000), at);
  return /\btry\s*\{/.test(before.slice(before.lastIndexOf('}') + 1));
}

function checkJsImports({ file, unit, p, add, facts }) {
  const anyLoader = /\bdefine\.amd\b/.test(unit.code); // a library made to work with or without its packages
  for (const { value, start, end } of unit.strings) {
    const isImport = /(?:\bfrom|(?:^|[;}\n])[ \t]*import)\s*$|(?<![\w.])(?:require|import|require\.resolve)\s*\(\s*$/.test(unit.code.slice(Math.max(0, start - 100), start));
    if (!isImport || !value || value.length > 300 || /^\s*\+/.test(unit.code.slice(end, end + 10)) || inJsTry(unit.code, start)) continue;
    const place = { file: file.path, line: unit.line(start) };
    if (!/^\.{1,2}(?:\/|$)/.test(value)) {
      if (!anyLoader && !/^html?$/.test(file.ext)) facts.jsImports.push({ spec: value, place });
      continue;
    }
    const wanted = value.replace(/[?#].*$/, '');
    if (/[!${}*]/.test(wanted) || REBUILT.test(wanted)) continue;
    const base = path.posix.join(dirOf(file.path), wanted);
    const swapped = /\.([cm]?)jsx?$/.test(base) ? [base.replace(/\.([cm]?)jsx?$/, '.$1ts'), base.replace(/\.jsx?$/, '.tsx')] : [];
    const note = missingNote(p, value, [...EXTENSIONS.map((extension) => base + extension), ...swapped]);
    if (note) add('missing-import-file', 'important', { ...place, note });
  }
}

const PAGE_LINK = /\s(?:src|href)\s*=\s*(["'])([^"'<>\n]{1,500})\1/gi;
// An address that starts with file:// or with a drive, in a link, a picture, a video or a style.
const LOCAL_LINK = /(?:\s(?:src|href|poster|data|data-src|srcset|action)\s{0,3}=\s{0,3}["']?|url\(\s{0,3}["']?)((?:file:\/{1,4}|[A-Za-z]:[\\/])[^"'<>()\n]{1,300})/gi;

// Is this offset inside a real tag, and not in the text of the page, such as &lt;img src="..."&gt;?
function inTag(page, at) {
  const before = page.slice(Math.max(0, at - 2000), at);
  const tag = before.slice(before.lastIndexOf('<')).replace(/"[^"]*"|'[^']*'/g, '');
  return /^<[a-z]/i.test(tag) && !tag.includes('>');
}

// "file:///C:/Users/..." and "c:\\photos" are the same kind of address.
function isLocalLink(value) {
  const target = decode(value).replace(/^file:\/{1,4}(?=[A-Za-z]:)/i, '').replace(/^file:\/\//i, '');
  return isPersonalPath(target, true) || DRIVE.test(target.charAt(0).toUpperCase() + target.slice(1));
}

function checkPage({ file, text, p, add, facts }) {
  for (const [, block] of text.matchAll(/<script[^>]{0,200}importmap[^>]{0,200}>([^<]{0,20000})</gi)) {
    for (const [, name] of block.matchAll(/"([^"\n]{1,200})"\s*:\s*"/g)) facts.importMap.push(name);
  }
  const page = pageOnly(text);
  const line = lineCounter(page);
  for (const match of page.matchAll(LOCAL_LINK)) {
    if (isLocalLink(match[1]) && (match[0][0] === 'u' || inTag(page, match.index))) add('personal-path', 'important', { file: file.path, line: line(match.index + 1) });
  }
  if (/<base\b/i.test(text)) return;
  for (const match of page.matchAll(PAGE_LINK)) {
    const wanted = decode(match[2].replace(/[?#].*$/, '').trim());
    if (/^(?:[a-z][\w+.-]*:|[/@~#])|[{}$%*+]/i.test(wanted) || !/\.\w{1,8}$/.test(wanted) || REBUILT.test(wanted)) continue;
    const note = missingNote(p, wanted, [path.posix.join(dirOf(file.path), wanted), wanted.replace(/^(?:\.{1,2}\/)+/, '')]);
    const tail = wanted.replace(/^(?:\.{1,2}\/)+/, '');
    if (!note || (!note.includes(':') && p.endsLike(tail)) || !inTag(page, match.index)) continue; // a server may give it from another folder
    add('missing-import-file', 'important', { file: file.path, line: line(match.index + 1), note });
  }
}

const decode = (text) => { try { return decodeURIComponent(text); } catch { return text; } };

const seriesOf = (folder, base) => `${folder}/*${base.slice(base.lastIndexOf('.'))}`;
const READS_DATA = /(?:\bread_(?:csv|excel|json|parquet|table|pickle|feather)|(?<![\w.])open|\bImage\.open|\b(?:np|numpy)\.load(?:txt)?|\bimread|\bjoblib\.load)\s*\(\s*$/;

function checkPython({ file, unit, p, add, facts }) {
  const lines = unit.code.split('\n');
  const place = (offset) => ({ file: file.path, line: unit.line(offset), cell: unit.cell });
  const optional = (offset) => isOptional(lines, unit.line(offset) - 1);

  for (const match of unit.code.matchAll(/(?:^|[;:])[ \t]*(?:import[ \t]+([^\n;#]{1,1000})|from[ \t]+(\.{0,20})((?:\w[\w.]*)?)[ \t]+import\b)/gm)) {
    const at = match.index + match[0].search(/import|from/);
    if (optional(at)) continue;
    if (match[2]) { checkPythonNeighbour(match[2].length, match[3], file, p, (note) => add('missing-import-file', 'important', { ...place(at), note })); continue; }
    const names = match[1] ? match[1].split(',').map((name) => /^\s*([A-Za-z_]\w*)/.exec(name)?.[1]) : [match[3].split('.')[0]];
    for (const name of names) if (name) facts.pythonImports.push({ name, place: place(at) });
  }

  for (const { value, start, end, prefix, triple } of unit.strings) {
    if (triple || value.length > 300 || !/\.\w{1,8}$/.test(value)) continue;
    const parts = value.split(/[\\/]/);
    const [folder, base] = [parts.at(-2), parts.at(-1)];
    if (folder && /[{%*]/.test(base)) facts.series.add(seriesOf(folder, base)); // f"maps/{name}.png" makes many files
    if (!READS_DATA.test(unit.code.slice(Math.max(0, start - 40), start))) { facts.mentioned.add(base); continue; }
    const after = unit.text.slice(end, end + 200);
    if (/^\s*,\s*(?:["'][^"']{0,3}[wax+]|[^()\n]{0,150}?\bmode\s*=\s*["'][^"']{0,3}[wax+])/.test(after)) { facts.mentioned.add(base); continue; }
    if (prefix.includes('f') && value.includes('{')) continue;
    if (/[{}%*$<>|]|:\/\/|^(?:[\\/~]|[A-Za-z]:)/.test(value) || /^\s*(?:\+|%|\.(?:format|replace))/.test(after) || optional(start)) continue;
    facts.readings.push({ value: value.replaceAll('\\\\', '/').replaceAll('\\', '/'), base, place: place(start) });
  }

  for (const { value, start, end } of unit.strings) {
    const before = unit.code.slice(Math.max(0, start - 30), start);
    const after = unit.text.slice(end, end + 20);
    if (!/^[A-Za-z_]\w*$/.test(value)) continue;
    const index = /\benviron\[\s*$/.test(before);
    if (index && /^\s*\]\s*=(?!=)/.test(after)) facts.envSet.add(value);
    else if (index || (/\bos\.(?:getenv|environ\.get)\(\s*$|(?<![\w.])getenv\(\s*$/.test(before) && !/^\s*,/.test(after))) facts.envReads.push({ name: value, line: lines[unit.line(start) - 1], place: place(start) });
  }
}

// from .name import x
function checkPythonNeighbour(dots, name, file, p, report) {
  if (!name) return;
  const base = path.posix.join(dirOf(file.path), '../'.repeat(dots - 1), name.replaceAll('.', '/'));
  const note = missingNote(p, `${'.'.repeat(dots)}${name}`, [`${base}.py`, base, `${base}.pyi`, `${base}.pyx`, `${base}.pyd`, `${base}.so`]);
  if (note) report(note);
}

function checkMissingData({ p, add, facts, readme }) {
  for (const { value, base, place } of facts.readings) {
    if (facts.mentioned.has(base) || readme.includes(base) || facts.series.has(seriesOf(value.split('/').at(-2) || '', base))) continue;
    const folder = value.replace(/^(?:\.{1,2}\/)+/, '').split('/').slice(0, -1).join('/');
    if (folder && readme.includes(`${folder}/`)) continue;
    const note = missingNote(p, value, parentsOf(dirOf(place.file)).map((dir) => path.posix.join(dir, value)));
    if (!note || (!note.includes(':') && p.endsLike(base))) continue;
    add('missing-data-file', 'important', { ...place, note });
  }
}

// ---------- Tests and docs ----------

function checkFocusedTests({ file, unit, add }) {
  const places = [...unit.code.matchAll(/\b(?:describe|it|test|context|suite)\.only\s*\(|\bfdescribe\s*\(/g)].map((match) => match.index);
  for (const { start } of unit.strings) if (/(?<![\w.])fit\s*\(\s*$/.test(unit.code.slice(Math.max(0, start - 10), start))) places.push(start);
  for (const at of places) add('focused-test', 'important', { file: file.path, line: unit.line(at) });
}

const NOT_A_SETTING = /^(?:NODE_ENV|PORT|HOST|HOME|PATH|CI|TEMP|TMP|TMPDIR|TERM|COLORTERM|DISPLAY|EDITOR|VISUAL|PAGER|MSYSTEM|PATHEXT|HOMEDRIVE|HOMEPATH|PROCESSOR_\w+|(?:HTTPS?|NO|ALL)_?PROXY|VIRTUAL_ENV|PYTHON\w+|JAVA_HOME|ANDROID_\w+|NODE_\w+|USER|USERNAME|USERPROFILE|SHELL|PWD|LANG|DEBUG|NO_COLOR|FORCE_COLOR|APPDATA|LOCALAPPDATA|PROGRAMFILES|SystemRoot|windir|COMSPEC|MODE|DEV|PROD|SSR|BASE_URL|(?:GITHUB_|ACTIONS_|GIT_|npm_|CLAUDE|VERCEL|XDG_)\w*)$/i;

function collectJsSettings({ file, unit, facts }) {
  let lines;
  for (const match of unit.code.matchAll(/\b(?:process\.env|import\.meta\.env)\.([A-Za-z_]\w*)(\s*=(?!=))?/g)) {
    if (match[2]) { facts.envSet.add(match[1]); continue; }
    lines ||= unit.code.split('\n');
    facts.envReads.push({ name: match[1], line: lines[unit.line(match.index) - 1], place: { file: file.path, line: unit.line(match.index) } });
  }
}

function checkSettings({ add, facts, documents }) {
  const explained = new Set(documents.match(/[A-Za-z_]\w*/g));
  for (const { name, line, place } of facts.envReads) {
    if (NOT_A_SETTING.test(name) || facts.envSet.has(name) || /\|\||\?|\bif\b|\bor\b/.test(line) || explained.has(name)) continue;
    add('env-undocumented', 'minor', { ...place, note: name });
  }
}

function checkLinks({ file, text, p, add, facts }) {
  let fence = '';
  text.split('\n').forEach((raw, index) => {
    const mark = /^\s{0,3}(?:>\s*)?(```|~~~)/.exec(raw)?.[1];
    if (mark && (!fence || fence === mark)) { fence = fence ? '' : mark; return; }
    if (fence || raw.length > LONG_LINE || /^(?: {4}|\t)\s*[^\s\-*+\d]/.test(raw)) return;
    const line = raw.replace(/`[^`]*`/g, (code) => ' '.repeat(code.length));
    const targets = [
      ...[...line.matchAll(/\]\(\s*<?([^)\s>]{1,500})>?(?:\s[^)]{0,200})?\)/g)].map((m) => m[1]),
      ...[...line.matchAll(/^\s{0,3}\[[^\]^][^\]]{0,100}\]:\s*<?([^\s>]{1,500})/g)].map((m) => m[1]),
      ...[...line.matchAll(/<(?:img|a|source)\b[^>]{0,500}?\s(?:src|href)\s*=\s*["']([^"']{1,500})["']/gi)].map((m) => m[1]),
    ];
    for (const target of new Set(targets)) {
      const wanted = decode(target.replace(/[?#].*$/, ''));
      if (/^(?:file:\/\/|[A-Za-z]:[\\/])/i.test(wanted)) {
        if (isLocalLink(wanted)) add('broken-link', isReadmeName(file.base) ? 'important' : 'minor', { file: file.path, line: index + 1, note: `${wanted}: this address exists only on one computer` });
        continue;
      }
      if (!wanted || /^(?:[a-z][a-z0-9+.-]*:|\/\/)|[{}$<(|\\]/i.test(wanted)) continue;
      if (!/[/.]/.test(wanted) && !/^[A-Z][A-Z_-]+$/.test(wanted)) continue;
      const readme = isReadmeName(file.base);
      if (wanted.startsWith('/') && !readme) continue; // the root of a documentation site
      facts.links++;
      const base = wanted.startsWith('/') ? wanted.slice(1) : path.posix.join(dirOf(file.path), wanted);
      const note = missingNote(p, wanted, readme ? [base] : [base, `${base}.md`, `${base}.mdx`, base.replace(/\.html$/, '.md'), `${base}/index.md`]);
      if (note) add('broken-link', readme ? 'important' : 'minor', { file: file.path, line: index + 1, note });
    }
  });
}

const UNTOUCHED = /This template provides a minimal setup|This project was bootstrapped with \[Create React App\]|This is a \[Next\.js\]\([^)]*\) project bootstrapped/;
const HOW_TO = /```|~~~|<code|^(?: {4}|\t)\S|\b(?:install|installation|installer|run|usage|start|launch|lancer|utilisation|démarrer|exécuter|getting started)\b/im;

function checkReadme({ p, add, project }) {
  const readme = p.files.filter((file) => isReadmeName(file.base) && ['', 'docs', '.github'].includes(dirOf(file.path)) && !file.backup).sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.length - b.path.length)[0];
  if (!readme) { add('no-readme', 'important'); return ''; }
  const text = p.text(readme) || '';
  if (text.trim().length < 200) add('thin-readme', 'minor', { file: readme.path, note: 'it is almost empty' });
  else if (UNTOUCHED.test(text.slice(0, 600)) && text.length < 6000) add('thin-readme', 'minor', { file: readme.path, note: 'it is still the text of the template' });
  else if (!HOW_TO.test(text)) add('thin-readme', 'minor', { file: readme.path });
  project.readme = true;
  return text;
}

// ---------- Whole project ----------

const CI_FILES = /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.yml|\.circleci\/.+|azure-pipelines\.yml|Jenkinsfile|\.travis\.yml|bitbucket-pipelines\.yml|\.drone\.yml|appveyor\.yml)$/;

function checkTests({ p, add, facts, packages, project }) {
  const tests = p.files.filter((file) => file.test && !file.backup && !file.generated && (PROGRAM.has(file.ext) || file.ext === 'ipynb'));
  project.tests = tests.length + facts.inlineTests;
  project.testsApply = project.tests > 0 || (facts.codeFiles >= 3 && facts.codeLines >= 100);
  if (!project.testsApply) return;
  if (!project.tests) { add('no-tests', 'important'); return; }
  const script = [...packages.values()].map(({ file, data }) => ({ file, test: data.scripts?.test }));
  if (tests.some((file) => JS.has(file.ext)) && script.length && !script.some(({ test }) => typeof test === 'string' && !/no test specified/.test(test))) {
    add('no-test-command', 'minor', { file: script[0].file.path });
  }
  project.ci = [...p.listed].some((rel) => CI_FILES.test(rel));
  if (!project.ci && p.hasRemote()) add('no-ci', 'minor');
}

// Names that say enough: for old versions, only the name is known.
const SECRET_FILE = /^(?:id_(?:rsa|dsa|ecdsa|ed25519)|credentials\.json|.{0,100}(?:service[-_]?account|adminsdk).{0,100}\.json)$/i;

function checkGit({ p, add, packages, project }) {
  const tracked = new Set(p.files.filter((file) => file.tracked).map((file) => file.path));
  const history = p.history();
  if (history === null) p.notes.push('The Git history was too long to read, so old versions were not checked for secret files.');
  for (const name of history || []) {
    const base = name.split('/').at(-1);
    if ((isEnv(base) || SECRET_FILE.test(base)) && !tracked.has(name)) add('secret-in-history', 'important', { file: name, note: 'in old versions' });
  }

  for (const { path: folder, count, tracked: saved } of p.junk) {
    const cache = /(?:^|\/)(?:__pycache__|\.pytest_cache|\.ipynb_checkpoints)$/.test(folder);
    if (saved) add('junk-committed', cache ? 'minor' : 'important', { file: folder, note: `${count.toLocaleString('en')} ${count === 1 ? 'file' : 'files'}` });
    else if (!cache) add('gitignore-gaps', 'important', { file: folder });
  }
  for (const file of p.files) {
    if (file.tracked && /^(?:\.DS_Store|Thumbs\.db|~\$.*)$/.test(file.base)) add('junk-committed', 'minor', { file: file.path });
  }

  project.licence = [...p.listed].some((rel) => /^(?:licen[cs]e|copying|unlicense)(?:[.-][^/]*)?$/i.test(rel));
  if (!project.licence && packages.get('')?.data.private !== true) add('no-license', 'minor');
}

// Simple reading of "*.bin filter=lfs" lines. More than 4 stars is not a real pattern, only a way to be slow.
function lfsPatterns(p) {
  const file = p.files.find((f) => f.path === '.gitattributes');
  return ((file && p.text(file)) || '').split('\n').filter((line) => /filter=lfs/.test(line) && line.split('*').length <= 5).map((line) => {
    const glob = line.trim().split(/\s+/)[0].slice(0, 200);
    const body = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, (stars) => (stars.length > 1 ? '.*' : '[^/]*')).replace(/\?/g, '[^/]');
    return new RegExp(glob.includes('/') ? `^${body.replace(/^\//, '')}$` : `(?:^|/)${body}$`);
  });
}

function checkSizes({ p, add }) {
  const lfs = lfsPatterns(p);
  for (const file of p.files) {
    const size = file.size / (1024 * 1024);
    if (size <= 50 || file.backup || (p.mode === 'git' && !file.tracked) || lfs.some((pattern) => pattern.test(file.path))) continue;
    add('huge-file', size > 100 ? 'critical' : 'important', { file: file.path, note: `${Math.round(size)} MiB` });
  }
}

function describeStack(p) {
  const count = { __proto__: null };
  const names = { __proto__: null, py: 'Python', ipynb: 'Jupyter', js: 'JavaScript', cjs: 'JavaScript', mjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', vue: 'Vue', svelte: 'Svelte', html: 'HTML', java: 'Java', kt: 'Kotlin', c: 'C', cpp: 'C++', cs: 'C#', go: 'Go', rs: 'Rust', rb: 'Ruby', php: 'PHP', swift: 'Swift', r: 'R', dart: 'Dart', sol: 'Solidity', sql: 'SQL', sh: 'Shell', ps1: 'PowerShell', tex: 'LaTeX' };
  for (const file of p.files) if (names[file.ext] && !file.backup && !file.generated) count[names[file.ext]] = (count[names[file.ext]] || 0) + 1;
  return Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name);
}

// "a", "a or b", "a, b or c"
const enumerate = (list, word) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} ${word} ${list.at(-1)}` : list.join(''));

// Each line is said only when it was checked and when no problem says the contrary.
function goodNews({ found, facts, project, p, dependencies }) {
  const clean = (...ids) => !ids.some((id) => found.has(id));
  const parsed = [...facts.parsed].filter((kind) => kind !== 'notebook' || clean('notebook-error')).sort();
  const hidden = facts.ignoredSecrets;
  const names = enumerate(hidden.length > 4 ? [...hidden.slice(0, 3), `${hidden.length - 3} more files`] : hidden, 'and');
  const [holds, them] = hidden.length > 1 ? ['hold', 'them'] : ['holds', 'it'];
  const noSecret = p.mode === 'git' && (hidden.length || !p.hidden.complete) ? 'The files that Git keeps hold no known secret key or password.'
    : p.hidden.complete && 'No secret key or password was found in the files.';
  return [
    !facts.openSecret && clean('secret-in-code', 'password-in-code', 'env-committed', 'key-file-committed', 'secret-in-history', 'private-file') && noSecret,
    hidden.length > 0 && `Git ignores ${names}, which ${holds} private keys or passwords. Do not include ${them} if you zip the folder.`,
    parsed.length > 0 && clean('broken-syntax', 'merge-conflict') && `No broken ${enumerate(parsed, 'or')} file was found.`,
    facts.jsImports.length + facts.pythonImports.length > 0 && clean('missing-import-file', 'missing-data-file', 'personal-path') && 'No missing project file and no personal folder was found in the code.',
    facts.notebooks > 0 && !facts.brokenNotebook && clean('notebook-error') && 'The notebooks are saved without errors.',
    (dependencies.python.used || dependencies.javascript.used) && clean('no-dependency-file', 'undeclared-import') && 'Every package used is listed.',
    project.tests > 0 && clean('focused-test') && `It has automated tests (${project.tests} ${project.tests === 1 ? 'file' : 'files'}).`,
    project.ci && 'The tests can run by themselves on a server.',
    project.readme && clean('thin-readme') && (facts.links > 0 && clean('broken-link') ? 'It has a README, and every link to a file works.' : 'It has a README that says how to start.'),
    project.licence && 'It has a licence.',
    p.mode === 'git' && clean('junk-committed', 'gitignore-gaps', 'huge-file', 'env-committed', 'key-file-committed', 'leftover-copies') && 'Git keeps only useful files.',
  ].filter(Boolean);
}

function runChecks(p) {
  const found = new Map();
  const known = new Set();
  const facts = { pythonImports: [], jsImports: [], installed: [], importMap: [], readings: [], envReads: [], envSet: new Set(), mentioned: new Set(), series: new Set(), pythonModules: new Set(), codeFiles: 0, codeLines: 0, inlineTests: 0, notebooks: 0, brokenNotebook: false, parsed: new Set(), links: 0, openSecret: false, ignoredSecrets: [] };
  const project = {};
  // detail: an exact text for the end of the fix, such as the packages to add.
  const add = (id, severity, place, detail) => {
    const finding = found.get(id) || { id, places: [], details: [], seen: new Set() };
    const key = place && JSON.stringify([place.file, place.line, place.cell, place.note]);
    if (!place) finding.severity = severity;
    else if (!finding.seen.has(key)) finding.places.push({ ...place, severity });
    finding.seen.add(key);
    if (detail && !finding.details.includes(detail)) finding.details.push(detail);
    found.set(id, finding);
  };

  for (const rel of p.listed) {
    if (!rel.endsWith('.py')) continue;
    for (const part of rel.slice(0, -3).split('/')) facts.pythonModules.add(part);
  }

  const inspect = (file) => {
    const text = p.text(file);
    if (file.backup) add('leftover-copies', 'minor', { file: file.backup });
    const parts = unitsOf(file, text ?? '');
    if (checkEverySecret({ file, text, parts, p, add, known })) facts.openSecret = true;
    if (text === null || file.backup || file.generated) return;
    const { units, errors, installed, isNotebook, isBroken } = parts;

    if (file.test) {
      if (JS.has(file.ext)) for (const unit of units) checkFocusedTests({ file, unit, add });
      return;
    }
    if (file.example) return;
    if (file.ext === 'md' || file.ext === 'mdx' || file.ext === 'markdown') checkLinks({ file, text, p, add, facts });
    if (DOCS.has(file.ext)) return;

    const conflict = /^<<<<<<< /m.exec(text);
    if (conflict && /^>>>>>>> /m.test(text)) add('merge-conflict', 'critical', { file: file.path, line: lineCounter(text)(conflict.index) });
    else checkSyntax(file, text, add);
    if (PARSED[file.ext]) facts.parsed.add(PARSED[file.ext]);

    if (PROGRAM.has(file.ext)) {
      facts.codeFiles++;
      facts.codeLines += text.split('\n').filter((line) => line.trim()).length;
      if (file.ext === 'rs' && /#\[(?:cfg\()?test\b/.test(text)) facts.inlineTests++;
    }
    if (isNotebook) facts.notebooks++;
    facts.brokenNotebook ||= Boolean(isBroken);
    facts.installed.push(...installed);
    for (const { cell, name, line } of errors) {
      add('notebook-error', name === 'KeyboardInterrupt' ? 'minor' : 'important', { file: file.path, line: line || undefined, cell, note: /^[A-Za-z]\w{0,60}$/.test(name) ? name : 'error' });
    }

    for (const unit of units) {
      const line = (offset) => unit.line(offset);
      const context = { file, unit, text: unit.text, line, cell: unit.cell, p, add, facts };
      checkPersonalPaths(context);
      if (unit.lang === 'py') checkPython(context);
      else {
        checkJsImports(context);
        collectJsSettings(context);
      }
    }
    if (PAGES.has(file.ext)) checkPage({ file, text, p, add, facts });
    if (!units.length && !isNotebook && isPlainCode(file)) {
      checkPersonalPaths({ file, text, add });
      for (const name of text.match(/[\w.-]{1,100}\.\w{1,8}\b/g) || []) facts.mentioned.add(name);
    }
  };
  // A private file that .gitignore hides. Without Git, it is sent like any other file. With Git, it is only good to know.
  const inspectHidden = (file) => {
    const text = p.text(file);
    const about = { file, text, parts: unitsOf(file, text ?? ''), p, known, ignored: true };
    if (p.mode === 'folder') { checkEverySecret({ ...about, add }); return; }
    let holds = false;
    checkEverySecret({ ...about, add: () => { holds = true; } });
    if (holds) facts.ignoredSecrets.push(file.path);
  };

  for (const [files, look] of [[p.files, inspect], [p.hidden.files, inspectHidden]]) {
    for (const file of files) {
      try { look(file); } catch { p.skipped.unreadable++; } // one strange file must not stop the scan
    }
  }

  const readme = checkReadme({ p, add, project });
  const documents = p.files.filter((file) => isEnvTemplate(file.base) || file.doc || /^(?:docker-)?compose[\w.-]*\.ya?ml$/.test(file.base)).map((file) => p.text(file) || '').join('\n');
  checkMissingData({ p, add, facts, readme: readme.slice(0, 100000) }); // searched once per data file
  checkSettings({ add, facts, documents });
  const dependencies = checkDependencies({ p, add, facts });
  const { packages } = dependencies;
  checkTests({ p, add, facts, packages, project });
  if (p.mode === 'git') checkGit({ p, add, packages, project });
  checkSizes({ p, add });
  if (p.parentRepo === 'larger') p.notes.push('This folder is part of a larger repository, so the Git and licence checks did not run.');
  else if (p.ownGit === false) {
    if (p.parentRepo === 'home') add('no-own-git', 'important', undefined, ' Today, "git add" here would go to the repository of your home folder');
    else add('no-own-git', 'minor');
  }

  const findings = [...found.values()].map((finding) => {
    const places = finding.places.sort((a, b) => RANK[b.severity] - RANK[a.severity] || (a.file === b.file ? (a.cell || 0) - (b.cell || 0) || (a.line || 0) - (b.line || 0) : a.file < b.file ? -1 : 1));
    return { ...finding, places };
  });
  return { findings, known: [...known], stack: describeStack(p), applicable: { dependencies: dependencies.applicable, tests: project.testsApply }, healthy: goodNews({ found, facts, project, p, dependencies }) };
}

module.exports = { runChecks, RANK };
