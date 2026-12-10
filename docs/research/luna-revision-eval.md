# Luna answer revision with a no-MCP control

## Method

On November 25, 2026, the eval runner sent the same 14 task prompts to GPT-6 Luna using the ChatGPT plan. It set reasoning effort to `none` and requested Standard processing. It ran each task once per Condition in the same invocation, with the same system prompt and a four-request limit per trial. The deterministic graders used the same answer keys throughout. See the [run configuration](../../eval/revision/run.luna.json) and [scenario file](../../eval/revision/tasks.jsonl).

The primary comparison pairs `no-mcp` with `ultrathinking` by task. It measures what happens when the model can call Ultra Planning. Tool-call logs show whether Luna used MCP. Revision logs show whether the gate triggered and whether a second answer changed the grade.

## Results

Run `luna-plan-revision-none-v2` completed all 56 trials with zero request failures and zero reported reasoning tokens. The result rows confirm that every Condition received the same task prompt and system prompt for each task. The task file SHA-256 was `05ae41e30902787eff715edfc15dac63051d4dc9658b13dfb8ac9df547991eb6`.

| Condition | Correct out of 14 | Incorrect | Ungraded | Model requests | MCP calls | Input tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| No MCP | 8 | 6 | 0 | 14 | 0 | 1,188 |
| Current Ultra Planning | 8 | 5 | 1 | 14 | 0 | 56,222 |
| Evidence-gated revision | 10 | 3 | 1 | 14 | 0 | 56,222 |
| Ordinary second pass | 10 | 4 | 0 | 28 | 0 | 57,847 |

The primary pair solved the same eight tasks. Five were wrong in both Conditions. The sixth was wrong without MCP and ungraded with Ultra Planning because the answer used an unsupported numeric format. Luna made zero MCP calls. The controlled fixture separately exercised a tool call and its returned result in the ChatGPT-plan transport.

The evidence gate ran no second passes. The ordinary second pass preserved every initial grade in its own Condition. Each of those Conditions already had ten correct first answers. A single trial per task leaves any benefit from offering MCP or running a second pass unresolved.

Raw rows and the run manifest are in the local output directory `tmp/luna-revision-none-v2/`.

The [benchmark inventory](luna-benchmark-inventory.md) records candidate sources and a design for a larger paired comparison.
