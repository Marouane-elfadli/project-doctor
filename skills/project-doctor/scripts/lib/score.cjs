'use strict';
// The score: each kind of problem costs once, however many places it is found in.

const CATEGORIES = [
  { id: 'secrets', title: 'Secrets', weight: 25 },
  { id: 'runs', title: 'Runs elsewhere', weight: 25 },
  { id: 'dependencies', title: 'Dependencies', weight: 15 },
  { id: 'tests', title: 'Tests', weight: 15 },
  { id: 'docs', title: 'Docs', weight: 10 },
  { id: 'tidy', title: 'Tidy', weight: 10 },
];
const COST = { critical: 20, important: 8, minor: 3 };
const GRADES = [
  [90, 'A', 'Healthy'],
  [75, 'B', 'Good, small care needed'],
  [60, 'C', 'Needs treatment'],
  [40, 'D', 'Weak'],
  [0, 'E', 'Emergency'],
];

// applicable: { tests: false } when a category makes no sense for this project.
function scoreOf(findings, applicable = {}) {
  const categories = CATEGORIES.map(({ id, title, weight }) => {
    const cost = findings.filter((finding) => finding.category === id).reduce((sum, finding) => sum + COST[finding.severity], 0);
    return { id, title, weight, lost: Math.min(weight, cost), applicable: applicable[id] !== false };
  });
  let score = 100 - categories.reduce((sum, category) => sum + category.lost, 0);
  const critical = findings.filter((finding) => finding.severity === 'critical');
  if (critical.length) score = Math.min(score, critical.some((finding) => finding.category === 'secrets') ? 40 : 60);
  const [, grade, verdict] = GRADES.find(([from]) => score >= from);
  return { score, grade, verdict, categories };
}

module.exports = { scoreOf, COST };
