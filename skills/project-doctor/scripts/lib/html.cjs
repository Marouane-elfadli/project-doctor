'use strict';
// The HTML report: renderHtml(result) gives one complete page, drawn like a patient's record on ECG paper.
//
// Safety rules, to keep when the look changes:
//   1. Every value from the result goes through safe(), which masks secrets and escapes HTML.
//   2. The Content-Security-Policy line stays: no script, no outside file, no network.
//   3. The "generator" line stays: it is how the command knows that it may overwrite the file.
const { scrub } = require('./secrets.cjs');
const { placeText, plural, hiddenText, filesText, SITE, STATIC_NOTE } = require('./report.cjs');
const { COST } = require('./score.cjs');

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const safe = (value) => scrub(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);

const SHOWN = 3;

// --mm is one small square of the ECG paper. The heartbeat, its mark and the labels all sit on this grid.
const CSS = `
:root {
  color-scheme: light;
  --paper: #FFFDFB; --fine: #FBECE9; --bold: #F3CFCB; --rule: #E6DAD6;
  --ink: #1B1F24; --soft: #545A62; --critical: #B3122B; --important: #8A5000; --minor: #46586B; --good: #1F6F4A;
  --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", P052, "URW Palladio L", Georgia, serif;
  --mm: 10px; --lead: 10; --side: max(1.5rem, calc(50vw - 34rem));
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-behavior: smooth; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 1rem/1.6 system-ui, "Segoe UI", sans-serif; overflow-wrap: anywhere; }
::selection { background: var(--bold); }
a { color: inherit; text-decoration-color: var(--critical); text-decoration-thickness: 1px; text-underline-offset: .2em; }
a:hover { text-decoration-thickness: 2px; }
:focus-visible { outline: 2px solid var(--critical); outline-offset: 3px; }
h1, h2, h3, .score, .answer, .steps h3, .steps li::before { font-family: var(--serif); font-weight: 400; line-height: 1.15; text-wrap: balance; }
h1, h2, h3, h4, p, ul, ol, dl, dd, figure { margin: 0; }
p { text-wrap: pretty; }
ul, ol { padding: 0; list-style: none; }
code { font: .875em/1.5 ui-monospace, "Cascadia Mono", Consolas, Menlo, monospace; }
.critical { color: var(--critical); } .important { color: var(--important); } .minor { color: var(--minor); } .good { color: var(--good); } .soft { color: var(--soft); }

header, main, footer { padding-inline: var(--side); }
header { display: grid; grid-template-columns: minmax(0, 1fr) 18rem; column-gap: 4rem; align-items: end; padding-block: 3.5rem 2.75rem; }
h1 { font-size: clamp(2.5rem, 7vw, 4.25rem); letter-spacing: -.02em; line-height: 1.05; }
h1.long { font-size: clamp(1.75rem, 4vw, 2.5rem); letter-spacing: -.01em; }
h1.longer { font-size: 1.375rem; letter-spacing: 0; line-height: 1.3; }
.score { font-size: clamp(1.5rem, 4vw, 2rem); margin-top: .75rem; }
.answer { font-size: clamp(1.1875rem, 3vw, 1.375rem); line-height: 1.4; text-wrap: pretty; margin-top: 1.25rem; }
.answer strong { font-weight: 700; }
.answer + p { margin-top: .5rem; max-width: 38rem; }
dl { font-size: .9375rem; line-height: 1.45; border-bottom: 1px solid var(--rule); }
dl div { display: grid; grid-template-columns: 5rem minmax(0, 1fr); padding-block: .5rem; border-top: 1px solid var(--rule); }
dt { color: var(--soft); }

.strip { position: relative; overflow: hidden; padding-inline: var(--side); border-block: 1px solid var(--bold); }
.beats { position: relative; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); padding-left: calc(var(--lead) * var(--mm)); }
.beats::before {
  content: ""; position: absolute; inset: 0 calc(-300 * var(--mm)); print-color-adjust: exact; -webkit-print-color-adjust: exact;
  background:
    linear-gradient(var(--bold) 1px, transparent 1px) 0 -1px / 100% calc(5 * var(--mm)),
    linear-gradient(90deg, var(--bold) 1px, transparent 1px) 0 0 / calc(5 * var(--mm)) 100%,
    linear-gradient(var(--fine) 1px, transparent 1px) 0 -1px / 100% var(--mm),
    linear-gradient(90deg, var(--fine) 1px, transparent 1px) 0 0 / var(--mm) 100%;
}
.beats li { position: relative; min-width: 0; height: calc(25 * var(--mm)); text-align: center; font-size: .9375rem; line-height: 1.25; }
.pen { position: relative; display: block; height: calc(20 * var(--mm)); margin-bottom: calc(.6 * var(--mm)); }
.pen svg { position: absolute; top: 0; left: 0; width: 100%; height: 100%; overflow: visible; }
.pen svg.mark { left: calc(var(--lead) * -1 * var(--mm)); width: calc(var(--lead) * var(--mm)); }
.pen path { fill: none; stroke: var(--ink); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.pen path.flat { stroke: #8A8F96; stroke-dasharray: 1 6; }
.pen::before, .pen::after { position: absolute; top: calc(15 * var(--mm) - 1px); width: 100vw; border-top: 2px solid var(--ink); }
.pen::before { right: calc(100% + var(--lead) * var(--mm)); } .pen::after { left: 100%; transform-origin: 0 0; }
li:first-child .pen::before, li:last-child .pen::after { content: ""; }
li:nth-child(4) .mark { display: none; }
.beats b { display: block; font-weight: 600; }
figcaption { padding: .875rem var(--side) 0; font-size: .875rem; color: var(--soft); }

main > section { margin-top: 5rem; }
h2 { font-size: clamp(1.75rem, 4vw, 2.25rem); letter-spacing: -.01em; padding-bottom: .75rem; }
.steps li { counter-increment: step; display: grid; grid-template-columns: 4rem minmax(0, 1fr); padding-block: 1.25rem; border-top: 1px solid var(--rule); break-inside: avoid; }
.steps li::before { content: counter(step); font-size: 2.25rem; line-height: 1; color: var(--critical); font-variant-numeric: lining-nums; }
.steps { counter-reset: step; border-bottom: 1px solid var(--rule); }
.good-steps li::before { color: var(--good); }
.steps h3 { font-size: 1.375rem; }
.lead { padding-bottom: 1.25rem; }
.steps p { max-width: 40rem; margin-top: .375rem; }

.part { display: grid; grid-template-columns: 13rem minmax(0, 1fr); column-gap: 2rem; padding-block: 1.75rem; border-top: 1px solid var(--ink); }
.part + .part { border-color: var(--rule); }
.part h3 { font-size: 1.375rem; }
.part > div > p { font-size: .9375rem; margin-top: .25rem; }
article { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); padding-bottom: 1.5rem; break-inside: avoid; scroll-margin-top: 1.5rem; }
article + article { border-top: 1px solid var(--rule); padding-top: 1.5rem; }
article:last-child { padding-bottom: 0; }
article:target h4 { background: var(--fine); box-shadow: 0 0 0 .375rem var(--fine); }
h4 { grid-column: 1 / -1; display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); font-size: 1.0625rem; line-height: 1.45; font-weight: 600; }
h4 > span:first-child { font-size: .9375rem; line-height: 1.65; }
article > div { grid-column: 2; }
article p { max-width: 40rem; margin-top: .5rem; }
.places { margin-top: .375rem; }
.places li { padding-block: .0625rem; }
.places .soft { font-size: .9375rem; }
details { margin-top: .25rem; }
summary { width: max-content; max-width: 100%; cursor: pointer; font-size: .9375rem; text-decoration: underline; text-decoration-color: var(--critical); text-underline-offset: .2em; }
summary::marker { color: var(--critical); }

.signs { columns: 2; column-gap: 3rem; border-top: 1px solid var(--rule); padding-top: 1.25rem; }
.signs li { display: grid; grid-template-columns: 2.25rem minmax(0, 1fr); padding-block: .375rem; break-inside: avoid; }
.signs svg { width: 1.5rem; height: 1rem; margin-top: .3rem; fill: none; stroke: var(--good); stroke-width: 1.75; stroke-linejoin: round; stroke-linecap: round; }
.text { border-top: 1px solid var(--rule); padding-top: 1.25rem; }
.text p { max-width: 42rem; }
.text p + p { margin-top: .75rem; }
.text .notes { margin-top: 1.25rem; padding-top: 1.25rem; border-top: 1px solid var(--rule); }
footer { margin-top: 5rem; padding-block: 1.5rem 3rem; border-top: 1px solid var(--rule); font-size: .9375rem; color: var(--soft); }

@media (max-width: 1100px) { :root { --mm: 8px; --lead: 8; } .beats li { font-size: .875rem; line-height: 1.2; } .pen { margin-bottom: 3px; } }
@media (max-width: 820px) {
  header { grid-template-columns: minmax(0, 1fr); row-gap: 2rem; padding-block: 2.5rem 2rem; }
  .part { grid-template-columns: minmax(0, 1fr); row-gap: 1.25rem; }
  .part > div:first-child { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: 1rem; }
}
@media (max-width: 640px) {
  :root { --mm: 6px; --lead: 6; --side: 1.125rem; }
  .beats { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .beats li { height: calc(30 * var(--mm)); font-size: .8125rem; }
  li:nth-child(4) .mark { display: block; }
  li:nth-child(4) .pen::before, li:nth-child(3) .pen::after { content: ""; }
  main > section { margin-top: 3.5rem; }
  .steps li { grid-template-columns: 2.5rem minmax(0, 1fr); }
  article { display: block; }
  h4 { display: block; }
  h4 > span:first-child { margin-right: .25rem; }
  .signs { columns: 1; }
}
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
@media screen and (prefers-reduced-motion: no-preference) {
  .pen { animation: draw .23s linear backwards; }
  .pen::after { animation: run .23s linear 1.38s backwards; }
  li:nth-child(2) .pen { animation-delay: .23s; } li:nth-child(3) .pen { animation-delay: .46s; } li:nth-child(4) .pen { animation-delay: .69s; }
  li:nth-child(5) .pen { animation-delay: .92s; } li:nth-child(6) .pen { animation-delay: 1.15s; }
  @keyframes draw { from { clip-path: inset(0 calc(100% + 3px) 0 -100vw); } to { clip-path: inset(0 -1px 0 -100vw); } }
  @keyframes run { from { transform: scaleX(0); } }
}
@media print {
  @page { margin: 14mm; }
  :root { --mm: 6.4px; --lead: 8; --side: 0px; }
  html { font-size: 10pt; }
  body { background: none; }
  header { grid-template-columns: minmax(0, 1fr) 18rem; column-gap: 2rem; padding-block: 0 1.5rem; }
  h1 { font-size: 3rem; }
  .beats { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .beats li { height: calc(25 * var(--mm)); font-size: .8125rem; line-height: 1.2; }
  .pen::before, .pen::after, li:nth-child(4) .mark { display: none; }
  .part { grid-template-columns: 9rem minmax(0, 1fr); column-gap: 1.25rem; padding-block: 1rem; }
  .part > div:first-child { display: block; }
  article { display: grid; padding-bottom: 1rem; }
  article, h4 { grid-template-columns: 5.5rem minmax(0, 1fr); }
  h4 { display: grid; }
  article + article { padding-top: 1rem; }
  main > section { margin-top: 1.75rem; }
  .steps li { padding-block: .75rem; }
  .signs, .text { padding-top: .75rem; }
  h2 { break-after: avoid; }
  .problems { break-before: page; }
  details::details-content { content-visibility: visible; block-size: auto; }
  footer { margin-top: 2rem; padding-block: 1rem 0; }
}
`;

