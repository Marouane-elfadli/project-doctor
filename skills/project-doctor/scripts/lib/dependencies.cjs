'use strict';
// The five dependency rules: are the packages listed, with their versions, for other people?
const path = require('node:path');
const { builtinModules } = require('node:module');
const { STDLIB, ALIASES, COMES_WITH, HOSTED } = require('./python-names.cjs');

const same = (name) => name.toLowerCase().replace(/[._]/g, '-');
const dirOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const parentsOf = (dir) => (dir === '' ? [''] : [dir, ...parentsOf(dirOf(dir))]);
const list = (names, max = 12) => names.slice(0, max).join(', ') + (names.length > max ? ` and ${names.length - max} more` : '');
const lineWith = (text, word) => text.split('\n').findIndex((line) => line.includes(word)) + 1 || undefined;

const JS_LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb'];
const PYTHON_LOCKS = ['poetry.lock', 'uv.lock', 'Pipfile.lock', 'pdm.lock'];

// Each line of a requirements file: { name, line, pinned, local }.
function readRequirements(text) {
  return text.split(/\r?\n/).flatMap((raw, index) => {
    const value = raw.replace(/(?:^|\s)#.*$/, '').trim();
    if (!value || value.startsWith('-')) return [];
    const name = /^[A-Za-z0-9][\w.-]*/.exec(value)?.[0] || '';
    const local = /@\s*file:|^file:|^[A-Za-z]:[\\/]|^\/(?:home|Users)\//.test(value);
    return [{ name: same(local && !value.includes('@') ? '' : name), line: index + 1, pinned: /[=<>~!@]|:\/\//.test(value) || /^[./]/.test(value), local }];
  });
}

const isRequirements = (file) => /^(?:requirements|constraints|reqs?)[\w.-]*\.(?:txt|in)$/i.test(file.base) || /(?:^|\/)requirements\/[^/]+\.(?:txt|in)$/i.test(file.path);

// Files such as pyproject.toml count only when they really list packages.
const LISTS_PACKAGES = {
  __proto__: null, // the key is the name of a scanned file
  'pyproject.toml': /^[ \t]*\w+[ \t]*=[ \t]*\[|\[(?:tool\.poetry|dependency-groups|project\.optional)[^\]]*\]/m,
  'setup.py': /install_requires|requirements/,
  'setup.cfg': /install_requires/,
  Pipfile: /\[packages\]/,
  'environment.yml': /dependencies:/, 'environment.yaml': /dependencies:/, 'conda.yml': /dependencies:/, 'conda.yaml': /dependencies:/,
};

// One place per package and per file. create: the file to make when the project has none.
// installed: packages that a notebook installs by itself. They are no problem, but the new file must have them too.
function reportMissing(add, create, missing, installed = []) {
  const names = [...new Set([...missing.map(({ name }) => name), ...(create ? installed : [])])].sort();
  const seen = new Set();
  for (const { name, place, minor } of missing) {
    const key = `${name} ${place.file}`;
    if (seen.has(key)) continue;
    seen.add(key);
    add(create ? 'no-dependency-file' : 'undeclared-import', minor && !create ? 'minor' : 'important', { ...place, note: name }, create ? `${create} with ${list(names)}` : list(names));
  }
}

function checkPython({ p, add, facts, files }) {
  const requirements = files.filter(isRequirements).map((file) => ({ file, entries: readRequirements(p.text(file) || '') }));
  const others = files.filter((file) => LISTS_PACKAGES[file.base]?.test(p.text(file) || ''));
  const locks = files.filter((file) => PYTHON_LOCKS.includes(file.base));
  const declared = new Set(facts.installed.map(same));
  for (const { entries } of requirements) for (const { name } of entries) declared.add(name);
  for (const file of others) for (const word of p.text(file).match(/[A-Za-z0-9][\w.-]*/g) || []) declared.add(same(word));
  const locked = new Set(locks.flatMap((file) => (p.lockText(file).match(/[A-Za-z0-9][\w.-]*/g) || []).map(same)));

  const provides = (names, set) => names.some((name) => set.has(name) || set.has(`python-${name}`) || set.has(`${name}-python`) || set.has(`py${name}`));
  const packagesOf = (name) => (ALIASES[name] || [name]).map(same);
  const isLocal = (name) => facts.pythonModules.has(name) || [`${name}.py`, `${name}/__init__.py`].some((file) => p.lookup(file).state !== 'no');
  const thirdParty = facts.pythonImports.filter(({ name }) => !name.startsWith('_') && !STDLIB.has(name) && !HOSTED.has(name) && !isLocal(name));
  // google-cloud-storage gives google and google-cloud
  const families = new Set([...declared].flatMap((name) => [...name.matchAll(/-/g)].map(({ index }) => name.slice(0, index))));
  const missing = thirdParty.filter(({ name }) => {
    const names = packagesOf(name);
    return !provides(names, declared) && !families.has(names[0]);
  });

  const hasFile = requirements.length > 0 || others.length > 0;
  const comesAlong = (name) => provides(packagesOf(name), locked) || (COMES_WITH[name] || []).some((parent) => declared.has(parent));
  reportMissing(add, hasFile ? null : 'requirements.txt', missing.map(({ name, place }) => ({ name: packagesOf(name)[0], place, minor: comesAlong(name) })), facts.installed.map(same));

  for (const { file, entries } of requirements) {
    for (const { line } of entries.filter((entry) => entry.local)) add('local-path-requirement', 'important', { file: file.path, line });
    const loose = entries.filter((entry) => !entry.pinned);
    if (!locks.length && loose.length * 2 > entries.length) for (const { line, name } of loose) add('unpinned-dependencies', 'minor', { file: file.path, line, note: name });
  }
  for (const file of files.filter((f) => f.base === 'Pipfile')) {
    if (!files.some((f) => f.path === `${file.path}.lock`)) add('lockfile', 'minor', { file: file.path, note: 'Pipfile.lock is missing' });
  }
  return { used: thirdParty.length > 0, listed: hasFile };
}

function readPackages(p, files) {
  const packages = new Map();
  for (const file of files.filter((f) => f.base === 'package.json')) {
    try {
      const data = JSON.parse(p.text(file) || '');
      if (!data || typeof data !== 'object') continue;
      const deps = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].map((key) => (data[key] && typeof data[key] === 'object' ? data[key] : {}));
      packages.set(dirOf(file.path), { file, data, all: Object.assign({}, ...deps), own: { ...deps[1], ...deps[0] } });
    } catch { /* broken-syntax reports it */ }
  }
  return packages;
}

// Short names that a build tool replaces by a folder: "@/", tsconfig paths, vite and webpack aliases, import maps.
function readAliases(p, files, facts) {
  const names = new Set(facts.importMap);
  let anyFolder = false;
  for (const file of files) {
    if (/^(?:ts|js)config.*\.json$/.test(file.base)) {
      const text = p.text(file) || '';
      if (/"baseUrl"/.test(text)) anyFolder = true;
      const paths = text.slice(text.indexOf('"paths"') === -1 ? text.length : text.indexOf('"paths"'));
      for (const [, name] of paths.matchAll(/"([^"\n]{1,100})"\s*:\s*\[/g)) names.add(name.replace(/\/?\*$/, ''));
    } else if (/^(?:vite|vitest|webpack|next|rollup|babel|metro|craco|electron)[\w.-]*\.(?:[cm]?[jt]s|json)$/.test(file.base)) {
      const text = p.text(file) || '';
      if (/alias/i.test(text)) for (const [, name] of text.matchAll(/["']?([@~$\w][\w$/.-]{0,60})\$?["']?\s*:/g)) names.add(name);
    }
  }
  return { names, anyFolder };
}

function checkJavaScript({ p, add, facts, files, packages }) {
  const builtin = new Set(builtinModules);
  const { names: aliases, anyFolder } = readAliases(p, files, facts);
  const own = new Set([...packages.values()].map(({ data }) => data.name).filter(Boolean));
  const deno = files.some((file) => /^deno\.jsonc?$/.test(file.base));
  const folders = anyFolder ? new Set([...p.listed].flatMap((rel) => rel.split('/').slice(0, -1))) : new Set();

  const thirdParty = [];
  for (const { spec, place } of deno ? [] : facts.jsImports) {
    if (/^[@~#$]\/|^[~#$/]|:/.test(spec)) continue;
    const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
    if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) || builtin.has(name) || own.has(name) || folders.has(name)) continue;
    if (aliases.has(spec) || aliases.has(name) || aliases.has(`${name}/`) || aliases.has(name.split('/')[0])) continue;
    thirdParty.push({ name, place });
  }

  if (!packages.size) {
    if (files.some((file) => file.base === 'package.json')) return { used: false, listed: true }; // broken: nothing can be said
    reportMissing(add, 'package.json', thirdParty);
    return { used: thirdParty.length > 0, listed: false };
  }

  const locks = files.filter((file) => JS_LOCKS.includes(file.base));
  const missing = thirdParty.filter(({ name, place }) => !parentsOf(dirOf(place.file)).some((dir) => {
    const all = packages.get(dir)?.all;
    return all && (Object.hasOwn(all, name) || Object.hasOwn(all, `@types/${name.replace(/^@/, '').replace('/', '__')}`));
  }));
  const lockTexts = missing.length ? locks.map((file) => p.lockText(file)) : [];
  const inLock = (name) => lockTexts.some((text) => text.includes(`node_modules/${name}"`) || text.includes(`${name}@`));
  reportMissing(add, null, missing.map(({ name, place }) => ({ name, place, minor: inLock(name) })));

  for (const [dir, { file, own: deps }] of packages) {
    if (!Object.keys(deps).length) continue;
    const here = parentsOf(dir).map((parent) => locks.filter((lock) => dirOf(lock.path) === parent)).find((found) => found.length);
    if (!here) {
      const local = JS_LOCKS.find((name) => p.lookup(path.posix.join(dir, name)).state === 'local');
      add('lockfile', 'minor', { file: file.path, note: local ? `${local} exists only on your computer: Git ignores it` : 'no lockfile' });
      for (const [name, version] of Object.entries(deps)) {
        if (version === '*' || version === 'latest') add('unpinned-dependencies', 'minor', { file: file.path, line: lineWith(p.text(file), `"${name}"`), note: name });
      }
    } else if (new Set(here.map((lock) => lock.base)).size > 1) add('lockfile', 'minor', { file: file.path, note: `two kinds: ${here.map((lock) => lock.base).join(' and ')}` });
  }
  return { used: thirdParty.length > 0, listed: true };
}

function checkDependencies(context) {
  const { p } = context;
  const files = p.files.filter((file) => !file.backup && !file.generated && !file.example && !file.test);
  const packages = readPackages(p, files);
  const python = checkPython({ ...context, files });
  const javascript = checkJavaScript({ ...context, files, packages });
  return { python, javascript, packages, applicable: python.listed || javascript.listed || python.used || javascript.used };
}

module.exports = { checkDependencies, dirOf, parentsOf };
