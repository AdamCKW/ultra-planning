import path from "node:path";

import { pinnedBaselinePackage } from "../config.js";

import type { EvaluationConfig, StdioServerConfig } from "../config.js";

const projectRoot = path.resolve(import.meta.dirname, "../..");

function localScriptServer(scriptPath: string, extraArguments: string[] = []): StdioServerConfig {
  return {
    command: process.execPath,
    args: ["--import", "tsx", path.resolve(projectRoot, scriptPath), ...extraArguments],
    cwd: projectRoot,
  };
}

export const nudgeFixtureServer = localScriptServer("eval/fixtures/nudge-server.ts");

export function baselineFixtureServer(
  baseline: Pick<EvaluationConfig["baselineServer"], "package" | "version">,
): EvaluationConfig["baselineServer"] {
  return {
    ...localScriptServer("eval/fixtures/baseline-server.ts", [pinnedBaselinePackage(baseline)]),
    package: baseline.package,
    version: baseline.version,
  };
}