const ICON = 'data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 32 32%27%3E%3Crect width=%2732%27 height=%2732%27 rx=%276%27 fill=%27%23FBECE9%27/%3E%3Cpath d=%27M2 19h8l2 2 4-15 4 20 2-7h8%27 fill=%27none%27 stroke=%27%23B3122B%27 stroke-width=%272.5%27 stroke-linejoin=%27round%27 stroke-linecap=%27round%27/%3E%3C/svg%3E';

// One beat of the heart line, 100 wide and 20 high: 1 high is one small square, and the line rests at 15.
// share is the part of the points that is left. A full share gives a regular beat of 10 squares, like the
// mark at the start of the paper. A smaller share is lower and shakier. Zero leaves only the shaking.
const SPIKE = { 45: 0, 46: -0.4, 47: -0.9, 48: 2.6, 49: 6.4, 50: 10, 51: 5.6, 52: 1.2, 53: -2.4, 54: -1.4, 55: -0.4 };

function beat(share, seed) {
  const bell = (x, top, width) => Math.exp(-(((x - top) / width) ** 2));
  const [slow, quick] = [2.5 + (seed * 0.83) % 1.3, 1.5 + (seed * 0.61) % 0.9]; // no two parts tremble the same way
  const points = [];
  for (let x = 0; x <= 100; x++) {
    const edge = Math.min(1, x / 14, (100 - x) / 14); // both ends touch the resting line, so that the beats join
    const regular = SPIKE[x] ?? 1.3 * bell(x, 31, 5) + 2.6 * bell(x, 74, 7);
    const shaking = 1.3 * Math.sin(x / slow + seed) * Math.sin(x / 11 + seed * 1.9) + 1.1 * Math.sin(x / quick + seed * 2.6) + 0.8 * Math.sin(x / 7.3 + seed * 4.4);
    points.push(`${x} ${(15 - share * regular - (1 - share) * edge * shaking).toFixed(2)}`);
  }
  return `M${points.join('L')}`;
}

