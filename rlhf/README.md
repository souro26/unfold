# Unfold Multi-Grade RLHF & DPO Pipeline

This directory turns real student & educator interactions across **all grade levels** (`grades-3-5`, `grades-6-8`, `grades-9-12`, `college-adult`), **coaching styles** (`socratic` vs. `direct`), **modes** (`blackboard`, `screen-teach`, `agent`), and **visual lesson plans** into preference-tuned models.

## End-to-End Loop

1. **Collect Preference Pairs & Verifiable Rewards in Unfold**
   - Click `↻` (**Try a different approach**) on any Unfold response to generate an alternate explanation or visual plan.
   - Rate responses with `👍` / `👎`. When you rate a regenerated response `👍`, Unfold automatically records a paired DPO sample `(prompt, system, chosen, rejected)` with deterministic RLVR pedagogical reward scores (`reward_chosen`, `reward_rejected`).
   - Open **Settings → Advanced AI & API Settings** and export:
     - `unfold-rlhf-preferences-*.jsonl` (all rated responses + rewards)
     - `unfold-dpo-pairs-*.jsonl` (paired chosen/rejected DPO records)

2. **Build Clean DPO & SFT Datasets**
   ```bash
   node rlhf/build_dpo_pairs.mjs \
     --telemetry unfold-rlhf-preferences.jsonl \
     --pairs unfold-dpo-pairs.jsonl \
     --out rlhf/out
   ```

3. **Fine-Tune with TRL `DPOTrainer` + LoRA**
   ```bash
   python rlhf/train_dpo.py \
     --model Qwen/Qwen2.5-7B-Instruct \
     --dataset rlhf/out/train_dpo.jsonl \
     --out rlhf/checkpoints/unfold-dpo
   ```

4. **Run the Automated Pedagogy Eval Gate**
   ```bash
   node rlhf/eval_pedagogy.mjs rlhf/out/train_dpo.jsonl
   ```
