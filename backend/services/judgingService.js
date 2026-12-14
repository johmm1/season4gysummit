// Y-Summit Season 4 2026 — Folk Song judging criteria and score maths.
const MAX_PER_CRITERION = 10;
const CRITERIA = {
  "Folk Song": [
    { key: "message", label: "Lyrics & message (theme fit)", weight: 25 },
    { key: "vocals", label: "Vocal quality & pitch", weight: 25 },
    { key: "harmony", label: "Harmony & blend", weight: 20 },
    { key: "authenticity", label: "Authenticity & cultural expression", weight: 15 },
    { key: "presence", label: "Stage presence & costume", weight: 15 },
  ],
};
const JUDGED_CATEGORIES = Object.keys(CRITERIA);
function isJudged(category) { return JUDGED_CATEGORIES.includes(category); }
function criteriaFor(category, configuredCriteria = null) {
  const configured = configuredCriteria && configuredCriteria[category];
  const source = Array.isArray(configured) && configured.length ? configured : CRITERIA[category] || [];
  return source.map((c) => ({ key: c.key, label: c.label, max: MAX_PER_CRITERION, weight: Number(c.weight) }));
}
function computeTotal(criteria, scores) {
  const totalWeight = criteria.reduce((sum, c) => sum + c.weight, 0) || 100;
  const raw = criteria.reduce((sum, c) => sum + (Number(scores[c.key]) / c.max) * c.weight, 0);
  return Math.round((raw / totalWeight) * 10000) / 100;
}
function validateMarks(criteria, input) {
  const scores = {};
  for (const c of criteria) {
    const value = Number(input?.[c.key]);
    if (input?.[c.key] === undefined || input?.[c.key] === null || input?.[c.key] === "" || !Number.isFinite(value)) return { ok: false, error: `Please enter a mark for "${c.label}".` };
    if (value < 0 || value > c.max) return { ok: false, error: `"${c.label}" must be between 0 and ${c.max}.` };
    if (Math.round(value * 2) !== value * 2) return { ok: false, error: `"${c.label}" can only use whole or half marks (e.g. 7 or 7.5).` };
    scores[c.key] = value;
  }
  return { ok: true, scores };
}
function eventAverage(event) {
  const totals = (event.judgeScores || []).map((score) => Number(score.total));
  if (!totals.length) return null;
  return Math.round((totals.reduce((a, b) => a + b, 0) / totals.length) * 100) / 100;
}
function judgeCount(event) { return (event.judgeScores || []).length; }
module.exports = { CRITERIA, JUDGED_CATEGORIES, MAX_PER_CRITERION, isJudged, criteriaFor, computeTotal, validateMarks, eventAverage, judgeCount };
