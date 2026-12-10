import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import {
  createHttpInvestigationScopes,
  registerHttpInvestigation,
  registerInvestigation,
} from "../../src/mcp/investigation.js";
import { createServer, readServerOptions } from "../../src/mcp/server.js";
import { callChain, callWorkThrough, connectInMemory } from "../support/work-through-client.js";

const STABLE = "stayed the same";
const DUPLICATE = "repeats an earlier Thought";
const OSCILLATION = "returned to an earlier alternative";
const SOFT_CAP = "suggested Thought count";
const ANSWER_NOW = "If you can answer now, answer the user or use `final`.";
const UNCERTAINTY_ONLY = "specific remaining uncertainty.";
const toolPropertySchema = z.looseObject({
  type: z.string().optional(),
  minLength: z.number().optional(),
  enum: z.array(z.string()).optional(),
  description: z.string().optional(),
});
const toolInputSchema = z.looseObject({
  required: z.array(z.string()),
  properties: z.unknown(),
});

type ToolDescriptions = {
  instructions: string | undefined;
  tools: { name: string; description: string | undefined }[];
};

async function listToolDescriptions(
  server: ReturnType<typeof createServer>,
): Promise<ToolDescriptions> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "description-test-client", version: "1.0.0" });
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const { tools } = await client.listTools();
    return {
      instructions: client.getInstructions(),
      tools: tools.map(({ name, description }) => ({ name, description })),
    };
  } finally {
    await Promise.all([client.close(), server.close()]);
  }
}

describe("server launch tool selection", () => {
  it("defaults to work_through only", () => {
    expect(readServerOptions({}).tools).toEqual(["work_through"]);
  });

  it("adds investigation when selected at launch", () => {
    expect(readServerOptions({ ULTRATHINKING_TOOLS: "work_through,investigation" }).tools).toEqual([
      "work_through",
      "investigation",
    ]);
  });

  it("rejects an empty tool list", () => {
    expect(() => readServerOptions({ ULTRATHINKING_TOOLS: "" })).toThrow(/empty/i);
  });

  it("names an unknown tool in the launch error", () => {
    expect(() => readServerOptions({ ULTRATHINKING_TOOLS: "work_through,misspelled" })).toThrow(
      /misspelled/,
    );
  });
});

