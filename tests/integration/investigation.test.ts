import { randomUUID } from "node:crypto";

import { createMCPClient } from "@ai-sdk/mcp";
import { StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { fromJsonSchema } from "@modelcontextprotocol/server";
import { expect, it } from "vite-plus/test";
import { z } from "zod";

import { jsonValueSchema } from "../../eval/shared/json.js";
import { serverCommand } from "../support/server-command.js";
import { callWorkThrough } from "../support/work-through-client.js";

import type { JsonValue } from "../../eval/shared/json.js";

const reference = z.object({ id: z.string() });
const opened = z.object({ investigation: reference, branch: reference, thought: reference });
const advanced = z.object({ thought: reference });
const forked = opened.pick({ branch: true, thought: true });
const optionalDescription = z.string().optional();
const propertySchema = z
  .looseObject({ description: optionalDescription })
  .transform(({ description, ...property }) =>
    description === undefined ? property : { ...property, description },
  );
const propertiesSchema = z.record(z.string(), propertySchema);
const modelSchemaShape = z.looseObject({
  type: z.literal("object"),
  properties: propertiesSchema,
  required: z.array(z.string()),
  additionalProperties: z.boolean(),
});
const modelToolInputSchema = z.looseObject({ jsonSchema: modelSchemaShape });
const investigationPropertySchema = z.looseObject({
  description: optionalDescription,
  enum: z.array(z.string()).optional(),
  format: optionalDescription,
  items: z.looseObject({ format: optionalDescription }).optional(),
  properties: z.record(z.string(), z.looseObject({ description: optionalDescription })).optional(),
});
const investigationInputSchema = z.looseObject({
  type: z.literal("object"),
  properties: z.record(z.string(), investigationPropertySchema),
  required: z.array(z.string()),
  additionalProperties: z.boolean(),
});
const investigationSummarySchema = z.object({ id: z.string(), title: z.string() });
const investigationPageSchema = z.object({
  items: z.array(investigationSummarySchema),
  nextOffset: z.number().nullable(),
});
const listPageSchema = z.object({ investigations: investigationPageSchema });

const binary = process.env["ULTRA_PLANNING_TEST_BIN"];
const command = {
  ...(binary === undefined ? serverCommand : { command: binary, args: [] }),
  env: { ULTRATHINKING_TOOLS: "work_through,investigation" },
};

async function connect(): Promise<Client> {
  const client = new Client(
    { name: "investigation-test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(new StdioClientTransport({ ...command, stderr: "pipe" }));
  return client;
}

function tool(
  client: Client,
): (args: Record<string, string | number | object | null>) => ReturnType<Client["callTool"]> {
  return async (args) => await client.callTool({ name: "investigation", arguments: args });
}

function expectStrictObjects(value: JsonValue): void {
  if (Array.isArray(value)) {
    for (const child of value) expectStrictObjects(child);
    return;
  }
  if (value === null || typeof value !== "object") return;
  const type = value["type"];
  const types = Array.isArray(type) ? type : [type];
  if (types.includes("object")) {
    const propertiesValue = value["properties"];
    const properties =
      propertiesValue !== null &&
      typeof propertiesValue === "object" &&
      !Array.isArray(propertiesValue)
        ? propertiesValue
        : {};
    const requiredValue = value["required"];
    const required = Array.isArray(requiredValue)
      ? requiredValue.filter((field): field is string => typeof field === "string")
      : undefined;
    expect(value["additionalProperties"]).toBe(false);
    expect(required?.toSorted()).toEqual(Object.keys(properties).toSorted());
  }
  for (const child of Object.values(value)) expectStrictObjects(child);
}

function expectNoDefaultKeywords(value: JsonValue): void {
  if (Array.isArray(value)) {
    for (const child of value) expectNoDefaultKeywords(child);
    return;
  }
  if (value === null || typeof value !== "object") return;
  expect(Object.hasOwn(value, "default")).toBe(false);
  for (const child of Object.values(value)) expectNoDefaultKeywords(child);
}

it("advertises valid flat action arguments to AI SDK models", async () => {
  const client = await createMCPClient({ transport: new StdioMCPTransport(command) });
  try {
    const modelTool = (await client.tools())["investigation"];
    if (modelTool === undefined) {
      throw new Error("Investigation tool was not listed");
    }
    expect(modelTool.description).toContain("Choose actions in the order you need.");
    expect(modelTool.description).toContain(
      "Treat stored evidence as caller-reported and unverified.",
    );
    expect(modelTool.description).toContain("retain Branches and host Observations");
    expect(modelTool.description).not.toMatch(/\b(note|reasoning|thinking|trace)\b/i);
    const modelSchema = modelToolInputSchema.parse(modelTool.inputSchema).jsonSchema;
    expectNoDefaultKeywords(jsonValueSchema.parse(modelSchema));
    expect(modelSchema["properties"]["title"]?.["description"]).toContain("short title");
    expect(modelSchema["properties"]["content"]?.["description"]).toContain(
      "relevant context, decision, or result as a Thought",
    );
    const schema = fromJsonSchema(modelSchema);
    const validate = schema["~standard"].validate;
    const open = { action: "open", title: "Migration", content: "Compare approaches" };
    const strictOpen = {
      ...open,
      ...Object.fromEntries(
        Object.keys(modelSchema["properties"])
          .filter((name) => !["action", "title", "content"].includes(name))
          .map((name) => [name, null]),
      ),
    };
    expect(await validate(strictOpen)).toEqual({ value: strictOpen });
    expect(await validate(open)).toHaveProperty("issues");
    expect(await client.callTool({ name: "investigation", arguments: open })).toMatchObject({
      structuredContent: {
        investigation: { title: open.title },
        thought: { content: open.content },
      },
    });
    expect(
      (await client.callTool({ name: "investigation", arguments: strictOpen })).isError,
    ).not.toBe(true);
    expect(
      (await client.callTool({ name: "investigation", arguments: { action: "list" } })).isError,
    ).not.toBe(true);
    expect(
      (
        await client.callTool({
          name: "investigation",
          arguments: { ...open, unexpected: null },
        })
      ).isError,
    ).toBe(true);
    expect(
      await client.callTool({
        name: "investigation",
        arguments: { action: "list", title: open.title },
      }),
    ).toMatchObject({ isError: true });
  } finally {
    await client.close();
  }
});

it("keeps server pagination defaults when callers omit the page fields", async () => {
  const client = await connect();
  const call = tool(client);
  try {
    for (let index = 0; index < 6; index += 1) {
      expect(
        (
          await call({
            action: "open",
            title: "Page " + String(index),
            content: "First Thought " + String(index),
          })
        ).isError,
      ).not.toBe(true);
    }

    const firstPage = listPageSchema.parse((await call({ action: "list" })).structuredContent);
    expect(firstPage.investigations.items).toHaveLength(5);
    expect(firstPage.investigations.nextOffset).toBe(5);
  } finally {
    await client.close();
  }
});

it("lists a flat action contract with UUID IDs and no oneOf", async () => {
  const client = await connect();
  try {
    const investigationTool = (await client.listTools()).tools.find(
      ({ name }) => name === "investigation",
    );
    if (investigationTool === undefined) {
      throw new Error("Investigation tool was not listed");
    }
    const schema = investigationInputSchema.parse(investigationTool.inputSchema);
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required.toSorted()).toEqual(Object.keys(schema.properties).toSorted());
    expectStrictObjects(jsonValueSchema.parse(investigationTool.inputSchema));
    const serializedSchema = JSON.stringify(investigationTool.inputSchema);
    expect(serializedSchema).not.toContain('"oneOf"');
    expect(serializedSchema).not.toContain('"pattern"');
    expect(serializedSchema).not.toContain('"allOf"');
    expect(serializedSchema).not.toContain('"not"');
    expect(serializedSchema).toContain('"format":"uuid"');
    expect(serializedSchema).toContain('"type":["string","null"]');
    expect(serializedSchema).toContain('"null"');
    expect(schema.properties["action"]?.enum).toEqual([
      "open",
      "list",
      "inspect",
      "history",
      "fork",
      "extend",
      "revise",
      "observe",
      "conclude",
      "delete",
    ]);
    for (const field of [
      "investigationId",
      "branchId",
      "fromThoughtId",
      "expectedThoughtId",
      "revisesThoughtId",
    ]) {
      expect(JSON.stringify(schema.properties[field])).toContain('"format":"uuid"');
    }
    expect(JSON.stringify(schema.properties["observationIds"])).toContain('"format":"uuid"');
    expect(schema.properties["observation"]?.description).toBe(
      "Record the host-reported Probe or Check outcome.",
    );
    expect(JSON.stringify(schema.properties["observation"])).toContain(
      "For Probe, provide probe, outcome. For Check, provide probe, outcome, claim, source.",
    );
    expect(schema.properties["action"]?.description).toBe(
      [
        "Choose one action. Required fields for each:",
        "open: title, content",
        "list: [offset, limit]",
        "inspect: investigationId [offset, limit]",
        "history: investigationId, branchId [offset, limit]",
        "fork: investigationId, branchId, fromThoughtId, title",
        "extend: investigationId, branchId, expectedThoughtId, content",
        "revise: investigationId, branchId, expectedThoughtId, content, revisesThoughtId",
        "observe: investigationId, branchId, expectedThoughtId, observation",
        "conclude: investigationId, finding, observationIds, openQuestions",
        "delete: investigationId",
      ].join("\n"),
    );
  } finally {
    await client.close();
  }
});

it("returns actionable errors for missing and extra fields over stdio", async () => {
  const client = await connect();
  const call = tool(client);
  try {
    const missingField = await call({
      action: "extend",
      investigationId: randomUUID(),
      branchId: randomUUID(),
      content: "Continue the Thought",
    });
    expect(missingField.isError).toBe(true);
    const missingFieldText = missingField.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("\n");
    expect(missingFieldText).toContain("extend needs expectedThoughtId");
    expect(missingFieldText).toContain(
      "currentThoughtId from the Branch in inspect or from your last write result",
    );

    const extraField = await call({
      action: "open",
      title: "Temporary",
      content: "Check the stdio validation boundary",
      branchId: randomUUID(),
    });
    expect(extraField.isError).toBe(true);
    const extraFieldText = extraField.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("\n");
    expect(extraFieldText).toContain("Remove branchId");

    const invalidReference = await call({
      action: "conclude",
      investigationId: randomUUID(),
      finding: "Bounded references",
      observationIds: ["not-a-uuid"],
    });
    expect(invalidReference.isError).toBe(true);
    const messages = invalidReference.content
      .filter((block) => block.type === "text")
      .map((block) => block.text);
    expect(messages.join("\n")).toContain("valid observationIds");
  } finally {
    await client.close();
  }
});

it("keeps Investigation value and collection size caps under the strict input schema", async () => {
  const client = await connect();
  const call = tool(client);
  try {
    expect(
      (
        await call({
          action: "open",
          title: "Bounds",
          content: "x".repeat(1001),
        })
      ).isError,
    ).toBe(true);
    expect(
      (
        await call({
          action: "conclude",
          investigationId: randomUUID(),
          finding: "Bounded references",
          observationIds: Array.from({ length: 17 }, () => randomUUID()),
          openQuestions: [],
        })
      ).isError,
    ).toBe(true);
  } finally {
    await client.close();
  }
});

it("retains branch-local history, compares Observations, and rejects stale updates", async () => {
  const client = await connect();
  const call = tool(client);
  let investigationId: string;
  try {
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual([
      "work_through",
      "investigation",
    ]);
    await callWorkThrough(client, { kind: "step", content: "Short task" });
    const initial = opened.parse(
      (await call({ action: "open", title: "Migration", content: "Compare approaches" }))
        .structuredContent,
    );
    investigationId = initial.investigation.id;
    const main = { investigationId, branchId: initial.branch.id };
    const first = { ...main, expectedThoughtId: initial.thought.id };
    const results = await Promise.all([
      call({ action: "extend", ...first, content: "Use a shadow copy" }),
      call({ action: "extend", ...first, content: "Use dual writes" }),
    ]);
    const success = results.find((result) => result.isError !== true);
    const next = advanced.parse(success?.structuredContent).thought;
    expect(results.find((result) => result.isError === true)?.structuredContent).toMatchObject({
      error: { code: "conflict", currentThought: { id: next.id } },
    });

    const fork = forked.parse(
      (
        await call({
          action: "fork",
          ...main,
          fromThoughtId: initial.thought.id,
          title: "Alternative",
        })
      ).structuredContent,
    );
    const side = { investigationId, branchId: fork.branch.id };
    const sideStart = { ...side, expectedThoughtId: fork.thought.id };
    await expect(
      call({ action: "revise", ...sideStart, revisesThoughtId: next.id, content: "Invalid" }),
    ).resolves.toMatchObject({
      isError: true,
      structuredContent: { error: { code: "invalid_thought" } },
    });
    const comparison = {
      identity: "migration dry run",
      conditions: "seed A",
      outcome: "rows preserved",
    };
    const observation = {
      kind: "check",
      claim: "Rows survive migration",
      probe: "Run migration dry run",
      outcome: "All rows present",
      source: "host test log",
      comparison,
    };
    const [revision, checked] = await Promise.all([
      call({
        action: "revise",
        ...sideStart,
        revisesThoughtId: initial.thought.id,
        content: "Try the online path",
      }),
      call({ action: "observe", ...main, expectedThoughtId: next.id, observation }),
    ]);
    const revisionId = advanced.parse(revision.structuredContent).thought.id;
    const checkId = advanced.parse(checked.structuredContent).thought.id;
    expect((await call({ action: "history", ...side })).structuredContent).toMatchObject({
      thoughts: {
        items: [
          { id: initial.thought.id, content: "Compare approaches" },
          { id: revisionId, revisesThoughtId: initial.thought.id },
        ],
      },
    });
    const sideObservation = await call({
      action: "observe",
      ...side,
      expectedThoughtId: revisionId,
      observation,
    });
    expect(sideObservation.structuredContent).not.toHaveProperty("nudge");
    const sideId = advanced.parse(sideObservation.structuredContent).thought.id;
    let head = checkId;
    for (let index = 0; index < 20; index += 1) {
      head = advanced.parse(
        (
          await call({
            action: "extend",
            ...main,
            expectedThoughtId: head,
            content: `Step ${index}`,
          })
        ).structuredContent,
      ).thought.id;
    }
    const repeat = await call({
      action: "observe",
      ...main,
      expectedThoughtId: head,
      observation: { ...observation, probe: "Repeat the dry run" },
    });
    expect(repeat.structuredContent).toMatchObject({ nudge: { matchingThoughtId: checkId } });
    head = advanced.parse(repeat.structuredContent).thought.id;
    for (const changed of [
      undefined,
      { identity: comparison.identity },
      { ...comparison, conditions: "seed B" },
      { ...comparison, outcome: "rows lost" },
    ]) {
      const followUp = await call({
        action: "observe",
        ...main,
        expectedThoughtId: head,
        observation: { ...observation, comparison: changed },
      });
      expect(followUp.structuredContent).not.toHaveProperty("nudge");
      head = advanced.parse(followUp.structuredContent).thought.id;
    }
    expect(
      (await call({ action: "history", ...main, offset: 2, limit: 1 })).structuredContent,
    ).toMatchObject({
      thoughts: {
        items: [{ id: checkId, observation: { ...observation, provenance: "caller_reported" } }],
        nextOffset: 3,
      },
    });
    expect(
      await call({
        action: "conclude",
        investigationId,
        finding: "Invalid",
        observationIds: [next.id],
        openQuestions: [],
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "invalid_observation" } },
    });
    for (const finding of ["Both worked", "Prefer the online path"]) {
      expect(
        (
          await call({
            action: "conclude",
            investigationId,
            finding,
            observationIds: [checkId, sideId],
            openQuestions: ["What is the production throughput?"],
          })
        ).isError,
      ).not.toBe(true);
    }
    expect((await call({ action: "inspect", investigationId })).structuredContent).toMatchObject({
      conclusions: {
        items: [
          { finding: "Both worked" },
          { finding: "Prefer the online path", observationIds: [checkId, sideId] },
        ],
      },
    });

    const sameTitle = opened.parse(
      (await call({ action: "open", title: "Migration", content: "Another investigation" }))
        .structuredContent,
    );
    for (let index = 2; index < 16; index += 1) {
      expect(
        (await call({ action: "open", title: "Migration", content: "Another investigation" }))
          .isError,
      ).not.toBe(true);
    }
    expect(
      await call({ action: "open", title: "Overflow", content: "Extra investigation" }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "limit" } },
    });
    expect((await call({ action: "list", offset: 14, limit: 2 })).structuredContent).toMatchObject({
      investigations: {
        items: [
          { id: sameTitle.investigation.id, title: "Migration" },
          { id: investigationId, title: "Migration" },
        ],
        nextOffset: null,
      },
    });
    expect(
      await call({ action: "inspect", investigationId: sameTitle.investigation.id }),
    ).toMatchObject({
      structuredContent: {
        investigation: { id: sameTitle.investigation.id },
        branches: [{ id: sameTitle.branch.id, currentThoughtId: sameTitle.thought.id }],
      },
    });
    expect(await call({ action: "inspect", investigationId })).toMatchObject({
      structuredContent: { investigation: { id: investigationId } },
    });
    const other = await connect();
    try {
      expect(await tool(other)({ action: "inspect", investigationId })).toMatchObject({
        isError: true,
        structuredContent: { error: { code: "unknown_investigation" } },
      });
    } finally {
      await other.close();
    }
  } finally {
    await client.close();
  }

  const restarted = await connect();
  try {
    expect(await tool(restarted)({ action: "inspect", investigationId })).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "unknown_investigation" } },
    });
    expect((await tool(restarted)({ action: "list" })).structuredContent).toMatchObject({
      investigations: { items: [], nextOffset: null },
    });
    expect(
      await tool(restarted)({ action: "inspect", investigationId: randomUUID() }),
    ).toMatchObject({ isError: true });
  } finally {
    await restarted.close();
  }
});

