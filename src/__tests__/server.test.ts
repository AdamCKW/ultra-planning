import { afterEach, describe, expect, it } from "vite-plus/test";

import { callChain, callWorkThrough, connectInMemory } from "./work-through-client.js";

import type { Client } from "@modelcontextprotocol/client";

const STABLE = "stayed the same";
const DUPLICATE = "repeats an earlier one";
const OSCILLATION = "repeat the same alternatives";
const SOFT_CAP = "suggested Thought count";

const clients: Client[] = [];

async function connect(options?: { softCapThreshold: number }): Promise<Client> {
  const client = await connectInMemory(options);
  clients.push(client);
  return client;
}

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
});

describe("work_through tool contract", () => {
  it("advertises only work_through with its schema and read-only annotations", async () => {
    const connected = await connect();
    const { tools } = await connected.listTools();

    expect(tools.map((tool) => tool.name)).toEqual(["work_through"]);
    expect(tools[0]).toMatchObject({
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    });
    expect(tools[0]?.outputSchema).toBeUndefined();

    const schema = tools[0]?.inputSchema;
    const properties = schema?.properties ?? {};
    expect(schema?.required).toEqual(["kind", "content"]);
    expect(Object.keys(properties).toSorted((left, right) => left.localeCompare(right))).toEqual([
      "answer",
      "content",
      "digest",
      "kind",
    ]);
    expect(properties["kind"]).toMatchObject({ enum: ["plan", "step", "check", "final"] });
    expect(properties["content"]).toMatchObject({ type: "string", minLength: 1 });
  });

  it("returns distinct guidance per kind as one text block ending in a Digest", async () => {
    const connected = await connect();
    const guidance = new Set<string>();
    for (const kind of ["plan", "step", "check", "final"] as const) {
      const reply = await callWorkThrough(connected, { kind, content: "first thought" });
      expect(reply.result.structuredContent).toBeUndefined();
      expect(reply.result.content).toHaveLength(1);
      expect(reply.nudges).toBe(0);
      guidance.add(reply.text.split("\n", 1)[0] ?? "");
    }
    expect(guidance.size).toBe(4);
  });

  it("does not cap Thought length and keeps the Digest within 120 characters", async () => {
    const replies = await callChain(await connect(), [
      { kind: "step", content: "x".repeat(20_000), answer: "42" },
      { kind: "step", content: "continue", answer: "42" },
      { kind: "step", content: "third", answer: "42" },
      { kind: "step", content: "fourth", answer: "42" },
    ]);

    for (const reply of replies) expect(reply.digest.length).toBeLessThanOrEqual(120);
  });

  it.each([
    { content: "missing kind" },
    { kind: "step" },
    { kind: "step", content: "" },
    { kind: "unknown", content: "invalid kind" },
    { kind: "step", content: "wrong answer type", answer: 42 },
    { kind: "step", content: "wrong Digest type", digest: false },
  ])("rejects invalid required or typed inputs: %o", async (arguments_) => {
    const connected = await connect();
    const result = await connected.callTool({ name: "work_through", arguments: arguments_ });

    expect(result.isError).toBe(true);
  });

  it("rejects a soft-cap threshold that is not a positive safe integer", async () => {
    await expect(connect({ softCapThreshold: 0 })).rejects.toThrow(RangeError);
  });
});

describe("soft-cap Nudge", () => {
  it("fires once when a chain reaches the default threshold of ten", async () => {
    const replies = await callChain(
      await connect(),
      Array.from({ length: 11 }, (_, index) => ({
        kind: "step" as const,
        content: `thought ${String(index + 1)}`,
      })),
    );

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect(replies[9]?.text).toContain(SOFT_CAP);
  });

  it("keeps interleaved Digest chains independent", async () => {
    const connected = await connect({ softCapThreshold: 3 });
    const [a1, b1] = [
      await callWorkThrough(connected, { kind: "step", content: "A1" }),
      await callWorkThrough(connected, { kind: "step", content: "B1" }),
    ];
    const [a2, b2] = [
      await callWorkThrough(connected, { kind: "step", content: "A2", digest: a1.digest }),
      await callWorkThrough(connected, { kind: "step", content: "B2", digest: b1.digest }),
    ];
    const [a3, b3] = [
      await callWorkThrough(connected, { kind: "step", content: "A3", digest: a2.digest }),
      await callWorkThrough(connected, { kind: "step", content: "B3", digest: b2.digest }),
    ];
    const a4 = await callWorkThrough(connected, { kind: "step", content: "A4", digest: a3.digest });

    expect([a1, b1, a2, b2, a3, b3, a4].map((reply) => reply.nudges)).toEqual([
      0, 0, 0, 0, 1, 1, 0,
    ]);
  });

  it("is suppressed on final at the threshold", async () => {
    const replies = await callChain(await connect({ softCapThreshold: 3 }), [
      { kind: "step", content: "first" },
      { kind: "step", content: "second" },
      { kind: "final", content: "complete at the suggested count" },
      { kind: "step", content: "continue if needed" },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 0, 0]);
  });

  it("restarts the count after a missing or malformed Digest", async () => {
    const connected = await connect({ softCapThreshold: 3 });
    const firstChain = await callChain(connected, [
      { kind: "step", content: "start" },
      { kind: "step", content: "continue" },
      { kind: "step", content: "reach threshold" },
    ]);
    expect(firstChain.at(-1)?.nudges).toBe(1);

    for (const digest of [undefined, "not a Digest"]) {
      const replies = await callChain(
        connected,
        [
          { kind: "step", content: "reset" },
          { kind: "step", content: "continue after reset" },
          { kind: "step", content: "reach threshold after reset" },
        ],
        digest,
      );
      expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    }
  });
});

