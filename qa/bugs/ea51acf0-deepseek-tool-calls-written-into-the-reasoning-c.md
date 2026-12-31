---
fingerprint: ea51acf0
slug: deepseek-tool-calls-written-into-the-reasoning-c
title: DeepSeek tool calls written into the reasoning channel end the run empty
surface: providers
severity: P2
status: open
found: 2026-12-31
lane: claude/project-thread-85oum0
fix:
origin: audit
---

# DeepSeek tool calls written into the reasoning channel end the run empty

## Symptom

On OpenRouter, DeepSeek v3.1 served by DeepInfra answers a one-tool task with no text and no tool call the station can see. The run ends with reason `empty`, and it cost money.

## Repro

1. Start a station from `dev/seed.js` with an OpenRouter key.
2. Run the tool probe of `scripts/qa/model-conformance.mjs` against `openrouter` / `deepseek/deepseek-chat-v3.1`.
3. Read the events: `agent.run.end` with reason `empty`.

## Evidence

Split out of `qa/bugs/64dbe836-an-openrouter-stream-that-ends-with-finish-reaso.md`, which holds the recorded responses of 2026-10-29. The stream ends `"finish_reason":"stop"` with no `tool_calls` delta, and the call arrives in the reasoning field as DeepSeek's own markup: `<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>fs_list<｜tool▁sep｜>{"path": "."}`. That record notes that the text-markup nudge in `sidecar/loop.js` never reads the reasoning channel.

On 2026-12-31 a search for that markup under `sidecar/` and `test/` found nothing, so no code handles it by name. Not re-run against the live model.

## Verdict

_Filled in when the bug leaves the backlog: what was true, and why it is closed._
