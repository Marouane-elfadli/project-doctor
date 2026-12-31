'use strict';
// Lists and reads the files of a project. Read-only: nothing is written, no link is followed,
// and nothing named by the scanned project is ever run.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isPrivateName } = require('./private.cjs');

const MAX_FILES = 20000;
const MAX_TEXT = 1024 * 1024;
const MAX_NOTEBOOK = 20 * MAX_TEXT;
const MAX_CACHE = 150 * MAX_TEXT;
const MAX_HIDDEN = 300;

const JUNK = new Set(['node_modules', '.venv', 'venv', '__pycache__', '.pytest_cache', '.ipynb_checkpoints']);
const GENERATED = new Set(['dist', 'build', 'out', 'target', '.next', 'coverage', 'vendor', 'graphify-out', '.idea', '.vscode']);
const VENDORED = /^[A-Za-z][\w.-]*-v?\d+\.\d+(?:\.\d+)*$/; // bootstrap-3.4.1
const BINARY = new Set(('png jpg jpeg gif webp ico bmp tif tiff psd ai pdf zip gz tar rar 7z xz jar war apk aab exe dll so dylib bin dat pyc pyd '
  + 'class o a lib obj wasm woff woff2 ttf otf eot mp3 mp4 mov avi mkv wav ogg flac webm glb fbx blend npy npz pkl pickle joblib pt pth h5 hdf5 onnx '
  + 'parquet feather sqlite sqlite3 db xls xlsx doc docx ppt pptx p12 pfx jks keystore').split(' '));
const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'poetry.lock', 'uv.lock', 'Pipfile.lock', 'pdm.lock', 'composer.lock', 'Cargo.lock', 'Gemfile.lock', 'go.sum']);
const DOCS = new Set(['md', 'mdx', 'markdown', 'rst', 'txt', 'adoc', 'tex']);

const inside = (root, target) => {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

// Windows looks in the current folder before PATH, so a project could plant its own git.exe.
// This returns a full path from PATH, never one from inside the project.
function findProgram(name, root, search = process.env.PATH || '') {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  for (const entry of search.split(path.delimiter)) {
    const dir = entry.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir) || inside(root, dir)) continue;
    const full = path.join(dir, file);
    try {
      if (fs.statSync(full).isFile()) return full;
    } catch { /* not in this folder */ }
  }
  return null;
}

// The scanned repository can name programs in its own config (core.fsmonitor, gpg.program, hooks)
// and remote addresses. These options and gitEnvironment() switch all of them off. The ceiling stops Git from using
// the repository of a parent folder when this one is broken.
// GIT_ALLOW_PROTOCOL wins over the "protocol.*.allow" lines of the repository, and old versions of Git know it.
function gitEnvironment(root) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  return { ...env, GIT_ALLOW_PROTOCOL: 'none', GIT_NO_LAZY_FETCH: '1', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_CEILING_DIRECTORIES: path.dirname(root) };
}

function runGit(root, args) {
  const program = findProgram('git', root);
  if (!program) throw new Error('Git is not installed');
  return execFileSync(program, [
    '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', '-c', 'core.hooksPath=/dev/null',
    '-c', 'log.showSignature=false', '-c', 'protocol.allow=never', '--no-pager', '-C', root, ...args,
  ], {
    cwd: path.dirname(program), encoding: 'utf8', timeout: 10000, maxBuffer: 128 * MAX_TEXT, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    env: gitEnvironment(root),
  });
}
const lines0 = (text) => text.split('\0').filter(Boolean);

const readOr = (file, fallback) => { try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; } };