describe("stable-answer Nudge", () => {
  it("fires when the current and two prior answers normalize to the same value", async () => {
    const replies = await callChain(await connect(), [
      { kind: "step", content: "first calculation", answer: "  Cafe\u{301}\n42  " },
      { kind: "step", content: "second calculation", answer: "Café 42" },
      { kind: "step", content: "third calculation", answer: "  Café   42 " },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    expect(replies[2]?.text).toContain(STABLE);
    expect(replies[2]?.text).not.toContain(OSCILLATION);
  });

  it("does not fire when recent answers differ or the current answer is missing", async () => {
    const connected = await connect();
    const [, second] = await callChain(connected, [
      { kind: "step", content: "first answer", answer: "42" },
      { kind: "step", content: "second answer", answer: "42" },
    ]);
    const digest = second?.digest ?? "";
    const differing = await callWorkThrough(connected, {
      kind: "step",
      content: "different answer",
      answer: "41",
      digest,
    });
    const missing = await callWorkThrough(connected, {
      kind: "step",
      content: "answer omitted",
      digest,
    });

    expect(differing.nudges).toBe(0);
    expect(missing.nudges).toBe(0);
  });

  it("is not carried into a chain without a valid Digest", async () => {
    const connected = await connect();
    const chain = await callChain(connected, [
      { kind: "step", content: "first stable answer", answer: "same" },
      { kind: "step", content: "second stable answer", answer: "same" },
      { kind: "step", content: "third stable answer", answer: "same" },
    ]);
    expect(chain[2]?.text).toContain(STABLE);
    expect(chain[2]?.nudges).toBe(1);

    for (const digest of [undefined, "invalid"]) {
      const reply = await callWorkThrough(connected, {
        kind: "step",
        content: "same answer in a fresh chain",
        answer: "same",
        ...(digest !== undefined && { digest }),
      });
      expect(reply.nudges).toBe(0);
    }
  });
});

describe("duplicate-Thought Nudge", () => {
  it("fires when normalized content matches one of the three recent Thoughts", async () => {
    const replies = await callChain(await connect(), [
      { kind: "step", content: "Repeat   this." },
      { kind: "step", content: "A different useful Thought." },
      { kind: "step", content: "Repeat this." },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    expect(replies[2]?.text).toContain(DUPLICATE);
  });

  it("does not fire when the match is outside the three-Thought window", async () => {
    const replies = await callChain(await connect(), [
      { kind: "step", content: "old Thought" },
      { kind: "step", content: "new Thought one" },
      { kind: "step", content: "new Thought two" },
      { kind: "step", content: "new Thought three" },
      { kind: "step", content: "old Thought" },
    ]);

    expect(replies.at(-1)?.nudges).toBe(0);
  });
});

describe("answer-oscillation Nudge", () => {
  it("fires when the answer alternates back to the one before last", async () => {
    const replies = await callChain(await connect(), [
      { kind: "step", content: "first option", answer: "  option A  " },
      { kind: "step", content: "second option", answer: "option B" },
      { kind: "step", content: "third option", answer: "option A" },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    expect(replies[2]?.text).toContain(OSCILLATION);
  });

  it("does not fire for a new answer or a missing answer", async () => {
    const connected = await connect();
    const [, second] = await callChain(connected, [
      { kind: "step", content: "first option", answer: "A" },
      { kind: "step", content: "second option", answer: "B" },
    ]);
    const digest = second?.digest ?? "";
    const different = await callWorkThrough(connected, {
      kind: "step",
      content: "third option",
      answer: "C",
      digest,
    });
    const missing = await callWorkThrough(connected, { kind: "step", content: "omitted", digest });

    expect(different.nudges).toBe(0);
    expect(missing.nudges).toBe(0);
  });
});