describe("work_through tool contract", () => {
  it("advertises search-first descriptions and short server guidance", async () => {
    const options = { tools: ["work_through", "investigation"] as const };
    const defaultDescriptions = await listToolDescriptions(createServer());
    const stdioServer = createServer(options);
    registerInvestigation(stdioServer);
    const stdioDescriptions = await listToolDescriptions(stdioServer);

    const httpServer = createServer(options);
    const scopes = createHttpInvestigationScopes();
    registerHttpInvestigation(httpServer, scopes);
    try {
      const httpDescriptions = await listToolDescriptions(httpServer);
      const publishedDescriptions = {
        default: defaultDescriptions,
        stdio: stdioDescriptions,
        http: httpDescriptions,
      };
      expect(defaultDescriptions.instructions).not.toContain("investigation");
      expect(publishedDescriptions).toMatchInlineSnapshot(`
        {
          "default": {
            "instructions": "Use work_through for difficult planning tasks with dependent steps. Answer simple questions, direct lookups, and one-step tasks directly.",
            "tools": [
              {
                "description": "Use for difficult planning tasks with dependent steps; record a Thought. Answer simple questions, direct lookups, and one-step tasks directly. For sustained debugging that needs Branch history and host Observations, use the investigation tool if available.

        Choose any kind in any order: plan outlines an approach; step works on the next useful part using relevant results so far; check re-solves independently and changes your answer only for a concrete, specific error; final gives the user your answer. The tool offers guidance, but does not verify a Check. Treat a Nudge as a reminder to decide whether another call would help. You judge whether the answer is correct.

        Answer the user as soon as you can. A final call is optional. Make another call only to resolve a specific remaining uncertainty.",
                "name": "work_through",
              },
            ],
          },
          "http": {
            "instructions": "Use work_through for difficult planning tasks with dependent steps. Use investigation for sustained debugging or comparing approaches that need retained Branches and host Observations. Answer simple questions, direct lookups, and one-step tasks directly.",
            "tools": [
              {
                "description": "Use for difficult planning tasks with dependent steps; record a Thought. Answer simple questions, direct lookups, and one-step tasks directly. For sustained debugging that needs Branch history and host Observations, use the investigation tool if available.

        Choose any kind in any order: plan outlines an approach; step works on the next useful part using relevant results so far; check re-solves independently and changes your answer only for a concrete, specific error; final gives the user your answer. The tool offers guidance, but does not verify a Check. Treat a Nudge as a reminder to decide whether another call would help. You judge whether the answer is correct.

        Answer the user as soon as you can. A final call is optional. Make another call only to resolve a specific remaining uncertainty.",
                "name": "work_through",
              },
              {
                "description": "Use for sustained debugging or comparing approaches when you need to retain Branches and host Observations. Keep HTTP Investigations in an isolated server scope. For short tasks, answer directly or use work_through.

        Open without a scope to start one. Pass the returned scope to each later action in that scope. Keep it private. Reopen if it expires.

        Choose actions in the order you need. Open with a short title and the goal, relevant facts, and key unknown. Use IDs from this Investigation's replies for updates. Recover needed context with list, inspect, or history.

        Treat stored evidence as caller-reported and unverified. Review a repeated Probe when you receive a Nudge. To conclude, cite supporting Observations and list unresolved questions. Use delete to remove an Investigation, its Branches, Thoughts, and Conclusions.",
                "name": "investigation",
              },
            ],
          },
          "stdio": {
            "instructions": "Use work_through for difficult planning tasks with dependent steps. Use investigation for sustained debugging or comparing approaches that need retained Branches and host Observations. Answer simple questions, direct lookups, and one-step tasks directly.",
            "tools": [
              {
                "description": "Use for difficult planning tasks with dependent steps; record a Thought. Answer simple questions, direct lookups, and one-step tasks directly. For sustained debugging that needs Branch history and host Observations, use the investigation tool if available.

        Choose any kind in any order: plan outlines an approach; step works on the next useful part using relevant results so far; check re-solves independently and changes your answer only for a concrete, specific error; final gives the user your answer. The tool offers guidance, but does not verify a Check. Treat a Nudge as a reminder to decide whether another call would help. You judge whether the answer is correct.

        Answer the user as soon as you can. A final call is optional. Make another call only to resolve a specific remaining uncertainty.",
                "name": "work_through",
              },
              {
                "description": "Use for sustained debugging or comparing approaches when you need to retain Branches and host Observations. Keep History for this stdio process. For short tasks, answer directly or use work_through.

        Choose actions in the order you need. Open with a short title and the goal, relevant facts, and key unknown. Use IDs from this Investigation's replies for updates. Recover needed context with list, inspect, or history.

        Treat stored evidence as caller-reported and unverified. Review a repeated Probe when you receive a Nudge. To conclude, cite supporting Observations and list unresolved questions. Use delete to remove an Investigation, its Branches, Thoughts, and Conclusions.",
                "name": "investigation",
              },
            ],
          },
        }
      `);
      expect(stdioDescriptions.instructions?.length).toBeLessThanOrEqual(512);
      expect(httpDescriptions.instructions?.length).toBeLessThanOrEqual(512);
      expect(defaultDescriptions.instructions?.length).toBeLessThanOrEqual(512);
      expect(
        [...stdioDescriptions.tools, ...httpDescriptions.tools]
          .map(({ description }) => description ?? "")
          .join("\n"),
      ).not.toMatch(/\d|\bscopeId\b|\bversion\b|\bdate\b/i);
    } finally {
      scopes.close();
    }
  });

  it("advertises only work_through with its schema and read-only annotations", async () => {
    const connected = await connectInMemory();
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
    expect((tools[0]?.description ?? "").length).toBeLessThanOrEqual(1024);
    expect(tools[0]?.description).toContain("record a Thought");
    expect(tools[0]?.description).toContain("Answer the user as soon as you can.");
    expect(tools[0]?.description).toContain("A final call is optional.");
    expect(tools[0]?.description).toContain(
      "Make another call only to resolve a specific remaining uncertainty.",
    );
    expect(tools[0]?.description).toContain("Choose any kind in any order:");
    expect(tools[0]?.description).toContain("plan outlines an approach");
    expect(tools[0]?.description).toContain("step works on the next useful part");
    expect(tools[0]?.description).toContain("check re-solves independently");
    expect(tools[0]?.description).toContain("final gives the user your answer");
    expect(tools[0]?.description).not.toMatch(/\b(note|reasoning|thinking|trace)\b/i);
    expect(tools[0]?.description).toContain(
      "Treat a Nudge as a reminder to decide whether another call would help. You judge whether the answer is correct.",
    );

    const schema = toolInputSchema.parse(tools[0]?.inputSchema);
    const properties = z.record(z.string(), toolPropertySchema).parse(schema.properties);
    expect(schema.required).toEqual(["kind", "content"]);
    expect(Object.keys(properties).toSorted((left, right) => left.localeCompare(right))).toEqual([
      "answer",
      "content",
      "digest",
      "kind",
    ]);
    expect(properties["kind"]).toMatchObject({ enum: ["plan", "step", "check", "final"] });
    expect(properties["content"]).toMatchObject({ type: "string", minLength: 1 });
    expect(properties["content"]?.["description"]).toContain("shortest useful Thought");
    expect(properties["content"]?.["description"]).not.toMatch(
      /\b(note|reasoning|thinking|trace)\b/i,
    );
    expect(properties["answer"]?.["description"]).toContain("Include your candidate answer");
    expect(properties["digest"]?.["description"]).toContain("previous call");
  });

  it("returns distinct guidance per kind as one text block ending in a Digest", async () => {
    const connected = await connectInMemory();
    const guidance = new Set<string>();
    for (const kind of ["plan", "step", "check", "final"] as const) {
      const reply = await callWorkThrough(connected, { kind, content: "first thought" });
      expect(reply.result.structuredContent).toBeUndefined();
      expect(reply.result.content).toHaveLength(1);
      expect(reply.nudges).toBe(0);
      guidance.add(reply.text.split("\n", 1)[0] ?? "");
    }
    expect(guidance.size).toBe(4);
    expect(guidance).toContain(
      "Verify by re-solving independently; only change your answer if you find a concrete, specific error. The tool gives guidance without verifying your Check.",
    );
  });

  it("does not cap Thought length and keeps the Digest within 120 characters", async () => {
    const replies = await callChain(await connectInMemory(), [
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
    const connected = await connectInMemory();
    const result = await connected.callTool({ name: "work_through", arguments: arguments_ });

    expect(result.isError).toBe(true);
  });

  it("rejects a soft-cap threshold that is not a positive safe integer", async () => {
    await expect(connectInMemory({ softCapThreshold: 0 })).rejects.toThrow(RangeError);
  });
});

describe("soft-cap Nudge", () => {
  it("fires once when a chain reaches the default threshold of ten", async () => {
    const replies = await callChain(
      await connectInMemory(),
      Array.from({ length: 11 }, (_, index) => ({
        kind: "step" as const,
        content: `thought ${String(index + 1)}`,
      })),
    );

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect(replies[9]?.text).toContain(SOFT_CAP);
    expect(replies[9]?.text).toContain(ANSWER_NOW);
    expect(replies[9]?.text).toContain(UNCERTAINTY_ONLY);
  });

  it("keeps interleaved Digest chains independent", async () => {
    const connected = await connectInMemory({ softCapThreshold: 3 });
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
    const replies = await callChain(await connectInMemory({ softCapThreshold: 3 }), [
      { kind: "step", content: "first" },
      { kind: "step", content: "second" },
      { kind: "final", content: "complete at the suggested count" },
      { kind: "step", content: "continue if needed" },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 0, 0]);
  });

  it("restarts the count after a missing or malformed Digest", async () => {
    const connected = await connectInMemory({ softCapThreshold: 3 });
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
    const replies = await callChain(await connectInMemory(), [
      { kind: "step", content: "first calculation", answer: "  Cafe\u{301}\n42  " },
      { kind: "step", content: "second calculation", answer: "Café 42" },
      { kind: "step", content: "third calculation", answer: "  Café   42 " },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    expect(replies[2]?.text).toContain(STABLE);
    expect(replies[2]?.text).toContain(ANSWER_NOW);
    expect(replies[2]?.text).toContain(UNCERTAINTY_ONLY);
    expect(replies[2]?.text).not.toContain(OSCILLATION);
  });

  it("does not fire when recent answers differ or the current answer is missing", async () => {
    const connected = await connectInMemory();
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
    const connected = await connectInMemory();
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
    const replies = await callChain(await connectInMemory(), [
      { kind: "step", content: "Repeat   this." },
      { kind: "step", content: "A different useful Thought." },
      { kind: "step", content: "Repeat this." },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    expect(replies[2]?.text).toContain(DUPLICATE);
    expect(replies[2]?.text).toContain(ANSWER_NOW);
    expect(replies[2]?.text).toContain(UNCERTAINTY_ONLY);
  });

  it("does not fire when the match is outside the three-Thought window", async () => {
    const replies = await callChain(await connectInMemory(), [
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
    const replies = await callChain(await connectInMemory(), [
      { kind: "step", content: "first option", answer: "  option A  " },
      { kind: "step", content: "second option", answer: "option B" },
      { kind: "step", content: "third option", answer: "option A" },
    ]);

    expect(replies.map((reply) => reply.nudges)).toEqual([0, 0, 1]);
    expect(replies[2]?.text).toContain(OSCILLATION);
    expect(replies[2]?.text).toContain(
      "Identify what evidence would distinguish the alternatives.",
    );
    expect(replies[2]?.text).toContain(ANSWER_NOW);
    expect(replies[2]?.text).toContain(UNCERTAINTY_ONLY);
  });

  it("does not fire for a new answer or a missing answer", async () => {
    const connected = await connectInMemory();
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