const svg = (body, name = '') => `<svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"${name}>${body}</svg>`;
const MARK = svg('<path d="M0 15H20V5H70V15H100"/>', ' class="mark"');

const worstOf = (findings) => ['critical', 'important', 'minor'].find((level) => findings.some(({ severity }) => severity === level)) || 'good';
const pointsText = ({ weight, lost, applicable }) => (applicable ? `${weight - lost} of ${weight}` : 'does not apply');

function heartbeat(categories, findings) {
  const beats = categories.map((one, i) => {
    const line = one.applicable ? `<path d="${beat((one.weight - one.lost) / one.weight, i + 1)}"/>` : '<path class="flat" d="M0 15H100"/>';
    const tone = one.applicable ? worstOf(findings.filter(({ category: id }) => id === one.id)) : 'soft';
    return `<li><span class="pen">${i % 3 ? '' : MARK}${svg(line)}</span><b>${safe(one.title)}</b> <span class="${tone}">${pointsText(one)}</span></li>`;
  });
  return `<figure>
<div class="strip"><ol class="beats">
${beats.join('\n')}
</ol></div>
<figcaption>One beat for each part of the project. A healthy beat is as tall as the square mark at the start. A low, shaky beat has lost points.</figcaption>
</figure>`;
}

// Can it be handed in? Only what the result can prove: the tool never ran the code.
function answer({ findings, score }) {
  const count = (level) => findings.filter(({ severity }) => severity === level).length;
  const [critical, important] = [count('critical'), count('important')];
  const these = (number, word) => (number === 1 ? `the ${word} problem` : `the ${number} ${word} problems`);
  if (critical) return ['critical', 'Not ready to hand in.', `Treat ${these(critical, 'critical')} first.`];
  if (important) return ['important', score >= 75 ? 'Almost ready to hand in.' : 'Not quite ready to hand in.', `Fix ${these(important, 'important')} first.`];
  return ['good', 'No blocking problem was found by this static check.', findings.length ? `${plural(findings.length, 'small thing', 'small things')} could still be better.` : ''];
}

