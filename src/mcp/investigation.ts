import { randomUUID } from "node:crypto";

import { z } from "zod";

import type { McpServer } from "@modelcontextprotocol/server";

export const INVESTIGATION_TOOL_NAME = "investigation";

const maxInvestigations = 16;
const maxBranches = 16;
const maxThoughts = 512;
const maxConclusions = 32;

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

const actions = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("open"),
    title: field.describe("Give the Investigation or Branch a short title."),
    content: thoughtContent,
  }),
  z.strictObject({ action: z.literal("list"), ...page }),
  z.strictObject({ action: z.literal("inspect"), ...target, ...page }),
  z.strictObject({ action: z.literal("history"), ...branchTarget, ...page }),
  z.strictObject({
    action: z.literal("fork"),
    ...branchTarget,
    fromThoughtId: thoughtIdSchema.describe(
      "Choose the fork point from the source Branch's history.",
    ),
    title: field.describe("Give the Investigation or Branch a short title."),
  }),
  z.strictObject({
    action: z.literal("extend"),
    ...advance,
    content: thoughtContent,
  }),
  z.strictObject({
    action: z.literal("revise"),
    ...advance,
    content: thoughtContent,
    revisesThoughtId: thoughtIdSchema.describe(
      "Identify the Thought in this Branch's history that the new content corrects or replaces.",
    ),
  }),
  z.strictObject({ action: z.literal("observe"), ...advance, observation }),
  z.strictObject({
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
  }),
]);

const actionJson = z.toJSONSchema(actions, { io: "input" });
const inputSchema = {
  "~standard": {
    ...actions["~standard"],
    jsonSchema: {
      ...actions["~standard"].jsonSchema,
      // The AI SDK closes the root object, so advertise every allowed key there.
      input: () => ({
        ...actionJson,
        type: "object",
        properties: {
          ...Object.fromEntries(
            (actionJson.oneOf ?? []).flatMap((variant) => Object.entries(variant.properties ?? {})),
          ),
          action: { type: "string", enum: actions.options.map(({ shape }) => shape.action.value) },
        },
        required: ["action"],
        additionalProperties: false,
      }),
    },
  },
};

type InvestigationId = z.infer<typeof investigationIdSchema>;
type BranchId = z.infer<typeof branchIdSchema>;
type ThoughtId = z.infer<typeof thoughtIdSchema>;
type Input = z.infer<typeof actions>;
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
  | "unknown_investigation"
  | "unknown_branch"
  | "invalid_thought"
  | "invalid_observation";
type Failure = { error: { code: FailureCode; message: string } };
type Reply =
  | { investigations: Page<InvestigationSummary> }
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
        "Investigation capacity reached. Resume a retained Investigation or launch another stdio process.",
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
    return {
      investigation: { id: investigationId, title: input.title },
      branch: summarize(branch),
      thought,
    };
  }

  const investigation = investigations.get(input.investigationId);
  if (investigation === undefined) {
    return failure(
      "unknown_investigation",
      "Use list to find Investigations in this stdio process.",
    );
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

export function registerInvestigation(server: McpServer): void {
  const investigations = new Map<InvestigationId, Investigation>();
  server.registerTool(
    INVESTIGATION_TOOL_NAME,
    {
      description: `Use for sustained debugging or comparing approaches when you need to retain Branches and host Observations. History lasts for this stdio process. For short tasks, answer directly or use work_through.

Choose the action you need now. There is no fixed sequence. Open with a short title and only the goal, relevant facts, and key unknown. Use IDs from this Investigation's replies for updates. Use list, inspect, or history only to recover needed context.

With observe, record a Probe the host ran and its reported outcome. For a Check, include the claim tested and the evidence source. The tool stores caller-reported evidence without verifying it. A Nudge asks you to review a repeated Probe. To conclude, cite the Observations that support the finding and list unresolved questions.`,
      inputSchema,
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    (input) => {
      const reply = processInvestigation(investigations, input);
      return {
        content: [{ type: "text", text: JSON.stringify(reply) }],
        structuredContent: reply,
        ...("error" in reply ? { isError: true } : {}),
      };
    },
  );
}