it("keeps stdio scope implicit and deletes an Investigation", async () => {
  const client = await connect();
  const call = tool(client);
  try {
    const investigationTool = (await client.listTools()).tools.find(
      ({ name }) => name === "investigation",
    );
    expect(investigationTool?.annotations).toMatchObject({ destructiveHint: true });

    const reply = await call({
      action: "open",
      title: "Temporary",
      content: "Remove this Investigation",
    });
    expect(reply.structuredContent).not.toHaveProperty("scopeId");
    const openedInvestigation = z
      .object({ investigation: z.object({ id: z.string().uuid() }) })
      .parse(reply.structuredContent);
    const investigationId = openedInvestigation.investigation.id;

    expect(await call({ action: "delete", investigationId })).toMatchObject({
      structuredContent: { deleted: true, investigationId },
    });
    expect((await call({ action: "list" })).structuredContent).toMatchObject({
      investigations: { items: [], nextOffset: null },
    });
    expect(await call({ action: "delete", investigationId })).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "unknown_investigation" } },
    });
  } finally {
    await client.close();
  }
});

it("nudges only when a matching Probe was recorded on the fork", async () => {
  const client = await connect();
  const call = tool(client);
  try {
    const initial = opened.parse(
      (await call({ action: "open", title: "Migration", content: "Compare approaches" }))
        .structuredContent,
    );
    const investigationId = initial.investigation.id;
    const main = { investigationId, branchId: initial.branch.id };
    const observation = {
      kind: "probe",
      probe: "Run migration dry run",
      outcome: "All rows present",
      comparison: {
        identity: "migration dry run",
        conditions: "seed A",
        outcome: "rows preserved",
      },
    };
    const original = advanced.parse(
      (
        await call({
          action: "observe",
          ...main,
          expectedThoughtId: initial.thought.id,
          observation,
        })
      ).structuredContent,
    ).thought;
    const later = advanced.parse(
      (
        await call({
          action: "extend",
          ...main,
          expectedThoughtId: original.id,
          content: "Continue",
        })
      ).structuredContent,
    ).thought;
    const fork = forked.parse(
      (await call({ action: "fork", ...main, fromThoughtId: original.id, title: "Alternative" }))
        .structuredContent,
    );
    const side = { investigationId, branchId: fork.branch.id };
    expect((await call({ action: "history", ...side })).structuredContent).toMatchObject({
      branch: { currentThoughtId: original.id },
      thoughts: { items: [{ id: initial.thought.id }, { id: original.id }] },
    });
    expect((await call({ action: "history", ...main })).structuredContent).toMatchObject({
      branch: { currentThoughtId: later.id },
    });

    const firstLocal = await call({
      action: "observe",
      ...side,
      expectedThoughtId: original.id,
      observation,
    });
    expect(firstLocal.structuredContent).not.toHaveProperty("nudge");
    const firstLocalId = advanced.parse(firstLocal.structuredContent).thought.id;
    const repeat = await call({
      action: "observe",
      ...side,
      expectedThoughtId: firstLocalId,
      observation,
    });
    expect(repeat.structuredContent).toMatchObject({ nudge: { matchingThoughtId: firstLocalId } });
  } finally {
    await client.close();
  }
});

