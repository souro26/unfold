# Unfold

**An AI visual tutor that sees your screen, animates math & science step-by-step on a blackboard, and coaches by grade level without spoiling the answer.**

<video src="https://github.com/souro26/unfold/raw/main/assets/unfold-demo.mp4" poster="https://github.com/souro26/unfold/raw/main/assets/unfold-demo.jpg" controls width="100%"></video>

> **[Watch / Download Demo Video (1080p MP4)](https://github.com/souro26/unfold/raw/main/assets/unfold-demo.mp4)**

---

## Core Features

- **Screen Teach (`✦ Explain`)**: Captures your screen or window, reads what you're looking at, and points directly to the exact step with a live coordinate pointer.
- **Multi-Subject Animated Blackboard**: Renders 3Blue1Brown-style procedural visuals (fractions, circle & tangent geometry, physics free-body force diagrams, and graphs) with separate spoken voiceover narration.
- **Grade-Aware Coaching (`Grades 3–5` → `College / Pro`)**: Enforces strict grade-level and subject contracts audited by an internal verification subagent before responses are shown, plus a beyond-grade-level check.
- **Two Clear Modes**:
  - **Guide Me** — 2–3 line micro-checkpoints, misconception-driven feedback, and periodic teach-back moments without ever spoiling the answer.
  - **Explain Clearly** — Complete step-by-step explanations with worked examples.
- **Isolated Per-Chat Memory**: Dedicated short-term buffer, rolling context compaction, and long-term fact retrieval per conversation with zero overlap across chats.

## Development

```bash
npm install
npm run dev       # Frontend dev server
npm run build     # Typecheck + production bundle
npm test          # Vitest suite
```
