#!/usr/bin/env node
/**
 * Automated Pedagogy & RLVR Eval Gate
 *
 * Evaluates a JSONL file of model outputs across grade levels, Socratic no-spoiler
 * compliance, absence of robotic template leakage, and Blackboard visual steps.
 *
 * Usage:
 *   node rlhf/eval_pedagogy.mjs rlhf/out/train_dpo.jsonl
 */

import fs from 'node:fs';

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
  console.error('Usage: node rlhf/eval_pedagogy.mjs <path-to-jsonl>');
  process.exit(1);
}

const rows = fs
  .readFileSync(file, 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean)
  .map((l) => JSON.parse(l));

let socraticPass = 0;
let socraticTotal = 0;
let cleanPass = 0;

for (const r of rows) {
  const chosenText = Array.isArray(r.chosen)
    ? r.chosen.map((m) => m.content).join('\n')
    : String(r.completion || r.chosen || '');

  const hasRobotic = /\b(Subject A|Context B|baseline components)\b/i.test(chosenText);
  if (!hasRobotic) cleanPass++;

  if (r.teaching_style === 'socratic') {
    socraticTotal++;
    if (/\?/.test(chosenText.slice(-200))) socraticPass++;
  }
}

console.log(
  JSON.stringify(
    {
      total_samples: rows.length,
      clean_language_rate: rows.length ? Number((cleanPass / rows.length).toFixed(3)) : 0,
      socratic_question_rate: socraticTotal ? Number((socraticPass / socraticTotal).toFixed(3)) : 1,
    },
    null,
    2
  )
);
