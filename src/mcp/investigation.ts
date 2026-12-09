import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/server";

export const INVESTIGATION_TOOL_NAME = "investigation";

const maxInvestigations = 16;
const maxBranches = 16;
const maxThoughts = 512;
const maxConclusions = 32;
const maxHttpScopes = 16;
const defaultHttpScopeIdleTimeoutMs = 30 * 60 * 1000;

const investigationIdSchema = z
  .uuid()
  .brand<"InvestigationId">()
  .describe("Use the Investigation ID from open or list.");
const branchIdSchema = z
  .uuid()
  .brand<"BranchId">()
  .describe("Use the Branch ID from open, inspect, or fork.");
const thoughtIdSchema = z
  .uuid()
  .brand<"ThoughtId">()
  .describe("Use the Thought ID from history or a write result.");
const investigationScopeIdSchema = z
  .uuid()
  .brand<"InvestigationScopeId">()
  .describe("Use the HTTP scope ID returned by the initial open.");
const field = z.string().trim().min(1).max(1000);
const thoughtContent = field.describe(
  "Record the relevant context, decision, or result as a Thought.",
);
const page = {
  offset: z
    .number()
    .int()
    .min(0)
    .max(maxThoughts)
    .default(0)
    .describe("Pass the previous page's nextOffset to read the next page."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(10)
    .default(5)
    .describe("Maximum number of items to return on this page."),
};
const target = { investigationId: investigationIdSchema };
const branchTarget = { ...target, branchId: branchIdSchema };
const advance = {
  ...branchTarget,
  expectedThoughtId: thoughtIdSchema.describe(
    "Use the latest Thought ID for this Branch (currentThoughtId in a Branch summary).",
  ),
};
const observationFields = {
  probe: field.describe("Name the Probe or Check the host ran."),
  outcome: field.describe("Record the outcome the host reported."),
  comparison: z
    .strictObject({
      identity: field
        .describe("Use the same identifier for repeated runs of the same Probe.")
        .optional(),
      conditions: field
        .describe("Describe equivalent run conditions with the same text.")
        .optional(),
      outcome: field
        .describe("Summarize equivalent observed outcomes with the same text.")
        .optional(),
    })
    .optional()
    .describe("Supply all three fields to match previous runs on this Branch."),
};
const observation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("probe"), ...observationFields }),
  z.strictObject({
    kind: z.literal("check"),
    ...observationFields,
    claim: field.describe("State the specific claim the Check tested."),
    source: field.describe("Name the evidence source, such as command output or a test result."),
  }),
]);

const openAction = z.strictObject({
  action: z.literal("open"),
  title: field.describe("Give the Investigation or Branch a short title."),
  content: thoughtContent,
});
const listAction = z.strictObject({ action: z.literal("list"), ...page });
const inspectAction = z.strictObject({ action: z.literal("inspect"), ...target, ...page });
const historyAction = z.strictObject({ action: z.literal("history"), ...branchTarget, ...page });
const forkAction = z.strictObject({
  action: z.literal("fork"),
  ...branchTarget,
  fromThoughtId: thoughtIdSchema.describe(
    "Choose the fork point from the source Branch's history.",
  ),
  title: field.describe("Give the Investigation or Branch a short title."),
});
const extendAction = z.strictObject({
  action: z.literal("extend"),
  ...advance,
  content: thoughtContent,
});
const reviseAction = z.strictObject({
  action: z.literal("revise"),
  ...advance,
  content: thoughtContent,
  revisesThoughtId: thoughtIdSchema.describe(
    "Identify the Thought in this Branch's history that the new content corrects or replaces.",
  ),
});
const observeAction = z.strictObject({ action: z.literal("observe"), ...advance, observation });
const concludeAction = z.strictObject({
  action: z.literal("conclude"),
  ...target,
  finding: field.describe("State a concise finding supported by the cited Observations."),
  observationIds: z
    .array(thoughtIdSchema)
    .min(1)
    .max(16)
    .describe("Cite the Thought IDs of supporting Observations from this Investigation."),
  openQuestions: z
    .array(field)
    .max(8)
    .describe("List unresolved questions. Pass an empty array if none remain."),
});
const deleteAction = z.strictObject({
  action: z.literal("delete"),
  ...target,
});
const actions = z.discriminatedUnion("action", [
  openAction,
  listAction,
  inspectAction,
  historyAction,
  forkAction,
  extendAction,
  reviseAction,
  observeAction,
  concludeAction,
  deleteAction,
]);
const httpActions = z.discriminatedUnion("action", [
  openAction.extend({ scopeId: investigationScopeIdSchema.optional() }),
  listAction.extend({ scopeId: investigationScopeIdSchema }),
  inspectAction.extend({ scopeId: investigationScopeIdSchema }),
  historyAction.extend({ scopeId: investigationScopeIdSchema }),
  forkAction.extend({ scopeId: investigationScopeIdSchema }),
  extendAction.extend({ scopeId: investigationScopeIdSchema }),
  reviseAction.extend({ scopeId: investigationScopeIdSchema }),
  observeAction.extend({ scopeId: investigationScopeIdSchema }),
  concludeAction.extend({ scopeId: investigationScopeIdSchema }),
  deleteAction.extend({ scopeId: investigationScopeIdSchema }),
]);

