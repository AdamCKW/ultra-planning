import { z } from "zod";

export const RUN_PROBE_TOOL_NAME = "run_probe";
export const RUN_PROBE_TOOL_DESCRIPTION =
  "Run a fixed task-owned Probe in the isolated code sandbox. Pass the Probe ID from the task; this tool accepts no executable code.";

export const runProbeInputSchema = z.strictObject({
  probeId: z.string().min(1).describe("Choose the Probe ID provided in the task."),
});

export const debuggingProbeSchema = z.strictObject({
  id: z.string().min(1),
  source: z.string().min(1),
  expression: z.string().min(1),
});

export const debuggingProbeSetSchema = z.strictObject({
  probes: z
    .array(debuggingProbeSchema)
    .min(1)
    .refine((probes) => new Set(probes.map(({ id }) => id)).size === probes.length),
});

export type DebuggingProbe = z.infer<typeof debuggingProbeSchema>;
export type DebuggingProbeSet = z.infer<typeof debuggingProbeSetSchema>;

export function compileDebuggingProbe(probe: DebuggingProbe): string {
  return [
    probe.source,
    ";(async () => {",
    `  const value = await (${probe.expression});`,
    "  console.log(JSON.stringify(value));",
    "})().catch((error) => {",
    "  console.error(error instanceof Error ? error.stack ?? error.message : String(error));",
    "  throw error;",
    "});",
  ].join("\n");
}
