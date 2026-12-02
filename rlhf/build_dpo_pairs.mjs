#!/usr/bin/env node
/**
 * Builds clean SFT + DPO training datasets from Unfold's exported
 * RLHF telemetry (.jsonl) and DPO pairs (.jsonl) across all grade levels,
 * coaching styles (Socratic vs Direct), and visual Blackboard plans.
 *
 * Usage:
 *   node rlhf/build_dpo_pairs.mjs --telemetry unfold-rlhf-preferences.jsonl --pairs unfold-dpo-pairs.jsonl --out rlhf/out
 */

import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    const val = argv[i + 1];
    if (key && val) args[key] = val;
  }
  return args;
}

function readJsonl(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  return fs
    .readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

const args = parseArgs(process.argv);
const outDir = args.out || 'rlhf/out';
fs.mkdirSync(outDir, { recursive: true });

const pairs = readJsonl(args.pairs);
const telemetry = readJsonl(args.telemetry);

// 1. Direct DPO pairs captured from Regenerate + Thumbs-Up
const dpoOut = pairs.map((p) => ({
  grade_level: p.grade_level,
  teaching_style: p.teaching_style,
  mode: p.mode,
  reward_margin: Number(((p.reward_chosen ?? 0) - (p.reward_rejected ?? 0)).toFixed(2)),
  prompt: p.prompt,
  chosen: p.chosen,
  rejected: p.rejected,
}));

// 2. Mine additional DPO pairs from telemetry sharing the same (grade_level, teaching_style, prompt)
const byKey = new Map();
for (const row of telemetry) {
  const key = `${row.grade_level}::${row.teaching_style}::${(row.prompt || '').trim().toLowerCase()}`;
  if (!byKey.has(key)) byKey.set(key, { preferred: [], rejected: [] });
  if (row.label === 'preferred') byKey.get(key).preferred.push(row);
  else if (row.label === 'rejected') byKey.get(key).rejected.push(row);
}

for (const group of byKey.values()) {
  for (const pos of group.preferred) {
    for (const neg of group.rejected) {
      if (pos.completion === neg.completion) continue;
      dpoOut.push({
        grade_level: pos.grade_level,
        teaching_style: pos.teaching_style,
        mode: pos.mode,
        reward_margin: Number(((pos.pedagogical_reward ?? 0) - (neg.pedagogical_reward ?? 0)).toFixed(2)),
        prompt: [{ role: 'user', content: pos.prompt }],
        chosen: [{ role: 'assistant', content: pos.completion }],
        rejected: [{ role: 'assistant', content: neg.completion }],
      });
    }
  }
}

// 3. Build SFT dataset from high-reward preferred examples
const sftOut = telemetry
  .filter((r) => r.label === 'preferred' && (r.pedagogical_reward ?? 0.5) >= 0.6)
  .map((r) => ({
    grade_level: r.grade_level,
    teaching_style: r.teaching_style,
    mode: r.mode,
    messages: [
      { role: 'user', content: r.prompt },
      { role: 'assistant', content: r.completion },
    ],
  }));

fs.writeFileSync(path.join(outDir, 'train_dpo.jsonl'), dpoOut.map((r) => JSON.stringify(r)).join('\n'));
fs.writeFileSync(path.join(outDir, 'train_sft.jsonl'), sftOut.map((r) => JSON.stringify(r)).join('\n'));

console.log(JSON.stringify({ dpo_pairs: dpoOut.length, sft_examples: sftOut.length, outDir }, null, 2));