function createFlatActionInputSchema<Schema extends z.ZodType>(
  schema: Schema,
  actionNames: readonly string[],
): { "~standard": z.ZodStandardSchemaWithJSON<Schema> } {
  const actionJson = z.toJSONSchema(schema, { io: "input" });
  return {
    "~standard": {
      ...schema["~standard"],
      jsonSchema: {
        ...schema["~standard"].jsonSchema,
        input: () => ({
          ...actionJson,
          type: "object",
          properties: {
            ...Object.fromEntries(
              (actionJson.oneOf ?? []).flatMap((variant) =>
                Object.entries(variant.properties ?? {}),
              ),
            ),
            action: { type: "string", enum: [...actionNames] },
          },
          required: ["action"],
          additionalProperties: false,
        }),
      },
    },
  };
}

const inputSchema = createFlatActionInputSchema(
  actions,
  actions.options.map(({ shape }) => shape.action.value),
);
const httpInputSchema = createFlatActionInputSchema(
  httpActions,
  httpActions.options.map(({ shape }) => shape.action.value),
);

const commonActionInstructions = `Choose the action you need now. There is no fixed sequence. Open with a short title and only the goal, relevant facts, and key unknown. Use IDs from this Investigation's replies for updates. Use list, inspect, or history only to recover needed context.

With observe, record a Probe the host ran and its reported outcome. For a Check, include the claim tested and the evidence source. The tool stores caller-reported evidence without verifying it. A Nudge asks you to review a repeated Probe. To conclude, cite the Observations that support the finding and list unresolved questions. Use delete to remove an Investigation and its Branches, Thoughts, and Conclusions. A repeated delete returns unknown_investigation.`;

type InvestigationScopeId = z.infer<typeof investigationScopeIdSchema>;
export interface InvestigationScopeRegistryOptions {
  maxScopes?: number;
  idleTimeoutMs?: number;
  now?: () => number;
}
export interface HttpInvestigationScopes {
  open(input: Extract<Input, { action: "open" }>): Reply;
  process(scopeId: InvestigationScopeId, input: HttpInput): Reply;
  close(): void;
}
interface InvestigationScope {
  investigations: Map<InvestigationId, Investigation>;
  lastAccessedAt: number;
}

type InvestigationId = z.infer<typeof investigationIdSchema>;
type BranchId = z.infer<typeof branchIdSchema>;
type ThoughtId = z.infer<typeof thoughtIdSchema>;
type Input = z.infer<typeof actions>;
type HttpInput = z.infer<typeof httpActions>;
type Observation = z.infer<typeof observation> & { provenance: "caller_reported" };
type Thought = { id: ThoughtId; branchId: BranchId } & (
  | { kind: "thought"; content: string }
  | { kind: "revision"; content: string; revisesThoughtId: ThoughtId }
  | { kind: "observation"; observation: Observation }
);
interface Branch {
  id: BranchId;
  title: string;
  // Newest first, so the current Thought is always history[0].
  history: [Thought, ...Thought[]];
  fork?: { branchId: BranchId; thoughtId: ThoughtId };
}
type Conclusion = Pick<
  Extract<Input, { action: "conclude" }>,
  "finding" | "observationIds" | "openQuestions"
