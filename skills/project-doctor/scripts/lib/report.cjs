'use strict';
// The text report, the JSON report and the badge.
const { scrub } = require('./secrets.cjs');

const SITE = 'https://github.com/Marouane-elfadli/project-doctor';
const STATIC_NOTE = 'This is a static check. It does not run your code.';
const MAX_LINES = 60;
const PLACES = 3;

// "src/a.py:12 (note)" or "a.ipynb, cell 4, line 2 (note)"
function placeText({ file, line, cell, note }) {
  const where = cell ? `${file}, cell ${cell}${line ? `, line ${line}` : ''}` : line ? `${file}:${line}` : file;
  return note ? `${where} (${note})` : where;
}

const plural = (count, one, many) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;
const hiddenText = (count) => `${plural(count, 'result', 'results')} hidden by .projectdoctorignore.`;
const filesText = ({ files, mode }) => `${plural(files, 'file', 'files')} checked${mode === 'git' ? ', listed by Git' : ''}`;

const COLOURS = { critical: '31;1', important: '33', minor: '36', good: '32', strong: '1', soft: '2' };

function renderText(result, { color = false } = {}) {
  const paint = (style, text) => (color ? `\u001b[${COLOURS[style]}m${text}\u001b[0m` : text);
  const say = (text) => scrub(text);
  const { project, findings } = result;
  const health = result.score >= 75 ? 'good' : result.score >= 60 ? 'important' : 'critical';

  const head = [
    '',
    `  ${paint('strong', say(project.name))}  ${paint(health, `${result.score}/100  ${result.grade}  ${result.verdict}`)}`,
    paint('soft', `  ${say([...project.stack.slice(0, 5), filesText(project)].join(', '))}`),
    '',
    ...result.categories.map(({ title, weight, lost, applicable }) => `  ${title.padEnd(16)}${applicable ? `${String(weight - lost).padStart(2)}/${weight}` : paint('soft', 'does not apply')}`),
    '',
  ];
  const foot = [
    ...(result.healthy.length ? ['  What is healthy', ...result.healthy.map((line) => `  ${paint('good', '+')} ${say(line)}`), ''] : []),
    ...result.notes.map((note) => `  Note: ${say(note)}`),
    ...(result.hidden ? [`  ${hiddenText(result.hidden)}`] : []),
    paint('soft', `  ${STATIC_NOTE} Add --html for the full page.`),
    '',
  ];

  const body = [];
  if (!findings.length) body.push(`  ${paint('good', 'No problem was found.')}`, '');
  let room = MAX_LINES - head.length - foot.length - 2;
  findings.forEach((finding, index) => {
    const label = paint(finding.severity, finding.severity.toUpperCase().padEnd(11));
    const title = `  ${label}${say(finding.title)}${finding.confidence === 'likely' ? ' (please check)' : ''}`;
    const left = findings.length - index;
    if (room >= 3 + (left - 1)) {
      const more = finding.total - Math.min(PLACES, finding.places.length);
      const where = finding.places.slice(0, PLACES).map((place) => say(placeText(place))).join('; ');
      body.push(title);
      if (where) body.push(`             ${where}${more > 0 ? `; and ${more.toLocaleString('en')} more` : ''}`);
      body.push(paint('soft', `             Fix: ${say(finding.fix)}`));
      room -= where ? 3 : 2;
    } else if (room > 0) {
      body.push(`${title}${finding.places[0] ? `: ${say(placeText(finding.places[0]))}` : ''}`);
      room -= 1;
    } else if (room === 0) {
      body.push(`  and ${plural(left, 'more problem', 'more problems')}: add --html or --json to see all of them.`);
      room -= 1;
    }
  });
  if (findings.length) body.push('');
  return [...head, ...body, ...foot].join('\n');
}

const renderJson = (result) => JSON.stringify(result, null, 2);

const BADGE = { A: '#1F6F4A', B: '#4B7319', C: '#8A5000', D: '#A8480C', E: '#B3122B' };

function renderBadge({ score, grade }) {
  const left = 'project health';
  const right = `${Number(score)}/100`;
  const [a, b] = [96, 14 + right.length * 7];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${a + b}" height="20" role="img" aria-label="${left}: ${right}">
<title>${left}: ${right}</title>
<clipPath id="r"><rect width="${a + b}" height="20" rx="3"/></clipPath>
<g clip-path="url(#r)"><rect width="${a}" height="20" fill="#1B1F24"/><rect x="${a}" width="${b}" height="20" fill="${BADGE[grade] || BADGE.E}"/></g>
<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11"><text x="${a / 2}" y="14" textLength="${a - 12}">${left}</text><text x="${a + b / 2}" y="14" textLength="${b - 12}">${right}</text></g>
</svg>
`;
}

module.exports = { renderText, renderJson, renderBadge, placeText, plural, hiddenText, filesText, SITE, STATIC_NOTE };