const places = (list) => `<ul class="places">${list.map(({ note, ...place }) => `<li><code>${safe(placeText(place))}</code>${note ? ` <span class="soft">${safe(note)}</span>` : ''}</li>`).join('')}</ul>`;
const word = (severity) => `<span class="${safe(severity)}">${safe(severity[0].toUpperCase() + severity.slice(1))}</span>`;
const check = (confidence) => (confidence === 'likely' ? ' <span class="soft">(please check)</span>' : '');

function finding({ id, severity, confidence, title, why, fix, total, places: list }) {
  const rest = list.slice(SHOWN);
  const unlisted = total - list.length;
  const more = unlisted > 0 ? `<p class="soft">and ${plural(unlisted, 'more place', 'more places')}</p>` : '';
  return `<article id="${safe(id)}">
<h4>${word(severity)} <span>${safe(title)}${check(confidence)}</span></h4>
<div>${list.length ? places(list.slice(0, SHOWN)) : ''}
${rest.length ? `<details><summary>${plural(rest.length, 'other place', 'other places')}</summary>${places(rest)}${more}</details>` : more}
<p class="soft">${safe(why)}</p>
<p><strong>Fix:</strong> ${safe(fix)}</p></div>
</article>`;
}

function part(category, findings) {
  const mine = findings.filter((one) => one.category === category.id);
  return `<section class="part"><div><h3>${safe(category.title)}</h3>
<p class="${category.applicable ? worstOf(mine) : 'soft'}">${pointsText(category)}${category.applicable ? ' points' : ' to this project'}</p></div>
<div>${mine.length ? mine.map(finding).join('\n') : category.applicable ? '<p class="good">Nothing to treat here.</p>' : '<p class="soft">It costs no points.</p>'}</div></section>`;
}