> & { id: string };
interface Investigation {
  id: InvestigationId;
  title: string;
  updatedAt: string;
  branches: Map<BranchId, Branch>;
  thoughts: Map<ThoughtId, Thought>;
  conclusions: Conclusion[];
}

interface Page<T> {
  items: T[];
  nextOffset: number | null;
}
type InvestigationSummary = Pick<Investigation, "id" | "title" | "updatedAt">;
type BranchSummary = Pick<Branch, "id" | "title"> & {
  currentThoughtId: ThoughtId;
  fork: Branch["fork"];
};
type FailureCode =
  | "limit"
  | "unknown_scope"
  | "unknown_investigation"
  | "unknown_branch"
  | "invalid_thought"
  | "invalid_observation";
type Failure = { error: { code: FailureCode; message: string } };
type Reply =
  | { investigations: Page<InvestigationSummary> }
  | {
      scopeId: InvestigationScopeId;
      investigation: Pick<InvestigationSummary, "id" | "title">;
      branch: BranchSummary;
      thought: Thought;
    }
  | {
      investigation: Pick<InvestigationSummary, "id" | "title">;
      branch: BranchSummary;
      thought: Thought;
    }
  | {
      investigation: InvestigationSummary;
      branches: BranchSummary[];
      conclusions: Page<Conclusion>;
    }
  | { branch: BranchSummary; thoughts: Page<Thought> }
  | { branch: BranchSummary; thought: Thought }
  | { thought: Thought; nudge?: { matchingThoughtId: ThoughtId; message: string } }
  | { conclusion: Conclusion }
  | { deleted: true; investigationId: InvestigationId }
  | { error: { code: "conflict"; message: string; currentThought: Thought } }
  | Failure;

function paged<T>(
  items: readonly T[],
  { offset, limit }: { offset: number; limit: number },
): Page<T> {
  return {
    items: items.slice(offset, offset + limit),
    nextOffset: offset + limit < items.length ? offset + limit : null,
  };
}

function summarize({ id, title, history, fork }: Branch): BranchSummary {
  return { id, title, currentThoughtId: history[0].id, fork };
}

function failure(code: FailureCode, message: string): Failure {
  return { error: { code, message } };
}

