import path from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { FileBudgetLedger } from "../../../eval/run/spend.js";
import { createTempDirectory } from "../support/temp-directory.js";

describe("durable evaluation budget ledger", () => {
  it("reserves before dispatch and carries observed spend into later runs", async () => {
    await using directory = await createTempDirectory();
    const ledgerPath = path.join(directory.path, "budget.json");
    const firstRun = await FileBudgetLedger.open(ledgerPath, 9.5);
    await firstRun.reserve("pilot:request-1", 0.00001);
    expect(await firstRun.snapshot()).toMatchObject({ spentUsd: 0, reservedUsd: 0.00001 });
    await firstRun.settle("pilot:request-1", 0.000006);
    await firstRun.reserve("tuning:unreported-request", 0.25);
    await firstRun.close();

    const nextRun = await FileBudgetLedger.open(ledgerPath, 9.5);
    expect(await nextRun.snapshot()).toMatchObject({ spentUsd: 0.000006, reservedUsd: 0.25 });
    await expect(nextRun.reserve("hint:too-large", 9.25)).rejects.toThrow(/exceed/i);
    await nextRun.close();
  });

  it("serializes access to the shared budget file", async () => {
    await using directory = await createTempDirectory();
    const ledgerPath = path.join(directory.path, "budget.json");
    const firstRun = await FileBudgetLedger.open(ledgerPath, 9.5);
    await expect(FileBudgetLedger.open(ledgerPath, 9.5)).rejects.toThrow(/locked/i);
    await firstRun.close();
    const nextRun = await FileBudgetLedger.open(ledgerPath, 9.5);
    await nextRun.close();
  });
});
