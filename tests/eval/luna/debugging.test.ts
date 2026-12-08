import { runInNewContext } from "node:vm";

import { expect, it } from "vite-plus/test";
import { z } from "zod";

import { gradeTaskAnswer } from "../../../eval/grading/graders.js";
import { buildDebuggingTasks } from "../../../eval/luna/debugging.js";
import { jsonObjectSchema } from "../../../eval/shared/json.js";
import { evalTaskSchema } from "../../../eval/shared/schema.js";

const tasks = buildDebuggingTasks();

it("provides 40 unique Luna debugging tasks", () => {
  expect(tasks).toHaveLength(40);
  expect(new Set(tasks.map((task) => task.id)).size).toBe(40);
  for (const task of tasks) {
    expect(evalTaskSchema.parse(task)).toMatchObject({
      category: "debugging",
      graderId: "debugging-diagnosis-v1",
    });
  }
});

it.each(tasks)("matches the executable observation for $id", async (task) => {
  const [implementation, expression] = task.prompt.matchAll(/```js\n([\s\S]*?)\n```/g);
  const source = implementation?.[1];
  const probe = expression?.[1];
  if (source === undefined || probe === undefined) throw new Error("Missing JavaScript evidence");
  const { cause, observation } = z
    .object({ cause: z.string(), observation: jsonObjectSchema })
    .parse(JSON.parse(task.expectedAnswer));
  const serialized = z
    .string()
    .parse(
      await runInNewContext(
        `${source}\n;(async () => JSON.stringify(await (${probe})))()`,
        {},
        { timeout: 1000 },
      ),
    );
  const executed = jsonObjectSchema.parse(JSON.parse(serialized));
  const answer = JSON.stringify({ cause, observation: executed });
  expect(executed).toEqual(observation);
  expect(await gradeTaskAnswer(task, answer)).toMatchObject({ status: "graded", correct: true });
});