function processInvestigation(
  investigations: Map<InvestigationId, Investigation>,
  input: Input,
  scopeId?: InvestigationScopeId,
): Reply {
  if (input.action === "list") {
    const summaries = Array.from(
      investigations.values(),
      ({ id: investigationId, title, updatedAt }) => ({ id: investigationId, title, updatedAt }),
    ).reverse();
    return { investigations: paged(summaries, input) };
  }

  if (input.action === "open") {
    if (investigations.size >= maxInvestigations) {
      return failure(
        "limit",
        scopeId === undefined
          ? "Investigation capacity reached. Resume a retained Investigation or launch another stdio process."
          : "Investigation capacity reached in this HTTP scope. Resume a retained Investigation or delete one to free a slot.",
      );
    }
    const investigationId = investigationIdSchema.parse(randomUUID());
    const branchId = branchIdSchema.parse(randomUUID());
    const thought: Thought = {
      kind: "thought",
      id: thoughtIdSchema.parse(randomUUID()),
      branchId,
      content: input.content,
    };
    const branch: Branch = { id: branchId, title: "Main", history: [thought] };
    investigations.set(investigationId, {
      id: investigationId,
      title: input.title,
      updatedAt: new Date().toISOString(),
      branches: new Map([[branchId, branch]]),
      thoughts: new Map([[thought.id, thought]]),
      conclusions: [],
    });
    const reply = {
      investigation: { id: investigationId, title: input.title },
      branch: summarize(branch),
      thought,
    };
    return scopeId === undefined ? reply : { scopeId, ...reply };
  }

  const investigation = investigations.get(input.investigationId);
  if (investigation === undefined) {
    return failure(
      "unknown_investigation",
      scopeId === undefined
        ? "Use list to find Investigations in this stdio process."
        : "Use list to find Investigations in this HTTP scope.",
    );
  }
  if (input.action === "delete") {
    investigations.delete(investigation.id);
    return { deleted: true, investigationId: investigation.id };
  }
  const { branches, thoughts, conclusions } = investigation;
  const touch = (): void => {
    investigation.updatedAt = new Date().toISOString();
    investigations.delete(investigation.id);
    investigations.set(investigation.id, investigation);
  };

  if (input.action === "inspect") {
    return {
      investigation: {
        id: investigation.id,
        title: investigation.title,
        updatedAt: investigation.updatedAt,
      },
      branches: Array.from(branches.values(), summarize),
      conclusions: paged(conclusions, input),
    };
  }
  if (input.action === "conclude") {
    if (input.observationIds.some((reference) => thoughts.get(reference)?.kind !== "observation")) {
      return failure(
        "invalid_observation",
        "Cite Observation Thought IDs from this Investigation.",
      );
    }
    if (conclusions.length >= maxConclusions) {
      return failure(
        "limit",
        "Conclusion capacity reached. Use inspect to read retained Conclusions.",
      );
    }
    const conclusion = {
      id: randomUUID(),
      finding: input.finding,
      observationIds: input.observationIds,
      openQuestions: input.openQuestions,
    };
    conclusions.push(conclusion);
    touch();
    return { conclusion };
  }

  const branch = branches.get(input.branchId);
  if (branch === undefined) {
    return failure("unknown_branch", "Use inspect to find Branch IDs in this Investigation.");
  }
  if (input.action === "history") {
    return { branch: summarize(branch), thoughts: paged(branch.history.toReversed(), input) };
  }
  if (input.action === "fork") {
    const index = branch.history.findIndex((thought) => thought.id === input.fromThoughtId);
    const forkPoint = branch.history[index];
    if (forkPoint === undefined) {
      return failure(
        "invalid_thought",
        "Use history to find a Thought visible on the source Branch.",
      );
    }
    if (branches.size >= maxBranches) {
      return failure("limit", "Branch capacity reached. Continue on a retained Branch.");
    }
    const fork: Branch = {
      id: branchIdSchema.parse(randomUUID()),
      title: input.title,
      history: [forkPoint, ...branch.history.slice(index + 1)],
      fork: { branchId: branch.id, thoughtId: forkPoint.id },
    };
    branches.set(fork.id, fork);
    touch();
    return { branch: summarize(fork), thought: forkPoint };
  }
  const currentThought = branch.history[0];
  if (input.expectedThoughtId !== currentThought.id) {
    return {
      error: {
        code: "conflict",
        message:
          "Review the returned currentThought. Retry only if the update still applies, with currentThought.id as expectedThoughtId.",
        currentThought,
      },
    };
  }
  if (
    input.action === "revise" &&
    !branch.history.some((thought) => thought.id === input.revisesThoughtId)
  ) {
    return failure("invalid_thought", "Use history to find a Thought visible on this Branch.");
  }
  if (thoughts.size >= maxThoughts) {
    return failure(
      "limit",
      "Thought capacity reached. Read retained history or open another Investigation.",
    );
  }

  const identity = { id: thoughtIdSchema.parse(randomUUID()), branchId: branch.id };
  let thought: Thought;
  let matchingThought: Thought | undefined;
  switch (input.action) {
    case "extend":
      thought = { ...identity, kind: "thought", content: input.content };
      break;
    case "revise":
      thought = {
        ...identity,
        kind: "revision",
        content: input.content,
        revisesThoughtId: input.revisesThoughtId,
      };
      break;
    case "observe": {
      const comparison = input.observation.comparison;
      if (
        comparison?.identity !== undefined &&
        comparison.conditions !== undefined &&
        comparison.outcome !== undefined
      ) {
        matchingThought = branch.history.find((prior) => {
          if (prior.branchId !== branch.id || prior.kind !== "observation") {
            return false;
          }
          const previous = prior.observation.comparison;
          return (
            previous !== undefined &&
            previous.identity === comparison.identity &&
            previous.conditions === comparison.conditions &&
            previous.outcome === comparison.outcome
          );
        });
      }
      thought = {
        ...identity,
        kind: "observation",
        observation: { ...input.observation, provenance: "caller_reported" },
      };
      break;
    }
  }

  branch.history.unshift(thought);
  thoughts.set(thought.id, thought);
  touch();
  return {
    thought,
    ...(matchingThought === undefined
      ? {}
      : {
          nudge: {
            matchingThoughtId: matchingThought.id,
            message:
              "A prior Probe on this Branch has the same identity, conditions, and outcome. Review the match and consider a different Probe.",
          },
        }),
  };
}

