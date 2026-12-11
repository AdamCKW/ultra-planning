import { describe, expect, it } from "vite-plus/test";

import { createLunaRunConfig } from "../../../eval/luna/prepare.js";

describe("Luna run preparation", () => {
  it("includes the actual sequential-thinking Baseline in the hard Condition", () => {
    const hard = createLunaRunConfig("hard");
    expect(hard.conditions).toEqual(["no-mcp", "baseline", "ultrathinking"]);
    expect(hard.baselineServer).toMatchObject({
      package: "@modelcontextprotocol/server-sequential-thinking",
      version: "2.0.0",
    });
  });

  it("keeps easy and prompted cohorts on their configured Conditions", () => {
    expect(createLunaRunConfig("easy").conditions).toEqual(["no-mcp", "ultrathinking"]);
    expect(createLunaRunConfig("prompted").conditions).toEqual(["ultrathinking"]);
  });
});
