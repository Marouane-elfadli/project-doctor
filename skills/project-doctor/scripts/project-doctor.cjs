#!/usr/bin/env node
'use strict';
// Project Doctor: options, output and exit code. The work is done in ./lib.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { diagnose, VERSION } = require('./lib/diagnose.cjs');
const { findProgram } = require('./lib/files.cjs');
const { renderText, renderJson, renderBadge, SITE } = require('./lib/report.cjs');
const { renderHtml } = require('./lib/html.cjs');
const { scrub } = require('./lib/secrets.cjs');

const HELP = `Project Doctor ${VERSION}
Will your project run on your teacher's PC? A health score, the problems and the fixes for any project.

  npx --allow-git=root github:Marouane-elfadli/project-doctor [folder] [options]

  --html [file.html]   make a one-page report (without a file: in the temporary folder)
  --open               make the report and open it
  --badge [file.svg]   print the badge, or save it
  --json               print the result as JSON
  --fail-under N       exit with code 1 when the score is under N
  --no-color           plain text
  --help, --version

It only reads your files. Nothing is sent, and secrets are always masked.
To hide a result, write its rule, a path, or "rule path" in .projectdoctorignore.
`;

class Mistake extends Error {}

// In "C:\My Folder\" --json, Windows gives one argument: C:\My Folder" --json
function splitQuoteTrap(arg) {
  const at = arg.indexOf('"');
  if (at === -1 || fs.existsSync(arg)) return [arg];
  const folder = arg.slice(0, at);
  return [/^[A-Za-z]:$/.test(folder) ? `${folder}\\` : folder, ...arg.slice(at + 1).split(/\s+/)].filter(Boolean);
}

function readOptions(argv) {
  const args = argv.flatMap(splitQuoteTrap);
  const options = { folder: '.' };
  const switches = { __proto__: null, '--json': 'json', '--open': 'open', '--no-color': 'noColor', '--help': 'help', '-h': 'help', '--version': 'version', '-v': 'version' };
  let folders = 0;
  for (let i = 0; i < args.length; i++) {
    const [, flag, , given] = /^(--[\w-]+)(=(.*))?$/s.exec(args[i]) || [];
    if (flag === '--html' || flag === '--badge') {
      const ending = flag === '--html' ? '.html' : '.svg';
      if (given !== undefined && !given.toLowerCase().endsWith(ending)) throw new Mistake(`The file for ${flag} must end in ${ending}`);
      const file = given ?? (args[i + 1]?.toLowerCase().endsWith(ending) ? args[++i] : true);
      options[flag.slice(2)] = file;
    } else if (flag === '--fail-under') {
      const number = given ?? args[++i];
      if (!/^\d{1,3}$/.test(number || '') || Number(number) > 100) throw new Mistake('--fail-under needs a number from 0 to 100');
      options.failUnder = Number(number);
    } else if (switches[args[i]]) options[switches[args[i]]] = true;
    else if (args[i].startsWith('-') && !fs.existsSync(args[i])) throw new Mistake(`Unknown option: ${args[i]}. Use --help to see the options.`);
    else if (++folders > 1) throw new Mistake('Give only one folder. If its name has a space, put it between quotes.');
    else options.folder = args[i];
  }
  if (options.json && options.badge === true) throw new Mistake('With --json, give a file to --badge: --badge health.svg');
  return options;
}

function checkFolder(folder) {
  let stat;
  try { stat = fs.statSync(folder); } catch { throw new Mistake(`This folder does not exist: ${folder}`); }
  if (!stat.isDirectory()) throw new Mistake(`This is a file, not a folder: ${folder}`);
  try { fs.opendirSync(folder).closeSync(); } catch { throw new Mistake(`This folder cannot be opened: ${folder}. Check that you have the right to read it.`); }
}

// Writes a report, but never over a file that Project Doctor did not make.
function save(file, content, mark) {
  try {
    if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(mark)) {
      throw new Mistake(`${file} already exists and was not made by Project Doctor. Choose another name.`);
    }
    fs.writeFileSync(file, content);
  } catch (error) {
    if (error instanceof Mistake) throw error;
    throw new Mistake(`Cannot write ${file} (${error.code || 'error'}). Check that the folder exists.`);
  }
}

// A folder of our own in the temporary folder, even on a computer shared by several people.
function reportFolder() {
  const wanted = path.join(os.tmpdir(), 'project-doctor');
  try {
    fs.mkdirSync(wanted, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(wanted);
    if (stat.isDirectory() && (!process.getuid || stat.uid === process.getuid())) return wanted;
  } catch { /* use a new one */ }
  return fs.mkdtempSync(`${wanted}-`);
}

function openPage(file, root, say) {
  const windows = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
  const program = process.platform === 'win32' ? windows : findProgram(process.platform === 'darwin' ? 'open' : 'xdg-open', root);
  if (!program) return say('Open this file in your browser to see it.');
  const child = spawn(program, [file], { detached: true, stdio: 'ignore', cwd: path.dirname(program) });
  child.on('error', () => say('Open this file in your browser to see it.'));
  child.unref();
  return undefined;
}

function main(argv) {
  const options = readOptions(argv);
  if (options.help) { process.stdout.write(HELP); return 0; }
  if (options.version) { process.stdout.write(`${VERSION}\n`); return 0; }
  checkFolder(options.folder);
  const root = path.resolve(options.folder);
  const result = diagnose(root);
  if (!result) throw new Mistake(`There is nothing to check in this folder: ${options.folder}`);

  // With --json, only the JSON goes to the standard output.
  const say = (text) => (options.json ? process.stderr : process.stdout).write(`${text}\n`);
  if (options.json) process.stdout.write(`${renderJson(result)}\n`);
  else if (options.badge === true) process.stdout.write(renderBadge(result));
  else {
    const color = Boolean(process.stdout.isTTY) && !options.noColor && !process.env.NO_COLOR;
    process.stdout.write(`${renderText(result, { color })}\n`);
  }

  if (options.html || options.open) {
    const name = result.project.name.replace(/[^\w.-]+/g, '-').slice(0, 60);
    const file = typeof options.html === 'string' ? path.resolve(options.html) : path.join(reportFolder(), `${name}-health.html`);
    save(file, renderHtml(result), '<meta name="generator" content="Project Doctor');
    const tell = options.badge === true ? (text) => process.stderr.write(`${text}\n`) : say;
    tell(`Report: ${file}`);
    if (options.open) openPage(file, root, tell);
  }
  if (typeof options.badge === 'string') {
    save(path.resolve(options.badge), renderBadge(result), '<title>project health: ');
    say(`Badge: ${options.badge}\nFor your README: [![project health](${path.basename(options.badge)})](${SITE})`);
  }
  return result.score < (options.failUnder ?? 0) ? 1 : 0;
}

if (require.main === module) {
  process.stdout.on('error', () => {}); // the reader closed the pipe, for example "| head"
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    const known = error instanceof Mistake;
    process.stderr.write(`${known ? error.message : `Project Doctor stopped on an unexpected problem: ${scrub(error?.message || error)}`}\n`);
    process.exitCode = 2;
  }
}

module.exports = { readOptions };