export function createHttpInvestigationScopes({
  maxScopes = maxHttpScopes,
  idleTimeoutMs = defaultHttpScopeIdleTimeoutMs,
  now = Date.now,
}: InvestigationScopeRegistryOptions = {}): HttpInvestigationScopes {
  if (!Number.isSafeInteger(maxScopes) || maxScopes < 1) {
    throw new RangeError("maxScopes must be a positive safe integer");
  }
  if (!Number.isSafeInteger(idleTimeoutMs) || idleTimeoutMs < 1) {
    throw new RangeError("idleTimeoutMs must be a positive safe integer");
  }

  const scopes = new Map<InvestigationScopeId, InvestigationScope>();
  let closed = false;
  const expireIdleScopes = (): void => {
    const time = now();
    for (const [scopeId, scope] of scopes) {
      if (time - scope.lastAccessedAt >= idleTimeoutMs) {
        scopes.delete(scopeId);
      }
    }
  };
  const cleanupTimer = setInterval(expireIdleScopes, Math.min(idleTimeoutMs, 60_000));
  cleanupTimer.unref();

  return {
    open(input: Extract<Input, { action: "open" }>): Reply {
      if (closed) {
        return failure("unknown_scope", "The HTTP Investigation scope registry is closed.");
      }
      expireIdleScopes();
      if (scopes.size >= maxScopes) {
        return failure(
          "limit",
          "HTTP scope capacity reached. Wait for an idle scope to expire before opening another.",
        );
      }

      const scopeId = investigationScopeIdSchema.parse(randomUUID());
      const scope: InvestigationScope = {
        investigations: new Map(),
        lastAccessedAt: now(),
      };
      scopes.set(scopeId, scope);
      return processInvestigation(scope.investigations, input, scopeId);
    },
    process(scopeId: InvestigationScopeId, input: HttpInput): Reply {
      if (closed) {
        return failure("unknown_scope", "The HTTP Investigation scope registry is closed.");
      }
      expireIdleScopes();
      const scope = scopes.get(scopeId);
      if (scope === undefined) {
        return failure(
          "unknown_scope",
          "This HTTP Investigation scope is unknown or expired. Open a new Investigation.",
        );
      }
      scope.lastAccessedAt = now();
      return processInvestigation(scope.investigations, input, scopeId);
    },
    close(): void {
      if (closed) {
        return;
      }
      closed = true;
      clearInterval(cleanupTimer);
      scopes.clear();
    },
  };
}

function toolResult(reply: Reply): {
  content: { type: "text"; text: string }[];
  structuredContent: Reply;
  isError?: boolean;
} {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(reply) }],
    structuredContent: reply,
    ...("error" in reply ? { isError: true } : {}),
  };
}

export function registerInvestigation(server: McpServer): void {
  const investigations = new Map<InvestigationId, Investigation>();
  server.registerTool(
    INVESTIGATION_TOOL_NAME,
    {
      description: `Use for sustained debugging or comparing approaches when you need to retain Branches and host Observations. History lasts for this stdio process. For short tasks, answer directly or use work_through.

${commonActionInstructions}`,
      inputSchema,
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    (input) => toolResult(processInvestigation(investigations, input)),
  );
}

export function registerHttpInvestigation(
  server: McpServer,
  scopes: HttpInvestigationScopes,
): void {
  server.registerTool(
    INVESTIGATION_TOOL_NAME,
    {
      description: `Use for sustained debugging or comparing approaches when you need to retain Branches and host Observations. HTTP Investigations stay in memory for this server, within an isolated scope. For short tasks, answer directly or use work_through.

On the first open, omit scopeId. Save the returned scopeId and pass it to every later action, including list, delete, and additional open. The scopeId is a bearer capability. Keep it private. Unknown or expired scopes return unknown_scope. Scopes expire after 30 minutes without activity or when the HTTP server shuts down.

${commonActionInstructions}`,
      inputSchema: httpInputSchema,
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    (input) => {
      if (input.action === "open") {
        return toolResult(
          input.scopeId === undefined ? scopes.open(input) : scopes.process(input.scopeId, input),
        );
      }
      return toolResult(scopes.process(input.scopeId, input));
    },
  );
}