it("keeps retained records readable when write and page limits are reached", async () => {
  const client = await connect();
  const call = tool(client);
  try {
    const initial = opened.parse(
      (await call({ action: "open", title: "Capacity", content: "First Thought" }))
        .structuredContent,
    );
    const investigationId = initial.investigation.id;
    const branch = { investigationId, branchId: initial.branch.id };
    const fork = { action: "fork", ...branch, fromThoughtId: initial.thought.id, title: "Fork" };
    for (let index = 1; index < 16; index += 1) {
      expect((await call(fork)).isError).not.toBe(true);
    }
    expect(await call(fork)).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "limit" } },
    });

    const observation = await call({
      action: "observe",
      ...branch,
      expectedThoughtId: initial.thought.id,
      observation: { kind: "probe", probe: "Read the logs", outcome: "Found an error" },
    });
    const observationId = advanced.parse(observation.structuredContent).thought.id;
    const conclusion = {
      action: "conclude",
      investigationId,
      finding: "The logs contain an error",
      observationIds: [observationId],
      openQuestions: [],
    };
    for (let index = 0; index < 32; index += 1) {
      expect((await call(conclusion)).isError).not.toBe(true);
    }
    expect(await call(conclusion)).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "limit" } },
    });

    expect((await call({ action: "history", ...branch, limit: 11 })).isError).toBe(true);
    expect(
      (
        await call({
          action: "extend",
          ...branch,
          expectedThoughtId: observationId,
          content: "x".repeat(1001),
        })
      ).isError,
    ).toBe(true);
    let head = observationId;
    for (let index = 2; index < 512; index += 1) {
      const result = await call({
        action: "extend",
        ...branch,
        expectedThoughtId: head,
        content: "Follow-up",
      });
      head = advanced.parse(result.structuredContent).thought.id;
    }
    expect(
      await call({ action: "extend", ...branch, expectedThoughtId: head, content: "Overflow" }),
    ).toMatchObject({
      isError: true,
      structuredContent: { error: { code: "limit" } },
    });
    expect(
      (await call({ action: "history", ...branch, offset: 511 })).structuredContent,
    ).toMatchObject({
      thoughts: { items: [{ id: head, content: "Follow-up" }], nextOffset: null },
    });
    expect(
      (await call({ action: "inspect", investigationId, offset: 31 })).structuredContent,
    ).toMatchObject({
      conclusions: { items: [{ observationIds: [observationId] }], nextOffset: null },
    });
  } finally {
    await client.close();
  }
});
