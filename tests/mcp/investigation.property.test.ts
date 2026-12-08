import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import fc from "fast-check";
import { expect, it } from "vite-plus/test";
import { z } from "zod";

import { registerInvestigation } from "../../src/mcp/investigation.js";
import { createServer } from "../../src/mcp/server.js";

const reference = z.object({ id: z.string() });
const thought = z.object({ id: z.string(), content: z.string() });
const opened = z.object({
  investigation: reference,
  branch: reference.extend({ currentThoughtId: z.string() }),
  thought,
});
const forked = z.object({
  branch: reference.extend({ currentThoughtId: z.string() }),
  thought,
});
const advanced = z.object({ thought });
const history = z.object({
  branch: z.object({ currentThoughtId: z.string() }),
  thoughts: z.object({ items: z.array(thought), nextOffset: z.number().nullable() }),
});

type ToolArguments = Record<string, string | number | object>;

async function withInvestigationClient<T>(exercise: (client: Client) => Promise<T>): Promise<T> {
  const server = createServer();
  registerInvestigation(server);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "investigation-property-test", version: "1.0.0" });

  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    return await exercise(client);
  } finally {
    await client.close();
  }
}

async function call(client: Client, arguments_: ToolArguments): ReturnType<Client["callTool"]> {
  return await client.callTool({ name: "investigation", arguments: arguments_ });
}

const thoughtContent = fc.string({ maxLength: 32 }).map((value) => {
  const trimmed = value.trim();
  return trimmed.length === 0 ? "x" : trimmed;
});

it("reconstructs generated thought sequences across history pages", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(thoughtContent, { minLength: 1, maxLength: 20 }),
      fc.integer({ min: 1, max: 10 }),
      async (contents, limit) =>
        await withInvestigationClient(async (client) => {
          const initial = opened.parse(
            (await call(client, { action: "open", title: "History", content: contents[0] ?? "x" }))
              .structuredContent,
          );
          let headId = initial.thought.id;

          for (const content of contents.slice(1)) {
            const added = advanced.parse(
              (
                await call(client, {
                  action: "extend",
                  investigationId: initial.investigation.id,
                  branchId: initial.branch.id,
                  expectedThoughtId: headId,
                  content,
                })
              ).structuredContent,
            );
            headId = added.thought.id;
          }

          const reconstructed: string[] = [];
          const pageCount = Math.ceil(contents.length / limit);
          for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
            const offset = pageIndex * limit;
            const page = history.parse(
              (
                await call(client, {
                  action: "history",
                  investigationId: initial.investigation.id,
                  branchId: initial.branch.id,
                  offset,
                  limit,
                })
              ).structuredContent,
            );
            reconstructed.push(...page.thoughts.items.map(({ content }) => content));
            expect(page.branch.currentThoughtId).toBe(headId);
            expect(page.thoughts.nextOffset).toBe(
              offset + limit < contents.length ? offset + limit : null,
            );
          }

          expect(reconstructed).toEqual(contents);
        }),
    ),
    { seed: 20261208, numRuns: 30 },
  );
});

it("keeps generated writes isolated to the branch that received them", async () => {
  await fc.assert(
    fc.asyncProperty(
      thoughtContent,
      fc.array(thoughtContent, { maxLength: 8 }),
      fc.array(thoughtContent, { maxLength: 8 }),
      async (initialContent, mainContents, forkContents) =>
        await withInvestigationClient(async (client) => {
          const initial = opened.parse(
            (
              await call(client, {
                action: "open",
                title: "Branch isolation",
                content: initialContent,
              })
            ).structuredContent,
          );
          const fork = forked.parse(
            (
              await call(client, {
                action: "fork",
                investigationId: initial.investigation.id,
                branchId: initial.branch.id,
                fromThoughtId: initial.thought.id,
                title: "Alternative",
              })
            ).structuredContent,
          );
          expect(fork.thought.id).toBe(initial.thought.id);

          let mainHeadId = initial.thought.id;
          for (const content of mainContents) {
            mainHeadId = advanced.parse(
              (
                await call(client, {
                  action: "extend",
                  investigationId: initial.investigation.id,
                  branchId: initial.branch.id,
                  expectedThoughtId: mainHeadId,
                  content,
                })
              ).structuredContent,
            ).thought.id;
          }

          let forkHeadId = fork.thought.id;
          for (const content of forkContents) {
            forkHeadId = advanced.parse(
              (
                await call(client, {
                  action: "extend",
                  investigationId: initial.investigation.id,
                  branchId: fork.branch.id,
                  expectedThoughtId: forkHeadId,
                  content,
                })
              ).structuredContent,
            ).thought.id;
          }

          const mainHistory = history.parse(
            (
              await call(client, {
                action: "history",
                investigationId: initial.investigation.id,
                branchId: initial.branch.id,
                limit: 10,
              })
            ).structuredContent,
          );
          const forkHistory = history.parse(
            (
              await call(client, {
                action: "history",
                investigationId: initial.investigation.id,
                branchId: fork.branch.id,
                limit: 10,
              })
            ).structuredContent,
          );

          expect(mainHistory.branch.currentThoughtId).toBe(mainHeadId);
          expect(forkHistory.branch.currentThoughtId).toBe(forkHeadId);
          expect(mainHistory.thoughts.items.map(({ content }) => content)).toEqual([
            initialContent,
            ...mainContents,
          ]);
          expect(forkHistory.thoughts.items.map(({ content }) => content)).toEqual([
            initialContent,
            ...forkContents,
          ]);
        }),
    ),
    { seed: 20261209, numRuns: 30 },
  );
});