// A .git that sends Git to a network share would make Windows connect to that server.
// The configuration can also include other files, which we do not read: then we do without Git.
const isShare = (text) => /^[ \t]*[\\/]{2}/m.test(text);
function configPointsToNetwork(text) {
  if (/\[\s*include/i.test(text)) return true;
  return text.replace(/\\\r?\n/g, '').split(/\r?\n/).some((line) => {
    const [, key, value] = /^\s*(?:\[[^\]]*\]\s*)*([\w-]+)\s*=(.*)$/.exec(line) || [];
    return key && !/url$/i.test(key) && isShare(value.replace(/"/g, ''));
  });
}

function gitPointsToNetwork(root) {
  const dot = path.join(root, '.git');
  const link = readOr(dot, '').replace(/^\s*gitdir:/, '').trim(); // .git can be a file that names the real folder
  if (isShare(link)) return true;
  const own = link ? path.resolve(root, link) : dot;
  const common = readOr(path.join(own, 'commondir'), '').trim();
  if (isShare(common)) return true;
  return [own, path.resolve(own, common)].some((dir) => isShare(readOr(path.join(dir, 'objects', 'info', 'alternates'), ''))
    || ['config', 'config.worktree'].some((name) => configPointsToNetwork(readOr(path.join(dir, name), ''))));
}

function kindOfGit(root) {
  try {
    const stat = fs.lstatSync(path.join(root, '.git'));
    return stat.isSymbolicLink() || gitPointsToNetwork(root) ? 'unsafe' : 'yes';
  } catch { return 'no'; }
}

// 'home', 'larger' or null: is this folder inside another repository?
function findParentRepo(root, home) {
  for (let dir = path.dirname(root), last = root; dir !== last; last = dir, dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) return path.relative(home, dir) === '' ? 'home' : 'larger';
  }
  return null;
}

// Simple names from the .gitignore at the root, for folders that do not use Git.
function ignoredNames(root) {
  return new Set(readOr(path.join(root, '.gitignore'), '').split(/\r?\n/)
    .map((line) => line.trim().replace(/^\//, '').replace(/\/$/, ''))
    .filter((line) => line && !/[#!*?[\]/\\]/.test(line)));
}

// Reads the folders one by one. ignored: names to leave out. wanted: which files to keep.
// closed: the folders that could not be opened. complete: false when the limit stopped the reading.
function walk(root, limit, ignored, wanted = () => true) {
  const found = [];
  const listed = new Set();
  const closed = [];
  const folders = [''];
  let seen = 0;
  while (folders.length && seen <= limit) {
    const folder = folders.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(root, folder), { withFileTypes: true }); } catch { closed.push(folder); continue; }
    if (folder && entries.some((entry) => entry.name === 'pyvenv.cfg')) continue;
    for (const entry of entries) {
      const rel = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.name === '.git' || ignored.has(entry.name)) continue;
      if (entry.isDirectory()) {
        if (!JUNK.has(entry.name) && !GENERATED.has(entry.name) && !isSkillFolder(rel)) folders.push(rel);
      } else {
        if (entry.isFile()) seen++;
        if (!wanted(entry.name)) continue;
        listed.add(rel);
        if (entry.isFile()) found.push(rel);
      }
    }
  }
  return { found, listed, closed, complete: !folders.length };
}

const isSkillFolder = (rel) => /(?:^|\/)\.(?:claude|agents)\/skills(?:\/|$)/.test(rel);

function listWithGit(root) {
  const tracked = new Set(lines0(runGit(root, ['ls-files', '-z'])));
  const all = [...new Set([...tracked, ...lines0(runGit(root, ['ls-files', '-z', '-co', '--exclude-standard']))])];
  const venvs = all.filter((rel) => /\/pyvenv\.cfg$/.test(rel)).map((rel) => rel.slice(0, -11));
  const junk = new Map();
  const found = [];
  for (const rel of all) {
    if (isSkillFolder(rel)) continue;
    const parts = rel.split('/');
    const at = parts.slice(0, -1).findIndex((part) => JUNK.has(part));
    const folder = at >= 0 ? parts.slice(0, at + 1).join('/') : venvs.find((venv) => rel.startsWith(`${venv}/`));
    if (!folder) { found.push(rel); continue; }
    const entry = junk.get(folder) || { path: folder, count: 0, tracked: false };
    entry.count++;
    entry.tracked ||= tracked.has(rel);
    junk.set(folder, entry);
  }
  return { found, listed: new Set(all), tracked, junk: [...junk.values()] };
}

// The path of the backup (a file or its whole folder), or null.
function backupPath(rel, listed) {
  const parts = rel.split('/');
  const folder = parts.slice(0, -1).findIndex((part) => /^backup-/i.test(part) || / - Cop(?:y|ie)(?: \(\d+\))?$/i.test(part));
  if (folder >= 0) return parts.slice(0, folder + 1).join('/');
  const base = parts.at(-1);
  if (/\.(?:bak|old|orig)$|~$|^Cop(?:y of|ie de) | - Cop(?:y|ie)(?: \(\d+\))?(?:\.[^.]+)?$/i.test(base)) return rel;
  const numbered = / \(\d+\)(?=\.[^.]+$|$)/;
  return numbered.test(base) && listed.has([...parts.slice(0, -1), base.replace(numbered, '')].join('/')) ? rel : null;
}

// Is every folder above this file a real folder, not a link to another place?
function makeFolderCheck(root) {
  const seen = new Map([['', true]]);
  const isReal = (dir) => {
    if (!seen.has(dir)) {
      let real = false;
      try { real = isReal(dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '') && fs.lstatSync(path.join(root, dir)).isDirectory(); } catch { /* deleted */ }
      seen.set(dir, real);
    }
    return seen.get(dir);
  };
  return isReal;
}

function describe(root, rel, tracked, listed, isReal) {
  if (!isReal(rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')) return null;
  const abs = path.join(root, rel);
  let stat;
  try { stat = fs.lstatSync(abs); } catch { return null; } // deleted since the last commit
  if (!stat.isFile()) return null; // a link or a nested repository
  const base = rel.slice(rel.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  const folders = rel.split('/').slice(0, -1);
  return {
    path: rel, base, ext, abs, size: stat.size, tracked,
    backup: backupPath(rel, listed),
    generated: folders.some((part) => GENERATED.has(part) || VENDORED.test(part)),
    test: folders.some((part) => /^(?:tests?|__tests__|__mocks__|specs?|fixtures|e2e|cypress)$/i.test(part))
      || /^test_.*\.py$|^conftest\.py$|_test\.\w+$|\.(?:test|spec)\.\w+$|(?:Test|Tests|Spec)\.(?:java|kt|cs|swift|scala|php)$/.test(base),
    example: folders.some((part) => /^(?:examples?|samples?)$/i.test(part)),
    doc: DOCS.has(ext) && !/^requirements/i.test(base),
  };
}

function decode(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString('utf16le').slice(1);
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return Buffer.from(buffer.subarray(0, buffer.length & ~1)).swap16().toString('utf16le').slice(1);
  if (buffer.subarray(0, 8000).includes(0)) return null;
  const text = buffer.toString('utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function loadProject(folder, { limit = MAX_FILES, home = os.homedir() } = {}) {
  const root = path.resolve(folder);
  const notes = [];
  let list = null;
  const git = kindOfGit(root);
  if (git === 'yes') {
    try { list = listWithGit(root); } catch { /* reported just below */ }
  }
  const mode = list ? 'git' : 'folder';
  if (!list && git !== 'no') notes.push('Git could not be used here (not installed, too slow or not safe), so the folder was read directly and the Git checks did not run.');
  list ||= walk(root, limit, ignoredNames(root));

  const sorted = list.found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const truncated = sorted.length > limit;
  if (truncated) notes.push(`This project is very large: only the first ${limit.toLocaleString('en')} files were checked.`);
  const isReal = makeFolderCheck(root);
  const listed = list.listed;
  const files = sorted.slice(0, limit).map((rel) => describe(root, rel, list.tracked?.has(rel) || false, listed, isReal)).filter(Boolean);

  // Files with a private name that .gitignore hides from the list above. They are still in the folder when it is zipped.
  const all = walk(root, limit * 10, new Set(), isPrivateName);
  const unlisted = all.found.filter((rel) => !listed.has(rel)).sort();
  const hidden = {
    files: unlisted.slice(0, MAX_HIDDEN).map((rel) => describe(root, rel, false, listed, isReal)).filter(Boolean),
    complete: all.complete && unlisted.length <= MAX_HIDDEN,
  };
  if (all.closed.length) {
    const [names, one] = [all.closed.slice(0, 3).join(', '), all.closed.length === 1];
    notes.push(`${all.closed.length} ${one ? 'folder' : 'folders'} could not be opened, so ${one ? 'its' : 'their'} files were not checked: ${names}${all.closed.length > 3 ? '...' : '.'}`);
  }
  const lower = new Map([...listed].map((rel) => [rel.toLowerCase(), rel]));
  const folders = new Set();
  for (const rel of listed) for (let i = rel.lastIndexOf('/'); i > 0; i = rel.lastIndexOf('/', i - 1)) folders.add(rel.slice(0, i));

  // Does a listed file end with this path, in any folder?
  let endings;
  const endsLike = (tail) => {
    if (!endings) {
      endings = new Set();
      for (const rel of listed) for (let i = rel.indexOf('/'); i !== -1; i = rel.indexOf('/', i + 1)) endings.add(rel.slice(i + 1));
    }
    return endings.has(tail);
  };

  const disk = new Map();
  const entriesOf = (dir) => {
    if (!disk.has(dir)) {
      const names = new Map();
      const anyCase = new Map();
      try {
        for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
          const name = entry.name.normalize('NFC');
          names.set(name, entry);
          anyCase.set(name.toLowerCase(), entry);
        }
      } catch (error) {
        disk.set(dir, { names, anyCase, closed: !['ENOENT', 'ENOTDIR'].includes(error.code) });
        return disk.get(dir);
      }
      disk.set(dir, { names, anyCase });
    }
    return disk.get(dir);
  };

  // Does this path exist? 'yes', 'case' (different capitals), 'local' (ignored by Git), 'no', or 'outside' (not in the project, or not readable).
  const lookup = (target) => {
    if (/^(?:[\\/]{2}|[A-Za-z]:)/.test(target)) return { state: 'outside' };
    const rel = path.posix.normalize(target.replaceAll('\\', '/')).replace(/^\/|\/$/g, '');
    if (rel === '..' || rel.startsWith('../')) return { state: 'outside' };
    if (rel === '.' || rel === '' || listed.has(rel) || folders.has(rel)) return { state: 'yes' };
    if (lower.has(rel.toLowerCase())) return { state: 'case', actual: lower.get(rel.toLowerCase()) };
    let actual = '';
    for (const part of rel.split('/')) {
      const wanted = part.normalize('NFC');
      const { names, anyCase, closed } = entriesOf(actual);
      if (closed) return { state: 'outside' }; // this folder cannot be opened: nothing can be said
      const entry = names.get(wanted) || anyCase.get(wanted.toLowerCase());
      if (!entry) return { state: 'no' };
      actual = actual ? `${actual}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) return { state: 'yes' };
    }
    if (actual.normalize('NFC') !== rel.normalize('NFC')) return { state: 'case', actual };
    return { state: mode === 'git' ? 'local' : 'yes' };
  };

  const cache = new Map();
  let cached = 0;
  const skipped = { unreadable: 0, big: 0 };
  const text = (file) => {
    if (cache.has(file.path)) return cache.get(file.path);
    let value = null;
    if (!BINARY.has(file.ext) && !LOCKFILES.has(file.base) && !/\.min\.\w+$|\.map$/.test(file.base)) {
      if (file.size > (file.ext === 'ipynb' ? MAX_NOTEBOOK : MAX_TEXT)) skipped.big++;
      else try { value = decode(fs.readFileSync(file.abs)); } catch { skipped.unreadable++; }
    }
    if (cached < MAX_CACHE || value === null) {
      cached += value?.length || 0;
      cache.set(file.path, value);
    }
    return value;
  };

  const optional = (args) => { try { return runGit(root, args); } catch { return null; } };
  return {
    root, mode, notes, truncated, files, hidden, listed, lookup, endsLike, text,
    name: path.basename(root) || 'project',
    junk: list.junk || [],
    ownGit: git !== 'no',
    parentRepo: git === 'no' ? findParentRepo(root, home) : null,
    skipped,
    hasRemote: () => mode === 'git' && Boolean(optional(['remote'])?.trim()),
    // Every file name ever added, or null when Git could not say it in time.
    history: () => {
      const out = mode === 'git' ? optional(['log', '--all', '--no-show-signature', '--no-renames', '--no-ext-diff', '--no-textconv', '--diff-filter=A', '--format=', '--name-only', '-z']) : '';
      return out === null ? null : [...new Set(lines0(out).map((name) => name.trim()))];
    },
    // The text of a lockfile, which text() refuses.
    lockText: (file) => (file.size <= MAX_NOTEBOOK ? readOr(file.abs, '') : ''),
  };
}

module.exports = { gitEnvironment, loadProject, findProgram, inside, LOCKFILES, DOCS };