function treatFirst(findings) {
  return `<section><h2>Treat first</h2>
<ol class="steps">
${findings.slice(0, 3).map(({ id, title, fix, confidence, places: [place] }) => `<li><div><h3><a href="#${safe(id)}">${safe(title)}</a>${check(confidence)}</h3>
${place ? `<p><code>${safe(placeText({ ...place, note: '' }))}</code></p>` : ''}<p>${safe(fix)}</p></div></li>`).join('\n')}
</ol></section>`;
}

const NOTHING = `<section><h2 class="good">No problem was found</h2>
<p class="lead">A scan reads the files, but it cannot see everything. Three things to do before you hand it in:</p>
<ol class="steps good-steps">
<li><div><h3>Try it from a fresh copy</h3><p>Copy the project to a new folder or, better, to another computer, and start it there.</p></div></li>
<li><div><h3>Follow your own README</h3><p>Do only what it says, step by step. If you need to remember something that is not written there, write it.</p></div></li>
<li><div><h3>Compare the results</h3><p>What you see on the screen should be what you say in your report.</p></div></li>
</ol></section>`;

const TICK = '<svg viewBox="0 0 24 16" aria-hidden="true"><path d="M1 10h6l2 2 3-10 3 12 2-4h6"/></svg>';

function renderHtml(result) {
  const { project, findings, categories, notes, hidden } = result;
  const [tone, ready, advice] = answer(result);
  const health = result.score >= 75 ? 'good' : result.score >= 60 ? 'important' : 'critical';
  const size = project.name.length > 60 ? ' class="longer"' : project.name.length > 22 ? ' class="long"' : '';
  const record = [['Checked', result.date], ['Contents', project.stack.join(', ') || 'no code file'], ['Files', filesText(project)], ['Grade', `${result.grade}, from A to E`]];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Project Doctor ${safe(result.version)}">
<title>${safe(project.name)}: ${safe(result.score)}/100, project health</title>
<link rel="icon" href="${ICON}">
<style>${CSS}</style>
</head>
<body>
<header>
<div>
<h1${size}>${safe(project.name)}</h1>
<p class="score"><span class="${health}">${safe(result.score)} out of 100.</span> ${safe(result.verdict)}.</p>
<p class="answer"><strong class="${tone}">${ready}</strong> ${advice}</p>
<p class="soft">The files were read, but the code was never run.${notes.length || hidden ? ' <a href="#notes">See the notes about this check.</a>' : ''}</p>
</div>
<dl>
${record.map(([name, value]) => `<div><dt>${name}</dt><dd>${safe(value)}</dd></div>`).join('\n')}
</dl>
</header>
${heartbeat(categories, findings)}
<main>
${findings.length ? `${treatFirst(findings)}
<section class="problems"><h2>All problems</h2>
${categories.map((one) => part(one, findings)).join('\n')}</section>` : NOTHING}
${result.healthy.length ? `<section><h2>What is healthy</h2>
<ul class="signs">${result.healthy.map((line) => `<li>${TICK}<span>${safe(line)}</span></li>`).join('')}</ul></section>` : ''}
<section><h2>How the score works</h2>
<div class="text">
<p>The project starts with 100 points. Each kind of problem costs points once, however many places it is found in: critical ${COST.critical}, important ${COST.important}, minor ${COST.minor}. A part of the project cannot lose more than its own points. A critical secret keeps the score at 40 or less, any other critical problem at 60 or less.</p>
<p>${STATIC_NOTE} "Please check" means that the tool is not sure.</p>
${notes.length || hidden ? `<div class="notes" id="notes">${[...notes.map(safe), ...(hidden ? [hiddenText(hidden)] : [])].map((note) => `<p>${note}</p>`).join('\n')}</div>` : ''}
</div></section>
</main>
<footer><p>Made on your computer by <a href="${SITE}">Project Doctor</a> ${safe(result.version)}. Nothing was uploaded.</p></footer>
</body>
</html>
`;
}

module.exports = { renderHtml };
