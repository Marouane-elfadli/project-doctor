'use strict';
// Puts the pieces together: files, checks, ignore list, score. The result holds no secret and no personal folder.
const { loadProject } = require('./files.cjs');
const { runChecks, RANK } = require('./checks.cjs');
const { RULES } = require('./rules.cjs');
const { scoreOf } = require('./score.cjs');
const { scrub } = require('./secrets.cjs');

const VERSION = '1.0.0';
const MAX_PLACES = 50;

// One rule per line in .projectdoctorignore: "rule-id", "path/" or "rule-id path".
function readIgnoreList(p) {
  const file = p.files.find((f) => f.path === '.projectdoctorignore');
  const lines = ((file && p.text(file)) || '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  return lines.map((line) => {
    const [first, ...rest] = line.split(/\s+/);
    return Object.hasOwn(RULES, first) ? { id: first, target: rest.join(' ') } : { target: line };
  });
}

function isHidden(rules, id, place) {
  const file = place?.file || '';
  return rules.some((rule) => {
    if (rule.id && rule.id !== id) return false;
    if (!rule.target) return true;
    return file === rule.target || file.startsWith(rule.target.endsWith('/') ? rule.target : `${rule.target}/`);
  });
}

// null when there is nothing to scan.
function diagnose(folder, options) {
  const p = loadProject(folder, options);
  if (!p.files.length) return null;
  const checked = runChecks(p);
  const ignore = readIgnoreList(p);
  const clean = (text) => scrub(text, checked.known);

  let hidden = 0;
  const findings = [];
  for (const { id, places, severity, details } of checked.findings) {
    const kept = places.filter((place) => !isHidden(ignore, id, place));
    hidden += places.length - kept.length;
    if (!places.length && isHidden(ignore, id)) { hidden++; continue; }
    if (places.length && !kept.length) continue;
    const { category, title, why, fix, likely } = RULES[id];
    const shown = kept.slice(0, MAX_PLACES).map(({ file, line, cell, note }) => ({ file: clean(file), ...(line && { line }), ...(cell && { cell }), ...(note && { note: clean(note) }) }));
    findings.push({
      id, category, severity: kept[0]?.severity || severity, confidence: likely ? 'likely' : 'sure',
      title, why, fix: clean(fix + (details.length ? `${details.join('; ')}.` : '')), total: kept.length, places: shown,
    });
  }
  const order = Object.keys(RULES);
  findings.sort((a, b) => RANK[b.severity] - RANK[a.severity] || order.indexOf(a.id) - order.indexOf(b.id));

  const { big, unreadable } = p.skipped;
  if (big) p.notes.push(`${big} text ${big === 1 ? 'file over 1 MB was' : 'files over 1 MB were'} not read.`);
  if (unreadable) p.notes.push(`${unreadable} ${unreadable === 1 ? 'file' : 'files'} could not be read or understood, so ${unreadable === 1 ? 'it was' : 'they were'} not fully checked.`);
  const { score, grade, verdict, categories } = scoreOf(findings, checked.applicable);
  return {
    tool: 'project-doctor', version: VERSION, date: new Date().toISOString().slice(0, 10),
    project: { name: clean(p.name), mode: p.mode, stack: checked.stack, files: p.files.length, truncated: p.truncated },
    score, grade, verdict, categories, findings, healthy: checked.healthy.map(clean), notes: p.notes.map(clean), hidden,
  };
}

module.exports = { diagnose, VERSION };
