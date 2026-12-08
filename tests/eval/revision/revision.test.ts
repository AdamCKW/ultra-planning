import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vite-plus/test";

import { textAnswer } from "../../../eval/fixtures/model.js";
import { runEvaluation } from "../../../eval/run/runner.js";
import { BudgetLimitError, MemoryBudgetLedger } from "../../../eval/run/spend.js";
import { evaluationConfig, fixtureSlot } from "../support/records.js";

import type { BudgetLedger } from "../../../eval/run/spend.js";
import type { Condition, EvalRunResult, EvalTask } from "../../../eval/shared/schema.js";

const task: EvalTask = {
  id: "crate-order",
  category: "math",
  prompt: "What is the smallest multiple of 6 that is at least 13? Give only the number.",
  expectedAnswer: "18",
  graderId: "numeric-exact-v1",
  revisionCheck: { kind: "integer-constraints", minimum: 13, multipleOf: 6 },
};

async function evaluate({
  model,
  scenario = task,
  condition = "ultrathinking-revision",
  maxSteps = 2,
  ledger = MemoryBudgetLedger.create(9.5),
}: {
  model: MockLanguageModelV4;
  scenario?: EvalTask;
  condition?: Condition;
  maxSteps?: number;
  ledger?: BudgetLedger;
}): Promise<EvalRunResult | undefined> {
  const result = await runEvaluation({
    config: evaluationConfig({
      conditions: [condition],
      models: [{ ...fixtureSlot, repeats: 1 }],
      maxSteps,
    }),
    tasks: [scenario],
    ledger,
    createModel: () => model,
  });
  return result.rows[0];
}

describe("host-driven answer revision", () => {
  it("shows the measured violation and grades a repaired answer", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [textAnswer("13"), textAnswer("18")],
    });
    const row = await evaluate({ model });

    expect(row).toMatchObject({
      answer: "18",
      correct: true,
      revision: {
        initialAnswer: "13",
        outcome: "accepted",
        proposedAnswer: "18",
        transition: { transition: "wrong-to-right" },
      },
      steps: [{ stepNumber: 0 }, { stepNumber: 1 }],
    });
    expect(model.doGenerateCalls).toHaveLength(2);
    const followUp = model.doGenerateCalls[1];
    expect(followUp?.tools ?? []).toEqual([]);
    expect(followUp?.prompt.map(({ role }) => role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(JSON.stringify(followUp?.prompt)).toMatch(/multiple of 6/i);
    expect(JSON.stringify(followUp?.prompt)).not.toContain("18");
  });

  it.each([
    ["18", "passed", true],
    ["24", "passed", false],
    ["I am unsure", "inconclusive", null],
  ])("keeps %s when the check outcome is %s", async (answer, outcome, correct) => {
    const model = new MockLanguageModelV4({ doGenerate: [textAnswer(answer)] });

    expect(await evaluate({ model })).toMatchObject({ answer, correct, revision: { outcome } });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it.each(["12", ""])("retains the initial answer when the revision is %j", async (answer) => {
    const model = new MockLanguageModelV4({ doGenerate: [textAnswer("13"), textAnswer(answer)] });

    expect(await evaluate({ model })).toMatchObject({
      status: "completed",
      answer: "13",
      correct: false,
      revision: { outcome: "retained", transition: { transition: "wrong-to-wrong" } },
    });
    expect(model.doGenerateCalls).toHaveLength(2);
  });

  it("does not exceed the shared model step limit", async () => {
    const model = new MockLanguageModelV4({ doGenerate: [textAnswer("13")] });

    expect(await evaluate({ model, maxSteps: 1 })).toMatchObject({
      status: "completed",
      answer: "13",
      revision: { outcome: "step-limit" },
    });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("keeps the first answer in the row when the ledger refuses the revision", async () => {
    const originalLedger = MemoryBudgetLedger.create(9.5);
    let attempts = 0;
    const ledger: BudgetLedger = {
      reserve: async (requestId, estimate) => {
        attempts += 1;
        if (attempts > 1) throw new BudgetLimitError(9.5, 10);
        await originalLedger.reserve(requestId, estimate);
      },
      settle: async (requestId, actual) => await originalLedger.settle(requestId, actual),
      snapshot: async () => await originalLedger.snapshot(),
    };
    const model = new MockLanguageModelV4({ doGenerate: [textAnswer("13")] });

    expect(await evaluate({ model, ledger })).toMatchObject({
      answer: "13",
      status: "budget-exhausted",
      errorKind: "budget-limit",
      revision: { outcome: "failed" },
    });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("records a regression from ordinary reconsideration without check evidence", async () => {
    const scenario: EvalTask = {
      id: "market-total",
      category: "math",
      prompt: "What is 7 × 6? Give only the number.",
      expectedAnswer: "42",
      graderId: "numeric-exact-v1",
    };
    const gated = new MockLanguageModelV4({ doGenerate: [textAnswer("42")] });
    const control = new MockLanguageModelV4({ doGenerate: [textAnswer("42"), textAnswer("48")] });

    expect(await evaluate({ model: gated, scenario })).toMatchObject({
      answer: "42",
      revision: { outcome: "no-check" },
    });
    expect(gated.doGenerateCalls).toHaveLength(1);
    expect(
      await evaluate({ model: control, scenario, condition: "ultrathinking-second-pass" }),
    ).toMatchObject({
      answer: "48",
      correct: false,
      revision: { outcome: "accepted", transition: { transition: "right-to-wrong" } },
    });
  });
});
