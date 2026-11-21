# Reasoning-model opt-out and tool availability

Type: grilling
Status: resolved
Blocked by: —

## Question

How should the v1 spec handle Ultrathinking's availability and guidance for Reasoning models? Decide whether it remains listed and optional for all models or should be hidden/limited where possible, how the wording should steer Reasoning models that do use it, and what refusal or native-thinking displacement risk is acceptable given the destination's no-Regression goal.

## Answer

V1 keeps `work_through` discoverable to all connected models. It adds no model-specific hiding or opt-out setting. Existing optional, task-based wording remains: use the tool when it helps with a multi-step task and answer directly when it does not. The spec makes no claim that Reasoning models benefit from calling it.

The planned eval remains the check for regressions on its tested Reasoning slots. The separate risk that listing the tool may trigger a refusal even when unused (notably on Opus 5 / Fable) remains unverified; the earlier decision in [Eval plan: tasks, model slots, Conditions, Regression threshold, budget](06-eval-plan.md) to drop that refusal check stands. The hand-off spec should state this limitation and avoid a blanket compatibility claim for every Reasoning model.
